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

/**
 * Hashed over an ordered array, never over the object: JSON.stringify follows
 * insertion order, so two equal inputs built by different code paths would
 * otherwise hash differently.
 */
export function hashInput(i: ScoreInput): string {
  const canonical = JSON.stringify([
    i.name, i.types, i.rating, i.ratingCount,
    i.city, i.address, i.hasWebsite, i.hasPhone,
  ])
  return createHash('sha256').update(canonical).digest('hex')
}
