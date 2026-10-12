import { describe, it, expect } from 'vitest'
import { detailPaneState } from './detailPane'
import type { Marker, AreaSummary } from '../query/summarize'

const marker = { id: 'm1', name: 'Keramik Jaya' } as Marker
const area = { code: '32', name: 'Jawa Barat' } as AreaSummary

const state = (over: Partial<Parameters<typeof detailPaneState>[0]> = {}) =>
  detailPaneState({ reviewOpen: false, marker: null, area: null, listOpen: false, ...over })

describe('detailPaneState', () => {
  it('stays closed when nothing is selected', () => {
    expect(state()).toEqual({ open: false, content: null, backToList: false })
  })

  it('opens on a marker', () => {
    expect(state({ marker })).toEqual({ open: true, content: 'marker', backToList: false })
  })

  it('opens on an area', () => {
    expect(state({ area })).toEqual({ open: true, content: 'area', backToList: false })
  })

  // The selection lives in the URL, so it outlives the data it points at: a
  // search query can filter the marker out, and drilling changes which areas
  // are summarised. Either way there is nothing to show, so nothing opens.
  it('stays closed when the selection resolves to no data', () => {
    expect(state({ marker: null, area: null }).open).toBe(false)
  })

  it('opens on the review queue', () => {
    expect(state({ reviewOpen: true })).toMatchObject({ open: true, content: 'review' })
  })

  it('lets the review queue win over a selection', () => {
    expect(state({ reviewOpen: true, marker, area })).toMatchObject({
      open: true,
      content: 'review',
    })
  })

  it('prefers the marker when both resolve', () => {
    expect(state({ marker, area })).toMatchObject({ open: true, content: 'marker' })
  })
})

describe('detailPaneState — the area list', () => {
  it('shows the list when an area is open and nothing is selected', () => {
    expect(state({ listOpen: true })).toEqual({ open: true, content: 'list', backToList: false })
  })

  it('lets a selection replace the list, with a way back to it', () => {
    expect(state({ listOpen: true, marker })).toEqual({ open: true, content: 'marker', backToList: true })
    expect(state({ listOpen: true, area })).toEqual({ open: true, content: 'area', backToList: true })
  })

  it('lets the review queue replace the list without offering the way back', () => {
    // The review queue has its own close button and is not a child of the list.
    expect(state({ listOpen: true, reviewOpen: true })).toEqual({
      open: true, content: 'review', backToList: false,
    })
  })

  it('offers no way back when there is no list behind the details', () => {
    expect(state({ listOpen: false, marker }).backToList).toBe(false)
  })
})
