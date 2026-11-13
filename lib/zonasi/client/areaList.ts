import { tradeOf, type Trade } from '@/lib/zonasi/mapProspect'
import type { Marker } from '../query/summarize'

export interface AreaList {
  prospects: Marker[]
  customers: Marker[]
}

const collator = new Intl.Collator('id-ID', { sensitivity: 'base', ignorePunctuation: true })

/**
 * The name a salesperson would look a company up by. Legal forms are dropped
 * from the front: half the list starts with PT or CV, and sorting on that
 * would file them all together instead of by name.
 */
function sortKey(name: string): string {
  return name.replace(/^\s*(PT|CV|UD|PD)\b\.?\s*/i, '')
}

/**
 * The open area's markers, split by tab: prospects lead with the visit the AI
 * rates highest, customers read A–Z.
 *
 * Customers are sorted by name rather than by score because they have none —
 * `query/zones.ts` sends null for a place that became a customer, so a score
 * sort there would be a no-op dressed as a rule.
 *
 * An unjudged prospect files below a judged zero. A zero was measured; a null
 * was never looked at, and letting "unknown" outrank "measured and poor" would
 * bury the judgement this order exists to surface.
 */
export function buildAreaList(markers: readonly Marker[]): AreaList {
  const byName = (a: Marker, b: Marker) =>
    collator.compare(sortKey(a.name), sortKey(b.name))

  // filter() already copies, so the caller's array is never reordered.
  const prospects = markers.filter((m) => m.kind === 'prospect').sort((a, b) => {
    const sa = a.score?.visitScore ?? null
    const sb = b.score?.visitScore ?? null
    if (sa === sb) return byName(a, b)
    if (sa === null) return 1
    if (sb === null) return -1
    return sb - sa
  })

  return {
    prospects,
    customers: markers.filter((m) => m.kind === 'customer').sort(byName),
  }
}

/** Which prospect tab a marker belongs to. */
export type ProspectTrade = Trade

/**
 * Prospects grouped by the trade the scrape assigned them.
 *
 * Grouped by `tradeOf`, which takes the scorer's word over the scrape's. The
 * tab a row sits in and the trade printed on that row are then the same
 * answer — they were not, and 36 rows in the distributor tab read `Toko kaca`
 * while sitting there.
 *
 * `retail` and `unknown` collect in `other`, which is empty for anything that
 * reads the zones payload: `buildZonesPayload` no longer makes a marker for a
 * trade this business does not sell to, so those shops never reach a client.
 * The group stays because the classification is the honest shape of the
 * question, and a caller handed markers from somewhere else still gets a
 * complete answer rather than a silent drop.
 *
 * Order is preserved, because the caller has already sorted by the visit score
 * and regrouping is not a licence to reshuffle.
 */
export function splitProspectsByTrade(
  prospects: readonly Marker[],
): Record<ProspectTrade, Marker[]> {
  const out: Record<ProspectTrade, Marker[]> = { distributor: [], processor: [], other: [] }
  for (const m of prospects) {
    out[tradeOf(m.placeKind ?? 'unknown', m.score?.businessType ?? null)].push(m)
  }
  return out
}
