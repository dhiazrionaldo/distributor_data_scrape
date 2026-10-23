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

  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    // The limit is fixed server-side and the body is never read: the caller
    // must not be able to choose how much this endpoint spends.
    const result = await scorePlaces({
      client: client.messages,
      db: getDb(),
      limit: TOP_UP_LIMIT,
    })
    // One run at a time is enforced inside scorePlaces, shared with the sweep
    // tail and the script. The browser's own guard cannot do this: when its
    // request times out it stops waiting, but the scoring keeps running and
    // paying. Per process, not per deployment.
    if (result.skipped) {
      return Response.json(
        { error: 'Penilaian sedang berjalan.' },
        { status: 409 },
      )
    }
    return Response.json(result)
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  }
}
