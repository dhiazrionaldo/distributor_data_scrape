import { describe, it, expect } from 'vitest'
import { SEARCH_TERMS, buildQueryPlan, estimateCost, inferKind } from './queryPlan'
import { allProvinces } from '@/lib/zonasi/provinces'

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'

describe('SEARCH_TERMS', () => {
  it('covers both wholesale and shopfront language', () => {
    expect(SEARCH_TERMS).toContain('distributor keramik')
    expect(SEARCH_TERMS).toContain('toko keramik')
    expect(SEARCH_TERMS.length).toBeGreaterThanOrEqual(5)
  })

  it('does not spend requests hunting tile factories', () => {
    // A tile plant is a competitor, not a buyer. exclude.ts drops it anyway,
    // so querying for it would buy pages of results we throw away.
    for (const term of SEARCH_TERMS) {
      expect(term).not.toMatch(/pabrik|factory/i)
    }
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
  it('reads distributor from wholesale keywords', () => {
    expect(inferKind('PT DISTRIBUTOR KERAMIK NUSANTARA', 'distributor keramik', [])).toBe('distributor')
    expect(inferKind('GROSIR GRANIT SEJAHTERA', 'supplier keramik', [])).toBe('distributor')
  })

  it('reads retail from shopfront keywords', () => {
    expect(inferKind('TOKO KERAMIK SEJAHTERA', 'toko keramik', [])).toBe('retail')
    expect(inferKind('DEPO BANGUNAN MAKMUR', 'toko bangunan keramik', [])).toBe('retail')
  })

  it('falls back to unknown', () => {
    expect(inferKind('SEJAHTERA ABADI', 'keramik lantai', [])).toBe('unknown')
  })

  it('lets the name outweigh the search term', () => {
    // Found by a shopfront query, but plainly a wholesaler.
    expect(inferKind('DISTRIBUTOR KERAMIK UTAMA', 'toko keramik', [])).toBe('distributor')
  })

  it('prefers the wholesale reading when a name carries both', () => {
    // A distributor with a shopfront is still a distributor to a salesperson.
    expect(inferKind('DISTRIBUTOR KERAMIK TOKO JAYA', 'toko keramik', [])).toBe('distributor')
  })

  it('does not treat the industry word itself as a hint', () => {
    // 'KERAMIK' sits on both sides of the channel and must decide nothing.
    expect(inferKind('KERAMIK MAKMUR', 'keramik lantai', [])).toBe('unknown')
    expect(inferKind('PT GRANIT INDAH', 'granit lantai', [])).toBe('unknown')
  })
})
