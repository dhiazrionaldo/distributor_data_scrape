import type { Marker, AreaSummary } from '../query/summarize'

export type PaneContent = 'review' | 'marker' | 'area' | 'list'

export interface PaneState {
  open: boolean
  content: PaneContent | null
  /**
   * The details on show were opened over the area list, so the pane offers a
   * way back to it. Only a selection sits "on top of" the list; the review
   * queue is its own thing with its own close button.
   */
  backToList: boolean
}

/**
 * What the detail pane should show, if anything.
 *
 * The pane floats over the map, so it opens only when it has something to
 * say. That is decided by the *resolved* marker/area, not by the selection:
 * the selection lives in the URL and outlives its data — a search query can
 * filter the marker out, and drilling changes which areas are summarised.
 * An unresolvable selection shows nothing, so it opens nothing.
 *
 * `listOpen` is the caller's decision that an area is drilled into and the
 * user has not closed its list. The list is the floor: anything selected is
 * shown in its place, and clearing the selection falls back to it.
 */
export function detailPaneState({
  reviewOpen, marker, area, listOpen,
}: {
  reviewOpen: boolean
  marker: Marker | null
  area: AreaSummary | null
  listOpen: boolean
}): PaneState {
  if (reviewOpen) return { open: true, content: 'review', backToList: false }
  if (marker) return { open: true, content: 'marker', backToList: listOpen }
  if (area) return { open: true, content: 'area', backToList: listOpen }
  if (listOpen) return { open: true, content: 'list', backToList: false }
  return { open: false, content: null, backToList: false }
}
