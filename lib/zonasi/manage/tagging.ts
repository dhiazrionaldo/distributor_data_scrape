import type { MatchRow } from '@/lib/zonasi/db/repository'

export type Tag = 'pelanggan' | 'prospek' | 'belum'

/**
 * Only a human decision is a tag. 'auto' and 'review' are the matcher's own
 * guesses, and showing them as tags would make the operator think a choice
 * had been made when none had.
 */
export function tagOf(match: MatchRow | undefined): Tag {
  if (!match) return 'belum'
  if (match.status === 'confirmed') return 'pelanggan'
  if (match.status === 'rejected') return 'prospek'
  return 'belum'
}
