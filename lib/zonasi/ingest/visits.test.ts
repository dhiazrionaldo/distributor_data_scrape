import { describe, it, expect } from 'vitest'
import { parseCoord, readCoord, kabKey, buildRegencyIndex, provinceOfRegency, classifyVisit, toRawCustomer, nearestPlace, linkStatusFor, SAME_BUILDING_METRES, findErpDuplicate, type VisitRow } from './visits'
import type { Located } from '@/lib/zonasi/geo/locate'
import { SAME_SITE_METRES, AUTO_THRESHOLD } from '@/lib/zonasi/match/link'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'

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
  it('reduces a name to its exact literal key', () => {
    expect(kabKey('KABUPATEN ACEH BARAT')).toBe('ACEHBARAT')
  })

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

function row(over: Partial<VisitRow> = {}): VisitRow {
  return {
    extId: 1, noToko: 'MT250001', namaOutlet: 'TOKO KACA CONTOH',
    namaPemilik: 'BUDI', alamat: 'JL CONTOH NO 1', noTlp: '021-1234',
    jenisUsaha: 'Retail', lat: '-6.3421395', lng: '106.724906',
    kotaName: 'KOTA JAKARTA TIMUR',
    ...over,
  }
}

const inJakarta: Located = {
  provinceCode: 'dki-jakarta', kabCode: '31.75', kecCode: '31.75.08',
  located: 'exact',
}
const inTangsel: Located = {
  provinceCode: 'banten', kabCode: '36.74', kecCode: '36.74.03',
  located: 'exact',
}

describe('classifyVisit', () => {
  it('accepts a row whose coordinate agrees with its regency', () => {
    const v = classifyVisit({
      row: row(), located: inJakarta, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Administrasi Jakarta Timur', erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'clean', lat: -6.3421395, lng: 106.724906,
      provinceCode: 'dki-jakarta', kabCode: '31.75', kecCode: '31.75.08',
      located: 'exact',
    })
  })

  // MT250001: address says East Jakarta, coordinate lands in South Tangerang.
  it('drops the coordinate when it contradicts the stated regency', () => {
    const v = classifyVisit({
      row: row(), located: inTangsel, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Tangerang Selatan', erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'dki-jakarta',
      issue: 'bentrok-kota', geoRegency: 'Kota Tangerang Selatan',
    })
  })

  // A different regency inside the same province is an ordinary border case.
  it('accepts a different regency within the same province', () => {
    const v = classifyVisit({
      row: row({ kotaName: 'KOTA JAKARTA SELATAN' }),
      located: inJakarta, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Administrasi Jakarta Timur', erpDuplicate: false,
    })
    expect(v.kind).toBe('clean')
  })

  it('falls back to the address when locate finds no area', () => {
    const v = classifyVisit({
      row: row({ kotaName: 'KOTA SINGKAWANG' }), located: null,
      statedProvince: 'kalimantan-barat', geoRegencyName: null,
      erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'kalimantan-barat',
      issue: 'wilayah-tidak-ditemukan', geoRegency: null,
    })
  })

  it('falls back to the address when the coordinate is outside Indonesia', () => {
    const v = classifyVisit({
      row: row({ lat: '6.2986637', lng: '106.9365214' }), located: null,
      statedProvince: 'dki-jakarta', geoRegencyName: null, erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'dki-jakarta',
      issue: 'luar-kotak-indonesia', geoRegency: null,
    })
  })

  it('falls back to the address when the coordinate is unreadable', () => {
    const v = classifyVisit({
      row: row({ lat: 'tidak ada', lng: null }), located: null,
      statedProvince: 'jawa-barat', geoRegencyName: null, erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'jawa-barat',
      issue: 'koordinat-tidak-terbaca', geoRegency: null,
    })
  })

  it('blocks a row with no usable coordinate and no resolvable province', () => {
    const v = classifyVisit({
      row: row({ lat: null, lng: null, kotaName: 'KOTA TIDAK ADA' }),
      located: null, statedProvince: null, geoRegencyName: null,
      erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'blocked', issue: 'provinsi-tidak-bisa-ditentukan', geoRegency: null,
    })
  })

  // MT250097 "PT. MULIA INDUSTRINDO" already exists as ERP 1101179.
  it('blocks a suspected ERP duplicate even when the coordinate is clean', () => {
    const v = classifyVisit({
      row: row(), located: inJakarta, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Administrasi Jakarta Timur', erpDuplicate: true,
    })
    expect(v).toEqual({
      kind: 'blocked', issue: 'dugaan-duplikat-erp',
      geoRegency: 'Kota Administrasi Jakarta Timur',
    })
  })

  // Nothing in the data proves the coordinate right when the name is unknown,
  // so an unverifiable row keeps its GPS rather than being thrown away.
  it('accepts a clean coordinate whose regency name cannot be verified', () => {
    const v = classifyVisit({
      row: row({ kotaName: 'KOTA TIDAK ADA' }), located: inJakarta,
      statedProvince: null, geoRegencyName: 'Kota Administrasi Jakarta Timur',
      erpDuplicate: false,
    })
    expect(v.kind).toBe('clean')
  })
})

describe('toRawCustomer', () => {
  it('maps every column the customers table needs', () => {
    expect(toRawCustomer(row({
      noToko: 'MT250006', namaOutlet: 'CV. MITRA JAYA ALUMINIUM',
      namaPemilik: 'SUGENG', alamat: 'JL. ALTERNATIF CIBUBUR NO.56',
      noTlp: '021-8765', kotaName: 'KOTA BEKASI',
    }), 'jawa-barat', null)).toEqual({
      code: 'MT250006',
      // The owner's name, which sales needs; `title` is otherwise unused here.
      title: 'SUGENG',
      name: 'CV. MITRA JAYA ALUMINIUM',
      // normalizeCompanyName strips the CV legal form and the punctuation.
      nameNorm: 'MITRA JAYA ALUMINIUM',
      addr1: 'JL. ALTERNATIF CIBUBUR NO.56',
      addr2: null, addr3: null,
      city: 'KOTA BEKASI',
      provinceCode: 'jawa-barat',
      postal: null,
      phone: '021-8765',
    })
  })

  it('uses the fallback city when MySQL has no regency', () => {
    const c = toRawCustomer(row({ kotaName: null }), 'dki-jakarta', 'Kota Administrasi Jakarta Timur')
    expect(c.city).toBe('Kota Administrasi Jakarta Timur')
  })

  // city is NOT NULL, so something must always land in it.
  it('falls back to an empty string, not null, when there is no city at all', () => {
    const c = toRawCustomer(row({ kotaName: null }), 'dki-jakarta', null)
    expect(c.city).toBe('')
    expect(c.city).not.toBeNull()
  })

  it('treats a whitespace-only regency name as missing and uses the fallback city', () => {
    const c = toRawCustomer(row({ kotaName: '  ' }), 'dki-jakarta', 'Kota Administrasi Jakarta Timur')
    expect(c.city).toBe('Kota Administrasi Jakarta Timur')
  })

  it('trims blank strings to null', () => {
    const c = toRawCustomer(row({ namaPemilik: '  ', alamat: '', noTlp: '   ' }), 'dki-jakarta', null)
    expect(c.title).toBeNull()
    expect(c.addr1).toBeNull()
    expect(c.phone).toBeNull()
  })
})

describe('linkStatusFor', () => {
  it('auto-links at the same building', () => {
    expect(linkStatusFor(0)).toBe('auto')
    expect(linkStatusFor(7)).toBe('auto')
    expect(linkStatusFor(SAME_BUILDING_METRES)).toBe('auto')
  })

  it('sends the same-site band to review', () => {
    expect(linkStatusFor(SAME_BUILDING_METRES + 0.1)).toBe('review')
    expect(linkStatusFor(119)).toBe('review')
    expect(linkStatusFor(SAME_SITE_METRES)).toBe('review')
  })

  it('writes no link beyond the same-site bound', () => {
    expect(linkStatusFor(SAME_SITE_METRES + 0.1)).toBeNull()
    expect(linkStatusFor(5000)).toBeNull()
  })
})

describe('nearestPlace', () => {
  const places = [
    { placeId: 'far', lat: -6.9000000, lng: 107.6000000 },
    { placeId: 'near', lat: -6.3421400, lng: 106.7249100 },
  ]

  it('returns the closest place and its distance', () => {
    const hit = nearestPlace(-6.3421395, 106.724906, places)
    expect(hit?.placeId).toBe('near')
    expect(hit?.metres).toBeLessThan(5)
  })

  it('returns null when there are no places', () => {
    expect(nearestPlace(-6.34, 106.72, [])).toBeNull()
  })
})

describe('findErpDuplicate', () => {
  const erp = [
    { code: '1101179', name: 'MULIA INDUSTRINDO Tbk', nameNorm: normalizeCompanyName('MULIA INDUSTRINDO Tbk') },
    { code: '1100251', name: 'BINTANG MULIA', nameNorm: normalizeCompanyName('BINTANG MULIA') },
    { code: '1100148', name: 'MULIA', nameNorm: normalizeCompanyName('MULIA') },
    { code: '1102677', name: 'BINTANG MAS JAYA', nameNorm: normalizeCompanyName('BINTANG MAS JAYA') },
  ]

  // The three real duplicates measured on 2026-10-07.
  it('finds an identical name regardless of province', () => {
    const hit = findErpDuplicate(normalizeCompanyName('PT. MULIA INDUSTRINDO, Tbk'), erp)
    expect(hit?.code).toBe('1101179')
    expect(hit?.score).toBeGreaterThanOrEqual(AUTO_THRESHOLD)
  })

  it('finds BINTANG MULIA', () => {
    expect(findErpDuplicate(normalizeCompanyName('BINTANG MULIA'), erp)?.code)
      .toBe('1100251')
  })

  // normalizeCompanyName strips UD as a legal form, so "MULIA UD" reduces to
  // "MULIA" and scores 1.00. Probably a different company 588 km away — which
  // is exactly why a human decides rather than the script.
  it('flags MULIA UD, leaving the judgement to a human', () => {
    expect(findErpDuplicate(normalizeCompanyName('MULIA UD'), erp)?.code)
      .toBe('1100148')
  })

  it('ignores a partial overlap below the auto threshold', () => {
    // "BINTANG MAS" vs "BINTANG MAS JAYA" scores 0.67.
    expect(findErpDuplicate(normalizeCompanyName('BINTANG MAS'), erp)).toBeNull()
  })

  it('ignores an unrelated name', () => {
    expect(findErpDuplicate(normalizeCompanyName('TOKO KACA OBOR'), erp)).toBeNull()
  })

  it('returns null against an empty ERP list', () => {
    expect(findErpDuplicate('APA SAJA', [])).toBeNull()
  })

  it('returns the highest-scoring candidate when several pass', () => {
    // Two candidates both pass the 0.85 threshold: the lower-scoring comes
    // first in the array to test that the function picks the best, not the first.
    // Target is 6 tokens, candidate A adds one more (score 6/7 = 0.857),
    // candidate B is exact (score 1.0).
    const target = normalizeCompanyName('BINTANG MULIA JAYA KACA UTAMA SENTOSA')
    const hit = findErpDuplicate(target, [
      { code: 'A', name: 'BINTANG MULIA JAYA KACA UTAMA SENTOSA ABADI', nameNorm: normalizeCompanyName('BINTANG MULIA JAYA KACA UTAMA SENTOSA ABADI') },
      { code: 'B', name: 'BINTANG MULIA JAYA KACA UTAMA SENTOSA', nameNorm: normalizeCompanyName('BINTANG MULIA JAYA KACA UTAMA SENTOSA') },
    ])
    expect(hit?.code).toBe('B')
    expect(hit?.score).toBe(1.0)
  })

  it('returns null for an empty name', () => {
    expect(findErpDuplicate('', erp)).toBeNull()
  })
})
