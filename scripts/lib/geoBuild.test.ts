import { describe, it, expect } from 'vitest'
import { geoArea } from 'd3-geo'
import { slugifyName, bboxOf, rewind } from './geoBuild'

describe('slugifyName', () => {
  it('matches the province vocabulary slugs', () => {
    expect(slugifyName('Jawa Barat')).toBe('jawa-barat')
    expect(slugifyName('DKI Jakarta')).toBe('dki-jakarta')
    expect(slugifyName('Papua Barat Daya')).toBe('papua-barat-daya')
    expect(slugifyName('Daerah Istimewa Yogyakarta')).toBe('daerah-istimewa-yogyakarta')
  })

  it('separates the six Papua provinces', () => {
    const names = [
      'Papua', 'Papua Barat', 'Papua Barat Daya',
      'Papua Pegunungan', 'Papua Selatan', 'Papua Tengah',
    ]
    const slugs = names.map(slugifyName)
    expect(new Set(slugs).size).toBe(6)
  })

  it('trims leading and trailing separators', () => {
    expect(slugifyName('  Bali  ')).toBe('bali')
  })
})

describe('bboxOf', () => {
  it('computes bounds for a Polygon', () => {
    expect(bboxOf({
      type: 'Polygon',
      coordinates: [[[10, 1], [12, 1], [12, 3], [10, 3], [10, 1]]],
    })).toEqual([10, 1, 12, 3])
  })

  it('computes bounds across a MultiPolygon', () => {
    expect(bboxOf({
      type: 'MultiPolygon',
      coordinates: [
        [[[10, 1], [11, 1], [11, 2], [10, 1]]],
        [[[20, 5], [21, 5], [21, 6], [20, 5]]],
      ],
    })).toEqual([10, 1, 21, 6])
  })

  it('produces a well-formed bbox', () => {
    const [w, s, e, n] = bboxOf({
      type: 'Polygon',
      coordinates: [[[100, -5], [110, -5], [110, 5], [100, 5], [100, -5]]],
    })
    expect(w).toBeLessThan(e)
    expect(s).toBeLessThan(n)
  })
})

describe('rewind', () => {
  // A small square over Java, wound the ESRI way (clockwise exterior ring).
  const inverted = {
    type: 'Polygon' as const,
    coordinates: [[[107, -6], [107, -7], [108, -7], [108, -6], [107, -6]]],
  }

  it('detects the inside-out polygon', () => {
    // d3 reads this as the whole globe minus the square: ~4pi steradians.
    expect(geoArea(inverted)).toBeGreaterThan(2 * Math.PI)
  })

  it('reverses it to a small polygon', () => {
    const fixed = rewind(inverted)
    expect(geoArea(fixed)).toBeLessThan(0.001)
  })

  it('leaves correctly wound geometry alone', () => {
    const good = rewind(inverted)
    expect(rewind(good)).toEqual(good)
  })

  it('fixes each polygon of a MultiPolygon independently', () => {
    const multi = {
      type: 'MultiPolygon' as const,
      coordinates: [
        inverted.coordinates,
        [[[110, -6], [111, -6], [111, -7], [110, -7], [110, -6]]],  // already fine
      ],
    }
    expect(geoArea(rewind(multi))).toBeLessThan(0.001)
  })

  it('passes non-polygon geometry through untouched', () => {
    const pt = { type: 'Point' as const, coordinates: [107, -6] }
    expect(rewind(pt)).toBe(pt)
  })
})
