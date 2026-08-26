import { describe, it, expect } from 'vitest'
import { allProvinces, resolveProvince, provinceName } from './provinces'

// Every distinct `Region Name` in Data Customer Lokal MGF.xlsx (20 values).
const REGION_NAMES = [
  'DKI Jakarta', 'Jawa Barat', 'Jawa Timur', 'Jawa Tengah', 'Banten',
  'Sumatera Utara', 'Sulawesi Selatan', 'Riau', 'Sulawesi Tengah', 'Bali',
  'Sumatera Barat', 'Lampung', 'Sumatera Selatan', 'Kalimantan Barat',
  'Kalimantan Timur', 'Sulawesi Utara', 'Kalimantan Selatan', 'Jambi',
  'Sulawesi Tenggara', 'Bangka Belitung',
]

describe('allProvinces', () => {
  it('returns all 38 provinces from the shipped GeoJSON', () => {
    expect(allProvinces()).toHaveLength(38)
  })

  it('gives every province a non-empty code and name', () => {
    for (const p of allProvinces()) {
      expect(p.code).toMatch(/^[a-z0-9-]+$/)
      expect(p.name.length).toBeGreaterThan(0)
    }
  })

  it('has unique codes', () => {
    const codes = allProvinces().map((p) => p.code)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('keeps the six Papua provinces distinct', () => {
    // The shipped GeoJSON reuses KODE_PROV 91 for four of these and 92 for
    // two, which is why the slug is the key rather than the numeric code.
    const papua = allProvinces().filter((p) => p.name.startsWith('Papua'))
    expect(papua).toHaveLength(6)
    expect(new Set(papua.map((p) => p.code)).size).toBe(6)
    expect(new Set(papua.map((p) => p.bpsCode)).size).toBeLessThan(6)
  })
})

describe('resolveProvince', () => {
  // This is the highest-value test in the suite. Every one of these values
  // appears in the real customer file; an unresolved value means customers
  // silently vanish from the map.
  it.each(REGION_NAMES)('resolves Region Name %s', (raw) => {
    const code = resolveProvince(raw)
    expect(code, `unresolved: ${raw}`).not.toBeNull()
    expect(provinceName(code!)).not.toBeNull()
  })

  it('resolves the Bangka Belitung alias to Kepulauan Bangka Belitung', () => {
    expect(provinceName(resolveProvince('Bangka Belitung')!)).toBe(
      'Kepulauan Bangka Belitung',
    )
  })

  it('is case and punctuation insensitive', () => {
    const target = resolveProvince('Jawa Barat')
    expect(resolveProvince('JAWA BARAT')).toBe(target)
    expect(resolveProvince('  jawa   barat ')).toBe(target)
  })

  it('resolves messy Kota values that carry a province suffix', () => {
    expect(resolveProvince('MAKASSAR - SULAWESI SELATAN')).toBe(
      resolveProvince('Sulawesi Selatan'),
    )
    expect(resolveProvince('KOTA BANDUNG, JAWA BARAT')).toBe(
      resolveProvince('Jawa Barat'),
    )
  })

  it('resolves DKI Jakarta spelling variants', () => {
    const jkt = resolveProvince('DKI Jakarta')
    expect(resolveProvince('DKI JAKARTA RAYA')).toBe(jkt)
    expect(resolveProvince('Jakarta')).toBe(jkt)
  })

  it('returns null for unknown or empty input', () => {
    expect(resolveProvince('Wakanda')).toBeNull()
    expect(resolveProvince('')).toBeNull()
    expect(resolveProvince(null)).toBeNull()
    expect(resolveProvince(undefined)).toBeNull()
  })
})
