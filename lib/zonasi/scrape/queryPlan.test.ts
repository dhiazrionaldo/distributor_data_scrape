import { describe, it, expect } from 'vitest'
import { SEARCH_TERMS, buildQueryPlan, estimateCost, inferKind } from './queryPlan'
import { allProvinces } from '@/lib/zonasi/provinces'

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'

describe('SEARCH_TERMS', () => {
  it('covers both distributor and processor language', () => {
    expect(SEARCH_TERMS).toContain('distributor kaca')
    expect(SEARCH_TERMS).toContain('kaca tempered')
    expect(SEARCH_TERMS.length).toBeGreaterThanOrEqual(5)
  })
})

describe('buildQueryPlan', () => {
  it('produces one query per province per term', () => {
    const codes = allProvinces().map((p) => p.code)
    expect(buildQueryPlan(codes)).toHaveLength(codes.length * SEARCH_TERMS.length)
  })

  it('is empty for no provinces', () => {
    expect(buildQueryPlan([])).toEqual([])
  })

  it('includes the province name in the query context', () => {
    const plan = buildQueryPlan([JKT])
    expect(plan[0].provinceName).toBe('DKI Jakarta')
  })

  it('throws on an unknown province code', () => {
    expect(() => buildQueryPlan(['wakanda'])).toThrow(/wakanda/)
  })
})

describe('estimateCost', () => {
  it('multiplies queries by pages', () => {
    const plan = buildQueryPlan([JKT])
    const { requests } = estimateCost(plan, 3)
    expect(requests).toBe(plan.length * 3)
  })

  it('reports a non-negative cost that scales with requests', () => {
    const small = estimateCost(buildQueryPlan([JKT]), 1)
    const big = estimateCost(buildQueryPlan([JKT, JABAR]), 3)
    expect(small.usd).toBeGreaterThanOrEqual(0)
    expect(big.usd).toBeGreaterThan(small.usd)
  })

  it('costs nothing for an empty plan', () => {
    expect(estimateCost([], 3)).toEqual({ requests: 0, usd: 0 })
  })
})

describe('inferKind', () => {
  it('reads processor from manufacturing keywords', () => {
    expect(inferKind('PT KACA TEMPERED NUSANTARA', 'kaca tempered', [])).toBe('processor')
    expect(inferKind('PABRIK KACA JAYA', 'pabrik kaca', [])).toBe('processor')
  })

  it('reads distributor from trade keywords', () => {
    expect(inferKind('TOKO KACA SEJAHTERA', 'distributor kaca', [])).toBe('distributor')
  })

  it('falls back to unknown', () => {
    expect(inferKind('SEJAHTERA ABADI', 'kaca patri', [])).toBe('unknown')
  })

  it('lets the name outweigh the search term', () => {
    // Found by a distributor query, but plainly a factory.
    expect(inferKind('PABRIK KACA UTAMA', 'distributor kaca', [])).toBe('processor')
  })
})
