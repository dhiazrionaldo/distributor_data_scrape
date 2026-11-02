import type { MatchStatus } from '@/lib/zonasi/types'

/**
 * Calibrated against real pairs from Data Customer Lokal MGF.xlsx, the glass
 * dataset this map was built on. Carried over unchanged to ceramics: the
 * thresholds describe how Indonesian company names vary — legal forms, word
 * order, branch suffixes — which is a property of the naming, not the product.
 * Re-check them against a MGF scrape once one has run.
 *
 * Above AUTO: link without asking. Between the two: send to the review queue.
 * Below REVIEW: no row at all.
 */
export const AUTO_THRESHOLD = 0.85
export const REVIEW_THRESHOLD = 0.55

/**
 * Two businesses this close are on the same site.
 *
 * Names alone miss real pairs. The measured case, from the glass dataset:
 * "MULIAGLASS DIVISI SAFETY GLASS" scored 0.17 against the scraped
 * "Muliaglass Container Div" — far below the review threshold — while sitting
 * at byte-identical coordinates. Left unmatched it renders twice, once green
 * and once violet, and inflates the untapped-prospect count with our own site.
 *
 * Ceramics has the same shape wherever one buyer trades under several branch
 * names at one address, which the MGF customer file has in quantity: 454
 * customer codes across only 280 distinct names.
 *
 * Proximity only ever raises a pair to REVIEW, never to auto: an industrial
 * estate can hold two genuinely different companies at one geocoded point, so
 * a human still decides.
 */
export const SAME_SITE_METRES = 120

export interface Candidate {
  id: number
  nameNorm: string
  provinceCode: string
  lat?: number | null
  lng?: number | null
}

/** Equirectangular approximation — exact enough at a 120m scale. */
export function metresBetween(
  aLat: number, aLng: number, bLat: number, bLng: number,
): number {
  const mPerDegLat = 110574
  const mPerDegLng = 111320 * Math.cos((aLat * Math.PI) / 180)
  const dy = (bLat - aLat) * mPerDegLat
  const dx = (bLng - aLng) * mPerDegLng
  return Math.hypot(dx, dy)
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
 * different companies sharing a common name (CV KERAMIK MAKMUR appears in several
 * provinces) must never collapse into one customer.
 */
export function findMatch(
  place: { nameNorm: string; provinceCode: string; lat?: number; lng?: number },
  customers: Candidate[],
): { customerId: number; score: number; status: MatchStatus } | null {
  let best: { customerId: number; score: number; sameSite: boolean } | null = null

  for (const c of customers) {
    if (c.provinceCode !== place.provinceCode) continue

    const score = tokenSetScore(place.nameNorm, c.nameNorm)

    const sameSite =
      place.lat !== undefined && place.lng !== undefined &&
      c.lat != null && c.lng != null &&
      metresBetween(place.lat, place.lng, c.lat, c.lng) <= SAME_SITE_METRES

    // A co-located pair outranks a slightly better-named one that is
    // kilometres away: sharing a site is the stronger evidence.
    const better =
      !best ||
      (sameSite && !best.sameSite) ||
      (sameSite === best.sameSite && score > best.score)

    if (better) best = { customerId: c.id, score, sameSite }
  }

  if (!best) return null

  const status = best.sameSite
    ? classify(best.score) ?? 'review'
    : classify(best.score)
  if (!status) return null

  return { customerId: best.customerId, score: best.score, status }
}
