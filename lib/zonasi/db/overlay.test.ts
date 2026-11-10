import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb, migrate, upsertCustomers, listCustomers, upsertPlaces, listPlaces } from './repository'
import { putCustomerEdit, readCustomerEdits, applyCustomerPatch, putPlaceEdit, clearPlaceEdit } from './overlay'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'

const JKT = 'dki-jakarta'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: 'JL TEST 1', addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: '021-111',
    ...over,
  }
}

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

describe('applyCustomerPatch', () => {
  it('overrides only the patched fields', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    const merged = applyCustomerPatch(base, { city: 'BEKASI' })
    expect(merged.city).toBe('BEKASI')
    expect(merged.name).toBe('COMPANY C1')
    expect(merged.addr1).toBe('JL TEST 1')
  })

  it('treats an explicit null as a deliberate clearing', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    expect(base.phone).toBe('021-111')
    expect(applyCustomerPatch(base, { phone: null }).phone).toBeNull()
  })

  it('recomputes nameNorm when the name is patched', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    const merged = applyCustomerPatch(base, { name: 'PT Keramik Baru' })
    expect(merged.name).toBe('PT Keramik Baru')
    expect(merged.nameNorm).toBe('KERAMIK BARU')
  })

  // Same reason nameNorm is recomputed above: geocodeStatus is derived from
  // the coordinates, so a patch that moves the point and leaves the status
  // behind produces a row that contradicts itself. The map reads
  // `geocodeStatus !== 'exact'` to draw a marker as a guess, and the customers
  // summary card reads 'failed' as "no coordinates at all" — so a hand-fixed
  // or scrape-fixed coordinate stayed invisible to both.
  it('derives geocodeStatus from patched coordinates', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    expect(base.geocodeStatus).toBe('failed')
    const merged = applyCustomerPatch(base, { lat: -6.2088, lng: 106.8456 })
    expect(merged.geocodeStatus).toBe('exact')
  })

  it('calls a patch that clears the coordinates failed again', () => {
    upsertCustomers(db, [customer('C1')])
    const base = applyCustomerPatch(listCustomers(db)[0], { lat: -6.2, lng: 106.8 })
    expect(applyCustomerPatch(base, { lat: null, lng: null }).geocodeStatus).toBe('failed')
  })

  // Only a patch that touches the point may restate it. A patch about the
  // phone must not promote a city-centroid guess to 'exact'.
  it('leaves geocodeStatus alone when the patch says nothing about the point', () => {
    upsertCustomers(db, [customer('C1')])
    const base = { ...listCustomers(db)[0], lat: -6.1, lng: 106.8, geocodeStatus: 'city_centroid' as const }
    expect(applyCustomerPatch(base, { phone: '021-999' }).geocodeStatus).toBe('city_centroid')
  })

  it('ignores keys that are not patchable', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    const merged = applyCustomerPatch(base, { code: 'HACKED', located: 'exact' })
    expect(merged.code).toBe('C1')
    expect(merged.located).toBe('none')
  })
})

describe('listCustomers with an overlay', () => {
  it('returns the merged value', () => {
    upsertCustomers(db, [customer('C1')])
    putCustomerEdit(db, 'C1', { city: 'BEKASI' })
    expect(listCustomers(db)[0].city).toBe('BEKASI')
  })

  it('hides a tombstoned customer', () => {
    upsertCustomers(db, [customer('C1'), customer('C2')])
    putCustomerEdit(db, 'C1', {}, { deleted: true })
    expect(listCustomers(db).map((c) => c.code)).toEqual(['C2'])
  })

  it('survives a re-ingest that overwrites the base row', () => {
    // The load-bearing test: this is the entire promise of the overlay.
    upsertCustomers(db, [customer('C1')])
    putCustomerEdit(db, 'C1', { city: 'BEKASI' })
    upsertCustomers(db, [customer('C1', { city: 'JAKARTA PUSAT' })])
    expect(listCustomers(db)[0].city).toBe('BEKASI')
  })

  it('reports which rows carry an edit', () => {
    upsertCustomers(db, [customer('C1'), customer('C2')])
    putCustomerEdit(db, 'C1', { city: 'BEKASI' })
    const edits = readCustomerEdits(db)
    expect(edits.has('C1')).toBe(true)
    expect(edits.has('C2')).toBe(false)
    expect(edits.get('C1')!.patch).toEqual({ city: 'BEKASI' })
  })
})

function place(placeId: string, over: Record<string, unknown> = {}) {
  return {
    placeId, name: `TOKO ${placeId}`, nameNorm: `TOKO ${placeId}`,
    address: 'JL SCRAPE 1', city: 'JAKARTA', provinceCode: JKT,
    lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: 4.5, ratingCount: 10, rawTypes: ['store'], kind: 'retail' as const,
    ...over,
  }
}

describe('listPlaces with an overlay', () => {
  it('returns the merged value', () => {
    upsertPlaces(db, [place('P1')])
    putPlaceEdit(db, 'P1', { kind: 'distributor' })
    expect(listPlaces(db)[0].kind).toBe('distributor')
  })

  it('hides a tombstoned place', () => {
    upsertPlaces(db, [place('P1'), place('P2')])
    putPlaceEdit(db, 'P1', {}, { deleted: true })
    expect(listPlaces(db).map((p) => p.placeId)).toEqual(['P2'])
  })

  it('survives a re-scrape that overwrites the base row', () => {
    upsertPlaces(db, [place('P1')])
    putPlaceEdit(db, 'P1', { name: 'TOKO KERAMIK BENAR' })
    upsertPlaces(db, [place('P1', { name: 'TOKO SALAH' })])
    const p = listPlaces(db)[0]
    expect(p.name).toBe('TOKO KERAMIK BENAR')
    expect(p.nameNorm).toBe('TOKO KERAMIK BENAR')
  })

  it('clears a place edit so the scraped value shows through again', () => {
    upsertPlaces(db, [place('P1')])
    putPlaceEdit(db, 'P1', { kind: 'distributor' })
    expect(listPlaces(db)[0].kind).toBe('distributor')
    // Now clear the edit
    clearPlaceEdit(db, 'P1')
    expect(listPlaces(db)[0].kind).toBe('retail')
  })
})
