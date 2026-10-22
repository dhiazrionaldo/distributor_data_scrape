import type { BusinessType, PlaceScore, ScoreInput } from './contract'

const TYPES: ReadonlySet<string> = new Set([
  'distributor', 'processor', 'retail', 'not_glass',
])

function clamp(value: unknown): number | null {
  // Only a real number. Number(null), Number('') and Number([]) are all 0,
  // so coercing here would turn a missing score into "not worth visiting" —
  // a judgement the model never made.
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(100, Math.max(0, Math.round(value)))
}

/**
 * The reply, trusted only as far as it can be checked.
 *
 * The schema makes a malformed reply unlikely, not impossible: a truncated
 * response, a stop at max_tokens, or an id the model invented all still arrive
 * as text. Anything that does not match a place we actually asked about is
 * dropped — a judgement attached to the wrong shop is worse than no judgement.
 */
export function parseScores(text: string, inputs: ScoreInput[]): PlaceScore[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }

  const scores = (parsed as { scores?: unknown })?.scores
  if (!Array.isArray(scores)) return []

  const asked = new Set(inputs.map((i) => i.placeId))
  const seen = new Set<string>()
  const out: PlaceScore[] = []

  for (const raw of scores) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>

    const placeId = typeof r.id === 'string' ? r.id : ''
    if (!asked.has(placeId) || seen.has(placeId)) continue

    const businessType = String(r.business_type)
    if (!TYPES.has(businessType)) continue

    const typeConfidence = clamp(r.type_confidence)
    const visitScore = clamp(r.visit_score)
    if (typeConfidence === null || visitScore === null) continue

    const reason = typeof r.reason === 'string' ? r.reason.trim() : ''
    if (reason === '') continue

    seen.add(placeId)
    out.push({
      placeId,
      businessType: businessType as BusinessType,
      typeConfidence,
      visitScore,
      reason,
    })
  }

  return out
}
