import { describe, it, expect } from 'vitest'
import { EXPORT_COLUMNS, selectExportMarkers, toExportRow } from './rows'
import type { Marker } from '../query/summarize'
import type { Origin } from '../origin'

const ALL_ORIGINS: Origin[] = ['erp', 'visit', 'manual', 'scrape']

function marker(over: Partial<Marker> = {}): Marker {
  return {
    id: 'p1',
    kind: 'prospect',
    name: 'Toko Kaca Sumber',
    lat: -6.2,
    lng: 106.8,
    provinceCode: 'jawa-barat',
    kabCode: null,
    kecCode: null,
    located: 'exact',
    city: null,
    source: 'place',
    origin: 'scrape',
    state: 'prospect-none',
    matchReason: null,
    matchMetres: null,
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
    ...over,
  } as Marker
}

describe('selectExportMarkers', () => {
  it('keeps only the provinces that were asked for', () => {
    const out = selectExportMarkers(
      [
        marker({ id: 'a', provinceCode: 'jawa-barat' }),
        marker({ id: 'b', provinceCode: 'jawa-timur' }),
        marker({ id: 'c', provinceCode: 'bali' }),
      ],
      { provinces: ['jawa-barat', 'bali'], origins: ALL_ORIGINS },
    )
    expect(out.map((m) => m.id).sort()).toEqual(['a', 'c'])
  })

  it('keeps only the origins that were asked for', () => {
    const out = selectExportMarkers(
      [
        marker({ id: 'a', origin: 'erp' }),
        marker({ id: 'b', origin: 'visit' }),
        marker({ id: 'c', origin: 'manual' }),
        marker({ id: 'd', origin: 'scrape' }),
      ],
      { provinces: ['jawa-barat'], origins: ['erp', 'scrape'] },
    )
    expect(out.map((m) => m.id).sort()).toEqual(['a', 'd'])
  })

  // An empty box means an empty file, for both lists. "Nothing ticked, nothing
  // exported" is the only reading a user can predict from the dialog.
  it('returns nothing when no province is picked', () => {
    expect(selectExportMarkers([marker()], { provinces: [], origins: ALL_ORIGINS })).toEqual([])
  })

  it('returns nothing when no origin is picked', () => {
    expect(selectExportMarkers([marker()], { provinces: ['jawa-barat'], origins: [] })).toEqual([])
  })

  it('sorts by province, then kabupaten, then name', () => {
    const out = selectExportMarkers(
      [
        marker({ id: 'bandung-z', provinceCode: 'jawa-barat', kabCode: '32.73', name: 'Zamrud Kaca' }),
        marker({ id: 'bali-a', provinceCode: 'bali', kabCode: '51.71', name: 'Aneka Kaca' }),
        marker({ id: 'bandung-a', provinceCode: 'jawa-barat', kabCode: '32.73', name: 'Aneka Kaca' }),
        marker({ id: 'bekasi-a', provinceCode: 'jawa-barat', kabCode: '32.75', name: 'Aneka Kaca' }),
      ],
      { provinces: ['jawa-barat', 'bali'], origins: ALL_ORIGINS },
    )
    expect(out.map((m) => m.id)).toEqual(['bali-a', 'bandung-a', 'bandung-z', 'bekasi-a'])
  })

  it('does not reorder the array it was given', () => {
    const input = [
      marker({ id: 'z', name: 'Zamrud' }),
      marker({ id: 'a', name: 'Aneka' }),
    ]
    selectExportMarkers(input, { provinces: ['jawa-barat'], origins: ALL_ORIGINS })
    expect(input.map((m) => m.id)).toEqual(['z', 'a'])
  })
})

describe('toExportRow', () => {
  it('names the origin the way the filter rail does', () => {
    expect(toExportRow(marker({ origin: 'visit' })).asal).toBe('Kunjungan Marketing')
  })

  it('resolves province, kabupaten and kecamatan to their names', () => {
    const row = toExportRow(marker({
      provinceCode: 'jawa-barat',
      kabCode: '32.73',
      kecCode: '32.73.28',
    }))
    expect(row.provinsi).toBe('Jawa Barat')
    expect(row.kabupaten).toBe('Kota Bandung')
    expect(row.kecamatan).toBe('Panyileukan')
  })

  it('leaves a region blank rather than printing its code', () => {
    const row = toExportRow(marker({ kabCode: null, kecCode: 'nowhere' }))
    expect(row.kabupaten).toBeNull()
    expect(row.kecamatan).toBeNull()
  })

  it('links a scraped place by its place_id', () => {
    const row = toExportRow(marker({ placeId: 'ChIJabc' }))
    expect(row.maps).toContain('query_place_id=ChIJabc')
  })

  it('falls back to coordinates for a customer with no place_id', () => {
    const row = toExportRow(marker({ placeId: null, lat: -6.2, lng: 106.8 }))
    expect(row.maps).toContain(encodeURIComponent('-6.2,106.8'))
    expect(row.maps).not.toContain('query_place_id')
  })

  it('carries the customer code, address, phone and rating', () => {
    const row = toExportRow(marker({
      customerCode: 'MT250001',
      address: 'Jl. Merdeka 1',
      phone: '021-555',
      rating: 4.5,
    }))
    expect(row).toMatchObject({
      nama: 'Toko Kaca Sumber',
      kode: 'MT250001',
      alamat: 'Jl. Merdeka 1',
      telepon: '021-555',
      rating: 4.5,
    })
  })
})

describe('EXPORT_COLUMNS', () => {
  it('describes every field of a row, in sheet order', () => {
    const row = toExportRow(marker())
    expect(EXPORT_COLUMNS.map((c) => c.key)).toEqual([
      'nama', 'asal', 'kode', 'provinsi', 'kabupaten', 'kecamatan',
      'alamat', 'telepon', 'rating', 'maps', 'status', 'alasan',
    ])
    expect(EXPORT_COLUMNS.every((c) => c.key in row)).toBe(true)
  })

  it('heads each column in Indonesian', () => {
    expect(EXPORT_COLUMNS[0]).toMatchObject({ key: 'nama', header: 'Nama' })
    expect(EXPORT_COLUMNS.at(-1)).toMatchObject({ key: 'alasan', header: 'Alasan' })
  })

  // Appended, never inserted: someone's filter or VLOOKUP is pointed at these
  // positions, and a sheet that silently shifts its columns breaks it.
  it('leaves the columns that existed before Status where they were', () => {
    expect(EXPORT_COLUMNS.slice(0, 10).map((c) => c.key)).toEqual([
      'nama', 'asal', 'kode', 'provinsi', 'kabupaten', 'kecamatan',
      'alamat', 'telepon', 'rating', 'maps',
    ])
  })
})

describe('the status and reason columns', () => {
  it.each([
    ['customer-confirmed', 'Customer MKR (dikonfirmasi)'],
    ['customer-auto', 'Customer MKR (perlu konfirmasi)'],
    ['customer-review', 'Customer MKR (perlu dicek)'],
    ['prospect-rejected', 'Prospek (bukan Customer)'],
    ['prospect-none', 'Prospek'],
  ] as const)('says %s as "%s"', (state, label) => {
    expect(toExportRow(marker({ state })).status).toBe(label)
  })

  // Its state is 'prospect-none' only because it has no `matches` row. Calling
  // an ERP customer a prospect in the one column a reader filters by would
  // misstate the business.
  it('does not call a customer with no scraped place a prospect', () => {
    const row = toExportRow(marker({ source: 'customer', kind: 'customer', state: 'prospect-none' }))
    expect(row.status).toBe('Customer MKR (data ERP)')
    expect(row.status).not.toContain('Prospek')
  })

  it('carries the reason the operator typed', () => {
    const row = toExportRow(marker({
      state: 'prospect-rejected', matchReason: 'Sudah tutup sejak 2025',
    }))
    expect(row.alasan).toBe('Sudah tutup sejak 2025')
  })

  it('leaves the reason blank when nobody wrote one', () => {
    expect(toExportRow(marker()).alasan).toBeNull()
  })
})
