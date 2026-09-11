import { allProvinces, provinceName } from '@/lib/zonasi/provinces'
import type { PlaceKind, ProvinceCode } from '@/lib/zonasi/types'

/**
 * Floor ceramics, in the words the trade actually uses.
 *
 * 'pabrik keramik' is deliberately absent: a tile factory is a competitor, not
 * a buyer, so the term would spend requests filling the map with places
 * exclude.ts then has to throw away. Glass needed the factory query because a
 * tempering workshop buys float; tile has no equivalent.
 *
 * 'granit' is here because the trade files porcelain tile under it — a shop
 * that stocks granit stocks keramik, and half of them name themselves that way.
 */
export const SEARCH_TERMS = [
  'distributor keramik',
  'toko keramik',
  'keramik lantai',
  'granit lantai',
  'toko bangunan keramik',
  'supplier keramik',
] as const

/**
 * Places API (New) Text Search billing, USD per 1000 requests.
 * Override with PLACES_USD_PER_1000 — verify against current Google pricing
 * before trusting a cost estimate.
 */
function usdPer1000(): number {
  return Number(process.env.PLACES_USD_PER_1000 ?? 32)
}

export interface PlannedQuery {
  provinceCode: ProvinceCode
  provinceName: string
  term: string
}

export function buildQueryPlan(provinceCodes: ProvinceCode[]): PlannedQuery[] {
  const plan: PlannedQuery[] = []
  for (const code of provinceCodes) {
    const name = provinceName(code)
    if (!name) throw new Error(`unknown province code: ${code}`)
    for (const term of SEARCH_TERMS) {
      plan.push({ provinceCode: code, provinceName: name, term })
    }
  }
  return plan
}

export function estimateCost(
  plan: PlannedQuery[],
  pagesPerQuery = 3,
): { requests: number; usd: number } {
  const requests = plan.length * pagesPerQuery
  return { requests, usd: (requests / 1000) * usdPer1000() }
}

/**
 * Wholesale language. These carry stock for a region and buy by the container.
 *
 * Checked FIRST, because the wholesale words are the rarer and more specific
 * signal: "Distributor Keramik Toko Jaya" is a distributor that also has a
 * shopfront, and the distributor reading is the one a salesperson needs.
 */
const DISTRIBUTOR_HINTS = [
  'DISTRIBUTOR', 'GROSIR', 'SUPPLIER', 'AGEN', 'TRADING',
]

/**
 * Shopfront language — a toko bangunan or toko keramik selling by the box.
 *
 * The industry word itself is never a hint. "PT Keramik Indah" says nothing
 * about which side of the channel it sits on, and since the distributor check
 * runs first, adding 'KERAMIK' anywhere would smear every place into one bin.
 */
const RETAIL_HINTS = [
  'TOKO', 'TB ', 'UD ', 'JUAL', 'BANGUNAN', 'MATERIAL', 'SHOWROOM', 'DEPO',
]

/**
 * Heuristic, never presented to the user as fact. The name wins over the
 * search term: a shopfront found by a distributor query is still a shopfront.
 */
export function inferKind(name: string, term: string, types: string[]): PlaceKind {
  const hay = `${name} ${types.join(' ')}`.toUpperCase()

  if (DISTRIBUTOR_HINTS.some((h) => hay.includes(h))) return 'distributor'
  if (RETAIL_HINTS.some((h) => hay.includes(h))) return 'retail'

  const t = term.toUpperCase()
  if (DISTRIBUTOR_HINTS.some((h) => t.includes(h))) return 'distributor'
  if (RETAIL_HINTS.some((h) => t.includes(h))) return 'retail'

  return 'unknown'
}

export function allProvinceCodes(): ProvinceCode[] {
  return allProvinces().map((p) => p.code)
}
