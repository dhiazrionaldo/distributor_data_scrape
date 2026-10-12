import { allProvinces, provinceName } from '@/lib/zonasi/provinces'
import type { PlaceKind, ProvinceCode } from '@/lib/zonasi/types'
import { ALUMINIUM_WORDS, PROCESSOR_WORDS } from './relevance'

/**
 * Flat-glass buyers, in the words the trade actually uses: two for the
 * wholesale end, three for processors, one for the shopfront.
 *
 * Two earlier terms are deliberately gone, both measured on the first glass
 * sweeps. 'safety glass' returned alat-safety and safety-shoe shops, and
 * 'pabrik kaca' returned float producers and bottle plants — competitors and
 * non-buyers that relevance.ts then had to throw away. 'kaca aluminium' and
 * 'agen kaca lembaran' spend those requests on kusen workshops and sheet
 * stockists instead.
 */
export const SEARCH_TERMS = [
  'distributor kaca',
  'agen kaca lembaran',
  'kaca tempered',
  'glass processor',
  'kaca aluminium',
  'toko kaca',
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
 * Wholesale language. These carry sheet stock for a region and buy by the crate.
 *
 * Checked FIRST, because the wholesale words are the rarer and more specific
 * signal: "Distributor Kaca Tempered" is a stockist that happens to sell
 * tempered, and the distributor reading is the one a salesperson needs.
 */
const DISTRIBUTOR_HINTS = / DISTRIBUTOR | GROSIR | SUPP?LIER | AGEN | TRADING | GUDANG | LEMBARAN | WHOLESALE | IMPORTIR /

/**
 * Shopfront language — a toko kaca cutting to size for walk-in trade.
 *
 * Checked LAST: "Toko Kaca & Aluminium" names itself a toko but fabricates
 * frames, and the processor reading is the one that sells more glass.
 * The industry word itself is never a hint; "PT Kaca Indah" says nothing
 * about which side of the channel it sits on.
 */
const RETAIL_HINTS = / TOKO | TK | TB | JUAL | SHOWROOM | DEPO /

function matchKind(hay: string): PlaceKind | null {
  if (DISTRIBUTOR_HINTS.test(hay)) return 'distributor'
  if (PROCESSOR_WORDS.test(hay) || ALUMINIUM_WORDS.test(hay)) return 'processor'
  if (RETAIL_HINTS.test(hay)) return 'retail'
  return null
}

/**
 * Heuristic, never presented to the user as fact. The name wins over Google's
 * types, and both win over the search term: a workshop found by a distributor
 * query is still a workshop.
 */
export function inferKind(name: string, term: string, types: string[]): PlaceKind {
  const pad = (s: string) => ` ${s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `

  const fromName = matchKind(pad(name))
  if (fromName) return fromName

  if (types.includes('wholesaler') || types.includes('supplier')) return 'distributor'
  if (types.includes('manufacturer')) return 'processor'

  return matchKind(pad(term)) ?? 'unknown'
}

export function allProvinceCodes(): ProvinceCode[] {
  return allProvinces().map((p) => p.code)
}
