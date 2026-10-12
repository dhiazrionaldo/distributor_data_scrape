import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The server actions pull in the database; the cell under test never calls them.
vi.mock('@/app/manage/actions', () => ({ setTag: vi.fn(), searchCustomers: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { TagStatus, type PlaceTag } from './TagControl'

const html = (tag: PlaceTag | null) =>
  renderToStaticMarkup(createElement(TagStatus, { placeId: 'P1', placeName: 'Toko Kaca', tag }))

describe('TagStatus', () => {
  it('shows a live confirmed match as Customer MKR', () => {
    const out = html({
      status: 'confirmed', state: 'customer-confirmed', customerId: 7, customerName: 'PT Kaca',
    })
    expect(out).toContain('Customer MKR')
    expect(out).toContain('var(--marker-customer)')
  })

  // The page derives `state` with markerStateOf; a confirmed match whose
  // customer was deleted arrives here as `prospect-none` with status still
  // `confirmed`. The cards and the map call it a prospect, so this must too.
  it('does not render a confirmed match to a deleted customer as a customer', () => {
    const out = html({
      status: 'confirmed', state: 'prospect-none', customerId: 99, customerName: null,
    })
    expect(out).not.toContain('Customer MKR')
    expect(out).not.toContain('var(--marker-customer)')
    expect(out).toContain('Belum dikonfirmasi')
  })

  it('shows a rejection as Bukan Customer, even though its customer is gone', () => {
    const out = html({
      status: 'rejected', state: 'prospect-rejected', customerId: null, customerName: null,
    })
    expect(out).toContain('Bukan Customer')
  })

  it('asks about a live suggestion', () => {
    const out = html({
      status: 'auto', state: 'customer-auto', customerId: 7, customerName: 'PT Kaca',
    })
    expect(out).toContain('Perlu konfirmasi')
  })
})
