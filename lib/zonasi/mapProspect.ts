/**
 * What trade a shop is in, and what that means for the map, in one place.
 *
 * The map, the area cards, the list tabs and `/manage/places` all answer
 * "is this shop a lead?" and they used to answer it differently — the manage
 * screen read 2.103 against the map's 1.438, with nothing on either screen to
 * say which was right. The rule lives here now and they all call it.
 *
 * No runtime imports beyond the two rules it composes, so a client component
 * can use it without pulling in `node:sqlite`.
 */
import { isCustomerState, type MarkerState } from './matchState'
import { hiddenFromMap, type VisitVerdict } from './visit/verdict'
import type { PlaceKind } from './types'
import type { BusinessType } from './score/contract'

/** The trade a shop is treated as being in. */
export type Trade = 'distributor' | 'processor' | 'other'

/**
 * A shop's trade, taking the scorer's word over the scrape's.
 *
 * `kind` is only which search query found the shop. `businessType` is the
 * scorer reading its name, its Google categories and its review count, and it
 * is the label every row on the map displays — so when the two disagree, the
 * label the reader can see is the one that has to decide. They disagree on a
 * fifth of all prospects and on two thirds of the distributor group.
 *
 * The scraped kind is the fallback, not a second opinion: it decides only
 * while nothing has scored the shop, so a fresh scrape is never invisible.
 */
export function tradeOf(kind: PlaceKind, businessType: BusinessType | null): Trade {
  if (businessType !== null) {
    return businessType === 'distributor' || businessType === 'processor' ? businessType : 'other'
  }
  return kind === 'distributor' || kind === 'processor' ? kind : 'other'
}

/**
 * Whether the map draws a shop in this trade at all.
 *
 * A retail shop buys from a distributor rather than from the factory, and a
 * shop the scorer reads as not being in glass is not this map's business.
 * Together that is two fifths of everything a scrape turns up.
 */
export function isShownOnMap(trade: Trade): boolean {
  return trade !== 'other'
}

/**
 * Whether a shop counts towards the prospect numbers.
 *
 * MG sells sheet glass to distributors. A processor is worth seeing and worth
 * visiting, so it stays on the map and keeps its own tab, but it is not an
 * opening for a distributor — counting it would put 1.166 shops into the
 * number the territory shading and the whitespace rule are built from and
 * leave "prospek" meaning something nobody sells to.
 */
export function countsAsProspect(trade: Trade): boolean {
  return trade === 'distributor'
}

/**
 * Whether a scraped place is drawn as a prospect marker.
 *
 * Three ways to fail before the trade is even asked: it is already a
 * customer, a person ruled it not worth visiting, or its trade is one the map
 * does not draw. A shop with no score yet is judged on its scraped kind, so
 * nothing disappears for want of a judgement nobody has made.
 */
export function isProspectOnMap(
  kind: PlaceKind,
  state: MarkerState,
  verdict: VisitVerdict | null,
  businessType: BusinessType | null,
): boolean {
  if (isCustomerState(state)) return false
  if (hiddenFromMap(state, verdict)) return false
  return isShownOnMap(tradeOf(kind, businessType))
}
