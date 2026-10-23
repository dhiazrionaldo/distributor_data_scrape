import type { DatabaseSync } from 'node:sqlite'
import {
  upsertPlaces, listCustomers, listMatches, putMatch, setPlaceLocation,
  startRun, finishRun, markProvinceScraped, staleProvinces,
} from '@/lib/zonasi/db/repository'
import { locate } from '@/lib/zonasi/geo/locate'
import { buildQueryPlan, estimateCost, allProvinceCodes } from './queryPlan'
import { searchText } from './placesClient'
import { glassRelevance } from './relevance'
import { findMatch } from '@/lib/zonasi/match/link'
import type { ProvinceCode } from '@/lib/zonasi/types'
import Anthropic from '@anthropic-ai/sdk'
import { scorePlaces, type ScoreClient } from '@/lib/zonasi/score/run'
import { TOP_UP_LIMIT } from '@/lib/zonasi/score/contract'

export interface ScrapeOptions {
  dryRun?: boolean
  maxRequests?: number
  staleAfterDays?: number
  pagesPerQuery?: number
  provinceCodes?: ProvinceCode[]
  apiKey?: string
  /** Backoff base for the Places client. Tests pass 0. */
  retryDelayMs?: number
  /** Judges the places this sweep found. Tests pass a fake; production builds
   *  one from ANTHROPIC_API_KEY. Absent and unkeyed means no scoring. */
  scoreClient?: ScoreClient
}

export interface ScrapeResult {
  dryRun: boolean
  provinces: number
  queries: number
  estimatedRequests: number
  estimatedUsd: number
  requestsUsed: number
  placesFound: number
  matched: number
  review: number
  status: 'ok' | 'partial' | 'failed' | 'estimate'
  error?: string
}

export async function runScrape(
  db: DatabaseSync,
  opts: ScrapeOptions = {},
): Promise<ScrapeResult> {
  // Dry run is the default. Spending money must be an explicit choice.
  const dryRun = opts.dryRun ?? true
  const pagesPerQuery = opts.pagesPerQuery ?? 3
  const maxRequests = opts.maxRequests ?? 1500
  const apiKey = opts.apiKey ?? process.env.GOOGLE_MAPS_API_KEY ?? ''

  const codes =
    opts.provinceCodes ??
    (opts.staleAfterDays !== undefined
      ? staleProvinces(db, opts.staleAfterDays)
      : allProvinceCodes())

  const plan = buildQueryPlan(codes)
  const estimate = estimateCost(plan, pagesPerQuery)

  const base = {
    dryRun,
    provinces: codes.length,
    queries: plan.length,
    estimatedRequests: estimate.requests,
    estimatedUsd: estimate.usd,
  }

  if (dryRun) {
    return {
      ...base,
      requestsUsed: 0, placesFound: 0, matched: 0, review: 0, status: 'estimate',
    }
  }

  const runId = startRun(db)
  let requestsUsed = 0
  let placesFound = 0
  const scoredIds = new Set<string>()
  let matched = 0
  let review = 0
  let status: ScrapeResult['status'] = 'ok'
  let errorMessage: string | undefined

  // Decisions already made by a human are never revisited.
  const decided = new Set(
    listMatches(db)
      .filter((m) => m.status === 'confirmed' || m.status === 'rejected')
      .map((m) => m.placeId),
  )

  try {
    const customers = listCustomers(db).map((c) => ({
      id: c.id, nameNorm: c.nameNorm, provinceCode: c.provinceCode,
      // Coordinates let a co-located pair reach the review queue even when
      // the two names share almost no tokens.
      lat: c.lat, lng: c.lng,
    }))

    for (const q of plan) {
      if (requestsUsed >= maxRequests) {
        status = 'partial'
        break
      }

      const { places: found, requests } = await searchText(
        `${q.term} di ${q.provinceName}, Indonesia`,
        {
          apiKey,
          provinceCode: q.provinceCode,
          term: q.term,
          maxPages: pagesPerQuery,
          retryDelayMs: opts.retryDelayMs,
        },
      )
      requestsUsed += requests

      // Google answers a glass query with opticians, tile shops and our own
      // plants. Dropped before storage, so they never reach the map or the
      // matcher. 'review' is kept: a doubtful place costs a phone call, a
      // dropped one is invisible.
      const places = found.filter((p) => glassRelevance(p.name, p.rawTypes).verdict !== 'drop')

      if (places.length) {
        upsertPlaces(db, places)
        placesFound += places.length

        for (const p of places) {
          scoredIds.add(p.placeId)
          // Geometry decides the province, not the query that found the place.
          // Recorded even for an already-decided match: a location is a fact,
          // not a judgement.
          const loc = locate(p.lng, p.lat)
          setPlaceLocation(db, p.placeId, loc)

          if (decided.has(p.placeId)) continue
          // Match on the located province so the gate compares like with like.
          const m = findMatch(
            { ...p, provinceCode: loc.provinceCode ?? p.provinceCode },
            customers,
          )
          if (!m) continue
          putMatch(db, {
            placeId: p.placeId, customerId: m.customerId,
            score: m.score, status: m.status,
          })
          if (m.status === 'auto') matched++
          else review++
        }
      }

      markProvinceScraped(db, q.provinceCode, new Date().toISOString())
    }
  } catch (err) {
    // Partial results already written are kept deliberately — a quota error
    // half way through a national sweep should not discard the first half.
    status = requestsUsed > 0 && placesFound > 0 ? 'partial' : 'failed'
    errorMessage = err instanceof Error ? err.message : String(err)
  }

  // Outside the try above on purpose: a scoring failure is not a scrape
  // failure, and must not turn an 'ok' sweep into 'partial'.
  if (placesFound > 0) {
    try {
      const client = opts.scoreClient ?? defaultScoreClient()
      if (client) {
        const r = await scorePlaces({
          client,
          db,
          // Capped on purpose. The tail exists to catch what a sweep just
          // found; the backfill script carries the bulk. Uncapped, it would
          // judge every place the sweep touched - existing rows included -
          // inside a click the user confirmed against the Places estimate
          // alone, multiplying that bill instead of staying within its
          // rounding error. The cap is a few tens of cents at most.
          limit: TOP_UP_LIMIT * 8,
          only: scoredIds,
        })
        // The tail's result used to be discarded, so a sweep that spent money
        // left no trace of it. `remaining` is the backlog the script should
        // pick up.
        console.log(r.skipped
          ? '[score] sweep tail skipped: another scoring run is in progress'
          : `[score] sweep tail: ${r.scored} scored, ${r.failed} failed, ${r.remaining} remaining`)
      }
    } catch {
      // Already swallowed per batch inside scorePlaces; this guards the
      // calls around it (a bad key, a constructor throw), so nothing here
      // can skip finishRun below.
    }
  }

  // Always runs, so a crashed scrape never wedges the lock into permanent 409s.
  finishRun(db, runId, { status, requestsUsed, placesFound, error: errorMessage })

  return { ...base, requestsUsed, placesFound, matched, review, status, error: errorMessage }
}

/** Built here rather than at module load, so a scrape on a machine with no
 *  Anthropic key does not construct a client it will never use. */
function defaultScoreClient(): ScoreClient | null {
  if (!process.env.ANTHROPIC_API_KEY) return null
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }).messages
}
