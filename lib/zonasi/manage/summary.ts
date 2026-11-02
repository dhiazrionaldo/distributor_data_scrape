/**
 * The numbers above the /manage tables, and the filters those numbers link to.
 *
 * Pure so the counts a card shows and the rows its click filters to are
 * computed by the same predicate — a card that says 12 and filters to 11
 * would teach the operator to stop trusting every card.
 */
import type { GeocodeStatus, PlaceKind } from '@/lib/zonasi/types'
import type { MatchRow } from '@/lib/zonasi/db/repository'
import {
  markerStateOf, isCustomerState, isSuggestion, isUndecided, type MarkerState,
} from '@/lib/zonasi/matchState'
import { isManual } from './records'
import { hiddenFromMap, type VisitVerdict } from '@/lib/zonasi/visit/verdict'

export type LocationState = 'exact' | 'approximate' | 'city' | 'missing'

interface Locatable {
  lat: number | null
  lng: number | null
  geocodeStatus: GeocodeStatus
}

/** What the map can actually do with a customer's coordinates. */
export function locationOf(c: Locatable): LocationState {
  if (c.lat === null || c.lng === null || c.geocodeStatus === 'failed') return 'missing'
  if (c.geocodeStatus === 'approximate') return 'approximate'
  if (c.geocodeStatus === 'city_centroid') return 'city'
  return 'exact'
}

export interface CustomerSummary {
  total: number
  provinces: number
  onMap: number
  exact: number
  approximate: number
  city: number
  missing: number
  manual: number
  edited: number
}

type SummarizableCustomer = Locatable & { code: string; provinceCode: string }

export function summarizeCustomers(
  rows: SummarizableCustomer[], edited: Set<string>,
): CustomerSummary {
  const out: CustomerSummary = {
    total: rows.length, provinces: new Set(rows.map((r) => r.provinceCode)).size,
    onMap: 0, exact: 0, approximate: 0, city: 0, missing: 0, manual: 0, edited: 0,
  }
  for (const r of rows) {
    const loc = locationOf(r)
    out[loc]++
    if (loc !== 'missing') out.onMap++
    if (isManual(r.code)) out.manual++
    if (edited.has(r.code)) out.edited++
  }
  return out
}

export const CUSTOMER_VIEWS = ['all', 'check', 'missing', 'changed'] as const
export type CustomerView = (typeof CUSTOMER_VIEWS)[number]

export function filterCustomers<T extends SummarizableCustomer>(
  rows: T[], view: CustomerView, edited: Set<string>,
): T[] {
  switch (view) {
    case 'check':
      return rows.filter((r) => {
        const loc = locationOf(r)
        return loc === 'approximate' || loc === 'city'
      })
    case 'missing':
      return rows.filter((r) => locationOf(r) === 'missing')
    case 'changed':
      return rows.filter((r) => isManual(r.code) || edited.has(r.code))
    default:
      return rows
  }
}

export interface PlaceSummary {
  total: number
  distributor: number
  processor: number
  retail: number
  unknown: number
  /**
   * Drawn as a prospect on the map: not linked to a customer that exists. The
   * rule comes from lib/zonasi/matchState.ts, so there is nothing to mirror.
   */
  prospects: number
  /** Human-confirmed as an MGF customer. */
  customer: number
  /** Human-confirmed as not a customer. */
  rejected: number
  /** No human decision yet. */
  belum: number
  /** Undecided, but the matcher has a customer in mind. */
  suggested: number
}

type SummarizablePlace = { placeId: string; kind: PlaceKind }

export function summarizePlaces(
  rows: SummarizablePlace[], matches: Map<string, MatchRow>, customerIds: Set<number>,
): PlaceSummary {
  const out: PlaceSummary = {
    total: rows.length, distributor: 0, processor: 0, retail: 0, unknown: 0,
    prospects: 0, customer: 0, rejected: 0, belum: 0, suggested: 0,
  }
  for (const r of rows) {
    out[r.kind]++
    const state = markerStateOf(matches.get(r.placeId), (id) => customerIds.has(id))
    if (state === 'customer-confirmed') out.customer++
    if (state === 'prospect-rejected') out.rejected++
    if (isUndecided(state)) out.belum++
    if (isSuggestion(state)) out.suggested++
    if (!isCustomerState(state)) out.prospects++
  }
  return out
}

/** URL values for the card filters on /manage/places. */
export const PLACE_TAGS = ['prospek', 'customer', 'saran', 'belum', 'bukan'] as const

export function filterPlaces<T extends SummarizablePlace>(
  rows: T[], tag: string, matches: Map<string, MatchRow>, customerIds: Set<number>,
): T[] {
  const stateOf = (r: T) =>
    markerStateOf(matches.get(r.placeId), (id) => customerIds.has(id))
  switch (tag) {
    case 'prospek': return rows.filter((r) => !isCustomerState(stateOf(r)))
    case 'saran': return rows.filter((r) => isSuggestion(stateOf(r)))
    case 'customer': return rows.filter((r) => stateOf(r) === 'customer-confirmed')
    case 'bukan': return rows.filter((r) => stateOf(r) === 'prospect-rejected')
    case 'belum': return rows.filter((r) => isUndecided(stateOf(r)))
    default: return rows
  }
}

/** URL values for the Kelayakan filter. Hyphenated for the address bar; the
 *  stored verdict is `tidak_layak`, and filterByVerdict is the only place that
 *  maps between the two spellings. */
export const VISIT_FILTERS = ['layak', 'tidak-layak', 'belum'] as const

/** Just enough of a ruling for counting and filtering, so the manage screen
 *  can pass repository rows and a test can pass two-field literals. */
type Ruled = { verdict: VisitVerdict }

export interface VisitSummary {
  layak: number
  tidakLayak: number
  /** No ruling either way. */
  belum: number
}

/**
 * The two axes meet here. A verdict means nothing on a customer, so the three
 * buckets are decided from the row's state as well as its ruling:
 *
 *  - tidakLayak: exactly the rows `hiddenFromMap` hides, so the card's number
 *    is "places the map is actually hiding", not "places once ruled unworthy".
 *  - layak / belum: only rows the axis applies to. A customer row renders an
 *    em dash in the Kelayakan column; listing it under a filter would show
 *    rows whose cell offers nothing.
 *
 * One predicate per bucket, shared with `filterByVerdict`.
 */
type VisitBucket = keyof VisitSummary

function bucketOf(
  state: MarkerState, verdict: VisitVerdict | null,
): VisitBucket | null {
  if (hiddenFromMap(state, verdict)) return 'tidakLayak'
  if (isCustomerState(state)) return null
  if (verdict === 'layak') return 'layak'
  if (verdict === null) return 'belum'
  return null
}

export function summarizeVisits<T extends { placeId: string }>(
  rows: T[], rulings: Map<string, Ruled>, stateOf: (row: T) => MarkerState,
): VisitSummary {
  const out: VisitSummary = { layak: 0, tidakLayak: 0, belum: 0 }
  for (const r of rows) {
    const b = bucketOf(stateOf(r), rulings.get(r.placeId)?.verdict ?? null)
    if (b) out[b]++
  }
  return out
}

const FILTER_BUCKET: Record<string, VisitBucket> = {
  layak: 'layak', 'tidak-layak': 'tidakLayak', belum: 'belum',
}

export function filterByVerdict<T extends { placeId: string }>(
  rows: T[], filter: string, rulings: Map<string, Ruled>,
  stateOf: (row: T) => MarkerState,
): T[] {
  const want = FILTER_BUCKET[filter]
  if (!want) return rows
  return rows.filter(
    (r) => bucketOf(stateOf(r), rulings.get(r.placeId)?.verdict ?? null) === want,
  )
}
