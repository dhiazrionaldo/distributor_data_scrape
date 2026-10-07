import { describe, it, expect } from 'vitest'
import { parseCoord, readCoord } from './visits'

describe('parseCoord', () => {
  it('reads a plain decimal', () => {
    expect(parseCoord('-6.2665789')).toBe(-6.2665789)
  })

  // MT250043 "TOKO KACA OBOR" is stored as "-6.188951," in production.
  it('tolerates a trailing comma', () => {
    expect(parseCoord('-6.188951,')).toBe(-6.188951)
  })

  it('tolerates a comma used as the decimal separator', () => {
    expect(parseCoord('-6,188951')).toBe(-6.188951)
  })

  it('tolerates surrounding whitespace', () => {
    expect(parseCoord('  106.7400084 ')).toBe(106.7400084)
  })

  it('rejects null, undefined and empty', () => {
    expect(parseCoord(null)).toBeNull()
    expect(parseCoord(undefined)).toBeNull()
    expect(parseCoord('')).toBeNull()
    expect(parseCoord('   ')).toBeNull()
  })

  it('rejects text', () => {
    expect(parseCoord('tidak ada')).toBeNull()
  })
})

describe('readCoord', () => {
  it('accepts a coordinate inside Indonesia', () => {
    expect(readCoord('-6.2665789', '106.810206')).toEqual({
      lat: -6.2665789, lng: 106.810206,
    })
  })

  it('reports an unparseable coordinate', () => {
    expect(readCoord('tidak ada', '106.81')).toBe('koordinat-tidak-terbaca')
    expect(readCoord(null, null)).toBe('koordinat-tidak-terbaca')
  })

  // MT260103 "KODA GLASS" lost its minus sign, so it lands in the sea.
  it('reports a coordinate outside the Indonesia box', () => {
    expect(readCoord('6.2986637', '106.9365214')).toBe('luar-kotak-indonesia')
  })

  it('accepts the box edges', () => {
    expect(readCoord('6.1', '94.9')).toEqual({ lat: 6.1, lng: 94.9 })
    expect(readCoord('-11.2', '141.1')).toEqual({ lat: -11.2, lng: 141.1 })
  })
})
