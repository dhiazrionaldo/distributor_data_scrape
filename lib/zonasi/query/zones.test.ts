import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, upsertPlaces, putMatch,
  setCustomerGeocode, listCustomers, setPlaceLocation, setCustomerLocation,
} from '@/lib/zonasi/db/repository'
import { childrenOf } from '@/lib/zonasi/geo/areas'
import { buildZonesPayload, summarize } from './zones'
import type { Marker } from './zones'

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

const cust = (code: string, province = JKT) => ({
  code, title: null, name: `CUST ${code}`, nameNorm: `CUST ${code}`,
  addr1: null, addr2: null, addr3: null,
  city: 'JAKARTA', provinceCode: province, postal: null, phone: null,
})

const place = (id: string, province = JKT) => ({
  placeId: id, name: `PLACE ${id}`, nameNorm: `PLACE ${id}`,
  address: null, city: 'JAKARTA', provinceCode: province,
  lat: -6.2, lng: 106.8, phone: null, website: null,
  rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
})

/**
 * Upsert a place AND record its geometric location.
 *
 * Aggregates deliberately ignore rows with located='none', so a fixture that
 * skips this step would be counted nowhere — which is the behaviour asserted
 * by the located='none' test below.
 */
function addPlaces(ids: string[], province = JKT): void {
  upsertPlaces(db, ids.map((id) => place(id, province)))
  for (const id of ids) {
    setPlaceLocation(db, id, {
      provinceCode: province, kabCode: null, kecCode: null, located: 'exact',
    })
  }
}

describe('buildZonesPayload', () => {
  it('includes every province, even those with no data', () => {
    const p = buildZonesPayload(db)
    expect(p.provinces).toHaveLength(38)
    expect(p.provinces.every((x) => x.customers === 0)).toBe(true)
  })

  it('marks an unmatched place as a prospect', () => {
    addPlaces(['p1'])
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].kind).toBe('prospect')
  })

  it('marks a matched place as a customer', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers[0].kind).toBe('customer')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  it('treats a rejected match as a prospect again', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, { placeId: 'p1', customerId: null, score: 0, status: 'rejected' })
    expect(buildZonesPayload(db).markers[0].kind).toBe('prospect')
  })

  it('flags a review match so the marker can be drawn unconfirmed', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.7, status: 'review',
    })
    const p = buildZonesPayload(db)
    expect(p.markers[0].needsReview).toBe(true)
    expect(p.reviewCount).toBe(1)
  })

  it('emits a marker for a geocoded customer with no scraped place', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    const p = buildZonesPayload(db)
    // A customer we already know about must appear even if Places never
    // returned it — otherwise the map understates our own coverage.
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].source).toBe('customer')
    expect(p.markers[0].kind).toBe('customer')
  })

  it('does not double-count a customer that also has a matched place', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].source).toBe('place')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  it('marks an approximate geocode', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'city_centroid' })
    expect(buildZonesPayload(db).markers[0].approximate).toBe(true)
  })

  it('lists customers that could not be placed', () => {
    upsertCustomers(db, [cust('C1')])
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(0)
    expect(p.unplacedCustomers).toHaveLength(1)
    expect(p.unplacedCustomers[0].code).toBe('C1')
  })

  it('counts prospects per province', () => {
    addPlaces(['p1', 'p2'], JABAR)
    addPlaces(['p3'], JKT)
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === JABAR)!.prospects).toBe(2)
    expect(p.provinces.find((x) => x.code === JKT)!.prospects).toBe(1)
  })
})

describe('summarize', () => {
  const m = (over: Partial<Marker>): Marker => ({
    id: 'x', kind: 'prospect', name: 'X', lat: 0, lng: 0,
    provinceCode: JABAR, kabCode: '32.16', kecCode: '32.16.05',
    located: 'exact', city: null, source: 'place', placeId: 'p', customerId: null,
    customerCode: null, placeKind: null, address: null, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], approximate: false,
    needsReview: false, ...over,
  })

  it('flags an area with prospects and no customers as whitespace', () => {
    const rows = summarize(
      [m({ id: 'a' }), m({ id: 'b' }), m({ id: 'c' })],
      'kecamatan', '32.16',
    )
    const target = rows.find((r) => r.code === '32.16.05')!
    expect(target.prospects).toBe(3)
    expect(target.customers).toBe(0)
    expect(target.whitespace).toBe(true)
  })

  it('does not flag an area that has a customer', () => {
    const rows = summarize(
      [m({ id: 'a' }), m({ id: 'b', kind: 'customer' })],
      'kecamatan', '32.16',
    )
    expect(rows.find((r) => r.code === '32.16.05')!.whitespace).toBe(false)
  })

  it('does not flag an empty area as whitespace', () => {
    const rows = summarize([], 'kecamatan', '32.16')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.whitespace === false)).toBe(true)
  })

  it('returns every child of the parent, including empty ones', () => {
    const rows = summarize([], 'kabupaten', JABAR)
    expect(rows).toHaveLength(childrenOf(JABAR).length)
  })

  it('bins by prospects, not customers', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      m({ id: `c${i}`, kind: 'customer' }))
    const rows = summarize(many, 'kecamatan', '32.16')
    const target = rows.find((r) => r.code === '32.16.05')!
    expect(target.customers).toBe(20)
    expect(target.bin).toBe(0)
  })

  it('excludes a located=none marker from every aggregate', () => {
    const rows = summarize(
      [m({ id: 'ghost', located: 'none', kabCode: null, kecCode: null })],
      'kabupaten', JABAR,
    )
    expect(rows.every((r) => r.prospects === 0)).toBe(true)
  })
})

describe('whitespace and unlocated markers in the payload', () => {
  it('keeps a located=none marker in markers but out of the counts', () => {
    addPlaces(['p1'], JABAR)
    upsertPlaces(db, [place('ghost', JABAR)])   // never located
    const payload = buildZonesPayload(db)

    expect(payload.markers).toHaveLength(2)
    expect(payload.markers.some((k) => k.located === 'none')).toBe(true)

    const total = payload.provinces.reduce((s, p) => s + p.customers + p.prospects, 0)
    expect(total).toBe(payload.markers.length - 1)
  })

  it('counts a province with prospects and no customers as whitespace', () => {
    addPlaces(['p1'], JABAR)
    const payload = buildZonesPayload(db)
    expect(payload.provinces.find((p) => p.code === JABAR)!.whitespace).toBe(true)
    expect(payload.whitespaceCount).toBe(1)
  })

  it('carries the kabupaten and kecamatan codes onto a customer marker', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    setCustomerLocation(db, 'C1', {
      provinceCode: JKT, kabCode: '31.71', kecCode: '31.71.08', located: 'exact',
    })
    const marker = buildZonesPayload(db).markers[0]
    expect(marker.kabCode).toBe('31.71')
    expect(marker.kecCode).toBe('31.71.08')
    expect(marker.located).toBe('exact')
  })
})

describe('marker origin, state and distance', () => {
  // Uses the helpers already at the top of this file: cust(), addPlaces(), JKT.
  beforeEach(() => {
    addPlaces(['bare', 'linked-visit'])
    upsertCustomers(db, [cust('MT250111'), cust('MT250999'), cust('1100001')])
    for (const code of ['MT250111', 'MT250999', '1100001']) {
      // place() puts every fixture place at -6.2 / 106.8, so a customer there
      // is co-located and the link distance comes out at 0.
      setCustomerGeocode(db, code, { lat: -6.2, lng: 106.8, status: 'exact' })
      setCustomerLocation(db, code, {
        provinceCode: JKT, kabCode: null, kecCode: null, located: 'exact',
      })
    }
    const id = listCustomers(db).find((c) => c.code === 'MT250111')!.id
    putMatch(db, { placeId: 'linked-visit', customerId: id, score: 0.3, status: 'auto' })
  })

  it('gives a bare scraped place origin scrape and state prospect-none', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'bare')
    expect(marker?.origin).toBe('scrape')
    expect(marker?.state).toBe('prospect-none')
    expect(marker?.matchMetres).toBeNull()
  })

  it('gives a place linked to an MT customer origin visit, not scrape', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'linked-visit')
    expect(marker?.origin).toBe('visit')
    expect(marker?.state).toBe('customer-auto')
    expect(marker?.matchMetres).toBe(0)
  })

  it('gives an ERP customer with no place its own origin', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.id === 'customer:1100001')
    expect(marker?.origin).toBe('erp')
    expect(marker?.matchMetres).toBeNull()
  })

  it('gives a standalone visit customer origin visit and a null distance', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.id === 'customer:MT250999')
    expect(marker?.origin).toBe('visit')
    expect(marker?.state).toBe('prospect-none')
    expect(marker?.matchMetres).toBeNull()
  })

  it('keeps needsReview in step with the review state', () => {
    for (const m of buildZonesPayload(db).markers) {
      expect(m.needsReview).toBe(m.state === 'customer-review')
    }
  })
})
