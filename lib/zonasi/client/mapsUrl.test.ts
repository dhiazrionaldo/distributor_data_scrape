import { describe, it, expect } from 'vitest'
import { googleMapsUrl } from './mapsUrl'

const base = { lat: -6.1754, lng: 106.8272, placeId: null as string | null }

describe('googleMapsUrl', () => {
  it('links to the coordinate when there is no place id', () => {
    const u = new URL(googleMapsUrl(base))
    expect(u.origin + u.pathname).toBe('https://www.google.com/maps/search/')
    expect(u.searchParams.get('query')).toBe('-6.1754,106.8272')
    expect(u.searchParams.has('query_place_id')).toBe(false)
  })

  it('links to the exact business when there is one', () => {
    const u = new URL(googleMapsUrl({ ...base, placeId: 'ChIJ_abc123' }))
    expect(u.searchParams.get('query_place_id')).toBe('ChIJ_abc123')
    expect(u.searchParams.get('query')).toBe('-6.1754,106.8272')
  })

  it('escapes a place id containing url-significant characters', () => {
    const u = new URL(googleMapsUrl({ ...base, placeId: 'a+b/c&d=e' }))
    expect(u.searchParams.get('query_place_id')).toBe('a+b/c&d=e')
  })

  it('keeps negative coordinates intact', () => {
    const u = new URL(googleMapsUrl({ ...base, lat: -8.6705, lng: 115.2126 }))
    expect(u.searchParams.get('query')).toBe('-8.6705,115.2126')
  })
})
