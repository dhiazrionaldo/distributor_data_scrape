import { getDb } from '@/lib/zonasi/db/connection'
import { runScrape } from '@/lib/zonasi/scrape/runScrape'
import { ScrapeInProgressError } from '@/lib/zonasi/db/repository'
import { MissingApiKeyError } from '@/lib/zonasi/scrape/placesClient'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

interface Body {
  dryRun?: boolean
  maxRequests?: number
  staleAfterDays?: number
  pagesPerQuery?: number
  provinceCodes?: string[]
}

/**
 * One endpoint for both the in-app refresh button and any external scheduler.
 * A scheduler authenticates with `Authorization: Bearer $CRON_SECRET`.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET
  if (secret) {
    const auth = request.headers.get('authorization')
    if (auth !== `Bearer ${secret}`) {
      return Response.json({ error: 'unauthorized' }, { status: 401 })
    }
  }

  let body: Body = {}
  try {
    body = (await request.json()) as Body
  } catch {
    // An empty body is valid and means "dry run".
  }

  try {
    const result = await runScrape(getDb(), body)
    return Response.json(result)
  } catch (err) {
    if (err instanceof ScrapeInProgressError) {
      return Response.json({ error: 'scrape already running' }, { status: 409 })
    }
    if (err instanceof MissingApiKeyError) {
      return Response.json({ error: 'GOOGLE_MAPS_API_KEY is not set' }, { status: 503 })
    }
    const message = err instanceof Error ? err.message : String(err)
    return Response.json({ error: message }, { status: 500 })
  }
}
