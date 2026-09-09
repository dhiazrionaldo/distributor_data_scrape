import { getDb } from '@/lib/zonasi/db/connection'
import { latestRun } from '@/lib/zonasi/db/repository'
import { runScrape } from '@/lib/zonasi/scrape/runScrape'

export const dynamic = 'force-dynamic'

/**
 * Starts a full national sweep for the in-app scan button and returns at once.
 *
 * Deliberately not `/api/scrape`: that route is the scheduler's, guarded by
 * CRON_SECRET, and a browser must never carry that secret. This one is
 * same-origin and unauthenticated — the same exposure as every other route
 * here, but it spends money, so the UI confirms the cost first.
 *
 * A sweep is ~684 sequential Places requests and runs for minutes, well past
 * any sane request timeout, so the work is detached and progress is polled
 * from /api/scrape/status instead of being awaited here.
 */
export async function POST(): Promise<Response> {
  const db = getDb()

  if (!process.env.GOOGLE_MAPS_API_KEY) {
    return Response.json({ error: 'GOOGLE_MAPS_API_KEY is not set' }, { status: 503 })
  }

  // startRun is the real lock; this is the early, friendly refusal so the
  // caller learns nothing was started.
  if (latestRun(db)?.status === 'running') {
    return Response.json({ error: 'scrape already running' }, { status: 409 })
  }

  // Detached on purpose. Errors are swallowed here because runScrape already
  // records them on the run row via finishRun, which is where the client
  // reads them from — an unhandled rejection would take the server down for
  // information the poller is about to fetch anyway.
  void runScrape(db, { dryRun: false }).catch(() => {})

  return Response.json({ started: true }, { status: 202 })
}
