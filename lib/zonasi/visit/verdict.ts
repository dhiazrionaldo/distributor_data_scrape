/**
 * The second decision axis: is this place worth a visit at all.
 *
 * Separate from `matchState.ts`, which answers a different question — whether
 * this place is the same business as an MGF customer. A place can be "bukan
 * Customer" and still worth the trip, and that is the normal case.
 *
 * Free of any database import on purpose, exactly as `matchState.ts` is: the
 * manage table and the map's detail panel both read these rules in the
 * browser, and a value import from `db/repository` would drag `node:sqlite`
 * into the client chunk and fail the build.
 */
import { isCustomerState, type MarkerState } from '@/lib/zonasi/matchState'
import { validateReasonText, type ReasonResult } from '@/lib/zonasi/manage/tagging'

export type VisitVerdict = 'layak' | 'tidak_layak'

/** What a verdict is called on screen. Here rather than in a component so the
 *  table cell, the dialog and the map's detail panel cannot word the same
 *  judgement differently. */
export const VERDICT_LABEL: Record<VisitVerdict, string> = {
  layak: 'Layak dikunjungi',
  tidak_layak: 'Tidak layak dikunjungi',
}

/** Guards a form value or a JSON body, both of which can hold anything. */
export function isVisitVerdict(v: unknown): v is VisitVerdict {
  return v === 'layak' || v === 'tidak_layak'
}

/**
 * Whether the map must leave this place out entirely.
 *
 * The only rule, called by `query/zones.ts`, `score/run.ts` and
 * `lib/zonasi/manage/summary.ts`, so "gone from
 * the map" and "marked tidak layak in manage" cannot drift apart.
 *
 * A customer is never hidden, whatever the ruling says. The ruling is about
 * prospecting; a customer disappearing from the map would read as lost data.
 * The UI does not offer the buttons on a customer row, but a row can become a
 * customer after being ruled unworthy, and this is where that is settled.
 */
export function hiddenFromMap(state: MarkerState, verdict: VisitVerdict | null): boolean {
  if (isCustomerState(state)) return false
  return verdict === 'tidak_layak'
}

/**
 * Required on both verdicts, unlike `matches.reason`, which only a rejection
 * must carry. A "layak" with no reason is the kind of row that makes the next
 * operator re-do the survey: the number of reviews it was based on, or the
 * fact that someone phoned ahead, is the whole value of the decision.
 */
export function validateVisitReason(raw: unknown): ReasonResult {
  return validateReasonText(raw, {
    required: true,
    missingError: 'Alasan wajib diisi untuk setiap penilaian kelayakan.',
  })
}
