import { allProvinces, provinceName } from '@/lib/zonasi/provinces'
import type { PlaceKind, ProvinceCode } from '@/lib/zonasi/types'

export const SEARCH_TERMS = [
  'distributor kaca',
  'kaca tempered',
  'pabrik kaca',
  'glass processor',
  'kaca patri',
  'safety glass',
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

const PROCESSOR_HINTS = [
  'TEMPERED', 'PABRIK', 'INDUSTRI', 'SAFETY', 'LAMINATED', 'PROCESSOR', 'MANUFACTUR',
]
const DISTRIBUTOR_HINTS = [
  'DISTRIBUTOR', 'TOKO', 'SUPPLIER', 'AGEN', 'JUAL', 'TRADING',
]

/**
 * Heuristic, never presented to the user as fact. The name wins over the
 * search term: a factory found by a distributor query is still a factory.
 */
export function inferKind(name: string, term: string, types: string[]): PlaceKind {
  const hay = `${name} ${types.join(' ')}`.toUpperCase()

  if (PROCESSOR_HINTS.some((h) => hay.includes(h))) return 'processor'
  if (DISTRIBUTOR_HINTS.some((h) => hay.includes(h))) return 'distributor'

  const t = term.toUpperCase()
  if (PROCESSOR_HINTS.some((h) => t.includes(h))) return 'processor'
  if (DISTRIBUTOR_HINTS.some((h) => t.includes(h))) return 'distributor'

  return 'unknown'
}

export function allProvinceCodes(): ProvinceCode[] {
  return allProvinces().map((p) => p.code)
}
