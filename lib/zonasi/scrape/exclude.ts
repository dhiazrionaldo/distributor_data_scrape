/** Why a place is not a prospect. */
export type ExcludeReason = 'own' | 'float-producer'

/**
 * Normalize a company name for matching.
 * Upper-case, replace non-alphanumeric with space, collapse whitespace.
 */
function normalizeCompanyName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * MGF and its group. These are our own sites: showing them as untapped demand
 * is the map arguing we should sell to ourselves.
 *
 * "Mulia" is an ordinary Indonesian business word — auspicious, and everywhere.
 * So the separated forms carry a PT anchor and only the closed-up legal names
 * stand alone: "Toko Mulia Kaca" and "CV Sumber Mulia Glass" are shops that
 * have nothing to do with us, and they must survive this list.
 */
const OWN = [
  'MULIAGLASS',
  'PT MULIA GLASS',
  'MULIA INDUSTRINDO',
  'MULIAKERAMIK',
  'PT MULIA KERAMIK',
  'SAINT GOBAIN MULIA',
]

/**
 * Float-glass producers — the people we compete with for the same buyers,
 * never buyers themselves.
 *
 * Entity names, not brands. A shop called "Toko Kaca Asahimas" sells the
 * brand and is a prospect; "PT Asahimas Flat Glass Tbk" makes the glass and
 * is not. That distinction is the whole reason this list is phrases rather
 * than single words, and it is guarded by tests.
 */
const FLOAT_PRODUCERS = [
  'ASAHIMAS FLAT GLASS',
  'TOSSA SHAKTI',
  'NIPPON SHEET GLASS',
  'GUARDIAN GLASS',
  'XINYI GLASS',
  'CARDINAL GLASS',
]

/**
 * Whether this place is something other than a prospect, and why.
 *
 * Name-only on purpose. Google's `manufacturer` type covers every tempered
 * and laminated workshop in the country, which are precisely the businesses
 * that buy float glass — using it here would delete the target market.
 */
export function excludeReason(name: string): ExcludeReason | null {
  const norm = normalizeCompanyName(name)
  if (!norm) return null

  if (OWN.some((entity) => norm.includes(entity))) return 'own'
  if (FLOAT_PRODUCERS.some((entity) => norm.includes(entity))) return 'float-producer'
  return null
}
