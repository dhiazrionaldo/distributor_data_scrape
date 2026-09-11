import { describe, it, expect, vi, afterEach } from 'vitest'
import { searchText, MissingApiKeyError } from './placesClient'

const JKT = 'dki-jakarta'
const BANTEN = 'banten'

const RESPONSE = {
  places: [
    {
      id: 'PLACE_1',
      displayName: { text: 'PT Caturkarda Depo Bangunan' },
      formattedAddress: 'Jl. Industri No. 1, Tangerang, Banten',
      location: { latitude: -6.17, longitude: 106.63 },
      nationalPhoneNumber: '021-5585670',
      websiteUri: 'https://example.com',
      rating: 4.3,
      userRatingCount: 52,
      types: ['home_improvement_store', 'store'],
    },
  ],
}

afterEach(() => vi.unstubAllGlobals())

describe('searchText', () => {
  it('maps a Places response to PlaceInput', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify(RESPONSE), { status: 200 })))

    const { places, requests } = await searchText('distributor keramik di Banten', {
      apiKey: 'k', provinceCode: BANTEN, term: 'distributor keramik', maxPages: 1,
    })

    expect(requests).toBe(1)
    expect(places).toHaveLength(1)
    const p = places[0]
    expect(p.placeId).toBe('PLACE_1')
    expect(p.name).toBe('PT Caturkarda Depo Bangunan')
    expect(p.nameNorm).toBe('CATURKARDA DEPO BANGUNAN')
    expect(p.lat).toBeCloseTo(-6.17)
    expect(p.provinceCode).toBe(BANTEN)
    expect(p.rawTypes).toEqual(['home_improvement_store', 'store'])
  })

  it('throws MissingApiKeyError without a key', async () => {
    await expect(
      searchText('q', { apiKey: '', provinceCode: JKT, term: 't', maxPages: 1 }),
    ).rejects.toThrow(MissingApiKeyError)
  })

  it('retries on 429 then succeeds', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(RESPONSE), { status: 200 }))
    vi.stubGlobal('fetch', f)

    const { places, requests } = await searchText('q', {
      apiKey: 'k', provinceCode: JKT, term: 't', maxPages: 1, retryDelayMs: 0,
    })
    expect(f).toHaveBeenCalledTimes(2)
    expect(requests).toBe(2)
    expect(places).toHaveLength(1)
  })

  it('gives up after repeated 429s', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 429 })))
    await expect(
      searchText('q', { apiKey: 'k', provinceCode: JKT, term: 't', maxPages: 1, retryDelayMs: 0 }),
    ).rejects.toThrow(/429/)
  })

  it('returns an empty list when the province has no results', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({}), { status: 200 })))
    const { places } = await searchText('q', {
      apiKey: 'k', provinceCode: JKT, term: 't', maxPages: 1,
    })
    expect(places).toEqual([])
  })

  it('skips a result with no name or coordinates', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      places: [
        { id: 'NO_NAME', location: { latitude: 1, longitude: 2 } },
        { id: 'NO_COORDS', displayName: { text: 'Keramik X' } },
      ],
    }), { status: 200 })))
    const { places } = await searchText('q', {
      apiKey: 'k', provinceCode: JKT, term: 't', maxPages: 1,
    })
    expect(places).toEqual([])
  })

  it('follows nextPageToken up to maxPages', async () => {
    const withToken = { ...RESPONSE, nextPageToken: 'TOKEN' }
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(withToken), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(RESPONSE), { status: 200 }))
    vi.stubGlobal('fetch', f)

    const { requests } = await searchText('q', {
      apiKey: 'k', provinceCode: JKT, term: 't', maxPages: 2, retryDelayMs: 0,
    })
    expect(requests).toBe(2)
  })
})
