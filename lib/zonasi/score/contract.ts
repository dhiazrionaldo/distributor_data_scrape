/**
 * The shared vocabulary of prospect scoring.
 *
 * Free of any Anthropic SDK import on purpose: `MarkerScore` reaches the
 * browser through `query/summarize.ts`, and importing the server SDK here
 * would ship it to the client. Same rule as `analis/contract.ts`.
 */

/** Opus 5.5. Never send `thinking` with it — always on; `disabled` is a 400. */
export const MODEL = 'claude-opus-5-5'

/** Bumped by hand when RUBRIC or SCORE_SCHEMA changes. Older rows re-score. */
export const PROMPT_VERSION = 1

/** Prospects per request. */
export const BATCH_SIZE = 25

/** One request per Refresh click, so a free button never hangs for minutes. */
export const TOP_UP_LIMIT = 25

/** 25 items of ~80 tokens, with headroom for thinking, which is always on. */
export const MAX_TOKENS = 8000

export type BusinessType = 'distributor' | 'processor' | 'retail' | 'not_glass'

/** What a business type is called on screen. Here rather than in a component
 *  because the prospect card and the area list must not name the same
 *  judgement differently. */
export const BUSINESS_TYPE_LABEL: Record<BusinessType, string> = {
  distributor: 'Distributor kaca',
  processor: 'Prosesor kaca',
  retail: 'Toko kaca',
  not_glass: 'Kemungkinan bukan usaha kaca',
}

/** Word and number together, never colour alone: the band has to survive a
 *  greyscale print and a colour-blind reader. Shared with the list, which
 *  shows the number and leaves this to the accessible name. */
export function scoreBand(score: number): string {
  if (score >= 70) return 'Prioritas tinggi'
  if (score >= 40) return 'Prioritas sedang'
  return 'Prioritas rendah'
}

/** Exactly the fields the model is shown. The hash is taken over these, so a
 *  change to a field it never sees does not force a re-score. */
export interface ScoreInput {
  placeId: string
  name: string
  types: string[]
  rating: number | null
  ratingCount: number | null
  city: string | null
  address: string | null
  hasWebsite: boolean
  hasPhone: boolean
}

/** What the model returns, per prospect. */
export interface PlaceScore {
  placeId: string
  businessType: BusinessType
  typeConfidence: number
  visitScore: number
  reason: string
}

/** The stored shape: the judgement plus what produced it. */
export interface PlaceScoreRow extends PlaceScore {
  model: string
  promptVersion: number
  inputHash: string
  scoredAt: string
}

/** What travels to the browser on a marker. `inputHash` and `model` are left
 *  behind deliberately: 2,315 hashes is 150KB of payload nobody reads. */
export interface MarkerScore {
  businessType: BusinessType
  typeConfidence: number
  visitScore: number
  reason: string
  scoredAt: string
}
