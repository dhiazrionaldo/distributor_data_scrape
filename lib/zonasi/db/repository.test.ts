import { describe, it, expect, beforeEach } from 'vitest'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, listCustomers, setCustomerGeocode,
  upsertPlaces, listPlaces, putMatch, listMatches, getMatch,
  startRun, finishRun, latestRun, resolveDbPath,
  markProvinceScraped, staleProvinces, ScrapeInProgressError,
  syncAreas, listAreas, setCustomerLocation, setPlaceLocation,
  listPlaceScores, putPlaceScores,
  latestVisitRulings, listVisitRulingHistory, putVisitRulings, type PlaceInput,
} from './repository'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'
const JATIM = 'jawa-timur'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: 'JL TEST 1', addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
    ...over,
  }
}

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

describe('customers', () => {
  it('inserts and reads back', () => {
    expect(upsertCustomers(db, [customer('C1'), customer('C2')])).toBe(2)
    expect(listCustomers(db)).toHaveLength(2)
  })

  it('is idempotent on code', () => {
    upsertCustomers(db, [customer('C1')])
    upsertCustomers(db, [customer('C1', { name: 'RENAMED' })])
    const all = listCustomers(db)
    expect(all).toHaveLength(1)
    expect(all[0].name).toBe('RENAMED')
  })

  it('defaults geocodeStatus to failed until geocoded', () => {
    upsertCustomers(db, [customer('C1')])
    expect(listCustomers(db)[0].geocodeStatus).toBe('failed')
    expect(listCustomers(db)[0].lat).toBeNull()
  })

  it('stores a geocode result', () => {
    upsertCustomers(db, [customer('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.2, lng: 106.8, status: 'exact' })
    const c = listCustomers(db)[0]
    expect(c.lat).toBeCloseTo(-6.2)
    expect(c.geocodeStatus).toBe('exact')
  })
})

describe('places', () => {
  const place = (id: string) => ({
    placeId: id, name: `PLACE ${id}`, nameNorm: `PLACE ${id}`,
    address: 'JL X', city: 'JAKARTA', provinceCode: JKT,
    lat: -6.1, lng: 106.7, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: ['store'], kind: 'unknown' as const,
  })

  it('inserts and dedupes on placeId', () => {
    expect(upsertPlaces(db, [place('p1'), place('p2')])).toBe(2)
    upsertPlaces(db, [place('p1')])
    expect(listPlaces(db)).toHaveLength(2)
  })

  it('round-trips rawTypes as an array', () => {
    upsertPlaces(db, [place('p1')])
    expect(listPlaces(db)[0].rawTypes).toEqual(['store'])
  })

  it('preserves firstSeenAt but advances lastSeenAt on re-upsert', () => {
    upsertPlaces(db, [place('p1')])
    const first = listPlaces(db)[0]
    upsertPlaces(db, [place('p1')])
    const again = listPlaces(db)[0]
    expect(again.firstSeenAt).toBe(first.firstSeenAt)
    expect(again.lastSeenAt >= first.lastSeenAt).toBe(true)
  })
})

describe('matches survive re-scrapes', () => {
  it('keeps a confirmed decision when the place is upserted again', () => {
    upsertCustomers(db, [customer('C1')])
    const cid = listCustomers(db)[0].id
    upsertPlaces(db, [{
      placeId: 'p1', name: 'X', nameNorm: 'X', address: null, city: null,
      provinceCode: JKT, lat: 0, lng: 0, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }])
    putMatch(db, { placeId: 'p1', customerId: cid, score: 0.95, status: 'confirmed' })

    upsertPlaces(db, [{
      placeId: 'p1', name: 'X UPDATED', nameNorm: 'X UPDATED', address: null,
      city: null, provinceCode: JKT, lat: 0, lng: 0, phone: null,
      website: null, rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }])

    const matches = listMatches(db)
    expect(matches).toHaveLength(1)
    expect(matches[0].status).toBe('confirmed')
    expect(matches[0].customerId).toBe(cid)
  })
})

describe('match reasons', () => {
  function place(placeId: string): PlaceInput {
    return {
      placeId, name: 'X', nameNorm: 'X', address: null, city: null,
      provinceCode: JKT, lat: 0, lng: 0, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }
  }

  it('stores and reads back the reason a human gave', () => {
    upsertPlaces(db, [place('p1')])
    putMatch(db, {
      placeId: 'p1', customerId: null, score: 1, status: 'rejected',
      reason: 'Sudah tutup sejak 2025',
    })
    expect(listMatches(db)[0].reason).toBe('Sudah tutup sejak 2025')
  })

  it('reads a machine link, which has no reason, as null', () => {
    upsertPlaces(db, [place('p1')])
    putMatch(db, { placeId: 'p1', customerId: null, score: 0.8, status: 'auto' })
    expect(listMatches(db)[0].reason).toBeNull()
  })

  // The reason belongs to the decision, not to the place: re-deciding must not
  // leave the previous decision's sentence sitting under the new status.
  it('replaces the reason when the decision is made again', () => {
    upsertPlaces(db, [place('p1')])
    putMatch(db, {
      placeId: 'p1', customerId: null, score: 1, status: 'rejected', reason: 'Duplikat',
    })
    upsertCustomers(db, [customer('C1')])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 1,
      status: 'confirmed', reason: 'Cocok dengan data ERP',
    })
    expect(listMatches(db)[0].reason).toBe('Cocok dengan data ERP')
  })

  it('clears the reason when the new decision gives none', () => {
    upsertPlaces(db, [place('p1')])
    putMatch(db, {
      placeId: 'p1', customerId: null, score: 1, status: 'rejected', reason: 'Duplikat',
    })
    putMatch(db, { placeId: 'p1', customerId: null, score: 0.8, status: 'auto' })
    expect(listMatches(db)[0].reason).toBeNull()
  })

  // A rejection used to blank customer_id, which threw away which customer the
  // operator had just said this place is not. markerStateOf answers 'rejected'
  // before it looks at the customer, so keeping the id changes no status.
  it('keeps the customer a rejection was decided against', () => {
    upsertCustomers(db, [customer('C1')])
    upsertPlaces(db, [place('p1')])
    const cid = listCustomers(db)[0].id
    putMatch(db, {
      placeId: 'p1', customerId: cid, score: 1, status: 'rejected',
      reason: 'Nama mirip tapi beda usaha',
    })
    const [m] = listMatches(db)
    expect(m.status).toBe('rejected')
    expect(m.customerId).toBe(cid)
  })

  it('reads one match by place, and nothing for a place with none', () => {
    upsertCustomers(db, [customer('C1')])
    upsertPlaces(db, [place('p1'), place('p2')])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 1,
      status: 'confirmed', reason: 'Cocok dengan data ERP',
    })
    expect(getMatch(db, 'p1')?.reason).toBe('Cocok dengan data ERP')
    expect(getMatch(db, 'p2')).toBeUndefined()
  })

  // The column is added to databases that already exist, so the migration has
  // to cope with a `matches` table that predates it. schema.sql's CREATE TABLE
  // IF NOT EXISTS leaves the old table alone, which is exactly the case.
  it('adds the column to a matches table created before it existed', () => {
    const old = openDb(':memory:')
    old.exec(`CREATE TABLE matches (
      place_id TEXT PRIMARY KEY, customer_id INTEGER, score REAL NOT NULL,
      status TEXT NOT NULL, decided_at TEXT
    )`)
    old.prepare(
      "INSERT INTO matches VALUES ('p1', 7, 1, 'confirmed', '2026-10-08T01:02:07.311Z')",
    ).run()

    migrate(old)

    const [m] = listMatches(old)
    expect(m.reason).toBeNull()
    expect(m.status).toBe('confirmed')
    expect(m.decidedAt).toBe('2026-10-08T01:02:07.311Z')
  })
})

describe('scrape runs', () => {
  it('refuses a second concurrent run', () => {
    startRun(db)
    expect(() => startRun(db)).toThrow(ScrapeInProgressError)
  })

  it('allows a new run once the previous finished', () => {
    const id = startRun(db)
    finishRun(db, id, { status: 'ok', requestsUsed: 10, placesFound: 5 })
    expect(() => startRun(db)).not.toThrow()
  })

  it('reports the latest run', () => {
    const id = startRun(db)
    finishRun(db, id, { status: 'ok', requestsUsed: 3, placesFound: 1 })
    expect(latestRun(db)!.requestsUsed).toBe(3)
  })
})

describe('province staleness', () => {
  it('treats a never-scraped province as stale', () => {
    expect(staleProvinces(db, 7)).toContain(JKT)
  })

  it('excludes a freshly scraped province', () => {
    markProvinceScraped(db, JKT, new Date().toISOString())
    expect(staleProvinces(db, 7)).not.toContain(JKT)
  })

  it('includes a province scraped longer ago than the window', () => {
    const old = new Date(Date.now() - 30 * 864e5).toISOString()
    markProvinceScraped(db, JKT, old)
    expect(staleProvinces(db, 7)).toContain(JKT)
  })

  it('returns every province when nothing has been scraped', () => {
    expect(staleProvinces(db, 7)).toHaveLength(38)
    expect(staleProvinces(db, 7)).toEqual(
      expect.arrayContaining([JKT, JABAR, JATIM]),
    )
  })
})

describe('areas', () => {
  it('syncs the full area vocabulary', () => {
    expect(syncAreas(db)).toBe(7819)
    expect(listAreas(db)).toHaveLength(7819)
  })

  it('is idempotent', () => {
    syncAreas(db)
    syncAreas(db)
    expect(listAreas(db)).toHaveLength(7819)
  })

  it('round-trips the bbox', () => {
    syncAreas(db)
    const jabar = listAreas(db).find((a) => a.code === JABAR)!
    expect(jabar.bbox).toHaveLength(4)
    expect(jabar.bbox[0]).toBeLessThan(jabar.bbox[2])
    expect(jabar.bbox[1]).toBeLessThan(jabar.bbox[3])
  })
})

describe('marker location', () => {
  const bekasi = {
    provinceCode: JABAR, kabCode: '32.16', kecCode: '32.16.05',
    located: 'exact' as const,
  }

  const placeAt = (id: string) => ({
    placeId: id, name: 'X', nameNorm: 'X', address: null, city: null,
    provinceCode: JKT, lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
  })

  it('defaults a customer to none', () => {
    upsertCustomers(db, [customer('C1')])
    expect(listCustomers(db)[0].located).toBe('none')
    expect(listCustomers(db)[0].kabCode).toBeNull()
  })

  it('stores a customer location', () => {
    upsertCustomers(db, [customer('C1')])
    setCustomerLocation(db, 'C1', bekasi)
    const c = listCustomers(db)[0]
    expect(c.provinceCode).toBe(JABAR)
    expect(c.kabCode).toBe('32.16')
    expect(c.kecCode).toBe('32.16.05')
    expect(c.located).toBe('exact')
  })

  it('stores a place location and survives re-upsert', () => {
    upsertPlaces(db, [placeAt('p1')])
    setPlaceLocation(db, 'p1', bekasi)
    upsertPlaces(db, [placeAt('p1')])
    // Re-scraping must not wipe a computed location.
    expect(listPlaces(db)[0].kabCode).toBe('32.16')
    expect(listPlaces(db)[0].located).toBe('exact')
  })

  it('keeps the existing province when the point is outside every polygon', () => {
    upsertPlaces(db, [placeAt('p1')])
    setPlaceLocation(db, 'p1', {
      provinceCode: null, kabCode: null, kecCode: null, located: 'none',
    })
    const p = listPlaces(db)[0]
    expect(p.provinceCode).toBe(JKT)
    expect(p.located).toBe('none')
  })
})

describe('place scores', () => {
  const row = {
    placeId: 'p1',
    businessType: 'processor' as const,
    typeConfidence: 82,
    visitScore: 71,
    reason: 'Nama menyebut tempered.',
    model: 'claude-opus-5-5',
    promptVersion: 1,
    inputHash: 'abc',
    scoredAt: '2026-10-22T00:00:00.000Z',
  }

  function place(placeId: string): PlaceInput {
    return {
      placeId, name: 'KACA TEMPERED JAYA', nameNorm: 'KACA TEMPERED JAYA',
      address: 'JL TEST', city: 'BANDUNG', provinceCode: JABAR,
      lat: -6.9, lng: 107.6, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }
  }

  it('round-trips a score', () => {
    upsertPlaces(db, [place('p1')])
    expect(putPlaceScores(db, [row])).toBe(1)
    expect(listPlaceScores(db).get('p1')).toEqual(row)
  })

  it('replaces the score for a place that is scored again', () => {
    upsertPlaces(db, [place('p1')])
    putPlaceScores(db, [row])
    putPlaceScores(db, [{ ...row, visitScore: 10, inputHash: 'def' }])
    const stored = listPlaceScores(db).get('p1')
    expect(stored?.visitScore).toBe(10)
    expect(stored?.inputHash).toBe('def')
    expect(listPlaceScores(db).size).toBe(1)
  })

  it('returns an empty map when nothing is scored', () => {
    expect(listPlaceScores(db).size).toBe(0)
  })
})

describe('visit_rulings', () => {
  const PLACE = 'vr1'
  // Local helper: the file's other `place` helpers live inside other describe
  // blocks and are not in scope here. Same literal shape as seed() below.
  const place = (placeId: string) => ({
    placeId, name: 'TOKO KACA', nameNorm: 'TOKO KACA',
    address: null, city: 'JAKARTA', provinceCode: JKT,
    lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
  } as PlaceInput)
  // The table has a foreign key to places and openDb turns foreign_keys ON,
  // so a ruling needs a place to point at.
  const seed = () => upsertPlaces(db, [{
    placeId: PLACE, name: 'TOKO KACA', nameNorm: 'TOKO KACA',
    address: null, city: 'JAKARTA', provinceCode: JKT,
    lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
  } as PlaceInput])

  it('exists on a database built before the table did', () => {
    const old = openDb(':memory:')
    old.exec(`CREATE TABLE places (
      id INTEGER PRIMARY KEY AUTOINCREMENT, place_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL, name_norm TEXT NOT NULL, address TEXT, city TEXT,
      province_code TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
      phone TEXT, website TEXT, rating REAL, rating_count INTEGER,
      raw_types TEXT NOT NULL DEFAULT '[]', kind TEXT NOT NULL DEFAULT 'unknown',
      first_seen_at TEXT NOT NULL DEFAULT '', last_seen_at TEXT NOT NULL DEFAULT ''
    )`)
    migrate(old)
    expect(latestVisitRulings(old).size).toBe(0)
  })

  it('keeps the later ruling in force and the earlier one in history', () => {
    seed()
    putVisitRulings(db, [{
      placeId: PLACE, verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T01:00:00.000Z',
    }])
    putVisitRulings(db, [{
      placeId: PLACE, verdict: 'layak', reason: 'buka lagi, ganti nama',
      decidedAt: '2026-11-03T01:00:00.000Z',
    }])

    const inForce = latestVisitRulings(db).get(PLACE)!
    expect(inForce.verdict).toBe('layak')
    expect(inForce.reason).toBe('buka lagi, ganti nama')

    const history = listVisitRulingHistory(db, PLACE)
    expect(history.map((h) => h.verdict)).toEqual(['layak', 'tidak_layak'])
    expect(history[1].reason).toBe('sudah tutup')
  })

  it('writes a whole batch under one decidedAt', () => {
    upsertPlaces(db, [
      { ...place('b1') }, { ...place('b2') }, { ...place('b3') },
    ] as PlaceInput[])
    const n = putVisitRulings(db, ['b1', 'b2', 'b3'].map((placeId) => ({
      placeId, verdict: 'tidak_layak' as const, reason: 'bukan usaha kaca',
      decidedAt: '2026-11-02T02:00:00.000Z',
    })))
    expect(n).toBe(3)
    const inForce = latestVisitRulings(db)
    expect(inForce.size).toBe(3)
    expect([...inForce.values()].map((x) => x.decidedAt))
      .toEqual(Array(3).fill('2026-11-02T02:00:00.000Z'))
  })

  // latestVisitRulings resolves by MAX(id), not by timestamp: two rulings
  // with an identical decidedAt must still have a defined winner.
  it('keeps the later-inserted ruling when two share one decidedAt', () => {
    seed()
    const decidedAt = '2026-11-02T05:00:00.000Z'
    putVisitRulings(db, [{ placeId: PLACE, verdict: 'tidak_layak', reason: 'pertama', decidedAt }])
    putVisitRulings(db, [{ placeId: PLACE, verdict: 'layak', reason: 'kedua', decidedAt }])
    const inForce = latestVisitRulings(db).get(PLACE)!
    expect(inForce.verdict).toBe('layak')
    expect(inForce.reason).toBe('kedua')
  })

  // The whole point of one transaction: a half-applied bulk decision would
  // hide some of the selection and leave the rest, with nothing on screen to
  // say which.
  it('writes nothing when one row of a batch is invalid', () => {
    seed()
    expect(() => putVisitRulings(db, [
      { placeId: PLACE, verdict: 'layak', reason: 'ok', decidedAt: '2026-11-02T03:00:00.000Z' },
      { placeId: 'does-not-exist', verdict: 'layak', reason: 'ok', decidedAt: '2026-11-02T03:00:00.000Z' },
    ])).toThrow()
    expect(latestVisitRulings(db).size).toBe(0)
  })

  it('refuses a verdict outside the two', () => {
    seed()
    expect(() => putVisitRulings(db, [{
      placeId: PLACE,
      // The DB is the last line of defence; the action guards with
      // isVisitVerdict before it ever gets here.
      verdict: 'mungkin' as unknown as 'layak',
      reason: 'ragu', decidedAt: '2026-11-02T04:00:00.000Z',
    }])).toThrow()
    expect(latestVisitRulings(db).size).toBe(0)
  })
})

// A review screen that has never been rendered is the reason this exists:
// without an override the only database the app can open is the live one.
// Takes the environment as an argument so these never touch `process.env`.
// An earlier version stubbed the variable and reset the module registry, and
// that made the suite flaky: `process.env` and the registry are shared between
// test files in a worker, and /api/analis and /api/score/top-up both delete
// their API key to assert a 503. Measured at the time: 3 failures without this
// block, 3 to 5 with it. A pure function needs none of that.
describe('resolveDbPath', () => {
  const CWD = path.resolve('/srv/zonasi')

  it('falls back to data/zonasi.db under the working directory', () => {
    expect(resolveDbPath({}, CWD)).toBe(path.join(CWD, 'data', 'zonasi.db'))
  })

  it('resolves a relative ZONASI_DB_PATH against the working directory', () => {
    expect(resolveDbPath({ ZONASI_DB_PATH: 'tmp/salinan.db' }, CWD))
      .toBe(path.join(CWD, 'tmp', 'salinan.db'))
  })

  it('keeps an absolute ZONASI_DB_PATH as it is', () => {
    const absolute = path.resolve('/data/salinan.db')
    expect(resolveDbPath({ ZONASI_DB_PATH: absolute }, CWD)).toBe(absolute)
  })

  // A variable present but empty is what `.env` gives for `ZONASI_DB_PATH=`,
  // and it means "unset", not "open the working directory as a database".
  it('ignores a blank ZONASI_DB_PATH', () => {
    expect(resolveDbPath({ ZONASI_DB_PATH: '   ' }, CWD))
      .toBe(path.join(CWD, 'data', 'zonasi.db'))
  })
})
