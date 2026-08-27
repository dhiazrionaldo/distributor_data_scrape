import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, syncAreas, upsertCustomers, upsertPlaces,
  listPlaces, listCustomers, setCustomerGeocode,
} from '@/lib/zonasi/db/repository'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'
import { relocateAll } from './relocate'

const JKT = 'dki-jakarta'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: null, addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
    ...over,
  }
}

function place(id: string, lng: number, lat: number, provinceCode = JKT) {
  return {
    placeId: id, name: `PLACE ${id}`, nameNorm: `PLACE ${id}`,
    address: null, city: null, provinceCode, lat, lng,
    phone: null, website: null, rating: null, ratingCount: null,
    rawTypes: [], kind: 'unknown' as const,
  }
}

let db: DatabaseSync

beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
  syncAreas(db)
})

describe('relocateAll', () => {
  it('re-files a place under the province it actually sits in', () => {
    // Searched as DKI Jakarta, but the coordinate is Bekasi (Jawa Barat).
    upsertPlaces(db, [place('p1', 106.9756, -6.2383)])

    const report = relocateAll(db)

    expect(report.places).toBe(1)
    expect(report.provinceChanged).toBe(1)
    const p = listPlaces(db)[0]
    expect(p.provinceCode).toBe('jawa-barat')
    expect(p.located).toBe('exact')
    expect(p.kabCode).not.toBeNull()
    expect(p.kecCode).not.toBeNull()
  })

  it('skips customers with no coordinates', () => {
    upsertCustomers(db, [customer('C1')])
    const report = relocateAll(db)
    expect(report.customers).toBe(0)
    expect(listCustomers(db)[0].located).toBe('none')
  })

  it('locates a geocoded customer', () => {
    upsertCustomers(db, [customer('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1754, lng: 106.8272, status: 'exact' })
    const report = relocateAll(db)
    expect(report.customers).toBe(1)
    expect(listCustomers(db)[0].kecCode).not.toBeNull()
  })

  it('is idempotent', () => {
    upsertPlaces(db, [place('p1', 106.8272, -6.1754)])
    relocateAll(db)
    const second = relocateAll(db)
    expect(second.provinceChanged).toBe(0)
    expect(second.exact).toBe(1)
  })

  it('counts a point in open sea as none and leaves it unassigned', () => {
    upsertPlaces(db, [place('p1', 100.0, -20.0)])
    const report = relocateAll(db)
    expect(report.none).toBe(1)
    expect(listPlaces(db)[0].kabCode).toBeNull()
  })
})
