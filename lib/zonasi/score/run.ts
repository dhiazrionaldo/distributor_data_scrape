import type { DatabaseSync } from 'node:sqlite'
import type Anthropic from '@anthropic-ai/sdk'
import {
  listPlaces, listMatches, listCustomers, listPlaceScores, putPlaceScores,
  latestVisitRulings,
} from '@/lib/zonasi/db/repository'
import { markerStateOf, isCustomerState } from '@/lib/zonasi/matchState'
import { hiddenFromMap } from '@/lib/zonasi/visit/verdict'
import { toScoreInput, hashInput } from './input'
import { selectStale } from './select'
import { RUBRIC, SCORE_SCHEMA, buildUserText } from './prompt'
import { parseScores } from './parse'
import {
  MODEL, MAX_TOKENS, BATCH_SIZE, TOP_UP_LIMIT, PROMPT_VERSION,
  type PlaceScoreRow, type ScoreInput,
} from './contract'

/** Structurally satisfied by `client.messages`. Keeps the network out of every
 *  test but this module's, exactly as `AgentClient` does in analis/agent.ts. */
export interface ScoreClient {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>
}

export interface ScoreRunResult {
  scored: number
  /** Counts both entries the parser refused and whole batches the API
   *  rejected, so a high number does not by itself mean the API was down. */
  failed: number
  /** Still stale when the run stopped — what a next pass would pick up. */
  remaining: number
  /** Set only when another scoring run in this process held the guard and this
   *  call did nothing - zero calls made, zero spent. Every caller must say so. */
  skipped?: true
}

export interface ScoreRunOptions {
  client: ScoreClient
  db: DatabaseSync
  /** Default TOP_UP_LIMIT. The script raises it; the scrape tail sets its own. */
  limit?: number
  /** Restrict to these place ids — the scrape tail passes the run's places. */
  only?: ReadonlySet<string>
  /** Re-score rows that are not stale. For a rubric change mid-version. */
  force?: boolean
  onBatch?: (done: number, total: number) => void
}

/** Consecutive batches that store nothing before a run gives up. */
const MAX_EMPTY_BATCHES = 3

function textOf(message: Anthropic.Message): string {
  return message.content
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('')
}

/**
 * The prospects a pass would judge, before any limit. One function for both
 * scorePlaces and countStale, so the number an operator is shown before
 * paying can never differ from what the run then does.
 */
function staleCandidates(
  db: DatabaseSync, only: ReadonlySet<string> | undefined, force: boolean,
): ScoreInput[] {
  const matches = new Map(listMatches(db).map((m) => [m.placeId, m]))
  const places = listPlaces(db)
  // Spread, not `.values().map()`: iterator helpers are not in this project's
  // lib target.
  // From the customers table, not from the matches: markerStateOf uses this
  // to downgrade a match whose customer row is gone, and a set built from the
  // matches themselves answers "yes" for every match, so that rule would be
  // dead here while the map still applies it.
  const customerIds = new Set(listCustomers(db).map((c) => c.id))
  const rulings = latestVisitRulings(db)

  const candidates: ScoreInput[] = []
  for (const p of places) {
    if (only && !only.has(p.placeId)) continue
    // A place the map already draws as a customer is not a prospect, and
    // judging it would be money spent on an answer nobody reads. Asked of
    // matchState, never re-derived here: the repo keeps one rule for this.
    const state = markerStateOf(matches.get(p.placeId), (id) => customerIds.has(id))
    if (isCustomerState(state)) continue
    // A human has already answered the question this model is asked. Paying
    // Opus to re-judge it buys an answer nobody will read — the same reason
    // customers are skipped above. `force` still reaches it, because that is
    // a human asking for exactly this.
    if (!force && hiddenFromMap(state, rulings.get(p.placeId)?.verdict ?? null)) continue
    candidates.push(toScoreInput(p))
  }

  const scores = listPlaceScores(db)
  return selectStale(candidates, scores, Number.MAX_SAFE_INTEGER, force)
}

/** How many prospects a pass with these options would judge. Costs nothing. */
export function countStale(
  db: DatabaseSync, opts: { only?: ReadonlySet<string>; force?: boolean } = {},
): number {
  return staleCandidates(db, opts.only, opts.force ?? false).length
}

/**
 * One scoring run at a time in this process, whoever started it: the Refresh
 * endpoint, the sweep's tail and the backfill script all come through
 * scorePlaces. Two overlapping runs re-read the same stale list and pay twice
 * for the same head of it.
 *
 * This is not a hard lock. Per process, so two server instances (or the script
 * beside a running server) can still overlap. The feature's real ceiling is
 * structural: it is the number of stale prospects, not the number of clicks -
 * once the corpus is judged, every trigger makes zero calls.
 */
let running = false

/**
 * Judge the prospects that need it, in batches, writing each batch as it
 * lands. Answers `{ skipped: true }` without spending if a run is in progress.
 *
 * Written per batch rather than at the end so a failure half way through a
 * national pass keeps the half already paid for — the same stance runScrape
 * takes on partial results.
 */
export async function scorePlaces(opts: ScoreRunOptions): Promise<ScoreRunResult> {
  if (running) return { scored: 0, failed: 0, remaining: 0, skipped: true }
  running = true
  try {
    return await runPass(opts)
  } finally {
    running = false
  }
}

async function runPass(opts: ScoreRunOptions): Promise<ScoreRunResult> {
  const { client, db, only, force = false } = opts
  const limit = opts.limit ?? TOP_UP_LIMIT

  const staleAll = staleCandidates(db, only, force)
  const todo = staleAll.slice(0, limit)

  let scored = 0
  let failed = 0
  const scoredAt = new Date().toISOString()

  let zeroStreak = 0
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const batch = todo.slice(i, i + BATCH_SIZE)
    let batchScored = 0
    try {
      const message = await client.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        // No `thinking`: always on for this model, and any explicit value 400s.
        output_config: {
          effort: 'low',
          format: { type: 'json_schema', schema: SCORE_SCHEMA },
        },
        system: [{
          type: 'text',
          text: RUBRIC,
          cache_control: { type: 'ephemeral' },
        }],
        messages: [{ role: 'user', content: buildUserText(batch) }],
      })

      const parsed = parseScores(textOf(message), batch)
      const byId = new Map(batch.map((b) => [b.placeId, b]))
      const rows: PlaceScoreRow[] = parsed.map((s) => ({
        ...s,
        model: MODEL,
        promptVersion: PROMPT_VERSION,
        inputHash: hashInput(byId.get(s.placeId)!),
        scoredAt,
      }))
      // A reply short of the batch was billed all the same, and takes the
      // success path silently: a truncation at max_tokens (thinking is billed
      // under that ceiling), a refusal (this model answers 200 for those) and
      // a renamed field all land here. stop_reason is what tells them apart.
      if (rows.length < batch.length) {
        console.error(
          `[score] batch of ${batch.length} yielded ${rows.length} usable ` +
          `scores (stop_reason: ${message.stop_reason ?? 'unknown'})`,
        )
      }
      // Its own try: a local write error is not an API failure, and must not
      // be reported as one while the run keeps paying.
      try {
        putPlaceScores(db, rows)
        batchScored = rows.length
      } catch (err) {
        console.error(
          `[score] write failed for ${rows.length} scores:`,
          err instanceof Error ? err.message : String(err),
        )
      }
      scored += batchScored
      // An answer short of the batch is a partial failure, not a silent pass.
      failed += batch.length - batchScored
    } catch (err) {
      // Logged, not thrown: one bad batch must not discard the batches
      // already written. This is the only record of WHY a batch failed —
      // a bad key, a 400 on the request shape, a rate limit — so without
      // it an operator sees a count and no cause.
      console.error(
        `[score] batch of ${batch.length} failed:`,
        err instanceof Error ? err.message : String(err),
      )
      failed += batch.length
    }
    opts.onBatch?.(Math.min(i + BATCH_SIZE, todo.length), todo.length)

    // Three billed batches in a row that stored nothing is a systematic fault
    // (key, request shape, truncation, a write that cannot succeed), not bad
    // luck. Stop: this turns "spent $5 and stored nothing" into "spent $0.15
    // and said why". Return normally; the counts so far are still true.
    zeroStreak = batchScored === 0 ? zeroStreak + 1 : 0
    if (zeroStreak >= MAX_EMPTY_BATCHES) {
      console.error(
        `[score] run stopped: ${MAX_EMPTY_BATCHES} batches in a row scored nothing; ` +
        'see the messages above for the cause',
      )
      break
    }
  }

  return { scored, failed, remaining: staleAll.length - scored }
}
