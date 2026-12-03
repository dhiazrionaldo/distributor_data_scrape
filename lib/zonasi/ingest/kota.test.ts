import { describe, it, expect } from 'vitest'
import { buildKabIndex, resolveKabupaten, provinceOf, KOTA_ALIASES } from './kota'
import { allAreas } from '@/lib/zonasi/geo/areas'
import type { Area } from '@/lib/zonasi/types'

const kab = (code: string, name: string, parentCode: string): Area =>
  ({ code, name, level: 'kabupaten', parentCode, bbox: [0, 0, 0, 0] })

const FIXTURE: Area[] = [
  kab('32.04', 'Bandung', 'jawa-barat'),
  kab('32.73', 'Kota Bandung', 'jawa-barat'),
  kab('32.05', 'Garut', 'jawa-barat'),
  kab('32.08', 'Kuningan', 'jawa-barat'),
  kab('33.72', 'Kota Surakarta', 'jawa-tengah'),
  kab('72.01', 'Banggai', 'sulawesi-tengah'),
  { code: 'jawa-barat', name: 'Jawa Barat', level: 'province', parentCode: null, bbox: [0, 0, 0, 0] },
  { code: '32.04.01', name: 'Bayongbong', level: 'kecamatan', parentCode: '32.04', bbox: [0, 0, 0, 0] },
]

const INDEX = buildKabIndex(FIXTURE)

describe('resolveKabupaten', () => {
  it('matches a regency name exactly', () => {
    expect(resolveKabupaten(INDEX, 'GARUT')?.code).toBe('32.05')
  })

  // A city and its surrounding regency are different areas, and the ERP writes
  // both. "KOTA BANDUNG" must not collapse into Kabupaten Bandung.
  it('keeps the KOTA tier distinct from the kabupaten', () => {
    expect(resolveKabupaten(INDEX, 'KOTA BANDUNG')?.code).toBe('32.73')
    expect(resolveKabupaten(INDEX, 'BANDUNG')?.code).toBe('32.04')
  })

  /**
   * 198 of the 613 new ERP rows name a city whose only area row carries the
   * KOTA prefix, so a bare "SURAKARTA" has to try that form before giving up.
   */
  it('falls back to the KOTA form when only the city exists', () => {
    expect(resolveKabupaten(INDEX, 'SURAKARTA')?.code).toBe('33.72')
  })

  // The ERP writes "BAYONGBONG, GARUT" — kecamatan first, regency last.
  it('reads the segment after the last comma', () => {
    expect(resolveKabupaten(INDEX, 'BAYONGBONG, GARUT')?.code).toBe('32.05')
  })

  // Row 1196 is "PANGKAJENE MAKASAR": a city name with a stray word after it.
  it('falls back to a single word of a multi-word value', () => {
    expect(resolveKabupaten(INDEX, 'BANDUNG RAYA')?.code).toBe('32.04')
  })

  it('indexes only kabupaten rows', () => {
    expect(resolveKabupaten(INDEX, 'JAWA BARAT')).toBeNull()
    expect(resolveKabupaten(INDEX, 'BAYONGBONG')).toBeNull()
  })

  // 52 rows say only "JAKARTA" and 8 only "LAMPUNG". A province is not a
  // regency, and guessing one of its regencies would invent a location.
  it('refuses a value that names no regency', () => {
    expect(resolveKabupaten(INDEX, 'LAMPUNG')).toBeNull()
  })

  it('resolves a town through the alias table', () => {
    expect(resolveKabupaten(INDEX, 'LUWUK')?.code).toBe('72.01')
  })

  /**
   * "KUNINGAN, KUNINGAN" is a Jakarta business district AND a West Java
   * regency. Where the ERP's own Region Name already settled the province,
   * a regency from a different province is the wrong answer, not a better one.
   */
  it('rejects a regency outside the province already established', () => {
    expect(resolveKabupaten(INDEX, 'KUNINGAN', 'dki-jakarta')).toBeNull()
    expect(resolveKabupaten(INDEX, 'KUNINGAN', 'jawa-barat')?.code).toBe('32.08')
  })
})

describe('provinceOf', () => {
  it('reads the province straight from the region field', () => {
    expect(provinceOf(INDEX, 'Jawa Barat', 'GARUT')).toBe('jawa-barat')
  })

  /**
   * The ERP's Region Name holds a sales region, which is sometimes a province
   * and sometimes a town. Seven rows of the 2026-11 export name a town in both
   * fields, and before this fallback existed they made `npm run seed` throw.
   */
  it('falls back to the province of the regency the name points at', () => {
    expect(provinceOf(INDEX, 'Luwuk', 'LUWUK')).toBe('sulawesi-tengah')
  })

  // The region field is the ERP's own answer about the province, so a regency
  // in the city field must not be allowed to contradict it.
  it('lets the region field outrank a regency named in the city field', () => {
    expect(provinceOf(INDEX, 'DKI Jakarta', 'KUNINGAN')).toBe('dki-jakarta')
  })

  it('returns null when neither field names anything known', () => {
    expect(provinceOf(INDEX, 'Wakanda', 'WAKANDA')).toBeNull()
  })
})

describe('KOTA_ALIASES', () => {
  /**
   * An alias whose target no longer exists in the shipped boundaries fails
   * silently as "no match", which reads identically to a value nobody has
   * mapped yet. `provinces.ts` guards its own aliases by throwing at import;
   * this is the same guarantee, paid for in one test rather than at startup.
   */
  it('every target names a regency in the shipped areas', () => {
    const real = buildKabIndex(allAreas())
    const missing = [...KOTA_ALIASES.values()].filter((name) => resolveKabupaten(real, name) === null)
    expect(missing).toEqual([])
  })

  /** The seven rows that make `npm run seed` throw today. */
  it.each([
    ['CURUP', 'Curup', 'bengkulu'],
    ['MUARA BUNGO', 'Muara Bungo', 'jambi'],
    ['SIDRAP', 'Pangkajene Sidrap', 'sulawesi-selatan'],
    ['PANGKAJENE MAKASAR', 'Pangkajene Sidrap', 'sulawesi-selatan'],
    ['MASAMBA', 'Masamba', 'sulawesi-selatan'],
    ['LUWUK', 'Luwuk', 'sulawesi-tengah'],
    ['LUWU UTARA', 'Luwu Utara', 'sulawesi-selatan'],
  ])('places %s (region %s) in %s', (kota, region, province) => {
    const real = buildKabIndex(allAreas())
    const hit = resolveKabupaten(real, kota) ?? resolveKabupaten(real, region)
    expect(hit?.parentCode).toBe(province)
  })
})
