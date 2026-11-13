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
import { isProspectOnMap, countsAsProspect, tradeOf, type Trade } from '@/lib/zonasi/mapProspect'
import type { BusinessType } from '@/lib/zonasi/score/contract'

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
   * Distributor openings, the same number the area cards call "prospek". The
   * rule is shared with `query/zones.ts`, so there is nothing to mirror — it
   * used to apply only the match state and counted 2.103 against the map.
   */
  prospects: number
  /** Processors: on the map and worth visiting, but not openings. */
  processors: number
  /** Human-confirmed as an MGF customer. */
  customer: number
  /** Human-confirmed as not a customer. */
  rejected: number
  /** No human decision yet. */
  belum: number
  /** Undecided, but the matcher has a customer in mind. */
  suggested: number
  /**
   * Would have been a prospect, except the map does not draw it: a trade this
   * business does not sell to, or a shop a person ruled not worth visiting.
   *
   * Counted rather than ignored so the screen still accounts for every row.
   * `customer + suggested + prospects + offTarget === total`, and a reader who
   * sees the prospect card fall from 2.103 to 1.438 can find where the rest
   * went instead of wondering which screen is lying.
   */
  offTarget: number
}

type SummarizablePlace = { placeId: string; kind: PlaceKind }

export function summarizePlaces(
  rows: SummarizablePlace[], matches: Map<string, MatchRow>, customerIds: Set<number>,
  rulings: Map<string, Ruled>, scores: Map<string, Scored>,
): PlaceSummary {
  const out: PlaceSummary = {
    total: rows.length, distributor: 0, processor: 0, retail: 0, unknown: 0,
    prospects: 0, processors: 0, customer: 0, rejected: 0, belum: 0, suggested: 0,
    offTarget: 0,
  }
  for (const r of rows) {
    out[r.kind]++
    const state = markerStateOf(matches.get(r.placeId), (id) => customerIds.has(id))
    if (state === 'customer-confirmed') out.customer++
    if (state === 'prospect-rejected') out.rejected++
    if (isUndecided(state)) out.belum++
    if (isSuggestion(state)) out.suggested++
    const shown = isProspectOnMap(
      r.kind, state, rulings.get(r.placeId)?.verdict ?? null,
      scores.get(r.placeId)?.businessType ?? null,
    )
    const trade = tradeOf(r.kind, scores.get(r.placeId)?.businessType ?? null)
    if (shown && countsAsProspect(trade)) out.prospects++
    else if (shown) out.processors++
    else if (!isCustomerState(state)) out.offTarget++
  }
  return out
}

/** URL values for the card filters on /manage/places. */
export const PLACE_TAGS = ['prospek', 'prosesor', 'customer', 'saran', 'belum', 'bukan'] as const

export function filterPlaces<T extends SummarizablePlace>(
  rows: T[], tag: string, matches: Map<string, MatchRow>, customerIds: Set<number>,
  rulings: Map<string, Ruled>, scores: Map<string, Scored>,
): T[] {
  const stateOf = (r: T) =>
    markerStateOf(matches.get(r.placeId), (id) => customerIds.has(id))
  const shownAs = (r: T, trade: Trade) => {
    const businessType = scores.get(r.placeId)?.businessType ?? null
    return isProspectOnMap(r.kind, stateOf(r), rulings.get(r.placeId)?.verdict ?? null, businessType)
      && tradeOf(r.kind, businessType) === trade
  }
  switch (tag) {
    case 'prospek': return rows.filter((r) => shownAs(r, 'distributor'))
    case 'prosesor': return rows.filter((r) => shownAs(r, 'processor'))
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
export type Ruled = { verdict: VisitVerdict }

/** Just the field the prospect rule reads, so a test needs no whole score row. */
export type Scored = { businessType: BusinessType }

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
