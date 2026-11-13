import { describe, it, expect } from 'vitest'
import { buildZoneSummary, summarizeHalfKabupaten } from './zoneSummary'
import { salesAreaByCode } from '@/lib/zonasi/geo/salesAreas'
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
    // A prospect marker always carries a trade in production, and only a
    // distributor counts towards `prospects`.
    placeKind: 'distributor',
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

// The island grouping: these tests assert on islands, which is no longer the
// default national view.
const BY_ISLAND: DrillState = { ...NATIONAL, grouping: 'pulau' }

const rowFor = (rows: ZoneRow[], code: string) =>
  rows.find((r) => r.code === code)

describe('buildZoneSummary — national, by island', () => {
  it('breaks the country into islands', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-timur' }),
        marker({ provinceCode: 'riau', kind: 'customer' }),
      ],
      drill: BY_ISLAND,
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
      drill: BY_ISLAND,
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
      drill: BY_ISLAND,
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
      drill: BY_ISLAND,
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
      drill: BY_ISLAND,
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
      drill: BY_ISLAND,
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
      drill: BY_ISLAND,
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

const national = (over: Partial<DrillState> = {}): DrillState => ({ ...NATIONAL, ...over })
const mk = (provinceCode: string, over: Partial<Marker> = {}): Marker =>
  marker({ provinceCode, kabCode: null, ...over })

describe('the national grouping', () => {
  const markers = [
    mk('dki-jakarta'),
    mk('jawa-tengah'),
    mk('kalimantan-barat'),
    mk('riau'),
    mk('maluku-utara'),
  ]

  it('shows the four areas by default', () => {
    const s = buildZoneSummary({ markers, drill: national() })
    expect(s.levelNoun).toBe('Area')
    expect(s.rows.map((r) => r.code).sort()).toEqual([
      'area-1', 'area-2', 'area-3', 'area-4',
    ])
    expect(s.rows.every((r) => r.kind === 'salesArea')).toBe(true)
  })

  it('still shows the seven islands when that grouping is chosen', () => {
    const s = buildZoneSummary({ markers, drill: national({ grouping: 'pulau' }) })
    expect(s.levelNoun).toBe('Pulau')
    expect(s.rows).toHaveLength(7)
  })

  // The property the whole design rests on: two ways of cutting the same
  // country must report the same country.
  it('reports the same totals whichever grouping is chosen', () => {
    const byArea = buildZoneSummary({ markers, drill: national() })
    const byIsland = buildZoneSummary({ markers, drill: national({ grouping: 'pulau' }) })
    expect(byArea.totals).toEqual(byIsland.totals)
    expect(byArea.totals.prospects).toBe(5)
  })

  it('offers both groupings to choose between', () => {
    const s = buildZoneSummary({ markers, drill: national() })
    expect(s.groupings.map((g) => g.code)).toEqual(['area', 'pulau'])
    expect(s.grouping).toBe('area')
  })
})

describe('an open sales area', () => {
  const markers = [
    mk('dki-jakarta', { kabCode: '31.71' }),
    mk('jawa-barat', { kabCode: '32.75' }),  // Kota Bekasi - Jabodetabek
    mk('jawa-barat', { kabCode: '32.73' }),  // Kota Bandung - outside
    mk('banten', { kabCode: '36.74' }),      // Tangsel - Jabodetabek
    mk('jawa-tengah'),                        // Area 2, must not leak in
  ]

  it('breaks Area 1 into its provinces', () => {
    const s = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'area-1' }),
    })
    expect(s.title).toBe('Area 1')
    expect(s.rows.map((r) => r.code).sort()).toEqual([
      'banten', 'dki-jakarta', 'jawa-barat',
    ])
    expect(s.totals.prospects).toBe(4)
  })

  it('offers the Jabodetabek grouping only inside Area 1', () => {
    const one = buildZoneSummary({ markers, drill: national({ salesAreaCode: 'area-1' }) })
    expect(one.groupings.map((g) => g.code)).toEqual(['provinsi', 'jabodetabek'])

    const two = buildZoneSummary({ markers, drill: national({ salesAreaCode: 'area-2' }) })
    expect(two.groupings).toEqual([])
  })

  it('splits Area 1 into Jabodetabek and the rest', () => {
    const s = buildZoneSummary({
      markers,
      drill: national({ salesAreaCode: 'area-1', grouping: 'jabodetabek' }),
    })
    const by = new Map(s.rows.map((r) => [r.code, r.prospects]))
    expect(by.get('jabodetabek')).toBe(3)       // DKI + Kota Bekasi + Tangsel
    expect(by.get('luar-jabodetabek')).toBe(1)  // Kota Bandung
  })

  // Exhaustive, which is why the header can be trusted.
  it('adds up to the same Area 1 either way', () => {
    const byProvince = buildZoneSummary({ markers, drill: national({ salesAreaCode: 'area-1' }) })
    const bySplit = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'area-1', grouping: 'jabodetabek' }),
    })
    expect(bySplit.totals).toEqual(byProvince.totals)
  })

  it('breaks Jabodetabek into its kabupaten', () => {
    const s = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'jabodetabek' }),
    })
    expect(s.title).toBe('Jabodetabek')
    expect(s.levelNoun).toBe('Kabupaten/Kota')
    expect(s.rows.some((r) => r.code === '32.75')).toBe(true)
    expect(s.rows.some((r) => r.code === '32.73')).toBe(false)
    // Same count as the Jabodetabek half of the Area 1 split.
    expect(s.totals.prospects).toBe(3)
    expect(s.rows.find((r) => r.code === '32.75')!.name).not.toBe('32.75')
  })

  it('keeps Jabodetabek kabupaten that hold no marker', () => {
    const s = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'jabodetabek' }),
    })
    const empty = s.rows.filter((r) => r.prospects === 0 && r.customers === 0)
    expect(empty.length).toBeGreaterThan(0)
    // Every row is a Jabodetabek member; none is outside.
    expect(s.rows.some((r) => r.code === '32.73')).toBe(false)
  })

  it('breaks Luar Jabodetabek into the remaining kabupaten', () => {
    const s = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'luar-jabodetabek' }),
    })
    expect(s.title).toBe('Luar Jabodetabek')
    expect(s.totals.prospects).toBe(1)
    expect(s.rows.some((r) => r.code === '32.73' && r.prospects === 1)).toBe(true)
    expect(s.rows.some((r) => r.code === '32.75')).toBe(false)
    expect(s.rows.some((r) => r.prospects === 0)).toBe(true)
  })

  it('ignores a Jabodetabek grouping outside Area 1', () => {
    const s = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'area-3', grouping: 'jabodetabek' }),
    })
    expect(s.levelNoun).toBe('Provinsi')
    expect(s.rows.every((r) => r.code !== 'jabodetabek' && r.code !== 'luar-jabodetabek')).toBe(true)
    expect(s.groupings).toEqual([])
  })
})

describe('markers no polygon claimed', () => {
  it('leaves them out of every grouping', () => {
    const s = buildZoneSummary({
      markers: [mk('dki-jakarta'), mk('dki-jakarta', { located: 'none' })],
      drill: national(),
    })
    expect(s.totals.prospects).toBe(1)
  })
})

describe('summarizeHalfKabupaten', () => {
  it('returns kabupaten codes with real counts, not provinces', () => {
    const ms = [
      marker({ provinceCode: 'dki-jakarta', kabCode: '31.71' }),
      marker({ provinceCode: 'jawa-barat', kabCode: '32.75' }),
      marker({ provinceCode: 'jawa-barat', kabCode: '32.73' }),
    ]
    const rows = summarizeHalfKabupaten(ms, salesAreaByCode('jabodetabek')!)
    expect(rows.every((r) => r.level === 'kabupaten')).toBe(true)
    expect(rows.find((r) => r.code === '32.75')?.prospects).toBe(1)
    expect(rows.some((r) => r.code === '32.73')).toBe(false)
    expect(rows.reduce((n, r) => n + r.prospects, 0)).toBe(2)
    const luar = summarizeHalfKabupaten(ms, salesAreaByCode('luar-jabodetabek')!)
    expect(luar.find((r) => r.code === '32.73')?.prospects).toBe(1)
    expect(luar.some((r) => r.code === '32.75')).toBe(false)
  })
})
