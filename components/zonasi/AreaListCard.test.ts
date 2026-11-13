import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AreaListCard } from './AreaListCard'
import type { Marker } from '@/lib/zonasi/query/summarize'
import type { Area } from '@/lib/zonasi/types'

const area = { code: 'dki-jakarta', name: 'DKI Jakarta', level: 'province' } as Area

const prospect = (id: string, placeKind: Marker['placeKind']): Marker => ({
  id, kind: 'prospect', name: `Toko ${id}`, placeKind, city: 'JAKARTA',
  kabCode: null, kecCode: null,
} as Marker)

const customer = (id: string): Marker => ({
  id, kind: 'customer', name: `Pelanggan ${id}`, placeKind: null, city: 'JAKARTA',
  kabCode: null, kecCode: null,
} as Marker)

const html = (markers: Marker[], hidden = { prospect: false, customer: false }) =>
  renderToStaticMarkup(createElement(AreaListCard, {
    area, childLevel: 'kabupaten' as const, markers, active: true,
    hiddenByFilter: hidden, onSelect: () => {}, onClose: () => {},
  }))

const MIXED = [
  prospect('d1', 'distributor'),
  prospect('p1', 'processor'), prospect('p2', 'processor'),
  prospect('r1', 'retail'), prospect('u1', 'unknown'),
  customer('c1'),
]

describe('the tab row', () => {
  it('offers the two trades worth selling to, and the customers', () => {
    const out = html(MIXED)
    for (const label of ['Prospek Distributor', 'Prosesor', 'Distributor']) {
      expect(out, label).toContain(label)
    }
  })

  // Deliberate: the business does not sell to retail, so those shops are not
  // leads. `buildZonesPayload` stops making markers for them, so the group is
  // empty in the running app and a tab would always read zero. Asserted so
  // nobody restores it as a "fix". The fixture here passes them in directly,
  // which is why they still have to be filtered out at this layer too.
  it('offers no tab for the trades the business does not sell to', () => {
    expect(html(MIXED)).not.toContain('Lainnya')
  })

  // Every trigger used to print the same total, which is what made the split
  // look wrong even where the grouping underneath was right. The `>` anchor
  // keeps "Distributor" from matching inside "Prospek Distributor".
  it('counts each tab separately', () => {
    const out = html(MIXED)
    const countFor = (label: string) =>
      out.match(new RegExp(`>${label}</span><span[^>]*>([\\d.]+)</span>`))?.[1] ?? null

    expect(countFor('Prospek Distributor')).toBe('1')
    expect(countFor('Prosesor')).toBe('2')
    expect(countFor('Distributor')).toBe('1')
  })

  it('shows a zero rather than dropping a tab with nothing in it', () => {
    expect(html([customer('c1')])).toContain('Prospek Distributor')
  })
})

describe('the empty state', () => {
  it('names the trade the tab is for', () => {
    expect(html([customer('c1')])).toContain('Belum ada prospek distributor di wilayah ini.')
  })

  // The three prospect tabs share one filter flag, so hiding prospects has to
  // explain itself on all of them, not only on a tab called "prospek".
  it('says so when the filter is what emptied a prospect tab', () => {
    const out = html([customer('c1')], { prospect: true, customer: false })
    expect(out).toContain('Prospek Distributor disembunyikan oleh filter.')
    expect(out).toContain('Prosesor disembunyikan oleh filter.')
  })

  it('keeps the customer tab on its own flag', () => {
    const out = html([prospect('d1', 'distributor')], { prospect: false, customer: true })
    expect(out).toContain('Distributor disembunyikan oleh filter.')
  })
})

describe('which rows land in which tab', () => {
  it('shows the distributor and processor prospects', () => {
    const out = html(MIXED)
    for (const id of ['d1', 'p1', 'p2']) {
      expect(out, id).toContain(`Toko ${id}`)
    }
  })

  // The cost of dropping the tab, stated plainly: these shops are reachable on
  // the map and counted in the summaries, but the area list no longer lists
  // them. If that ever reads as a bug, the tab is the thing to bring back.
  it('leaves retail and unknown out of the list entirely', () => {
    const out = html(MIXED)
    expect(out).not.toContain('Toko r1')
    expect(out).not.toContain('Toko u1')
  })
})
