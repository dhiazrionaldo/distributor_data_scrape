import { describe, it, expect } from 'vitest'
import { parseCoord, readCoord, kabKey, buildRegencyIndex, provinceOfRegency } from './visits'

describe('parseCoord', () => {
  it('reads a plain decimal', () => {
    expect(parseCoord('-6.2665789')).toBe(-6.2665789)
  })

  // MT250043 "TOKO KACA OBOR" is stored as "-6.188951," in production.
  it('tolerates a trailing comma', () => {
    expect(parseCoord('-6.188951,')).toBe(-6.188951)
  })

  it('tolerates a comma used as the decimal separator', () => {
    expect(parseCoord('-6,188951')).toBe(-6.188951)
  })

  it('tolerates surrounding whitespace', () => {
    expect(parseCoord('  106.7400084 ')).toBe(106.7400084)
  })

  it('rejects null, undefined and empty', () => {
    expect(parseCoord(null)).toBeNull()
    expect(parseCoord(undefined)).toBeNull()
    expect(parseCoord('')).toBeNull()
    expect(parseCoord('   ')).toBeNull()
  })

  it('rejects text', () => {
    expect(parseCoord('tidak ada')).toBeNull()
  })
})

describe('readCoord', () => {
  it('accepts a coordinate inside Indonesia', () => {
    expect(readCoord('-6.2665789', '106.810206')).toEqual({
      lat: -6.2665789, lng: 106.810206,
    })
  })

  it('reports an unparseable coordinate', () => {
    expect(readCoord('tidak ada', '106.81')).toBe('koordinat-tidak-terbaca')
    expect(readCoord(null, null)).toBe('koordinat-tidak-terbaca')
  })

  // MT260103 "KODA GLASS" lost its minus sign, so it lands in the sea.
  it('reports a coordinate outside the Indonesia box', () => {
    expect(readCoord('6.2986637', '106.9365214')).toBe('luar-kotak-indonesia')
  })

  it('accepts the box edges', () => {
    expect(readCoord('6.1', '94.9')).toEqual({ lat: 6.1, lng: 94.9 })
    expect(readCoord('-11.2', '141.1')).toEqual({ lat: -11.2, lng: 141.1 })
  })
})

describe('kabKey', () => {
  it('strips the KABUPATEN prefix', () => {
    expect(kabKey('KABUPATEN ACEH BARAT')).toBe(kabKey('Aceh Barat'))
  })

  it('normalizes DKI city spellings (KOTA vs KOTA ADMINISTRASI)', () => {
    expect(kabKey('KOTA JAKARTA TIMUR'))
      .toBe(kabKey('Kota Administrasi Jakarta Timur'))
  })

  // areas keeps the Kota prefix on some names, so stripping must be symmetric.
  it('matches Kota Banda Aceh from either spelling', () => {
    expect(kabKey('KOTA BANDA ACEH')).toBe(kabKey('Kota Banda Aceh'))
  })

  // The two production mismatches this function exists to close.
  it('ignores the word DAN', () => {
    expect(kabKey('KABUPATEN PANGKAJENE DAN KEPULAUAN'))
      .toBe(kabKey('Pangkajene Kepulauan'))
  })

  it('ignores spacing differences', () => {
    expect(kabKey('KABUPATEN MUKOMUKO')).toBe(kabKey('Muko Muko'))
  })

  it('ignores punctuation', () => {
    expect(kabKey('Kab. Bandung')).toBe(kabKey('BANDUNG'))
  })

  it('does not collapse two genuinely different regencies', () => {
    expect(kabKey('KOTA BEKASI')).not.toBe(kabKey('KABUPATEN BEKASI'))
  })
})

describe('provinceOfRegency', () => {
  const index = buildRegencyIndex([
    { name: 'Kota Bekasi', level: 'kabupaten', parentCode: 'jawa-barat' },
    { name: 'Pangkajene Kepulauan', level: 'kabupaten', parentCode: 'sulawesi-selatan' },
    { name: 'Muko Muko', level: 'kabupaten', parentCode: 'bengkulu' },
    { name: 'Jawa Barat', level: 'province', parentCode: null },
  ])

  it('resolves a regency to its province', () => {
    expect(provinceOfRegency(index, 'KOTA BEKASI')).toBe('jawa-barat')
  })

  it('resolves the two awkward spellings', () => {
    expect(provinceOfRegency(index, 'KABUPATEN PANGKAJENE DAN KEPULAUAN'))
      .toBe('sulawesi-selatan')
    expect(provinceOfRegency(index, 'KABUPATEN MUKOMUKO')).toBe('bengkulu')
  })

  it('returns null for an unknown or missing name', () => {
    expect(provinceOfRegency(index, 'KOTA TIDAK ADA')).toBeNull()
    expect(provinceOfRegency(index, null)).toBeNull()
    expect(provinceOfRegency(index, '')).toBeNull()
  })

  // Province rows must not pollute a regency lookup.
  it('indexes only kabupaten rows', () => {
    expect(provinceOfRegency(index, 'JAWA BARAT')).toBeNull()
  })

  // The following three regencies are not in the test index because they are
  // handled by the alias map: name changes (Pasangkayu, Toba) and spelling
  // differences (Kepulauan Seribu). These tests verify the aliases work.
  it('resolves KABUPATEN KEPULAUAN SERIBU via alias', () => {
    expect(provinceOfRegency(index, 'KABUPATEN KEPULAUAN SERIBU')).toBe('dki-jakarta')
  })

  it('resolves KABUPATEN MAMUJU UTARA via alias (renamed Pasangkayu in 2017)', () => {
    expect(provinceOfRegency(index, 'KABUPATEN MAMUJU UTARA')).toBe('sulawesi-barat')
  })

  it('resolves KABUPATEN TOBA SAMOSIR via alias (renamed Toba in 2020)', () => {
    expect(provinceOfRegency(index, 'KABUPATEN TOBA SAMOSIR')).toBe('sumatera-utara')
  })
})
