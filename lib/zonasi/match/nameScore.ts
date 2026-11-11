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

/**
 * A token in this share of names or more is boilerplate, not identity.
 *
 * At 5% the generic set over the real corpus is exactly GLASS, KACA, JAYA,
 * TOKO, ALUMINIUM, ALUMUNIUM and DAN — the seven words that 84 of 3014 names
 * consist of entirely.
 */
export const DISTINCTIVE_SHARE = 0.05

export interface Idf {
  /** token -> ln(N / df). */
  readonly weights: ReadonlyMap<string, number>
  /** Weight for a token the corpus never contained: it cannot be boilerplate. */
  readonly unseen: number
  /** At or above this weight a token is distinctive. `ln(1 / DISTINCTIVE_SHARE)`. */
  readonly distinctiveFloor: number
}

export function buildIdf(names: Iterable<string>): Idf {
  const df = new Map<string, number>()
  let total = 0
  for (const name of names) {
    total++
    // A set per name: three mentions of KACA in one name is still one name
    // containing KACA, which is what document frequency means.
    for (const tok of new Set(nameTokens(name))) {
      df.set(tok, (df.get(tok) ?? 0) + 1)
    }
  }

  const weights = new Map<string, number>()
  for (const [tok, count] of df) weights.set(tok, Math.log(total / count))

  return {
    weights,
    unseen: total === 0 ? 0 : Math.log(total),
    distinctiveFloor: Math.log(1 / DISTINCTIVE_SHARE),
  }
}

export function weightOf(idf: Idf, token: string): number {
  return idf.weights.get(token) ?? idf.unseen
}

export function isDistinctive(idf: Idf, token: string): boolean {
  return weightOf(idf, token) >= idf.distinctiveFloor
}
