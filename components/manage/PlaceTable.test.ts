import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The server actions pull in the database; nothing here submits anything.
vi.mock('@/app/manage/actions', () => ({
  setTag: vi.fn(), searchCustomers: vi.fn(), removePlace: vi.fn(),
  revertPlace: vi.fn(), savePlace: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// The filters live in the URL, which needs a router this renderer has not got.
vi.mock('./useUrlParams', () => ({
  useUrlParams: () => ({ push: () => {}, pending: false }),
}))

import {
  PlaceTable, ROW_MENU_COPY, offersRegister, type PlaceTableRow,
} from './PlaceTable'
import type { PlaceTag } from './TagControl'

const tagOf = (over: Partial<PlaceTag>): PlaceTag => ({
  status: 'auto', state: 'customer-auto', customerId: 7, customerName: 'PT Kaca',
  reason: null, decidedAt: null, ...over,
})

const row = (over: Partial<PlaceTableRow> = {}): PlaceTableRow => ({
  placeId: 'P1', name: 'Toko Kaca', address: 'Jl. Test 1', city: 'Jakarta',
  areaName: 'Jakarta Pusat', provinceCode: 'dki-jakarta', kind: 'retail',
  rating: null, ratingCount: null, phone: null, lat: -6.2, lng: 106.8, edited: false,
  tag: null, visit: null, ...over,
})

const html = (rows: PlaceTableRow[]) =>
  renderToStaticMarkup(createElement(PlaceTable, {
    rows, provinces: [{ code: 'dki-jakarta', name: 'DKI Jakarta' }],
    total: rows.length, pageNum: 1, pages: 1, perPage: 50,
    query: '', prov: '', kind: '', tag: '', kelayakan: '',
  }))

// The reported bug: "Tandai Customer" opened a picker of customers that
// already exist, so no amount of tagging ever grew Data Customer. The menu now
// leads with registering the prospect as a customer of its own.
describe('row menu offers', () => {
  it('leads with registering the prospect, not with picking a customer', () => {
    expect(ROW_MENU_COPY.register).toBe('Daftarkan jadi Customer MGF…')
  })

  it('says plainly that the other item picks an existing customer', () => {
    expect(ROW_MENU_COPY.linkExisting).toBe('Hubungkan ke Customer yang ada…')
    expect(ROW_MENU_COPY.relink).toBe('Ganti Customer…')
  })

  it('offers registration to a place nobody has ruled on', () => {
    expect(offersRegister('prospect-none')).toBe(true)
  })

  // Rejecting says "not that customer", not "not a customer at all", so this
  // is exactly the row that may still become one in its own right.
  it('offers registration to a rejected place', () => {
    expect(offersRegister('prospect-rejected')).toBe(true)
  })

  // A suggestion already names an ERP customer; registering would mint a
  // second row for the same business. The Status cell offers Konfirmasi/Tolak
  // instead, and registration comes back once the suggestion is rejected.
  // Same predicate the server applies in registerAsCustomer, so the menu
  // cannot offer something the write would refuse.
  it('withholds registration from a place that is already a customer', () => {
    expect(offersRegister('customer-auto')).toBe(false)
    expect(offersRegister('customer-review')).toBe(false)
    expect(offersRegister('customer-confirmed')).toBe(false)
  })
})

describe('PlaceTable', () => {
  it('gives the reason a column of its own', () => {
    const out = html([row()])
    expect(out).toContain('>Alasan<')
  })

  it('prints the reason beside the status it explains', () => {
    const out = html([row({
      tag: tagOf({
        status: 'rejected', state: 'prospect-rejected',
        reason: 'Sudah tutup sejak 2025', decidedAt: '2026-10-28T01:02:07.311Z',
      }),
    })])
    expect(out).toContain('Bukan Customer')
    expect(out).toContain('Sudah tutup sejak 2025')
  })

  // Every header must have a cell under it, in both responsive variants, or
  // the Alasan column would shift every row's remaining cells sideways.
  it('keeps one cell per header, including the hidden-on-mobile ones', () => {
    const out = html([row()])
    const headers = out.match(/<th\b/g)?.length ?? 0
    const cells = out.match(/<td\b/g)?.length ?? 0
    // Checkbox, Nama usaha, Wilayah, Jenis, Rating Google, Status, Alasan, Kelayakan, Aksi.
    expect(headers).toBe(9)
    expect(cells).toBe(headers)
  })
})
