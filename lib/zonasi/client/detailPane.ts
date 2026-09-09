import type { Marker, AreaSummary } from '../query/summarize'

export type PaneContent = 'review' | 'marker' | 'area'

export interface PaneState {
  open: boolean
  content: PaneContent | null
}

/**
 * What the detail pane should show, if anything.
 *
 * The pane floats over the map, so it opens only when it has something to
 * say. That is decided by the *resolved* marker/area, not by the selection:
 * the selection lives in the URL and outlives its data — a search query can
 * filter the marker out, and drilling changes which areas are summarised.
 * An unresolvable selection shows nothing, so it opens nothing.
 */
export function detailPaneState({
  reviewOpen, marker, area,
}: {
  reviewOpen: boolean
  marker: Marker | null
  area: AreaSummary | null
}): PaneState {
  if (reviewOpen) return { open: true, content: 'review' }
  if (marker) return { open: true, content: 'marker' }
  if (area) return { open: true, content: 'area' }
  return { open: false, content: null }
}
