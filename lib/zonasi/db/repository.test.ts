import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, listCustomers, setCustomerGeocode,
  upsertPlaces, listPlaces, putMatch, listMatches,
  startRun, finishRun, latestRun,
  markProvinceScraped, staleProvinces, ScrapeInProgressError,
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
