import { getDb } from '@/lib/zonasi/db/connection'
import { latestRun } from '@/lib/zonasi/db/repository'
import { buildQueryPlan, estimateCost, allProvinceCodes } from '@/lib/zonasi/scrape/queryPlan'

export const dynamic = 'force-dynamic'

/**
 * Progress for the in-app scan button, plus what a full sweep would cost.
 *
 * The estimate is derived from the query plan alone — no Places request — so
 * it is safe to fetch before the user has agreed to spend anything.
 */
export async function GET(): Promise<Response> {
  const plan = buildQueryPlan(allProvinceCodes())
  const { requests, usd } = estimateCost(plan)

  return Response.json({
    run: latestRun(getDb()),
    estimate: {
      provinces: allProvinceCodes().length,
      queries: plan.length,
      requests,
      usd,
    },
  })
}
