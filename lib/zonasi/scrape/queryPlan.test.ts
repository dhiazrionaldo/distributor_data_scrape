import { describe, it, expect } from 'vitest'
import { SEARCH_TERMS, buildQueryPlan, estimateCost, inferKind } from './queryPlan'
import { allProvinces } from '@/lib/zonasi/provinces'

const JKT = 'dki-jakarta'
const JABAR = 'jawa-barat'

describe('SEARCH_TERMS', () => {
  it('covers distributors and processors', () => {
    expect(SEARCH_TERMS).toContain('distributor kaca')
    expect(SEARCH_TERMS).toContain('glass processor')
    expect(SEARCH_TERMS).toContain('kaca tempered')
  })

  it('only ever searches for glass', () => {
    // The 2026-09-15 sweep ran ceramic terms against a glass map and added
    // 2,400 tile shops. Every term must name the product.
    for (const term of SEARCH_TERMS) {
      expect(term).toMatch(/kaca|glass/i)
      expect(term).not.toMatch(/keramik|granit|tile/i)
    }
  })

  it('does not spend requests on terms measured to return non-buyers', () => {
    // 'safety glass' found safety-shoe shops; 'pabrik kaca' found float
    // producers and bottle plants.
    for (const term of SEARCH_TERMS) {
      expect(term).not.toMatch(/safety|pabrik|factory/i)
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
    expect(inferKind('Gudang Kaca Jati Baru', 'toko kaca', [])).toBe('distributor')
    expect(inferKind('CV. Prisma Fortune Niaga (Agen Kaca)', 'toko kaca', [])).toBe('distributor')
    expect(inferKind('Jual Kaca Potongan & Lembaran', 'toko kaca', [])).toBe('distributor')
  })

  it('reads processor from processing and fabrication words', () => {
    expect(inferKind('Cahaya Kaca Tempered', 'toko kaca', [])).toBe('processor')
    expect(inferKind('Kaca Bevel Makassar', 'toko kaca', [])).toBe('processor')
    expect(inferKind('UD. NUSANTARA (Kaca & Alumunium)', 'toko kaca', [])).toBe('processor')
    expect(inferKind('Himalaya Abadi Cikarang Factory', 'toko kaca', [])).toBe('processor')
  })

  it('reads retail from shopfront keywords', () => {
    expect(inferKind('Toko Kaca Gaya Baru', 'distributor kaca', [])).toBe('retail')
  })

  it('prefers the processor reading for a toko that fabricates', () => {
    expect(inferKind('Toko Kaca & Aluminium Glassindo Putra Pratama', 'toko kaca', [])).toBe('processor')
  })

  it('prefers the wholesale reading when a name carries both', () => {
    expect(inferKind('DISTRIBUTOR KACA TEMPERED GLASS', 'kaca tempered', [])).toBe('distributor')
  })

  it('uses Google types only when the name is silent', () => {
    expect(inferKind('Berkat Kaca', 'toko kaca', ['wholesaler'])).toBe('distributor')
    expect(inferKind('Berkat Kaca', 'toko kaca', ['manufacturer'])).toBe('processor')
    expect(inferKind('Toko Kaca Berkat', 'toko kaca', ['manufacturer'])).toBe('retail')
  })

  it('falls back to the search term, then unknown', () => {
    expect(inferKind('Ridwan Kaca', 'glass processor', [])).toBe('processor')
    expect(inferKind('Ridwan Kaca', 'distributor kaca', [])).toBe('distributor')
    expect(inferKind('SEJAHTERA ABADI', 'kaca', [])).toBe('unknown')
  })

  it('does not read a hint inside a longer word', () => {
    // TOKOPEDIA is not TOKO; MAGENTA is not AGEN.
    expect(inferKind('Kaca Magenta Tokopedia', 'kaca', [])).toBe('unknown')
  })
})
