import { describe, it, expect } from 'vitest'
import { buildZoneSummary } from './zoneSummary'
import type { ZoneRow } from './zoneSummary'
import type { DrillState } from './useDrillDown'
import type { Marker } from '@/lib/zonasi/query/summarize'

let seq = 0

function marker(over: Partial<Marker> = {}): Marker {
  seq += 1
  return {
    id: `m${seq}`,
    kind: 'prospect',
    name: `Toko ${seq}`,
    lat: 0,
    lng: 0,
    provinceCode: 'jawa-barat',
    kabCode: '32.16',
    kecCode: null,
    located: 'exact',
    city: null,
    source: 'place',
    placeId: null,
    customerId: null,
    customerCode: null,
    placeKind: null,
    address: null,
    phone: null,
    website: null,
    rating: null,
    ratingCount: null,
    rawTypes: [],
    approximate: false,
    needsReview: false,
    origin: 'scrape',
    state: 'prospect-none',
    matchReason: null,
    matchMetres: null,
    score: null,
    visitVerdict: null,
    visitReason: null,
    ...over,
  }
}

const NATIONAL: DrillState = {
  level: 'province', areaCode: null, islandCode: null, salesAreaCode: null, grouping: 'area', trail: [],
}

const rowFor = (rows: ZoneRow[], code: string) =>
  rows.find((r) => r.code === code)

describe('buildZoneSummary — national', () => {
  it('breaks the country into islands', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-timur' }),
        marker({ provinceCode: 'riau', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })

    expect(s.title).toBe('Indonesia')
    expect(s.levelNoun).toBe('Pulau')
    expect(s.rows).toHaveLength(7)
    expect(s.rows.every((r) => r.kind === 'island')).toBe(true)
    expect(rowFor(s.rows, 'jawa')!.prospects).toBe(2)
    expect(rowFor(s.rows, 'sumatera')!.customers).toBe(1)
  })

  it('ranks untapped opportunity first and keeps empty islands', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'bali' }),
        marker({ provinceCode: 'bali' }),
        marker({ provinceCode: 'jawa-barat' }),
      ],
      drill: NATIONAL,
    })

    expect(s.rows[0].code).toBe('bali-nusra')
    expect(s.rows[1].code).toBe('jawa')
    expect(s.rows).toHaveLength(7)
    expect(s.rows.at(-1)!.prospects).toBe(0)
  })

  it('breaks a tie on customers, then on name', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'bali' }),
        marker({ provinceCode: 'bali', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })

    // Both have one prospect; Bali & Nusa Tenggara also has a customer.
    expect(s.rows[0].code).toBe('bali-nusra')
    expect(s.rows[1].code).toBe('jawa')
    // The five empty islands then sort by name.
    expect(s.rows.slice(2).map((r) => r.name)).toEqual([
      'Kalimantan', 'Maluku', 'Papua', 'Sulawesi', 'Sumatera',
    ])
  })

  it('excludes markers no polygon claimed', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-barat', located: 'none' }),
      ],
      drill: NATIONAL,
    })
    expect(rowFor(s.rows, 'jawa')!.prospects).toBe(1)
    expect(s.totals.prospects).toBe(1)
  })

  it('reconciles the totals with the rows', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'riau' }),
        marker({ provinceCode: 'riau', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })

    expect(s.totals.prospects).toBe(s.rows.reduce((n, r) => n + r.prospects, 0))
    expect(s.totals.customers).toBe(s.rows.reduce((n, r) => n + r.customers, 0))
    // 1 customer of 3 located markers.
    expect(s.totals.coverage).toBe(33)
  })

  it('scales share against the largest row', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'riau' }),
      ],
      drill: NATIONAL,
    })

    expect(rowFor(s.rows, 'jawa')!.share).toBe(1)
    expect(rowFor(s.rows, 'sumatera')!.share).toBeCloseTo(1 / 3)
    expect(rowFor(s.rows, 'papua')!.share).toBe(0)
  })

  it('flags an island with prospects and no customers as whitespace', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'riau' }),
        marker({ provinceCode: 'jawa-barat', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })
    expect(rowFor(s.rows, 'sumatera')!.whitespace).toBe(true)
    expect(rowFor(s.rows, 'jawa')!.whitespace).toBe(false)
  })

  it('survives an empty country', () => {
    const s = buildZoneSummary({ markers: [], drill: NATIONAL })
    expect(s.totals).toEqual({ prospects: 0, customers: 0, coverage: 0 })
    expect(s.rows.every((r) => r.share === 0)).toBe(true)
  })
})

describe('buildZoneSummary — deeper levels', () => {
  it('breaks an island into its provinces only', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'riau' }),
      ],
      drill: {
        level: 'province', areaCode: null, islandCode: 'jawa', salesAreaCode: null, grouping: 'area',
        trail: [{ kind: 'island', code: 'jawa', name: 'Jawa' }],
      },
    })

    expect(s.title).toBe('Jawa')
    expect(s.levelNoun).toBe('Provinsi')
    expect(s.rows).toHaveLength(6)
    expect(s.rows.every((r) => r.kind === 'area')).toBe(true)
    expect(rowFor(s.rows, 'jawa-barat')!.prospects).toBe(1)
    expect(rowFor(s.rows, 'riau')).toBeUndefined()
    // A prospect outside the island must not reach the totals.
    expect(s.totals.prospects).toBe(1)
  })

  it('breaks a province into its kabupaten', () => {
    const s = buildZoneSummary({
      markers: [marker({ provinceCode: 'jawa-barat', kabCode: '32.16' })],
      drill: {
        level: 'kabupaten',
        areaCode: 'jawa-barat',
        islandCode: 'jawa', salesAreaCode: null, grouping: 'area',
        trail: [],
      },
    })

    expect(s.title).toBe('Jawa Barat')
    expect(s.levelNoun).toBe('Kabupaten/Kota')
    expect(rowFor(s.rows, '32.16')!.prospects).toBe(1)
  })

  it('breaks a kabupaten into its kecamatan', () => {
    const s = buildZoneSummary({
      markers: [],
      drill: {
        level: 'kecamatan', areaCode: '32.16', islandCode: 'jawa', salesAreaCode: null, grouping: 'area', trail: [],
      },
    })

    expect(s.title).toBe('Bekasi')
    expect(s.levelNoun).toBe('Kecamatan')
    expect(s.rows.length).toBeGreaterThan(0)
    expect(s.totals.prospects).toBe(0)
  })
})
