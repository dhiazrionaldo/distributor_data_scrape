import { describe, it, expect } from 'vitest'
import { customerDraftFromPlace, precisionPatch } from './promote'
import type { GeocodeStatus } from '@/lib/zonasi/types'

const JKT = 'dki-jakarta'

/** Only the fields the precision rules read. CustomerRow is assignable to it. */
function cust(over: Partial<{
  lat: number | null
  lng: number | null
  geocodeStatus: GeocodeStatus
  phone: string | null
  addr1: string | null
  addr2: string | null
  addr3: string | null
}> = {}) {
  return {
    lat: null, lng: null, geocodeStatus: 'failed' as GeocodeStatus,
    phone: null, addr1: null, addr2: null, addr3: null,
    ...over,
  }
}

/** Only the fields the precision rules read. PlaceRow is assignable to it. */
function place(over: Partial<{
  name: string
  address: string | null
  city: string | null
  provinceCode: string
  lat: number
  lng: number
  phone: string | null
}> = {}) {
  return {
    name: 'TOKO KACA JAYA', address: 'JL MERDEKA 10', city: 'JAKARTA',
    provinceCode: JKT, lat: -6.2088, lng: 106.8456, phone: '0215550001',
    ...over,
  }
}

describe('precisionPatch', () => {
  it('takes the scraped coordinates when the customer has none', () => {
    const patch = precisionPatch(cust(), place())
    expect(patch.lat).toBe(-6.2088)
    expect(patch.lng).toBe(106.8456)
  })

  it('takes the scraped coordinates over a city-centroid guess', () => {
    const patch = precisionPatch(
      cust({ lat: -6.1, lng: 106.8, geocodeStatus: 'city_centroid' }),
      place(),
    )
    expect(patch.lat).toBe(-6.2088)
  })

  it('takes the scraped coordinates over an approximate geocode', () => {
    const patch = precisionPatch(
      cust({ lat: -6.1, lng: 106.8, geocodeStatus: 'approximate' }),
      place(),
    )
    expect(patch.lat).toBe(-6.2088)
  })

  // The ERP row already points at the building. Google's point is no better,
  // and overwriting it would churn the overlay on every confirmation.
  it('keeps coordinates the customer already has exactly', () => {
    const patch = precisionPatch(
      cust({ lat: -6.1, lng: 106.8, geocodeStatus: 'exact' }),
      place(),
    )
    expect(patch).not.toHaveProperty('lat')
    expect(patch).not.toHaveProperty('lng')
  })

  it('fills a phone the customer does not have', () => {
    expect(precisionPatch(cust(), place()).phone).toBe('0215550001')
  })

  // The ERP number is the one somebody is accountable for; Google's is whatever
  // the shopfront listed.
  it('never overwrites a phone the customer already has', () => {
    const patch = precisionPatch(cust({ phone: '0218889999' }), place())
    expect(patch).not.toHaveProperty('phone')
  })

  it('leaves the phone alone when the place has none to offer', () => {
    const patch = precisionPatch(cust(), place({ phone: null }))
    expect(patch).not.toHaveProperty('phone')
  })

  it('fills addr1 when the customer has no address line at all', () => {
    expect(precisionPatch(cust(), place()).addr1).toBe('JL MERDEKA 10')
  })

  it('leaves the address alone when any ERP line is filled', () => {
    const patch = precisionPatch(cust({ addr3: 'JAKARTA PUSAT' }), place())
    expect(patch).not.toHaveProperty('addr1')
  })

  // So a confirmation does not stamp an ERP row as hand-edited for nothing:
  // an empty patch is the signal to skip the overlay write entirely.
  it('returns nothing for a customer whose data is already complete', () => {
    const patch = precisionPatch(
      cust({ lat: -6.1, lng: 106.8, geocodeStatus: 'exact', phone: '021', addr1: 'JL ERP 1' }),
      place(),
    )
    expect(patch).toEqual({})
  })

  it('never offers to change identity fields', () => {
    const patch = precisionPatch(cust(), place())
    expect(patch).not.toHaveProperty('name')
    expect(patch).not.toHaveProperty('city')
    expect(patch).not.toHaveProperty('provinceCode')
    expect(patch).not.toHaveProperty('postal')
  })
})

describe('customerDraftFromPlace', () => {
  it('carries the name, the address and the exact coordinates', () => {
    const d = customerDraftFromPlace(place())
    expect(d.name).toBe('TOKO KACA JAYA')
    expect(d.addr1).toBe('JL MERDEKA 10')
    expect(d.lat).toBe(-6.2088)
    expect(d.lng).toBe(106.8456)
    expect(d.phone).toBe('0215550001')
    expect(d.provinceCode).toBe(JKT)
  })

  // No code yet: the M- code is minted by createCustomer on the server, and a
  // draft that carried one would send saveCustomer down its update branch.
  it('is a new, hand-made row with no code', () => {
    const d = customerDraftFromPlace(place())
    expect(d.code).toBe('')
    expect(d.manual).toBe(true)
  })

  // customers.city is NOT NULL and places.city is not. Blank rather than
  // guessed, so the required field is visibly unfilled instead of wrong.
  it('leaves the city blank when the place has none', () => {
    expect(customerDraftFromPlace(place({ city: null })).city).toBe('')
  })

  it('does not invent a title or a postal code', () => {
    const d = customerDraftFromPlace(place())
    expect(d.title).toBeNull()
    expect(d.postal).toBeNull()
    expect(d.addr2).toBeNull()
    expect(d.addr3).toBeNull()
  })
})
