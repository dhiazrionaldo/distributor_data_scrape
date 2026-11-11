/**
 * Name and address similarity, weighted by how rare a word is.
 *
 * Pure by construction — the corpus is a parameter — so this tests without a
 * database, the discipline `./link.ts` and `../auth/token.ts` already follow.
 *
 * Why not reuse `normalizeCompanyName` from `../ingest/customers.ts`: that
 * module imports `exceljs` at top level, and importing it here would pull a
 * spreadsheet parser into every server bundle that scores a name. The
 * legal-form strip is repeated instead, and `nameTokens` is idempotent so it
 * is safe to run over an already-normalised `name_norm`.
 */

/** Legal forms stripped before comparing company names. Mirrors `normalizeCompanyName`. */
export const LEGAL_FORMS: ReadonlySet<string> = new Set([
  'PT', 'CV', 'TBK', 'PERSERO', 'UD', 'PD', 'FA',
])

/**
 * Spellings of one word that the corpus actually contains, measured over the
 * 3014 names in customers + places: ALUMINIUM 882, ALUMUNIUM 279,
 * ALMUNIUM 44, ALMANIUM present. These are not typos — Indonesian spells the
 * word several ways and the data holds all of them.
 *
 * Add an entry only with its measured count, and put the count in the commit
 * message. A guessed entry quietly makes unrelated names look alike.
 */
const VARIANTS: ReadonlyMap<string, string> = new Map([
  ['ALUMUNIUM', 'ALUMINIUM'],
  ['ALMUNIUM', 'ALUMINIUM'],
  ['ALMANIUM', 'ALUMINIUM'],
  ['ALUMINUM', 'ALUMINIUM'],
])

export function canonicalToken(tok: string): string {
  return VARIANTS.get(tok) ?? tok
}

/** Only whole tokens are stripped, so "PTIK" survives intact. */
export function nameTokens(raw: string): string[] {
  return String(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !LEGAL_FORMS.has(t))
    .map(canonicalToken)
}
