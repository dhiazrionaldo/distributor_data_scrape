import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, listPlaces, listMatches, latestRun, putMatch,
} from '@/lib/zonasi/db/repository'
import { runScrape } from './runScrape'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})
afterEach(() => vi.unstubAllGlobals())

function stubPlaces(names: string[]) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    places: names.map((n, i) => ({
      id: `P${i}_${n.replace(/\W/g, '')}`,
      displayName: { text: n },
      formattedAddress: 'Jl. Test',
      location: { latitude: -6.2, longitude: 106.8 },
      types: ['store'],
    })),
  }), { status: 200 })))
}

describe('dry run', () => {
  it('spends nothing and reports an estimate', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)

    const r = await runScrape(db, { dryRun: true, provinceCodes: [JKT], apiKey: 'k' })

    expect(f).not.toHaveBeenCalled()
    expect(r.status).toBe('estimate')
    expect(r.estimatedRequests).toBeGreaterThan(0)
    expect(r.requestsUsed).toBe(0)
    expect(listPlaces(db)).toHaveLength(0)
  })

  it('is the default when dryRun is not given', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const r = await runScrape(db, { provinceCodes: [JKT], apiKey: 'k' })
    expect(r.dryRun).toBe(true)
    expect(f).not.toHaveBeenCalled()
  })

  it('estimated requests equal the real plan size', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const dry = await runScrape(db, {
      dryRun: true, provinceCodes: [JKT], pagesPerQuery: 2, apiKey: 'k',
    })
    expect(dry.estimatedRequests).toBe(dry.queries * 2)
  })

  it('does not open a scrape run record', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await runScrape(db, { dryRun: true, provinceCodes: [JKT], apiKey: 'k' })
    expect(latestRun(db)).toBeNull()
  })
})

describe('real run', () => {
  it('writes places and records the run', async () => {
    stubPlaces(['Toko Kaca Sejahtera'])
    const r = await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(r.status).toBe('ok')
    expect(listPlaces(db).length).toBeGreaterThan(0)
    expect(latestRun(db)!.status).toBe('ok')
  })

  it('never stores a place that is not a glass buyer', async () => {
    stubPlaces([
      'Toko Kaca Sejahtera',
      'Toko Keramik Sejahtera',
      'Optik Melawai',
      'PT Asahimas Flat Glass Tbk (Head Office)',
    ])
    const r = await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(listPlaces(db).map((p) => p.name)).toEqual(['Toko Kaca Sejahtera'])
    // Counts what was kept, so the scan summary never promises places the map
    // will not show.
    expect(r.placesFound).toBe(r.queries)
  })

  it('matches a scraped place to an existing customer', async () => {
    upsertCustomers(db, [{
      code: 'C1', title: 'PT', name: 'CAHAYA KACA SENTOSA',
      nameNorm: normalizeCompanyName('PT CAHAYA KACA SENTOSA'),
      addr1: null, addr2: null, addr3: null,
      city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
    }])
    stubPlaces(['PT Cahaya Kaca Sentosa'])

    const r = await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(r.matched).toBeGreaterThan(0)
    expect(listMatches(db)[0].status).toBe('auto')
  })

  it('stops at maxRequests and reports partial', async () => {
    stubPlaces(['Kaca A'])
    const r = await runScrape(db, {
      dryRun: false, provinceCodes: [JKT, JABAR], pagesPerQuery: 1,
      maxRequests: 2, apiKey: 'k',
    })
    expect(r.requestsUsed).toBeLessThanOrEqual(2)
    expect(r.status).toBe('partial')
  })

  it('does not overwrite a decided match', async () => {
    upsertCustomers(db, [{
      code: 'C1', title: null, name: 'KACA JAYA', nameNorm: 'KACA JAYA',
      addr1: null, addr2: null, addr3: null,
      city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
    }])
    stubPlaces(['Kaca Jaya'])
    await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
    })

    const pid = listPlaces(db)[0].placeId
    putMatch(db, { placeId: pid, customerId: null, score: 0, status: 'rejected' })

    await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(listMatches(db).find((m) => m.placeId === pid)!.status).toBe('rejected')
  })

  it('records a failed or partial run when the API errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    const r = await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
      retryDelayMs: 0,
    })
    expect(['failed', 'partial']).toContain(r.status)
    expect(latestRun(db)!.finishedAt).not.toBeNull()
  })

  it('releases the run lock even when the API errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
      retryDelayMs: 0,
    })
    // A crashed run must not wedge the system into permanent 409s.
    stubPlaces(['Kaca B'])
    const second = await runScrape(db, {
      dryRun: false, provinceCodes: [JKT], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(second.status).toBe('ok')
  })

  it('scores the places a sweep found, and a scoring failure does not fail the sweep', async () => {
    stubPlaces(['KACA JAYA'])
    let asked = 0
    const scoreClient = {
      async create() {
        asked++
        throw new Error('scoring is down')
      },
    }

    const result = await runScrape(db, {
      dryRun: false,
      provinceCodes: [JKT],
      apiKey: 'k',
      retryDelayMs: 0,
      scoreClient,
    })

    expect(asked).toBeGreaterThan(0)
    expect(result.status).toBe('ok')
  })

  it('logs what the scoring tail did, so a sweep that spent money leaves a trace', async () => {
    stubPlaces(['KACA JAYA'])
    const scoreClient = { async create() { throw new Error('scoring is down') } }
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await runScrape(db, {
        dryRun: false, provinceCodes: [JKT], apiKey: 'k', retryDelayMs: 0, scoreClient,
      })
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/^\[score\] sweep tail: 0 scored, 1 failed, 1 remaining$/),
      )
    } finally {
      err.mockRestore()
      log.mockRestore()
    }
  })
})
