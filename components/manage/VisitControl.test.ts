import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The server action pulls in the database; the cell under test never calls it.
vi.mock('@/app/manage/actions', () => ({ setVisitVerdict: vi.fn(), visitHistory: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { VisitCell, VISIT_COPY, type PlaceVisit } from './VisitControl'
import type { MarkerState } from '@/lib/zonasi/matchState'

const visit = (over: Partial<PlaceVisit> = {}): PlaceVisit => ({
  verdict: 'layak', reason: 'banyak ulasan, dekat gudang',
  decidedAt: '2026-11-02T01:00:00.000Z', ...over,
})

const html = (state: MarkerState, v: PlaceVisit | null) =>
  renderToStaticMarkup(createElement(VisitCell, {
    placeId: 'P1', placeName: 'Toko Kaca', state, visit: v,
  }))

describe('VisitCell', () => {
  it('offers both decisions when nobody has ruled', () => {
    const out = html('prospect-none', null)
    expect(out).toContain('Belum diputuskan')
    expect(out).toContain('Layak')
    expect(out).toContain('Tidak layak')
  })

  it('shows a worthy ruling with its reason and date', () => {
    const out = html('prospect-none', visit())
    expect(out).toContain('Layak dikunjungi')
    expect(out).toContain('banyak ulasan, dekat gudang')
    expect(out).toContain('2 Nov')
  })

  it('shows an unworthy ruling as hidden from the map', () => {
    const out = html('prospect-rejected', visit({ verdict: 'tidak_layak', reason: 'sudah tutup' }))
    expect(out).toContain('Tidak layak dikunjungi')
    expect(out).toContain('sudah tutup')
    expect(out).toContain('Disembunyikan dari peta')
  })

  // A customer is always worth visiting, so the axis does not apply and must
  // not be offered — the same rule hiddenFromMap enforces on the map.
  it('does not offer the decision on a customer row', () => {
    const out = html('customer-confirmed', null)
    expect(out).not.toContain('Belum diputuskan')
    expect(out).not.toContain('Tidak layak')
  })
})

describe('VISIT_COPY', () => {
  it('asks why, in both directions', () => {
    expect(VISIT_COPY.layak.title).toContain('layak dikunjungi')
    expect(VISIT_COPY.tidak_layak.title).toContain('tidak layak dikunjungi')
  })

  it('marks the reason as required in both, never optional', () => {
    expect(VISIT_COPY.layak.label).not.toContain('opsional')
    expect(VISIT_COPY.tidak_layak.label).not.toContain('opsional')
  })
})

import { SelectionBar } from './VisitControl'

const barHtml = (count: number) =>
  renderToStaticMarkup(createElement(SelectionBar, {
    placeIds: Array.from({ length: count }, (_, i) => `P${i + 1}`),
    onDone: () => {},
  }))

describe('SelectionBar', () => {
  it('says how many rows the next decision covers', () => {
    expect(barHtml(12)).toContain('12 dipilih')
  })

  it('offers both decisions for the selection', () => {
    const out = barHtml(2)
    expect(out).toContain('Tandai layak')
    expect(out).toContain('Tandai tidak layak')
  })

  it('renders nothing when nothing is selected', () => {
    expect(barHtml(0)).toBe('')
  })
})

describe('SelectionBar after the page changes', () => {
  // PlaceTable passes only the ticked rows still on screen. When a page or
  // filter change leaves none of them, the bar must vanish rather than offer a
  // bulk ruling over places the operator can no longer see.
  it('disappears when no ticked row is left on screen', () => {
    expect(barHtml(0)).toBe('')
    expect(barHtml(1)).not.toBe('')
  })
})
