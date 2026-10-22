import { hashInput } from './input'
import { PROMPT_VERSION, type ScoreInput, type PlaceScoreRow } from './contract'

/**
 * Who still needs judging, capped at `limit`.
 *
 * Three ways to be stale: never scored, scored from different input, or scored
 * by an older rubric. A row that is none of those is skipped, which is the
 * whole reason a second Refresh click costs nothing.
 *
 * `promptVersion <` rather than `!==`: a row written by a NEWER rubric than
 * this build knows about belongs to a deployment ahead of us, and re-scoring
 * it with an older prompt would be a downgrade.
 */
export function selectStale(
  inputs: ScoreInput[],
  scores: Map<string, PlaceScoreRow>,
  limit: number,
  force = false,
): ScoreInput[] {
  const out: ScoreInput[] = []
  for (const input of inputs) {
    if (out.length >= limit) break
    // Deliberately ahead of the version guard below: --force is a human
    // saying "re-score it anyway". Silently skipping rows they asked for
    // would be a partial result with nothing to show it happened.
    if (force) { out.push(input); continue }
    const row = scores.get(input.placeId)
    if (!row) { out.push(input); continue }
    // A row from a rubric this build does not know about belongs to a
    // deployment ahead of us. Re-scoring it would overwrite a better
    // judgement with a worse one AND write the version back down, so the
    // newer deployment re-scores it next run: a loop that bills both ends.
    if (row.promptVersion > PROMPT_VERSION) continue
    if (row.promptVersion < PROMPT_VERSION) { out.push(input); continue }
    if (row.inputHash !== hashInput(input)) out.push(input)
  }
  return out
}
