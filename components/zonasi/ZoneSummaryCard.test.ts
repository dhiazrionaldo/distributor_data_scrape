import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { ZoneSummaryCard } from './ZoneSummaryCard'
import type { ZoneSummary } from '@/lib/zonasi/client/zoneSummary'

const summary = (over: Partial<ZoneSummary> = {}): ZoneSummary => ({
  title: 'Indonesia',
  levelNoun: 'Area',
  totals: { prospects: 10, customers: 2, coverage: 17 },
  rows: [{
    code: 'area-1', name: 'Area 1', kind: 'salesArea',
    prospects: 10, customers: 2, whitespace: false, share: 1,
  }],
  groupings: [
    { code: 'area', label: 'Area' },
    { code: 'pulau', label: 'Pulau' },
  ],
  grouping: 'area',
  ...over,
})

const html = (s: ZoneSummary) =>
  renderToStaticMarkup(createElement(ZoneSummaryCard, {
    summary: s, paneOpen: false, onPick: () => {}, onGrouping: () => {},
  }))

describe('the grouping toggle', () => {
  it('offers both ways of dividing the country', () => {
    const out = html(summary())
    expect(out).toContain('Area')
    expect(out).toContain('Pulau')
  })

  it('marks the active grouping for assistive tech, not by colour alone', () => {
    expect(html(summary())).toContain('aria-pressed="true"')
  })

  // Nothing to choose between is not a choice worth rendering.
  it('renders no toggle where only one grouping exists', () => {
    const out = html(summary({ groupings: [], grouping: null }))
    expect(out).not.toContain('aria-pressed')
  })

  it('names the toggle so it is not an unlabelled pair of buttons', () => {
    expect(html(summary())).toContain('Kelompokkan')
  })
})
