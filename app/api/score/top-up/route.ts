/**
 * A bounded top-up, called by the Refresh button.
 *
 * Bounded on purpose: Refresh is a free, frequently-clicked button, and a full
 * pass over every unscored prospect would hang it for minutes the first time
 * anyone pressed it. One batch per click keeps the wait in seconds; the
 * backfill script exists for the rest.
 */
import Anthropic from '@anthropic-ai/sdk'
import { getDb } from '@/lib/zonasi/db/connection'
import { scorePlaces } from '@/lib/zonasi/score/run'
import { TOP_UP_LIMIT } from '@/lib/zonasi/score/contract'
import { allowRequest, clientKey, newRateState } from '@/lib/zonasi/analis/guard'

export const dynamic = 'force-dynamic'

const rateState = newRateState()

/**
 * One top-up at a time in this process.
 *
 * The browser's own guard cannot do this: when its request times out it stops
 * waiting, but the scoring it started keeps running and keeps paying. Without
 * this, the next click selects the same unjudged prospects and buys the same
 * judgement a second time.
 *
 * Per process, not per deployment - two server instances would still overlap.
 * That is the scrape lock's problem too (`scrape_runs`), and it is not worth a
 * database round trip for a button that spends one batch.
 */
let inFlight = false

export async function POST(request: Request): Promise<Response> {
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: 'ANTHROPIC_API_KEY belum dikonfigurasi.' },
      { status: 503 },
    )
  }

  if (!allowRequest(rateState, clientKey(request.headers), Date.now())) {
    return Response.json(
      { error: 'Terlalu banyak permintaan. Coba lagi beberapa menit lagi.' },
      { status: 429 },
    )
  }

  if (inFlight) {
    return Response.json(
      { error: 'Penilaian sedang berjalan.' },
      { status: 409 },
    )
  }
  inFlight = true
  try {
    // Built inside the try so a constructor that throws still releases the flag.
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    // The limit is fixed server-side and the body is never read: the caller
    // must not be able to choose how much this endpoint spends.
    const result = await scorePlaces({
      client: client.messages,
      db: getDb(),
      limit: TOP_UP_LIMIT,
    })
    return Response.json(result)
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  } finally {
    inFlight = false
  }
}
