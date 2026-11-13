/**
 * Marker and area shapes, and the aggregation over them.
 *
 * Deliberately free of any database import. The client summarises deeper
 * levels from the payload it already has, so this module is bundled for the
 * browser — pulling in db/repository would drag node:sqlite into the client
 * chunk and fail the build.
 */
import { childrenOf } from '@/lib/zonasi/geo/areas'
import { binFor } from './bins'
import { countsAsProspect, tradeOf } from '@/lib/zonasi/mapProspect'
// Type-only, so it is erased at compile time and never pulls node:sqlite in.
import type { RunRow } from '@/lib/zonasi/db/repository'
import type { AreaLevel, LocatedKind, PlaceKind, ProvinceCode } from '@/lib/zonasi/types'
import type { Origin } from '@/lib/zonasi/origin'
import type { MarkerState } from '@/lib/zonasi/matchState'
import type { MarkerScore } from '@/lib/zonasi/score/contract'
import type { VisitVerdict } from '@/lib/zonasi/visit/verdict'

export interface Marker {
  id: string
  kind: 'customer' | 'prospect'
  name: string
  lat: number
  lng: number
  provinceCode: ProvinceCode
  kabCode: string | null
  kecCode: string | null
  located: LocatedKind
  city: string | null
  source: 'place' | 'customer'
  /** Which registry this marker's identity came from. A place linked to a
   *  customer takes that customer's origin, never 'scrape', so filtering to
   *  survey data includes survey shops Google also found. */
  origin: Origin
  /** What the match means, from lib/zonasi/matchState.ts. Drives the ring. */
  state: MarkerState
  /** Why a human ruled the way they did, as typed on /manage/places or in the
   *  review queue. Null when nobody has ruled, or ruled without saying why —
   *  only a rejection is obliged to carry one. Named for `matches.reason`, not
   *  to be read as `score.reason`, which is the AI's note on a prospect. */
  matchReason: string | null
  /** Metres between the place and the customer it is linked to, for the
   *  review queue: links are decided by distance while matches.score holds
   *  name similarity, which reads misleadingly low. Null when not linked, or
   *  when the linked customer has no coordinates (unknown, not no-link).
   *  Test with matchMetres !== null, never truthiness, because 0 is valid. */
  matchMetres: number | null
  placeId: string | null
  customerId: number | null
  customerCode: string | null
  placeKind: PlaceKind | null
  address: string | null
  phone: string | null
  website: string | null
  rating: number | null
  ratingCount: number | null
  rawTypes: string[]
  approximate: boolean
  needsReview: boolean
  /** The AI judgement, or null when this prospect has not been scored yet.
   *  Always null on a customer marker: there is no scrape row to judge. */
  score: MarkerScore | null
  /** The human ruling in force on whether this place is worth a visit, or
   *  null when nobody has ruled. In practice only 'layak' ever reaches the
   *  browser: `buildZonesPayload` drops the unworthy before the marker is
   *  built. Always null on a customer marker, which has nothing to rule on. */
  visitVerdict: VisitVerdict | null
  /** Why that ruling was made, as typed on /manage/places. Mandatory there,
   *  so it is non-null whenever `visitVerdict` is. Not to be read as
   *  `matchReason` (why a match was accepted or rejected) or as
   *  `score.reason` (the AI's note). */
  visitReason: string | null
}

/**
 * Which categories an area holds. Drives the zone fill, because at the
 * national view individual dots are too small to read.
 *
 * 'prospect' is exactly the whitespace case — demand with no MGF presence —
 * so the two are the same fact and the fill carries it.
 */
export type Presence = 'none' | 'customer' | 'prospect' | 'both'

export function presenceOf(customers: number, prospects: number): Presence {
  if (customers > 0 && prospects > 0) return 'both'
  if (customers > 0) return 'customer'
  if (prospects > 0) return 'prospect'
  return 'none'
}

export interface AreaSummary {
  code: string
  level: AreaLevel
  name: string
  customers: number
  /**
   * Distributor openings. Only distributors: MG sells sheet glass to them,
   * so this is the number the shading and the whitespace rule mean. The
   * processors on the same map are counted beside it, not inside it.
   */
  prospects: number
  /** Processors in the area. On the map and worth visiting, but not openings. */
  processors: number
  /** Shade index 0–5, driven by prospects. See ./bins. */
  bin: number
  /** Prospects but no customers: proven demand, no MGF presence. */
  whitespace: boolean
  presence: Presence
}

export interface UnplacedCustomer {
  id: number
  code: string
  name: string
  city: string
  provinceCode: ProvinceCode
}

export interface ZonesPayload {
  provinces: AreaSummary[]
  markers: Marker[]
  reviewCount: number
  /** Provinces with prospects and no customers, for the filter rail. */
  whitespaceCount: number
  unplacedCustomers: UnplacedCustomer[]
  lastRun: RunRow | null
}

/**
 * Whether a marker counts towards the prospect numbers.
 *
 * Exported because three places were each deriving it from `kind` alone —
 * `summarize`, and twice inside the analyst's tools as `total - customers` —
 * and that is how a number on one screen stops matching the same number on
 * another.
 */
export function isProspectMarker(m: Marker): boolean {
  if (m.kind === 'customer') return false
  return countsAsProspect(tradeOf(m.placeKind ?? 'unknown', m.score?.businessType ?? null))
}

const CODE_OF: Record<AreaLevel, (m: Marker) => string | null> = {
  province: (m) => m.provinceCode,
  kabupaten: (m) => m.kabCode,
  kecamatan: (m) => m.kecCode,
}

/**
 * Roll markers up to every child of `parentCode`, at `level`.
 *
 * `childrenOf(null)` returns the 38 provinces, so the national view is just
 * the `parentCode === null` case — no special path. Empty areas are returned
 * too: an area with no prospects is information, not absence of data.
 */
export function summarize(
  markers: Marker[],
  level: AreaLevel,
  parentCode: string | null,
): AreaSummary[] {
  const key = CODE_OF[level]
  const counts = new Map<string, { customers: number; prospects: number; processors: number }>()

  for (const m of markers) {
    // A marker no polygon claimed cannot inflate or deflate a territory.
    if (m.located === 'none') continue
    const code = key(m)
    if (!code) continue
    const c = counts.get(code) ?? { customers: 0, prospects: 0, processors: 0 }
    if (m.kind === 'customer') c.customers++
    else {
      // `buildZonesPayload` draws only distributors and processors, and only
      // the first is an opening. A third trade reaching here was never drawn
      // on the map either, so counting it in neither keeps the cards equal to
      // the markers — which is the property these totals are for.
      if (isProspectMarker(m)) c.prospects++
      else if (tradeOf(m.placeKind ?? 'unknown', m.score?.businessType ?? null) === 'processor') {
        c.processors++
      }
    }
    counts.set(code, c)
  }

  return childrenOf(parentCode).map((area) => {
    const c = counts.get(area.code) ?? { customers: 0, prospects: 0, processors: 0 }
    return {
      code: area.code,
      level: area.level,
      name: area.name,
      customers: c.customers,
      prospects: c.prospects,
      processors: c.processors,
      bin: binFor(level, c.prospects),
      whitespace: c.prospects > 0 && c.customers === 0,
      presence: presenceOf(c.customers, c.prospects),
    }
  })
}

