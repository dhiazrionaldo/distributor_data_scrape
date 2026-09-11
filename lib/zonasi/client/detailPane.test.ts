import { describe, it, expect } from 'vitest'
import { detailPaneState } from './detailPane'
import type { Marker, AreaSummary } from '../query/summarize'

const marker = { id: 'm1', name: 'Keramik Jaya' } as Marker
const area = { code: '32', name: 'Jawa Barat' } as AreaSummary

const state = (over: Partial<Parameters<typeof detailPaneState>[0]> = {}) =>
  detailPaneState({ reviewOpen: false, marker: null, area: null, ...over })

describe('detailPaneState', () => {
  it('stays closed when nothing is selected', () => {
    expect(state()).toEqual({ open: false, content: null })
  })

  it('opens on a marker', () => {
    expect(state({ marker })).toEqual({ open: true, content: 'marker' })
  })

  it('opens on an area', () => {
    expect(state({ area })).toEqual({ open: true, content: 'area' })
  })

  // The selection lives in the URL, so it outlives the data it points at: a
  // search query can filter the marker out, and drilling changes which areas
  // are summarised. Either way there is nothing to show, so nothing opens.
  it('stays closed when the selection resolves to no data', () => {
    expect(state({ marker: null, area: null })).toEqual({ open: false, content: null })
  })

  it('opens on the review queue', () => {
    expect(state({ reviewOpen: true })).toEqual({ open: true, content: 'review' })
  })

  it('lets the review queue win over a selection', () => {
    expect(state({ reviewOpen: true, marker, area })).toEqual({
      open: true,
      content: 'review',
    })
  })

  it('prefers the marker when both resolve', () => {
    expect(state({ marker, area })).toEqual({ open: true, content: 'marker' })
  })
})
