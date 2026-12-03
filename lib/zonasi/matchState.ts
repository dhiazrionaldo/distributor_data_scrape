/**
 * What a `matches` row means, decided once.
 *
 * This rule used to exist four times: inlined in `lib/zonasi/query/zones.ts` to
 * colour a marker, hand-mirrored as `isProspect` in
 * `lib/zonasi/manage/summary.ts` (whose comment said "Mirrored rather than
 * re-derived, so this card and the map never disagree"), duplicated privately
 * there as `tagFor`, and once more as the unused `tagOf`. The map's version
 * asked `status ∈ {auto, confirmed, review}` and /manage's asked
 * `status !== 'rejected'` — the same question only because `MatchStatus` has
 * exactly four members. A fifth would have split them silently.
 *
 * Type-only imports, deliberately: the client components that import values
 * from here (ZonaMap, DetailPanel, TagControl) are bundled for the browser, and
 * a value import from `db/repository` would drag `node:sqlite` into the client
 * chunk. (`lib/zonasi/query/summarize.ts` imports only this file's types.)
 */
import type { MatchRow } from '@/lib/zonasi/db/repository'

export type MarkerState =
  /** A human said this place is that customer. */
  | 'customer-confirmed'
  /** The matcher linked it and nobody has ruled on it. */
  | 'customer-auto'
  /** The matcher was unsure and asked for a look. */
  | 'customer-review'
  /** A human said this place is NOT that customer. */
  | 'prospect-rejected'
  /** No match, or a match that resolves to nothing. */
  | 'prospect-none'

/**
 * `customerExists` is passed in rather than looked up so this module keeps no
 * database dependency. Both callers already hold the set they need.
 *
 * Order matters. `rejected` is checked before the customer's existence because
 * it is a decision about the place, not about the customer row, and it must
 * survive that customer being deleted.
 */
export function markerStateOf(
  match: MatchRow | undefined,
  customerExists: (id: number) => boolean,
): MarkerState {
  if (!match) return 'prospect-none'
  if (match.status === 'rejected') return 'prospect-rejected'
  if (match.customerId === null || !customerExists(match.customerId)) {
    return 'prospect-none'
  }
  if (match.status === 'confirmed') return 'customer-confirmed'
  if (match.status === 'review') return 'customer-review'
  if (match.status === 'auto') return 'customer-auto'
  // Exhaustiveness: a new MatchStatus member makes this assignment a type
  // error, which is the point. Deciding what a new status means on the map is
  // not something a fall-through should do silently.
  const unreachable: never = match.status
  throw new Error(`markerStateOf: status tidak dikenal: ${String(unreachable)}`)
}

/** Drawn green on the map. */
export function isCustomerState(s: MarkerState): boolean {
  return s === 'customer-confirmed' || s === 'customer-auto' || s === 'customer-review'
}

/** The matcher named a customer but no human has ruled — /manage's `saran`. */
export function isSuggestion(s: MarkerState): boolean {
  return s === 'customer-auto' || s === 'customer-review'
}

/** No human decision either way — /manage's `belum`. Includes suggestions: overlaps isSuggestion on {auto, review}. */
export function isUndecided(s: MarkerState): boolean {
  return s === 'customer-auto' || s === 'customer-review' || s === 'prospect-none'
}

export const STATE_LABEL: Record<MarkerState, string> = {
  'customer-confirmed': 'Kecocokan toko sudah dikonfirmasi',
  'customer-auto': 'Kemungkinan toko yang sama — belum dikonfirmasi',
  'customer-review': 'Perlu dicek apakah ini toko yang sama',
  'prospect-rejected': 'Sudah diperiksa: bukan toko yang dicocokkan',
  'prospect-none': 'Belum dicocokkan dengan data ERP atau kunjungan',
}
