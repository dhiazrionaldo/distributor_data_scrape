import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDb, migrate, listCustomers, listMatches, upsertPlaces, putMatch } from '@/lib/zonasi/db/repository'
import { putCustomerEdit } from '@/lib/zonasi/db/overlay'
import { applyVisits, type VisitDecision } from './applyVisits'

let db: ReturnType<typeof openDb>
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
  upsertPlaces(db, [{ placeId: 'p', name: 'Shop', nameNorm: 'SHOP', address: null,
    city: null, provinceCode: 'dki-jakarta', lat: -6.2, lng: 106.8, phone: null,
    website: null, rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' }])
})
afterEach(() => db.close())
const visit = (code: string, metres = 10): VisitDecision => ({
  row: { extId: 1, noToko: code, namaOutlet: 'Shop', namaPemilik: null,
    alamat: 'Street', noTlp: null, jenisUsaha: null, lat: '-6.2', lng: '106.8', kotaName: 'Jakarta' },
  verdict: { kind: 'clean', lat: -6.2, lng: 106.8, provinceCode: 'dki-jakarta',
    kabCode: null, kecCode: null, located: 'exact' },
  link: { placeId: 'p', metres, status: 'auto', score: 0.4 },
})
describe('local visit import', () => {
  it('chooses the nearest visit and reruns without duplicate customers', () => {
    const decisions = [visit('MT002', 30), visit('MT001', 5)]
    applyVisits(db, decisions)
    applyVisits(db, [...decisions].reverse())
    expect(listCustomers(db)).toHaveLength(2)
    expect(listMatches(db)).toHaveLength(1)
    expect(listMatches(db)[0].customerId).toBe(listCustomers(db).find(c => c.code === 'MT001')!.id)
  })
  it('preserves human decisions', () => {
    putMatch(db, { placeId: 'p', customerId: null, status: 'rejected', score: 0 })
    applyVisits(db, [visit('MT001')])
    expect(listMatches(db)[0].status).toBe('rejected')
  })
  it('does not resurrect deleted visits', () => {
    putCustomerEdit(db, 'MT001', {}, { deleted: true })
    expect(applyVisits(db, [visit('MT001')]).imported).toBe(0)
    expect(listCustomers(db)).toHaveLength(0)
    expect(listMatches(db)).toHaveLength(0)
  })
  it('stores bad GPS as unplaced and removes the previous machine link', () => {
    applyVisits(db, [visit('MT001')])
    const d = visit('MT001')
    d.verdict = { kind: 'address-only', provinceCode: 'dki-jakarta', issue: 'bentrok-kota', geoRegency: null }
    applyVisits(db, [d])
    expect(listCustomers(db)[0].lat).toBeNull()
    expect(listMatches(db)).toHaveLength(0)
  })
  it('rolls back the whole batch if a link fails', () => {
    const d = visit('MT001')
    d.link!.placeId = 'missing'
    expect(() => applyVisits(db, [d])).toThrow()
    expect(listCustomers(db)).toHaveLength(0)
  })
})
