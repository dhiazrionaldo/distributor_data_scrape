import { describe, it, expect } from 'vitest'
import { filterRows, paginate, PER_PAGE } from './query'

const rows = [
  { name: 'TOKO KERAMIK JAYA', city: 'BEKASI', provinceCode: 'jawa-barat' },
  { name: 'DISTRIBUTOR GRANIT', city: 'JAKARTA', provinceCode: 'dki-jakarta' },
  { name: 'UD SUMBER MAKMUR', city: 'BEKASI', provinceCode: 'jawa-barat' },
]

describe('filterRows', () => {
  it('returns everything when the query is empty', () => {
    expect(filterRows(rows, { q: '', prov: null })).toHaveLength(3)
  })

  it('matches name case-insensitively', () => {
    expect(filterRows(rows, { q: 'keramik', prov: null }).map((r) => r.name))
      .toEqual(['TOKO KERAMIK JAYA'])
  })

  it('matches city too', () => {
    expect(filterRows(rows, { q: 'bekasi', prov: null })).toHaveLength(2)
  })

  it('filters by province', () => {
    expect(filterRows(rows, { q: '', prov: 'dki-jakarta' })).toHaveLength(1)
  })

  it('combines query and province', () => {
    expect(filterRows(rows, { q: 'sumber', prov: 'jawa-barat' })).toHaveLength(1)
    expect(filterRows(rows, { q: 'sumber', prov: 'dki-jakarta' })).toHaveLength(0)
  })
})

describe('paginate', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ i }))

  it('returns the first page by default', () => {
    const out = paginate(many, 1, PER_PAGE)
    expect(out.rows).toHaveLength(50)
    expect(out.rows[0]).toEqual({ i: 0 })
    expect(out.pages).toBe(3)
    expect(out.total).toBe(120)
  })

  it('returns a middle page', () => {
    expect(paginate(many, 2, PER_PAGE).rows[0]).toEqual({ i: 50 })
  })

  it('clamps a page below 1', () => {
    expect(paginate(many, 0, PER_PAGE).page).toBe(1)
  })

  it('clamps a page past the end', () => {
    expect(paginate(many, 99, PER_PAGE).page).toBe(3)
  })

  it('reports one page for an empty list', () => {
    const out = paginate([], 1, PER_PAGE)
    expect(out.pages).toBe(1)
    expect(out.rows).toEqual([])
  })
})
