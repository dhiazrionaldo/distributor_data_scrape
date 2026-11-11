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

/** A fuzzy token pair must be at least this similar. */
export const FUZZY_MIN_SIMILARITY = 0.8
/**
 * A single edit is forgiven from this length up.
 *
 * `ADI` against `ANDI` is one insertion, which is 0.75 similarity and would
 * fail the ratio test — a short word is punished out of proportion by a ratio.
 * Four characters is where one edit stops being most of the word. Below it,
 * only the ratio applies, so `MAS` and `MAJU` stay apart.
 */
export const FUZZY_MIN_LENGTH = 4

/** Classic dynamic-programming edit distance, two rows at a time. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length

  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const curr = [i]
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    prev = curr
  }
  return prev[b.length]
}

/**
 * How much credit one token pair earns, 0 to 1.
 *
 * Fuzziness is confined to distinctive tokens on both sides. This is the rule
 * the whole module turns on: KACA and RAYA are one edit apart, and a matcher
 * that treats them as the same word scores two unrelated shops 11 km apart at
 * 0.76 on shared boilerplate. Measured, not hypothetical.
 */
function tokenCredit(idf: Idf, a: string, b: string): number {
  if (a === b) return 1
  if (!isDistinctive(idf, a) || !isDistinctive(idf, b)) return 0

  const distance = levenshtein(a, b)
  const longest = Math.max(a.length, b.length)
  const similarity = 1 - distance / longest

  if (distance === 1 && longest >= FUZZY_MIN_LENGTH) return similarity
  return similarity >= FUZZY_MIN_SIMILARITY ? similarity : 0
}

/**
 * Weighted, fuzzy, order-independent name similarity in 0..1.
 *
 * Each token takes its best unclaimed partner on the other side and earns
 * credit worth the *lesser* of the two weights — pairing a rare word with a
 * common one is only as strong as the common one. The result is normalised by
 * the weighted union, so an identical pair scores exactly 1.
 *
 * The side with fewer tokens drives the alignment. On a tie the driver is the
 * side whose tokens sort first when joined, so the choice depends on the
 * content and never on argument position. Swapping the arguments therefore
 * cannot change the greedy pairing or the order `shared` is summed in, which
 * is what makes the result exactly symmetric.
 */
export function nameScore(a: string, b: string, idf: Idf): number {
  const ta = nameTokens(a)
  const tb = nameTokens(b)
  if (ta.length === 0 || tb.length === 0) return 0

  const [shorter, longer] =
    ta.length < tb.length ? [ta, tb]
    : tb.length < ta.length ? [tb, ta]
    : ta.join(' ') <= tb.join(' ') ? [ta, tb] : [tb, ta]

  const claimed = new Set<number>()
  let shared = 0
  for (const token of shorter) {
    let bestIndex = -1
    let bestCredit = 0
    for (let i = 0; i < longer.length; i++) {
      if (claimed.has(i)) continue
      const credit = tokenCredit(idf, token, longer[i])
      if (credit > bestCredit) {
        bestCredit = credit
        bestIndex = i
      }
    }
    if (bestIndex === -1) continue
    claimed.add(bestIndex)
    shared += bestCredit * Math.min(weightOf(idf, token), weightOf(idf, longer[bestIndex]))
  }

  const weight = (tokens: string[]) =>
    tokens.reduce((sum, t) => sum + weightOf(idf, t), 0)
  const union = weight(ta) + weight(tb) - shared
  return union <= 0 ? 0 : shared / union
}

/**
 * Words that appear in every Indonesian address and identify nothing.
 *
 * `RAYA` is here deliberately: it is a street-class word ("Jl. Raya X"), not
 * part of the name of a place.
 */
export const ADDRESS_STOP_WORDS: ReadonlySet<string> = new Set([
  'JL', 'JALAN', 'NO', 'NOMOR', 'RT', 'RW', 'KEL', 'KELURAHAN',
  'KEC', 'KECAMATAN', 'KAB', 'KABUPATEN', 'KOTA', 'DESA', 'BLOK',
  'RAYA', 'GG', 'GANG', 'KM', 'INDONESIA',
])

/**
 * Distinct, meaningful tokens of an address.
 *
 * Numbers of three digits or fewer go: they are house and RT/RW numbers,
 * which repeat across unrelated addresses. Four digits and up stay, because
 * that is a postal code and it is real evidence.
 */
export function addressTokens(raw: string | null | undefined): string[] {
  if (!raw) return []
  return [...new Set(
    String(raw)
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .filter((t) => !ADDRESS_STOP_WORDS.has(t))
      .filter((t) => !/^\d{1,3}$/.test(t)),
  )]
}

/**
 * Containment — `shared / min(|A|, |B|)` — not Jaccard, and the data is
 * emphatic about why.
 *
 * One side is an ERP address field, the other a full Google-style address, and
 * the short one is almost always a subset of the long one. The two
 * `MATAHARI ANUGERAH SEJATI` rows tokenise to `[PONOROGO KERTOSARI]` and
 * `[PONOROGO KERTOSARI GEGER MADIUN JAWA TIMUR]`: every token the first has,
 * the second has. That is the strongest agreement two addresses can reach, and
 * Jaccard scores it 0.33 purely because one row is more verbose.
 *
 * `null` means neither address had a usable token, which is a different fact
 * from "these addresses disagree" and leads to a different decision.
 */
export function addressScore(
  a: string | null | undefined,
  b: string | null | undefined,
): number | null {
  const ta = addressTokens(a)
  const tb = addressTokens(b)
  if (ta.length === 0 || tb.length === 0) return null

  const other = new Set(tb)
  let shared = 0
  for (const t of ta) if (other.has(t)) shared++

  return shared / Math.min(ta.length, tb.length)
}
