import { createHash } from 'node:crypto'
import type { PlaceRow } from '@/lib/zonasi/db/repository'
import type { ScoreInput } from './contract'

/**
 * The projection of a place the model is allowed to judge on.
 *
 * Contact details become booleans rather than values: whether a business is
 * reachable is a signal about the business, while the number itself is noise
 * that would change the hash every time Google re-formats it.
 */
export function toScoreInput(p: PlaceRow): ScoreInput {
  return {
    placeId: p.placeId,
    name: p.name,
    // Sorted so Google returning the same set in a new order is not a change.
    types: [...p.rawTypes].sort(),
    rating: p.rating,
    ratingCount: p.ratingCount,
    city: p.city,
    address: p.address,
    hasWebsite: p.website !== null && p.website !== '',
    hasPhone: p.phone !== null && p.phone !== '',
  }
}

/** 0 / 1-9 / 10-49 / 50-199 / 200+. Null stays null: "unknown" is not "none". */
function countBucket(n: number | null): number | null {
  if (n === null) return null
  if (n < 1) return 0
  if (n < 10) return 1
  if (n < 50) return 2
  if (n < 200) return 3
  return 4
}

/**
 * Hashed over an ordered array, never over the object: JSON.stringify follows
 * insertion order, so two equal inputs built by different code paths would
 * otherwise hash differently.
 */
export function hashInput(i: ScoreInput): string {
  // The hash deliberately coarsens a volatile counter: review counts drift
  // constantly and the rubric treats them as a coarse proxy, so 98 -> 99 cannot
  // move a judgement but would re-bill it. `rating` is left out of the hash
  // entirely for the same reason - both are still SENT to the model unchanged.
  const canonical = JSON.stringify([
    i.name, i.types, countBucket(i.ratingCount),
    i.city, i.address, i.hasWebsite, i.hasPhone,
  ])
  return createHash('sha256').update(canonical).digest('hex')
}
