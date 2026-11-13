/**
 * What counts as a prospect, in one place.
 *
 * The map and the `/manage/places` summary both answer "is this shop a lead?"
 * and they used to answer it differently: the summary applied only the match
 * state, while the map also dropped trades the business does not sell to and
 * places a visit ruling had hidden. On the live database that read 2.103
 * against 1.438, with nothing on either screen to say which was right.
 *
 * So the rule lives here and both call it. `hiddenFromMap` already says of
 * itself that it is the only rule so the screens cannot drift apart; this is
 * the same idea for the whole question rather than one third of it.
 *
 * No runtime imports beyond the two rules it composes, so a client component
 * can use it without pulling in `node:sqlite`.
 */
import { isCustomerState, type MarkerState } from './matchState'
import { hiddenFromMap, type VisitVerdict } from './visit/verdict'
import type { PlaceKind } from './types'
import type { BusinessType } from './score/contract'

/**
 * The trades this business sells sheet glass to.
 *
 * A retail shop buys from a distributor rather than from the factory, so it is
 * not a lead however many of them a scrape turns up — two fifths of everything
 * found. `unknown` is excluded with it: an unclassified shop is not evidence
 * of an opportunity, and nothing in the live data carries that kind.
 */
export const SELLS_TO: ReadonlySet<PlaceKind> = new Set<PlaceKind>(['distributor', 'processor'])

/**
 * Whether a scraped place is a prospect worth showing and counting.
 *
 * Four ways to fail, in the order they matter: it is already a customer, a
 * person has ruled it not worth visiting, the scorer read it as a retail
 * glass shop, or the trade the scrape filed it under is not one this business
 * sells to.
 *
 * Two trade signals, because they are different evidence. `kind` is only which
 * search query found the shop; `businessType` is the scorer reading its name,
 * its Google categories and its review count, and it is the label every row on
 * the map displays. Either one saying "retail" is enough to drop the shop —
 * neither is trusted to rescue what the other rejected, so a shop scraped as
 * retail stays out even when the scorer disagrees.
 *
 * A shop with no score yet is kept. Nothing should disappear for want of a
 * judgement that has not been made.
 */
export function isProspectOnMap(
  kind: PlaceKind,
  state: MarkerState,
  verdict: VisitVerdict | null,
  businessType: BusinessType | null,
): boolean {
  if (isCustomerState(state)) return false
  if (hiddenFromMap(state, verdict)) return false
  if (businessType === 'retail') return false
  return SELLS_TO.has(kind)
}
