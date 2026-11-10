import { describe, it, expect } from 'vitest'
import { allAreas } from './areas'
import {
  allSalesAreas, salesAreaByCode, salesAreaOf, isJabodetabek, JABODETABEK_KAB,
} from './salesAreas'

const provinceCodes = allAreas()
  .filter((a) => a.level === 'province')
  .map((a) => a.code)

describe('the sales area table', () => {
  it('covers all 38 provinces exactly once', () => {
    const seen = new Map<string, string>()
    for (const area of allSalesAreas()) {
      for (const p of area.provinces) {
        expect(seen.has(p), `${p} is in two areas`).toBe(false)
        seen.set(p, area.code)
      }
    }
    expect(seen.size).toBe(provinceCodes.length)
    const missing = provinceCodes.filter((p) => !seen.has(p))
    expect(missing, 'provinces belonging to no area').toEqual([])
  })

  it('names only provinces that exist in index.json', () => {
    const known = new Set(provinceCodes)
    const unknown = allSalesAreas()
      .flatMap((a) => a.provinces)
      .filter((p) => !known.has(p))
    expect(unknown).toEqual([])
  })

  it('offers exactly the four top-level areas for the national view', () => {
    expect(allSalesAreas().map((a) => a.code)).toEqual([
      'area-1', 'area-2', 'area-3', 'area-4',
    ])
  })

  it('keeps the Jabodetabek pair out of the national grouping', () => {
    expect(salesAreaByCode('jabodetabek')?.parent).toBe('area-1')
    expect(salesAreaByCode('luar-jabodetabek')?.parent).toBe('area-1')
    expect(allSalesAreas().some((a) => a.parent !== null)).toBe(false)
  })

  it('resolves a province to its area', () => {
    expect(salesAreaOf('banten')?.code).toBe('area-1')
    expect(salesAreaOf('daerah-istimewa-yogyakarta')?.code).toBe('area-2')
    expect(salesAreaOf('maluku-utara')?.code).toBe('area-3')
    expect(salesAreaOf('riau')?.code).toBe('area-4')
  })
})

describe('the Jabodetabek kabupaten set', () => {
  it('names only kabupaten that exist, under DKI, Jabar or Banten', () => {
    const byCode = new Map(allAreas().map((a) => [a.code, a]))
    for (const code of JABODETABEK_KAB) {
      const kab = byCode.get(code)
      expect(kab, `${code} is not in index.json`).toBeDefined()
      expect(kab!.level).toBe('kabupaten')
      expect(['dki-jakarta', 'jawa-barat', 'banten']).toContain(kab!.parentCode)
    }
  })

  it('stays inside Area 1', () => {
    const byCode = new Map(allAreas().map((a) => [a.code, a]))
    for (const code of JABODETABEK_KAB) {
      expect(salesAreaOf(byCode.get(code)!.parentCode!)?.code).toBe('area-1')
    }
  })
})

describe('isJabodetabek', () => {
  // DKI is wholly inside, so the province alone settles it — which is what
  // makes a DKI marker with no kabupaten classify correctly.
  it('accepts any DKI marker, even with no kabupaten', () => {
    expect(isJabodetabek({ provinceCode: 'dki-jakarta', kabCode: null })).toBe(true)
    expect(isJabodetabek({ provinceCode: 'dki-jakarta', kabCode: '31.74' })).toBe(true)
  })

  it('accepts a Jawa Barat member by its kabupaten', () => {
    expect(isJabodetabek({ provinceCode: 'jawa-barat', kabCode: '32.75' })).toBe(true)
  })

  it('accepts a Banten member by its kabupaten', () => {
    expect(isJabodetabek({ provinceCode: 'banten', kabCode: '36.74' })).toBe(true)
  })

  it('rejects a Jawa Barat kabupaten that is not in the set', () => {
    // Kota Bandung.
    expect(isJabodetabek({ provinceCode: 'jawa-barat', kabCode: '32.73' })).toBe(false)
  })

  // Conservative on purpose: Jabodetabek may understate, never overstate.
  it('rejects a Jawa Barat marker whose kabupaten is unknown', () => {
    expect(isJabodetabek({ provinceCode: 'jawa-barat', kabCode: null })).toBe(false)
  })

  it('rejects a marker from another area outright', () => {
    expect(isJabodetabek({ provinceCode: 'jawa-tengah', kabCode: null })).toBe(false)
  })
})
