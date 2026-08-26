import type { MatchStatus } from '@/lib/zonasi/types'

/**
 * Calibrated against real pairs from Data Customer Lokal MGF.xlsx.
 * Above AUTO: link without asking. Between the two: send to the review queue.
 * Below REVIEW: no row at all.
 */
export const AUTO_THRESHOLD = 0.85
export const REVIEW_THRESHOLD = 0.55

export interface Candidate {
  id: number
  nameNorm: string
  provinceCode: string
}

/** Jaccard similarity over token sets. Order-independent and symmetric. */
export function tokenSetScore(a: string, b: string): number {
  const ta = new Set(a.split(/\s+/).filter(Boolean))
  const tb = new Set(b.split(/\s+/).filter(Boolean))
  if (ta.size === 0 || tb.size === 0) return 0

  let shared = 0
  for (const t of ta) if (tb.has(t)) shared++

  const union = ta.size + tb.size - shared
  return union === 0 ? 0 : shared / union
}

function classify(score: number): MatchStatus | null {
  if (score >= AUTO_THRESHOLD) return 'auto'
  if (score >= REVIEW_THRESHOLD) return 'review'
  return null
}

/**
 * Link a scraped place to a customer.
 *
 * The province gate is not an optimisation — it is the correctness rule. Two
 * different companies sharing a common name (CV KACA MAKMUR appears in several
 * provinces) must never collapse into one customer.
 */
export function findMatch(
  place: { nameNorm: string; provinceCode: string },
  customers: Candidate[],
): { customerId: number; score: number; status: MatchStatus } | null {
  let best: { customerId: number; score: number } | null = null

  for (const c of customers) {
    if (c.provinceCode !== place.provinceCode) continue
    const score = tokenSetScore(place.nameNorm, c.nameNorm)
    if (!best || score > best.score) best = { customerId: c.id, score }
  }

  if (!best) return null
  const status = classify(best.score)
  if (!status) return null

  return { ...best, status }
}
