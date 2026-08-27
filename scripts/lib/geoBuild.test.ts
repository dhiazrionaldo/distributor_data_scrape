import { describe, it, expect } from 'vitest'
import { slugifyName, bboxOf } from './geoBuild'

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
