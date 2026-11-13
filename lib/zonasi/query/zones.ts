import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, listPlaces, listMatches, latestRun, listPlaceScores, latestVisitRulings } from '@/lib/zonasi/db/repository'
import { hiddenFromMap } from '@/lib/zonasi/visit/verdict'
import { markerStateOf, isCustomerState } from '@/lib/zonasi/matchState'
import { originOf } from '@/lib/zonasi/origin'
import { metresBetween } from '@/lib/zonasi/match/link'
import { summarize } from './summarize'
import type { Marker, UnplacedCustomer, ZonesPayload } from './summarize'
import type { MarkerScore, PlaceScoreRow } from '@/lib/zonasi/score/contract'
import type { PlaceKind } from '@/lib/zonasi/types'

export { summarize } from './summarize'
export type {
  Marker, AreaSummary, UnplacedCustomer, ZonesPayload,
} from './summarize'

function scoreOf(row: PlaceScoreRow | undefined): MarkerScore | null {
  if (!row) return null
  return {
    businessType: row.businessType,
    typeConfidence: row.typeConfidence,
    visitScore: row.visitScore,
    reason: row.reason,
    scoredAt: row.scoredAt,
  }
}

/**
 * The trades a scraped shop has to be in to count as a prospect.
 *
 * This business sells sheet glass to distributors and to processors. A retail
 * shop buys from them, so it is not a lead however many of them the scrape
 * finds. `unknown` is excluded with it: an unclassified shop is not evidence
 * of an opportunity, and nothing in the live data carries that kind.
 */
const SELLS_TO = new Set<PlaceKind>(['distributor', 'processor'])

export function buildZonesPayload(db: DatabaseSync): ZonesPayload {
  const customers = listCustomers(db)
  const places = listPlaces(db)
  const matches = listMatches(db)
  const scores = listPlaceScores(db)
  const rulings = latestVisitRulings(db)

  const byPlace = new Map(matches.map((m) => [m.placeId, m]))
  const customerById = new Map(customers.map((c) => [c.id, c]))

  const markers: Marker[] = []
  // Customers already represented by a scraped place, so we do not draw them twice.
  const coveredCustomers = new Set<number>()
  let reviewCount = 0

  /**
   * Which listing stands for a customer that several places link to.
   *
   * `matches.place_id` is the primary key, so one customer can hold any number
   * of match rows — the live database has one with two listings and one with
   * three. Drawing each would count that customer once per listing in every
   * total derived from `markers`.
   *
   * A listing still awaiting a verdict wins over a settled one. The review
   * queue is `markers.filter(needsReview)`, so the listing that is dropped
   * takes its pending decision with it; the counts are the same either way,
   * because only one marker is drawn regardless.
   */
  const representative = new Map<number, string>()
  for (const p of places) {
    const m = byPlace.get(p.placeId)
    if (!m || m.customerId === null) continue
    if (!isCustomerState(markerStateOf(m, (id) => customerById.has(id)))) continue
    const held = representative.get(m.customerId)
    if (held === undefined || (m.status === 'review' && byPlace.get(held)?.status !== 'review')) {
      representative.set(m.customerId, p.placeId)
    }
  }

  for (const p of places) {
    const m = byPlace.get(p.placeId)
    const state = markerStateOf(m, (id) => customerById.has(id))
    // Dropped before the marker exists, not filtered later: `provinces`, the
    // AreaList counts and `whitespaceCount` are all derived from `markers` by
    // summarize(), so leaving it out here is what keeps every number honest.
    // hiddenFromMap refuses customer states, so this can never remove a
    // customer, never disturb `coveredCustomers`, and never move reviewCount.
    const ruling = rulings.get(p.placeId) ?? null
    if (hiddenFromMap(state, ruling?.verdict ?? null)) continue
    const linked = isCustomerState(state) && m?.customerId != null
      ? customerById.get(m.customerId) ?? null
      : null

    // Not the listing chosen to stand for this customer. Dropped here, before
    // the marker exists, for the reason given above: that is what keeps the
    // area cards, the list tabs and the whitespace count agreeing.
    if (linked && representative.get(linked.id) !== p.placeId) continue

    // The trades this business sells sheet glass to. A shop in any other trade
    // is not a lead, so it is not a prospect, and counting it as one inflated
    // every number on the map — 664 of 2.102 nationally. Dropped here for the
    // same reason as the rest: one exclusion, and the cards, the list, the
    // shading and the rail all stop counting it together.
    //
    // Only the shop's own trade decides this. A place already matched to a
    // customer is that customer, whatever the scrape made of its trade.
    if (!linked && !SELLS_TO.has(p.kind)) continue

    if (state === 'customer-review') reviewCount++

    const matchMetres = linked && linked.lat !== null && linked.lng !== null
      ? metresBetween(p.lat, p.lng, linked.lat, linked.lng)
      : null

    if (linked) coveredCustomers.add(linked.id)

    markers.push({
      id: `place:${p.placeId}`,
      kind: linked ? 'customer' : 'prospect',
      name: linked ? linked.name : p.name,
      lat: p.lat,
      lng: p.lng,
      provinceCode: p.provinceCode,
      kabCode: p.kabCode,
      kecCode: p.kecCode,
      located: p.located,
      city: p.city,
      source: 'place',
      origin: originOf(linked?.code ?? null),
      state,
      // Carried from the match row, not from `linked`: a rejection has no
      // linked customer but is exactly the row most likely to have a reason.
      matchReason: m?.reason ?? null,
      matchMetres,
      placeId: p.placeId,
      customerId: linked?.id ?? null,
      customerCode: linked?.code ?? null,
      placeKind: p.kind,
      address: p.address,
      phone: p.phone ?? linked?.phone ?? null,
      website: p.website,
      rating: p.rating,
      ratingCount: p.ratingCount,
      rawTypes: p.rawTypes,
      approximate: false,
      needsReview: state === 'customer-review',
      // Trimmed to what the card reads. A place that became a customer keeps
      // its row in the database but stops showing it: the card for a customer
      // is about the customer, not about a guess at a shop's trade.
      score: linked ? null : scoreOf(scores.get(p.placeId)),
      visitVerdict: linked ? null : ruling?.verdict ?? null,
      visitReason: linked ? null : ruling?.reason ?? null,
    })
  }

  const unplacedCustomers: UnplacedCustomer[] = []

  for (const c of customers) {
    if (coveredCustomers.has(c.id)) continue

    if (c.lat === null || c.lng === null) {
      unplacedCustomers.push({
        id: c.id, code: c.code, name: c.name, city: c.city, provinceCode: c.provinceCode,
      })
      continue
    }

    markers.push({
      id: `customer:${c.code}`,
      kind: 'customer',
      name: c.name,
      lat: c.lat,
      lng: c.lng,
      provinceCode: c.provinceCode,
      kabCode: c.kabCode,
      kecCode: c.kecCode,
      located: c.located,
      city: c.city,
      source: 'customer',
      origin: originOf(c.code),
      state: 'prospect-none',
      // A customer with no scraped place has no match row to rule on, so
      // there is nothing anyone could have written a reason about.
      matchReason: null,
      matchMetres: null,
      placeId: null,
      customerId: c.id,
      customerCode: c.code,
      placeKind: null,
      address: [c.addr1, c.addr2, c.addr3].filter(Boolean).join(', ') || null,
      phone: c.phone,
      website: null,
      rating: null,
      ratingCount: null,
      rawTypes: [],
      approximate: c.geocodeStatus !== 'exact',
      needsReview: false,
      score: null,
      // A customer with no scraped place has no prospecting decision to carry.
      visitVerdict: null,
      visitReason: null,
    })
  }

  // Only the province level ships in the payload. Every marker carries all
  // three codes, so the client summarises deeper levels from the same array —
  // drilling costs a geometry fetch, never a counts round trip.
  const provinces = summarize(markers, 'province', null)

  return {
    provinces,
    markers,
    reviewCount,
    whitespaceCount: provinces.filter((p) => p.whitespace).length,
    unplacedCustomers,
    lastRun: latestRun(db),
  }
}
