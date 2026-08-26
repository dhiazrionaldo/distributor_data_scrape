import { describe, it, expect, vi, afterEach } from 'vitest'
import { buildAddressQuery, geocodeOne } from './geocode'
import type { RawCustomer } from './customers'

const base: RawCustomer = {
  code: '1100242', title: 'PT', name: 'ALAMKACA PRABAWA INDONESIA',
  nameNorm: 'ALAMKACA PRABAWA INDONESIA',
  addr1: 'KAWASAN INDUSTRI NAMBO JAYA RT001 RW005',
  addr2: 'NAMBO JAYA KARAWACI', addr3: null,
  city: 'TANGERANG', provinceCode: 'banten', postal: '15112', phone: null,
}

afterEach(() => vi.unstubAllGlobals())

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
