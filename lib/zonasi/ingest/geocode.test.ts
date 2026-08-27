import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  buildAddressQuery, geocodeOne, geocodeOneViaPlaces, geocodeCustomers,
  GeocodeConfigError,
} from './geocode'
import { openDb, migrate, upsertCustomers } from '@/lib/zonasi/db/repository'
import type { RawCustomer } from './customers'

const base: RawCustomer = {
  code: '1100242', title: 'PT', name: 'ALAMKACA PRABAWA INDONESIA',
  nameNorm: 'ALAMKACA PRABAWA INDONESIA',
  addr1: 'KAWASAN INDUSTRI NAMBO JAYA RT001 RW005',
  addr2: 'NAMBO JAYA KARAWACI', addr3: null,
  city: 'TANGERANG', provinceCode: 'banten', postal: '15112', phone: null,
}

afterEach(() => vi.unstubAllGlobals())

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

const customer = (code: string): RawCustomer => ({ ...base, code })

describe('buildAddressQuery', () => {
  it('joins the populated address parts with the city and country', () => {
    const q = buildAddressQuery(base)
    expect(q).toContain('KAWASAN INDUSTRI NAMBO JAYA')
    expect(q).toContain('TANGERANG')
    expect(q).toContain('Indonesia')
  })

  it('omits null parts without leaving empty separators', () => {
    const q = buildAddressQuery({ ...base, addr1: null, addr2: null, addr3: null })
    expect(q).not.toMatch(/,\s*,/)
    expect(q).toContain('TANGERANG')
  })

  it('still produces a usable query when only the city is known', () => {
    const q = buildAddressQuery({
      ...base, addr1: null, addr2: null, addr3: null, postal: null,
    })
    expect(q.trim().length).toBeGreaterThan(0)
  })
})

describe('geocodeOne', () => {
  const ok = (locationType: string) => JSON.stringify({
    status: 'OK',
    results: [{
      geometry: { location: { lat: -6.17, lng: 106.63 }, location_type: locationType },
    }],
  })

  it('maps ROOFTOP to exact', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ok('ROOFTOP'), { status: 200 })))
    const r = await geocodeOne('q', 'k')
    expect(r).toEqual({ lat: -6.17, lng: 106.63, status: 'exact' })
  })

  it('maps APPROXIMATE to approximate', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ok('APPROXIMATE'), { status: 200 })))
    expect((await geocodeOne('q', 'k'))!.status).toBe('approximate')
  })

  it('returns null on ZERO_RESULTS', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ status: 'ZERO_RESULTS', results: [] }), { status: 200 })))
    expect(await geocodeOne('q', 'k')).toBeNull()
  })

  it('returns null rather than throwing on a transport error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    expect(await geocodeOne('q', 'k')).toBeNull()
  })

  it('returns null on a non-200 response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })))
    expect(await geocodeOne('q', 'k')).toBeNull()
  })
})

describe('configuration failures', () => {
  const denied = {
    ok: true,
    json: async () => ({
      status: 'REQUEST_DENIED',
      error_message: 'This API is not activated on your API project.',
      results: [],
    }),
  }

  it('throws rather than reporting a missing address', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(denied))
    await expect(geocodeOne('Jl. Test, Jakarta', 'k')).rejects.toThrow(GeocodeConfigError)
  })

  it('carries the API status and message', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(denied))
    await expect(geocodeOne('Jl. Test, Jakarta', 'k')).rejects.toThrow(
      /REQUEST_DENIED.*not activated/,
    )
  })

  it('aborts the whole run on the first row instead of burning quota', async () => {
    const fetchMock = vi.fn().mockResolvedValue(denied)
    vi.stubGlobal('fetch', fetchMock)
    upsertCustomers(db, [customer('C1'), customer('C2'), customer('C3')])

    await expect(geocodeCustomers(db, 'k', { delayMs: 0 })).rejects.toThrow(GeocodeConfigError)
    // One request, not six: no address fallback, no further customers.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('still treats a missing address as a per-row miss', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'ZERO_RESULTS', results: [] }),
    }))
    await expect(geocodeOne('nowhere', 'k')).resolves.toBeNull()
  })
})

describe('geocodeOneViaPlaces', () => {
  it('reads coordinates from a Places Text Search hit', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        places: [{ location: { latitude: -6.1649737, longitude: 106.6122163 } }],
      }),
    }))
    const r = await geocodeOneViaPlaces('KAWASAN INDUSTRI NAMBO JAYA, TANGERANG', 'k')
    expect(r).toEqual({ lat: -6.1649737, lng: 106.6122163, status: 'approximate' })
  })

  it('never claims a precision Places does not report', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ places: [{ location: { latitude: 1, longitude: 2 } }] }),
    }))
    expect((await geocodeOneViaPlaces('x', 'k'))!.status).toBe('approximate')
  })

  it('returns null when nothing matched', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, json: async () => ({ places: [] }),
    }))
    await expect(geocodeOneViaPlaces('nowhere at all', 'k')).resolves.toBeNull()
  })

  it('aborts on a project or key fault', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: async () => ({
        error: { status: 'PERMISSION_DENIED', message: 'Places API (New) has not been used' },
      }),
    }))
    await expect(geocodeOneViaPlaces('x', 'k')).rejects.toThrow(/PERMISSION_DENIED/)
  })

  it('routes the whole run through Places when asked', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ places: [{ location: { latitude: -6.2, longitude: 106.8 } }] }),
    })
    vi.stubGlobal('fetch', fetchMock)
    upsertCustomers(db, [customer('C1')])

    const t = await geocodeCustomers(db, 'k', { delayMs: 0, provider: 'places' })

    expect(t.approximate).toBe(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('places.googleapis.com')
  })

  it('still uses the Geocoding API by default', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'OK',
        results: [{ geometry: { location: { lat: 1, lng: 2 }, location_type: 'ROOFTOP' } }],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    upsertCustomers(db, [customer('C1')])

    await geocodeCustomers(db, 'k', { delayMs: 0 })

    expect(String(fetchMock.mock.calls[0][0])).toContain('maps.googleapis.com')
  })
})
