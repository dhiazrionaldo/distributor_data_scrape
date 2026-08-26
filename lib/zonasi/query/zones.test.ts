import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, upsertPlaces, putMatch,
  setCustomerGeocode, listCustomers,
} from '@/lib/zonasi/db/repository'
import { buildZonesPayload, binFor } from './zones'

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

describe('binFor', () => {
  it('maps counts to the six fixed bins', () => {
    expect(binFor(0)).toBe(0)
    expect(binFor(1)).toBe(1)
    expect(binFor(2)).toBe(1)
    expect(binFor(3)).toBe(2)
    expect(binFor(7)).toBe(2)
    expect(binFor(8)).toBe(3)
    expect(binFor(19)).toBe(3)
    expect(binFor(20)).toBe(4)
    expect(binFor(49)).toBe(4)
    expect(binFor(50)).toBe(5)
    expect(binFor(999)).toBe(5)
  })
})

describe('buildZonesPayload', () => {
  it('includes every province, even those with no data', () => {
    const p = buildZonesPayload(db)
    expect(p.provinces).toHaveLength(38)
    expect(p.provinces.every((x) => x.customers === 0)).toBe(true)
  })

  it('marks an unmatched place as a prospect', () => {
    upsertPlaces(db, [place('p1')])
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].kind).toBe('prospect')
  })

  it('marks a matched place as a customer', () => {
    upsertCustomers(db, [cust('C1')])
    upsertPlaces(db, [place('p1')])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers[0].kind).toBe('customer')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })

  it('treats a rejected match as a prospect again', () => {
    upsertCustomers(db, [cust('C1')])
    upsertPlaces(db, [place('p1')])
    putMatch(db, { placeId: 'p1', customerId: null, score: 0, status: 'rejected' })
    expect(buildZonesPayload(db).markers[0].kind).toBe('prospect')
  })

  it('flags a review match so the marker can be drawn unconfirmed', () => {
    upsertCustomers(db, [cust('C1')])
    upsertPlaces(db, [place('p1')])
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
    upsertPlaces(db, [place('p1')])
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
    upsertPlaces(db, [place('p1', JABAR), place('p2', JABAR), place('p3', JKT)])
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === JABAR)!.prospects).toBe(2)
    expect(p.provinces.find((x) => x.code === JKT)!.prospects).toBe(1)
  })
})
