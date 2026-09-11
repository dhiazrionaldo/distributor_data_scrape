import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb, migrate, upsertCustomers, listCustomers, upsertPlaces, listPlaces } from '@/lib/zonasi/db/repository'
import {
  createCustomer, updateManualCustomer, deleteCustomer, deletePlace, nextManualCode,
} from './records'
import { putCustomerEdit, putPlaceEdit, readCustomerEdits, readPlaceEdits } from '@/lib/zonasi/db/overlay'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'

const JKT = 'dki-jakarta'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: null, addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
    ...over,
  }
}

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

describe('nextManualCode', () => {
  it('starts at M-1 on an empty table', () => {
    expect(nextManualCode(db)).toBe('M-1')
  })

  it('ignores numeric ERP codes when counting', () => {
    upsertCustomers(db, [customer('1100003'), customer('1100008')])
    expect(nextManualCode(db)).toBe('M-1')
  })

  it('continues past the highest existing manual code', () => {
    upsertCustomers(db, [customer('M-1'), customer('M-7')])
    expect(nextManualCode(db)).toBe('M-8')
  })
})

describe('createCustomer', () => {
  it('inserts with a manual code and normalises the name', () => {
    const code = createCustomer(db, {
      title: 'PT', name: 'PT Keramik Baru', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: -6.24, lng: 107.0,
    })
    expect(code).toBe('M-1')
    const c = listCustomers(db).find((x) => x.code === 'M-1')!
    expect(c.name).toBe('PT Keramik Baru')
    expect(c.nameNorm).toBe('KERAMIK BARU')
    expect(c.lat).toBe(-6.24)
  })

  it('survives an ingest, because ingest never deletes', () => {
    createCustomer(db, {
      title: null, name: 'MANUAL SATU', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })
    upsertCustomers(db, [customer('1100003')])
    expect(listCustomers(db).map((c) => c.code).sort()).toEqual(['1100003', 'M-1'])
  })
})

describe('updateManualCustomer', () => {
  it('edits the base row in place and recomputes nameNorm', () => {
    const code = createCustomer(db, {
      title: null, name: 'MANUAL SATU', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })
    updateManualCustomer(db, code, {
      title: 'CV', name: 'CV Manual Dua', addr1: 'JL BARU 2', addr2: null, addr3: null,
      city: 'DEPOK', provinceCode: 'jawa-barat', postal: '16400', phone: '021-999',
      lat: -6.4, lng: 106.8,
    })
    const c = listCustomers(db).find((x) => x.code === code)!
    expect(c.name).toBe('CV Manual Dua')
    expect(c.nameNorm).toBe('MANUAL DUA')
    expect(c.city).toBe('DEPOK')
    expect(c.lat).toBe(-6.4)
  })

  it('sets geocode_status to exact when coordinates are provided', () => {
    const code = createCustomer(db, {
      title: null, name: 'MANUAL TEST', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })
    const before = listCustomers(db).find((x) => x.code === code)!
    expect(before.geocodeStatus).toBe('failed')
    expect(before.lat).toBeNull()

    updateManualCustomer(db, code, {
      title: null, name: 'MANUAL TEST', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: -6.3, lng: 106.9,
    })

    const after = listCustomers(db).find((x) => x.code === code)!
    expect(after.geocodeStatus).toBe('exact')
    expect(after.lat).toBe(-6.3)
    expect(after.lng).toBe(106.9)
  })

  it('sets geocode_status back to failed when coordinates are cleared', () => {
    const code = createCustomer(db, {
      title: null, name: 'MANUAL TEST', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: -6.3, lng: 106.9,
    })
    const withCoords = listCustomers(db).find((x) => x.code === code)!
    expect(withCoords.geocodeStatus).toBe('exact')

    updateManualCustomer(db, code, {
      title: null, name: 'MANUAL TEST', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })

    const cleared = listCustomers(db).find((x) => x.code === code)!
    expect(cleared.geocodeStatus).toBe('failed')
    expect(cleared.lat).toBeNull()
  })

  it('throws when called with an ERP code', () => {
    upsertCustomers(db, [customer('1100003')])
    expect(() => {
      updateManualCustomer(db, '1100003', {
        title: null, name: 'CHANGED', addr1: null, addr2: null, addr3: null,
        city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
        lat: null, lng: null,
      })
    }).toThrow('updateManualCustomer: 1100003 is not a manual row; edit it through the overlay instead')
  })
})

describe('deleteCustomer', () => {
  it('hard-deletes a manual row', () => {
    const code = createCustomer(db, {
      title: null, name: 'MANUAL SATU', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })
    deleteCustomer(db, code)
    expect(listCustomers(db)).toHaveLength(0)
    const raw = db.prepare('SELECT COUNT(*) c FROM customers').get() as { c: number }
    expect(raw.c).toBe(0)
  })

  it('tombstones an ERP row so the next ingest cannot resurrect it', () => {
    upsertCustomers(db, [customer('1100003')])
    deleteCustomer(db, '1100003')
    expect(listCustomers(db)).toHaveLength(0)
    upsertCustomers(db, [customer('1100003')])
    expect(listCustomers(db)).toHaveLength(0)
  })

  it('preserves an existing hand-edit patch when tombstoning, instead of discarding it', () => {
    upsertCustomers(db, [customer('1100003')])
    putCustomerEdit(db, '1100003', { name: 'CORRECTED NAME' })

    deleteCustomer(db, '1100003')

    const edit = readCustomerEdits(db).get('1100003')!
    expect(edit.deleted).toBe(true)
    expect(edit.patch).toEqual({ name: 'CORRECTED NAME' })
    expect(listCustomers(db)).toHaveLength(0)
  })
})

describe('deletePlace', () => {
  it('tombstones a scraped place so the next sweep cannot resurrect it', () => {
    const p = {
      placeId: 'P1', name: 'LAUNDRY KERAMIK', nameNorm: 'LAUNDRY KERAMIK',
      address: null, city: 'JAKARTA', provinceCode: JKT,
      lat: -6.2, lng: 106.8, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
    }
    upsertPlaces(db, [p])
    deletePlace(db, 'P1')
    expect(listPlaces(db)).toHaveLength(0)
    upsertPlaces(db, [p])
    expect(listPlaces(db)).toHaveLength(0)
  })

  it('preserves an existing hand-edit patch when tombstoning, instead of discarding it', () => {
    const p = {
      placeId: 'P1', name: 'LAUNDRY KERAMIK', nameNorm: 'LAUNDRY KERAMIK',
      address: null, city: 'JAKARTA', provinceCode: JKT,
      lat: -6.2, lng: 106.8, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
    }
    upsertPlaces(db, [p])
    putPlaceEdit(db, 'P1', { kind: 'distributor' })

    deletePlace(db, 'P1')

    const edit = readPlaceEdits(db).get('P1')!
    expect(edit.deleted).toBe(true)
    expect(edit.patch).toEqual({ kind: 'distributor' })
    expect(listPlaces(db)).toHaveLength(0)
  })
})
