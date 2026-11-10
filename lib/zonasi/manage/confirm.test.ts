import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, upsertPlaces, listCustomers, listPlaces, getMatch,
} from '@/lib/zonasi/db/repository'
import type { PlaceInput } from '@/lib/zonasi/db/repository'
import { readCustomerEdits } from '@/lib/zonasi/db/overlay'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'
import { markerStateOf } from '@/lib/zonasi/matchState'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'
import { confirmMatch, registerAsCustomer } from './confirm'

const JKT = 'dki-jakarta'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: null, addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
    ...over,
  }
}

function place(placeId: string, over: Partial<PlaceInput> = {}): PlaceInput {
  return {
    placeId, name: 'TOKO KACA JAYA', nameNorm: 'TOKO KACA JAYA',
    address: 'JL MERDEKA 10', city: 'JAKARTA', provinceCode: JKT,
    lat: -6.2088, lng: 106.8456, phone: '0215550001',
    website: null, rating: 4.5, ratingCount: 10, rawTypes: ['store'], kind: 'retail',
    ...over,
  }
}

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

function idOf(code: string): number {
  const c = listCustomers(db).find((x) => x.code === code)
  if (!c) throw new Error(`no customer ${code}`)
  return c.id
}

describe('confirmMatch', () => {
  it('records the decision as a confirmed match carrying its reason', () => {
    upsertCustomers(db, [customer('1100003')])
    upsertPlaces(db, [place('P1')])
    const res = confirmMatch(db, {
      placeId: 'P1', customerId: idOf('1100003'), reason: 'cocok dengan ERP',
    })
    expect(res.ok).toBe(true)

    const m = getMatch(db, 'P1')
    expect(m?.status).toBe('confirmed')
    expect(m?.score).toBe(1)
    expect(m?.reason).toBe('cocok dengan ERP')
    expect(m?.customerId).toBe(idOf('1100003'))
  })

  // The whole point of the complaint this flow answers: confirming must leave
  // something behind in Data Customer. For an ERP row that already exists,
  // what it leaves behind is the point on the map the scrape knows and the
  // geocoder never found.
  it('gives an ungeocoded ERP customer the scraped exact coordinates', () => {
    upsertCustomers(db, [customer('1100003')])
    upsertPlaces(db, [place('P1')])
    confirmMatch(db, { placeId: 'P1', customerId: idOf('1100003'), reason: null })

    const c = listCustomers(db)[0]
    expect(c.lat).toBe(-6.2088)
    expect(c.lng).toBe(106.8456)
    expect(c.geocodeStatus).toBe('exact')
    expect(c.phone).toBe('0215550001')
    expect(c.addr1).toBe('JL MERDEKA 10')
  })

  it('keeps the ERP name rather than the shopfront label', () => {
    upsertCustomers(db, [customer('1100003', { name: 'PT KACA JAYA ABADI' })])
    upsertPlaces(db, [place('P1')])
    confirmMatch(db, { placeId: 'P1', customerId: idOf('1100003'), reason: null })
    expect(listCustomers(db)[0].name).toBe('PT KACA JAYA ABADI')
  })

  // An empty precision patch must not reach the overlay: the row would be
  // flagged as hand-edited by a confirmation that changed nothing about it.
  it('writes no customer edit when the ERP row is already complete', () => {
    upsertCustomers(db, [customer('1100003', { addr1: 'JL ERP 1', phone: '0218889999' })])
    upsertPlaces(db, [place('P1')])
    // An exact geocode, so there is nothing left for the scrape to improve.
    db.prepare("UPDATE customers SET lat=?, lng=?, geocode_status='exact' WHERE code=?")
      .run(-6.1, 106.8, '1100003')

    confirmMatch(db, { placeId: 'P1', customerId: idOf('1100003'), reason: null })
    expect(readCustomerEdits(db).size).toBe(0)
    expect(listCustomers(db)[0].lat).toBe(-6.1)
  })

  // The project's rule, from updateManualCustomer: an M- row has no ERP source
  // to be overwritten by, so it is edited in place and never through the
  // overlay, which exists only to defend against machine writes.
  it('edits a manual customer in place instead of through the overlay', () => {
    upsertCustomers(db, [customer('M-1')])
    upsertPlaces(db, [place('P1')])
    confirmMatch(db, { placeId: 'P1', customerId: idOf('M-1'), reason: null })

    expect(readCustomerEdits(db).size).toBe(0)
    const c = listCustomers(db)[0]
    expect(c.lat).toBe(-6.2088)
    expect(c.geocodeStatus).toBe('exact')
  })

  it('refuses a customer that does not exist', () => {
    upsertPlaces(db, [place('P1')])
    const res = confirmMatch(db, { placeId: 'P1', customerId: 999, reason: null })
    expect(res.ok).toBe(false)
    expect(getMatch(db, 'P1')).toBeUndefined()
  })

  it('refuses a place that does not exist', () => {
    upsertCustomers(db, [customer('1100003')])
    const res = confirmMatch(db, { placeId: 'GONE', customerId: idOf('1100003'), reason: null })
    expect(res.ok).toBe(false)
  })

  // listCustomers hides a tombstoned row, and markerStateOf reads a match to a
  // customer it cannot resolve as a prospect. Confirming against one would
  // write a decision no screen can show.
  it('refuses a customer hidden by a tombstone', () => {
    upsertCustomers(db, [customer('1100003')])
    upsertPlaces(db, [place('P1')])
    const id = idOf('1100003')
    db.prepare(
      'INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,1,?)',
    ).run('1100003', '{}', new Date().toISOString())

    expect(confirmMatch(db, { placeId: 'P1', customerId: id, reason: null }).ok).toBe(false)
  })
})

describe('registerAsCustomer', () => {
  const input = {
    title: null, name: 'PT KACA JAYA', addr1: 'JL MERDEKA 10', addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: '0215550001',
    lat: -6.2088, lng: 106.8456,
  }

  it('adds one customer with a manual code', () => {
    upsertPlaces(db, [place('P1')])
    const res = registerAsCustomer(db, { placeId: 'P1', input, reason: null })
    expect(res.ok).toBe(true)

    const all = listCustomers(db)
    expect(all).toHaveLength(1)
    expect(all[0].code).toBe('M-1')
    expect(all[0].name).toBe('PT KACA JAYA')
    expect(all[0].geocodeStatus).toBe('exact')
  })

  it('links the place to the customer it just created', () => {
    upsertPlaces(db, [place('P1')])
    registerAsCustomer(db, { placeId: 'P1', input, reason: 'sudah order pertama' })

    const m = getMatch(db, 'P1')
    expect(m?.status).toBe('confirmed')
    expect(m?.reason).toBe('sudah order pertama')
    expect(m?.customerId).toBe(idOf('M-1'))
    expect(markerStateOf(m, (id) => id === idOf('M-1'))).toBe('customer-confirmed')
  })

  // Decided with the user: the prospect row stays put and only its status
  // changes. Its scraped data — the exact point, the rating, the visit
  // rulings — is what the map draws the customer from, so removing it would
  // cost all of that for nothing.
  it('leaves the prospect row in place', () => {
    upsertPlaces(db, [place('P1')])
    registerAsCustomer(db, { placeId: 'P1', input, reason: null })
    expect(listPlaces(db).map((p) => p.placeId)).toEqual(['P1'])
  })

  // The one failure this flow could introduce: the business drawn twice, once
  // from its place and once from the customer row it just became.
  it('draws the promoted business exactly once on the map', () => {
    upsertPlaces(db, [place('P1')])
    registerAsCustomer(db, { placeId: 'P1', input, reason: null })

    const { markers } = buildZonesPayload(db)
    expect(markers).toHaveLength(1)
    expect(markers[0].kind).toBe('customer')
    expect(markers[0].customerCode).toBe('M-1')
    // Drawn at the scraped point, which is why the place row is worth keeping.
    expect(markers[0].lat).toBe(-6.2088)
  })

  it('refuses a place that does not exist', () => {
    const res = registerAsCustomer(db, { placeId: 'GONE', input, reason: null })
    expect(res.ok).toBe(false)
    expect(listCustomers(db)).toHaveLength(0)
  })

  it('refuses a place that is already a customer, rather than minting a twin', () => {
    upsertPlaces(db, [place('P1')])
    registerAsCustomer(db, { placeId: 'P1', input, reason: null })
    const res = registerAsCustomer(db, { placeId: 'P1', input, reason: null })

    expect(res.ok).toBe(false)
    expect(listCustomers(db)).toHaveLength(1)
  })
})
