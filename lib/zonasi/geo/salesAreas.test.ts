import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { allAreas } from './areas'
import {
  allSalesAreas, salesAreaByCode, salesAreaOf, isJabodetabek, JABODETABEK_KAB,
  markerInSalesArea, kabInSalesArea,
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

describe('the generated Area 1 geometry', () => {
  const file = path.resolve(process.cwd(), 'public/geo/sarea/area-1.json')

  it('exists, so the map is never asked to frame an unbuilt polygon', () => {
    expect(fs.existsSync(file), 'run: npm run build:sarea-geo').toBe(true)
  })

  it('holds every kabupaten of Area 1, not just the Jabodetabek ones', () => {
    const fc = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      features: { properties: { code: string; parentCode: string } }[]
    }
    const parents = new Set(fc.features.map((f) => f.properties.parentCode))
    expect([...parents].sort()).toEqual(['banten', 'dki-jakarta', 'jawa-barat'])

    // "Luar Jabodetabek" needs the other 27, which is why the file is the
    // whole of Area 1 rather than the 14 Jabodetabek features.
    const codes = new Set(fc.features.map((f) => f.properties.code))
    for (const code of JABODETABEK_KAB) {
      expect(codes.has(code), `${code} missing from the generated file`).toBe(true)
    }
    // Derived from the source slices rather than a count: a province joining or
    // leaving Area 1 changes the expected set, and a generated file that has
    // drifted from the sources fails here.
    const sourceCodes = salesAreaByCode('area-1')!.provinces.flatMap((p) => {
      const src = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), `public/geo/kab/${p}.json`), 'utf-8'),
      ) as { features: { properties: { code: string } }[] }
      return src.features.map((f) => f.properties.code)
    })
    expect([...codes].sort()).toEqual([...new Set(sourceCodes)].sort())
  })
})

describe('markerInSalesArea', () => {
  const area1 = salesAreaByCode('area-1')!
  const jabo = salesAreaByCode('jabodetabek')!
  const luar = salesAreaByCode('luar-jabodetabek')!
  const dki = { provinceCode: 'dki-jakarta', kabCode: null }
  const bekasi = { provinceCode: 'jawa-barat', kabCode: '32.75' }
  const bandung = { provinceCode: 'jawa-barat', kabCode: '32.73' }
  const surabaya = { provinceCode: 'jawa-timur', kabCode: '35.78' }

  it('decides a top-level area by province alone', () => {
    expect(markerInSalesArea(dki, area1)).toBe(true)
    expect(markerInSalesArea(bandung, area1)).toBe(true)
    expect(markerInSalesArea(surabaya, area1)).toBe(false)
  })

  it('puts a DKI marker with no kabupaten in Jabodetabek, never outside it', () => {
    expect(markerInSalesArea(dki, jabo)).toBe(true)
    expect(markerInSalesArea(dki, luar)).toBe(false)
  })

  it('splits Jawa Barat by kabupaten, with opposite polarity for the halves', () => {
    expect(markerInSalesArea(bekasi, jabo)).toBe(true)
    expect(markerInSalesArea(bekasi, luar)).toBe(false)
    expect(markerInSalesArea(bandung, jabo)).toBe(false)
    expect(markerInSalesArea(bandung, luar)).toBe(true)
  })

  it('keeps a marker outside Area 1 out of both halves', () => {
    expect(markerInSalesArea(surabaya, jabo)).toBe(false)
    expect(markerInSalesArea(surabaya, luar)).toBe(false)
  })
})

describe('kabInSalesArea', () => {
  const area1 = salesAreaByCode('area-1')!
  const jabo = salesAreaByCode('jabodetabek')!
  const luar = salesAreaByCode('luar-jabodetabek')!

  it('agrees with markerInSalesArea for a kabupaten', () => {
    expect(kabInSalesArea('32.75', 'jawa-barat', jabo)).toBe(true)
    expect(kabInSalesArea('32.75', 'jawa-barat', luar)).toBe(false)
    expect(kabInSalesArea('32.73', 'jawa-barat', luar)).toBe(true)
    expect(kabInSalesArea('32.73', 'jawa-barat', jabo)).toBe(false)
    expect(kabInSalesArea('31.71', 'dki-jakarta', jabo)).toBe(true)
    expect(kabInSalesArea('32.73', 'jawa-barat', area1)).toBe(true)
  })

  it('rejects a kabupaten outside Area 1 and one with no parent', () => {
    expect(kabInSalesArea('35.78', 'jawa-timur', jabo)).toBe(false)
    expect(kabInSalesArea('35.78', 'jawa-timur', area1)).toBe(false)
    expect(kabInSalesArea('32.75', null, jabo)).toBe(false)
  })
})
