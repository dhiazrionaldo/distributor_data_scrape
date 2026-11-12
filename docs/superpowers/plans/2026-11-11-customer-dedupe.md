# Customer Dedupe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Collapse duplicated customer rows into one, merging without asking only where name, kecamatan and address all agree, and queueing everything else for a human.

**Architecture:** One pure similarity engine (`lib/zonasi/match/nameScore.ts`) weights name tokens by inverse document frequency so that `KACA` — present in 58.5% of all names — stops outweighing a distinctive word, canonicalises the systematic `ALUMINIUM`/`ALUMUNIUM` spelling variants, and scores addresses by containment rather than Jaccard. A classifier (`duplicates.ts`) groups customers by kecamatan plus canonical name and splits them into `auto` and `confirm`. An executor (`merge.ts`) performs one merge per transaction, recording the deleted row as JSON. A CLI reports by default and writes only with `--apply`; a `/manage/customers` section resolves the `confirm` queue.

**Tech Stack:** TypeScript, Next 16 App Router, `node:sqlite` (`DatabaseSync`), vitest, Tailwind 4, shadcn-style components in `components/manage/`.

**Spec:** `docs/superpowers/specs/2026-11-11-customer-dedupe-design.md` — read it first. Every threshold in this plan is measured on `data/zonasi.db` and justified there; do not change one without re-measuring.

## Global Constraints

- Node 24.16+. The database layer uses built-in `node:sqlite`; there is no `better-sqlite3`.
- `cookies()` is async in Next 16 — always `await` it. Cookies can only be set from a Server Function or Route Handler, never during render.
- Every Server Action in `app/manage/actions.ts` opens with `await requireSession()`.
- Server Actions that can fail return an outcome object, never `void` — see the comment above `setTag` in `app/manage/actions.ts`.
- All operator-facing copy is Indonesian. Code, comments and commit messages are English.
- Tests are vitest, colocated as `<module>.test.ts` beside the module.
- `tokenSetScore`, `findMatch`, `AUTO_THRESHOLD`, `REVIEW_THRESHOLD` and `SAME_SITE_METRES` in `lib/zonasi/match/link.ts` are **not** modified by this plan. Prospect matching moves to the new engine in a separate sub-project.
- `lib/zonasi/match/nameScore.ts` must not import from `lib/zonasi/ingest/customers.ts`: that module imports `exceljs` at top level and would drag it into the server bundle. Where a type is needed from `lib/zonasi/db/repository.ts`, use `import type` so nothing is pulled in at runtime.
- Three test failures in `lib/zonasi/ingest/customers.test.ts` predate this work and are unrelated. Do not try to fix them; do not let them block a commit.
- End every commit message with: `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/zonasi/match/nameScore.ts` (create) | Pure similarity: tokenisation, variant canonicalisation, IDF, name score, address containment. No database, no framework. |
| `lib/zonasi/match/nameScore.test.ts` (create) | Fixtures from real measured pairs. |
| `lib/zonasi/match/duplicates.ts` (create) | Grouping, winner rule, `auto`/`confirm` classification. |
| `lib/zonasi/match/duplicates.test.ts` (create) | The decisive cases from the spec's evidence table. |
| `lib/zonasi/match/merge.ts` (create) | One transactional merge. |
| `lib/zonasi/match/merge.test.ts` (create) | In-memory database, including rollback. |
| `lib/zonasi/db/schema.sql` (modify) | `customer_merges` table. |
| `lib/zonasi/db/repository.ts` (modify) | `customer_merges` read/write helpers. |
| `scripts/dedupe-customers.ts` (create) | CLI: report by default, `--apply` to write, CSV report, tripwire. |
| `package.json` (modify) | `dedupe:customers` script entry. |
| `app/manage/actions.ts` (modify) | `confirmMerge`, `rejectMerge` Server Actions. |
| `components/manage/MergeQueue.tsx` (create) | The confirm queue UI. |
| `app/manage/(app)/customers/page.tsx` (modify) | Render the queue. |

---

### Task 1: Tokenisation and variant canonicalisation

**Files:**
- Create: `lib/zonasi/match/nameScore.ts`
- Test: `lib/zonasi/match/nameScore.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `canonicalToken(tok: string): string`, `nameTokens(raw: string): string[]`, `LEGAL_FORMS: ReadonlySet<string>`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/match/nameScore.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { canonicalToken, nameTokens } from './nameScore'

describe('canonicalToken', () => {
  it('folds the measured spellings of aluminium onto one token', () => {
    // Corpus counts over 3014 names: ALUMINIUM 882, ALUMUNIUM 279, ALMUNIUM 44.
    // Left apart, a shop spelled one way never matches the same shop spelled
    // the other, which is the single most common name difference in this data.
    for (const v of ['ALUMUNIUM', 'ALMUNIUM', 'ALMANIUM', 'ALUMINUM']) {
      expect(canonicalToken(v)).toBe('ALUMINIUM')
    }
  })

  it('leaves KACA and GLASS alone', () => {
    // Different words. Folding them together would make every name in a
    // glass-trade corpus more alike, which is the opposite of the point.
    expect(canonicalToken('KACA')).toBe('KACA')
    expect(canonicalToken('GLASS')).toBe('GLASS')
  })

  it('passes through a token it has never heard of', () => {
    expect(canonicalToken('RUKUN')).toBe('RUKUN')
  })
})

describe('nameTokens', () => {
  it('upper-cases, strips punctuation and drops legal forms', () => {
    expect(nameTokens('CV. Natuna Glass')).toEqual(['NATUNA', 'GLASS'])
    expect(nameTokens('PD ANDI JAYA ALUMINIUM')).toEqual(['ANDI', 'JAYA', 'ALUMINIUM'])
  })

  it('canonicalises variants while tokenising', () => {
    expect(nameTokens('Toko Kaca & Alumunium')).toEqual(['TOKO', 'KACA', 'ALUMINIUM'])
  })

  it('is idempotent on an already normalised name', () => {
    // Production passes `name_norm`, which normalizeCompanyName has already
    // been over. Raw `name` is passed by the dedupe CLI. Both must work.
    expect(nameTokens(nameTokens('CV. Natuna Glass').join(' ')))
      .toEqual(['NATUNA', 'GLASS'])
  })

  it('keeps a legal form that is only part of a word', () => {
    expect(nameTokens('PTIK JAYA')).toEqual(['PTIK', 'JAYA'])
  })

  it('returns an empty array for empty input', () => {
    expect(nameTokens('')).toEqual([])
    expect(nameTokens('   ')).toEqual([])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: FAIL — `Failed to resolve import "./nameScore"`.

- [ ] **Step 3: Write minimal implementation**

Create `lib/zonasi/match/nameScore.ts`:

```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/match/nameScore.ts lib/zonasi/match/nameScore.test.ts
git commit -m "feat(match): canonicalise the measured aluminium spellings

ALUMINIUM 882, ALUMUNIUM 279, ALMUNIUM 44 over 3014 corpus names.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: IDF weighting

**Files:**
- Modify: `lib/zonasi/match/nameScore.ts`
- Test: `lib/zonasi/match/nameScore.test.ts`

**Interfaces:**
- Consumes: `nameTokens` (Task 1).
- Produces: `interface Idf { weights: ReadonlyMap<string, number>; unseen: number; distinctiveFloor: number }`, `buildIdf(names: Iterable<string>): Idf`, `weightOf(idf: Idf, token: string): number`, `isDistinctive(idf: Idf, token: string): boolean`, `DISTINCTIVE_SHARE: number`.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/match/nameScore.test.ts`:

```ts
import { buildIdf, weightOf, isDistinctive, DISTINCTIVE_SHARE } from './nameScore'

/**
 * Shaped like the real corpus: KACA is in 58.5% of 3014 names, TOKO 33.2%,
 * ALUMINIUM 29.3%, and the median name is three tokens. A distinctive word
 * like RUKUN appears once or twice.
 */
function corpus(): string[] {
  const names: string[] = []
  for (let i = 0; i < 100; i++) {
    names.push(i < 59 ? `TOKO KACA SHOP${i}` : `GUDANG SHOP${i}`)
  }
  names.push('TOKO KACA RUKUN')
  return names
}

describe('buildIdf', () => {
  it('weights a word in most names far below a word in one', () => {
    const idf = buildIdf(corpus())
    expect(weightOf(idf, 'KACA')).toBeLessThan(weightOf(idf, 'RUKUN'))
  })

  it('calls a frequent word generic and a rare word distinctive', () => {
    const idf = buildIdf(corpus())
    expect(isDistinctive(idf, 'KACA')).toBe(false)
    expect(isDistinctive(idf, 'TOKO')).toBe(false)
    expect(isDistinctive(idf, 'RUKUN')).toBe(true)
  })

  it('sets the distinctive floor from the share, independent of corpus size', () => {
    // ln(1/0.05) = ln 20. A token in exactly 5% of names sits on the floor
    // whether the corpus holds 100 names or 100000.
    expect(buildIdf(corpus()).distinctiveFloor)
      .toBeCloseTo(Math.log(1 / DISTINCTIVE_SHARE), 10)
    expect(buildIdf(['A B', 'C D']).distinctiveFloor)
      .toBeCloseTo(Math.log(1 / DISTINCTIVE_SHARE), 10)
  })

  it('counts a token once per name, not once per occurrence', () => {
    const idf = buildIdf(['KACA KACA KACA', 'GUDANG'])
    expect(weightOf(idf, 'KACA')).toBeCloseTo(Math.log(2 / 1), 10)
  })

  it('treats a token it never saw as maximally distinctive', () => {
    const idf = buildIdf(corpus())
    expect(isDistinctive(idf, 'NEVERSEEN')).toBe(true)
  })

  it('counts variants together, because tokenising canonicalises first', () => {
    const idf = buildIdf(['ALUMINIUM', 'ALUMUNIUM', 'GUDANG'])
    expect(weightOf(idf, 'ALUMINIUM')).toBeCloseTo(Math.log(3 / 2), 10)
  })

  it('survives an empty corpus without dividing by zero', () => {
    const idf = buildIdf([])
    expect(Number.isFinite(weightOf(idf, 'ANY'))).toBe(true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: FAIL — `buildIdf is not a function`.

- [ ] **Step 3: Write minimal implementation**

Append to `lib/zonasi/match/nameScore.ts`:

```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: PASS, 15 tests.

Note on the empty-corpus case: `unseen` is 0 and `weightOf` returns 0, so `isDistinctive` is false for everything. That is the right answer — with no corpus there is no evidence any word is rare.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/match/nameScore.ts lib/zonasi/match/nameScore.test.ts
git commit -m "feat(match): weight name tokens by inverse document frequency

KACA is in 58.5% of 3014 names, TOKO 33.2%, ALUMINIUM 29.3%, and the
median name is 3 tokens, so unweighted token overlap mostly measures
'are both of these glass shops'.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: Name score

**Files:**
- Modify: `lib/zonasi/match/nameScore.ts`
- Test: `lib/zonasi/match/nameScore.test.ts`

**Interfaces:**
- Consumes: `nameTokens`, `Idf`, `weightOf`, `isDistinctive` (Tasks 1–2).
- Produces: `levenshtein(a: string, b: string): number`, `nameScore(a: string, b: string, idf: Idf): number`, `FUZZY_MIN_SIMILARITY: number`, `FUZZY_MIN_LENGTH: number`.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/match/nameScore.test.ts`:

```ts
import { nameScore, levenshtein } from './nameScore'

/**
 * The corpus for these assertions is the real shape of the data: a name is
 * mostly boilerplate, and the identity is one or two rare words.
 */
function tradeCorpus(): string[] {
  const names = [
    'TOKO ALUMINIUM RUKUN 59', 'Toko Kaca & Alumunium *Rukun 59*',
    'Toko aluminium dan kaca', 'Toko Kaca Permata dan Alumunium',
    'ADI JAYA ALUMINIUM', 'PD ANDI JAYA ALUMINIUM',
    'CV. NATUNA GLASS', 'Natuna Glass',
    'Sumber Kaca Toko', 'TOKO BESI SUMBER BARU',
    'Garuda Mandiri Kaca', 'GARUDA DEPOK',
  ]
  // Pad with boilerplate so TOKO, KACA, ALUMINIUM, DAN and JAYA are generic,
  // in the proportions the real 3014-name corpus has them: KACA 58.5%,
  // TOKO 33.2%, ALUMINIUM 29.3%, JAYA 13.3%, DAN 11.2%.
  //
  // DAN belongs in the padding and the reason is worth knowing. Left out, it
  // appears in two fixture names, counts as distinctive, and earns a full
  // weight — which lifts the 11.7 km pair below to 0.475 and breaks the
  // assertion that it must be rejected. A fixture corpus that makes a
  // conjunction rare is not a model of this data.
  for (let i = 0; i < 120; i++) names.push(`TOKO KACA ALUMINIUM DAN JAYA FILL${i}`)
  return names
}

describe('levenshtein', () => {
  it('counts one insertion', () => {
    expect(levenshtein('ADI', 'ANDI')).toBe(1)
  })

  it('is zero for identical strings and handles empties', () => {
    expect(levenshtein('KACA', 'KACA')).toBe(0)
    expect(levenshtein('', 'KACA')).toBe(4)
    expect(levenshtein('KACA', '')).toBe(4)
  })
})

describe('nameScore', () => {
  const idf = buildIdf(tradeCorpus())

  it('scores an identical name 1', () => {
    expect(nameScore('TOKO KACA RUKUN', 'TOKO KACA RUKUN', idf)).toBe(1)
  })

  it('ignores word order', () => {
    expect(nameScore('RUKUN KACA', 'KACA RUKUN', idf)).toBe(1)
  })

  it('is symmetric whichever way the pair is passed', () => {
    const a = 'Toko Kaca & Alumunium *Rukun 59*'
    const b = 'TOKO ALUMINIUM RUKUN 59'
    expect(nameScore(a, b, idf)).toBe(nameScore(b, a, idf))
  })

  it('rescues a pair that differs only in a legal form and casing', () => {
    // Measured duplicate: MT250036 / MT260134, same kecamatan, 3 m apart.
    expect(nameScore('CV. NATUNA GLASS', 'Natuna Glass', idf)).toBe(1)
  })

  it('rescues a one-letter difference in a distinctive word', () => {
    // ADI vs ANDI: one insertion in a 4-character distinctive token.
    expect(nameScore('ADI JAYA ALUMINIUM', 'PD ANDI JAYA ALUMINIUM', idf))
      .toBeGreaterThan(0.45)
  })

  it('rescues the pair the 120 m gate missed', () => {
    // Measured: 283 m apart, old Jaccard 0.50, below the 0.55 review floor,
    // so no row was written at all and nobody ever saw it.
    expect(nameScore('Toko Kaca & Alumunium *Rukun 59*', 'TOKO ALUMINIUM RUKUN 59', idf))
      .toBeGreaterThan(0.9)
  })

  it('rejects two unrelated shops that share only boilerplate', () => {
    // Measured 11.7 km apart. Plain character-level fuzziness without IDF
    // scored this 0.76 and would have linked them.
    expect(nameScore('Toko aluminium dan kaca', 'Toko Kaca Permata dan Alumunium', idf))
      .toBeLessThan(0.45)
  })

  it('rejects a hardware shop that shares one distinctive word', () => {
    expect(nameScore('Sumber Kaca Toko', 'TOKO BESI SUMBER BARU', idf))
      .toBeLessThan(0.45)
  })

  it('rejects a pair sharing one distinctive word and nothing else', () => {
    expect(nameScore('Garuda Mandiri Kaca', 'GARUDA DEPOK', idf))
      .toBeLessThan(0.45)
  })

  it('does not fuzzy-match generic words', () => {
    // KACA and RAYA are one edit apart. Both are boilerplate, and matching
    // them is exactly what produced the 11 km false positives.
    const score = nameScore('TOKO KACA', 'TOKO RAYA', buildIdf(
      Array.from({ length: 50 }, (_, i) => `TOKO KACA RAYA FILL${i}`),
    ))
    expect(score).toBeLessThan(0.45)
  })

  it('returns 0 when either side has no tokens', () => {
    expect(nameScore('', 'TOKO KACA RUKUN', idf)).toBe(0)
    expect(nameScore('TOKO KACA RUKUN', '', idf)).toBe(0)
    expect(nameScore('PT CV', 'TOKO KACA RUKUN', idf)).toBe(0)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: FAIL — `nameScore is not a function`.

- [ ] **Step 3: Write minimal implementation**

Append to `lib/zonasi/match/nameScore.ts`:

```ts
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
 * The shorter token list drives the alignment regardless of argument order,
 * which is what makes the function exactly symmetric; a greedy walk from the
 * longer side can otherwise reach a different pairing.
 */
export function nameScore(a: string, b: string, idf: Idf): number {
  const ta = nameTokens(a)
  const tb = nameTokens(b)
  if (ta.length === 0 || tb.length === 0) return 0

  const [shorter, longer] = ta.length <= tb.length ? [ta, tb] : [tb, ta]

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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: PASS, 28 tests.

If `rescues a one-letter difference in a distinctive word` fails, check that `ADI` and `ANDI` are both distinctive in `tradeCorpus()` — `tokenCredit` deliberately refuses to fuzzy-match a generic token, so a corpus that makes them common will fail this assertion. Do **not** relax `tokenCredit` to make it pass; fix the fixture corpus.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/match/nameScore.ts lib/zonasi/match/nameScore.test.ts
git commit -m "feat(match): score names with weighted fuzzy token alignment

Fuzziness is confined to distinctive tokens: KACA and RAYA are one edit
apart, and fuzzy-matching boilerplate scored two shops 11.7km apart at
0.76 in a measured probe.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: Address containment

**Files:**
- Modify: `lib/zonasi/match/nameScore.ts`
- Test: `lib/zonasi/match/nameScore.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `addressTokens(raw: string | null | undefined): string[]`, `addressScore(a: string | null | undefined, b: string | null | undefined): number | null`, `ADDRESS_STOP_WORDS: ReadonlySet<string>`.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/match/nameScore.test.ts`:

```ts
import { addressScore, addressTokens } from './nameScore'

describe('addressTokens', () => {
  it('drops street boilerplate and house numbers', () => {
    expect(addressTokens('JL. JOGLO RAYA NO.22 RT.8 RW.4')).toEqual(['JOGLO'])
  })

  it('keeps a postal code, which is four digits or more', () => {
    expect(addressTokens('Banten 15146')).toEqual(['BANTEN', '15146'])
  })

  it('de-duplicates repeated tokens', () => {
    expect(addressTokens('JAKARTA JAKARTA BARAT')).toEqual(['JAKARTA', 'BARAT'])
  })

  it('returns nothing for empty, null and undefined', () => {
    expect(addressTokens('')).toEqual([])
    expect(addressTokens(null)).toEqual([])
    expect(addressTokens(undefined)).toEqual([])
  })
})

describe('addressScore', () => {
  it('scores a short address fully contained in a verbose one as 1', () => {
    // The decisive measured case, MATAHARI ANUGERAH SEJATI 1100272/1102700:
    // the ERP row is a complete subset of the visit row. Jaccard gives 0.33
    // and would have sent a certain duplicate to the confirm queue; this is
    // the whole reason the measure is containment.
    const erp = 'JALAN RAYA PONOROGO KM 6 KERTOSARI'
    const visit = 'JL RAYA PONOROGO KM 6 RT.003 RW.001 KEL.KERTOSARI KEC.GEGER MADIUN, JAWA TIMUR'
    expect(addressScore(erp, visit)).toBe(1)
  })

  it('is symmetric', () => {
    const a = 'JALAN RAYA PONOROGO KM 6 KERTOSARI'
    const b = 'JL RAYA PONOROGO KM 6 KEL.KERTOSARI KEC.GEGER MADIUN'
    expect(addressScore(a, b)).toBe(addressScore(b, a))
  })

  it('scores two addresses on different streets 0', () => {
    // GARUDA KACA BINTARO MT250164/MT260086 — 184 m apart, identical names,
    // and the only evidence that they may be two different shops.
    expect(addressScore('JL. JOMBANG RAYA NO. 55', 'Jl. Arya Kemuning No.7, RT.003/RW.003, Periuk'))
      .toBe(0)
  })

  it('scores the measured boundary pair at exactly 0.5', () => {
    // BINTANG MAS MT250062/MT250354. [JATINEGARA TIMUR] against
    // [JAN JATI NEGARA TIMUR] shares only TIMUR, one of two tokens on the
    // shorter side. Pinned so that adding TIMUR to the stop words — which
    // would drop this pair out of the auto class — is a visible decision.
    expect(addressScore('JL. JATINEGARA TIMUR NO. 29 RT.8 RW.4', 'Jan jati negara timur'))
      .toBe(0.5)
  })

  it('answers null, not 0, when either side has no address', () => {
    // "I do not know" and "not similar" lead to different classifications.
    expect(addressScore(null, 'JL. JOGLO RAYA NO.22')).toBeNull()
    expect(addressScore('JL. JOGLO RAYA NO.22', '')).toBeNull()
    expect(addressScore(null, null)).toBeNull()
    expect(addressScore('JL. NO. 22', 'RT.8 RW.4')).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: FAIL — `addressScore is not a function`.

- [ ] **Step 3: Write minimal implementation**

Append to `lib/zonasi/match/nameScore.ts`:

```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/match/nameScore`
Expected: PASS, 38 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/match/nameScore.ts lib/zonasi/match/nameScore.test.ts
git commit -m "feat(match): score addresses by containment, not Jaccard

One side is an ERP field, the other a full Google address, and the short
one is usually a subset. Jaccard scored the certain MATAHARI ANUGERAH
SEJATI duplicate 0.33 for that reason alone; containment scores it 1.00.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: Winner rule and duplicate classification

**Files:**
- Create: `lib/zonasi/match/duplicates.ts`
- Test: `lib/zonasi/match/duplicates.test.ts`

**Interfaces:**
- Consumes: `nameTokens`, `nameScore`, `addressScore`, `Idf` (Tasks 1–4); `metresBetween` from `lib/zonasi/match/link.ts`; `CustomerRow` from `lib/zonasi/db/repository.ts` via `import type`.
- Produces: `customerAddress(c: CustomerRow): string`, `filledFieldCount(c: CustomerRow): number`, `canonicalNameKey(name: string): string`, `chooseWinner(a: CustomerRow, b: CustomerRow, linked: ReadonlySet<number>): [CustomerRow, CustomerRow]`, `findDuplicates(customers: readonly CustomerRow[], idf: Idf, linked: ReadonlySet<number>): DuplicatePair[]`, `interface DuplicatePair { winner: CustomerRow; loser: CustomerRow; nameScore: number; addressScore: number | null; metres: number | null; klass: 'auto' | 'confirm' }`, `CONFIRM_NAME_FLOOR`, `AUTO_ADDRESS_CONTAINMENT`, `AUTO_FALLBACK_METRES`, `WINNER_FIELDS`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/match/duplicates.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { buildIdf } from './nameScore'
import {
  canonicalNameKey, chooseWinner, filledFieldCount, findDuplicates,
} from './duplicates'
import type { CustomerRow } from '@/lib/zonasi/db/repository'

const KEC = '3174031'

function customer(over: Partial<CustomerRow> & { code: string; name: string }): CustomerRow {
  return {
    // `code` and `name` are not set here: `...over` below always supplies
    // both (the parameter type requires them), and setting them first makes
    // tsc raise TS2783 for a property that is immediately overwritten.
    id: Number(String(over.code).replace(/\D/g, '')) || 1,
    title: null,
    nameNorm: over.nameNorm ?? over.name.toUpperCase(),
    addr1: null, addr2: null, addr3: null,
    city: 'JAKARTA',
    provinceCode: 'dki-jakarta',
    postal: null, phone: null,
    lat: null, lng: null,
    geocodeStatus: 'approximate',
    kabCode: '3174', kecCode: KEC, located: 'exact',
    ...over,
  } as CustomerRow
}

/** Boilerplate-heavy, like the real corpus. */
function idf() {
  const names = ['TOKO KACA SINAR RIAN', 'MATAHARI ANUGERAH SEJATI', 'YAYAN GLASS',
    'GARUDA KACA BINTARO', 'ANUGRAH JAYA', 'CV. NATUNA GLASS', 'BINTANG MAS']
  // Same padding as nameScore.test.ts, including DAN — see the note there.
  for (let i = 0; i < 120; i++) names.push(`TOKO KACA ALUMINIUM DAN JAYA FILL${i}`)
  return buildIdf(names)
}

describe('canonicalNameKey', () => {
  it('ignores word order, casing, punctuation and legal form', () => {
    expect(canonicalNameKey('CV. Natuna Glass')).toBe(canonicalNameKey('NATUNA GLASS'))
    expect(canonicalNameKey('GARUDA KACA BINTARO')).toBe(canonicalNameKey('Garuda kaca bintaro'))
  })

  it('separates two genuinely different names', () => {
    expect(canonicalNameKey('PUTRA MANUNGGAL KACA'))
      .not.toBe(canonicalNameKey('putra manunggal jaya'))
  })
})

describe('chooseWinner', () => {
  const none = new Set<number>()

  it('prefers the row with more filled fields', () => {
    const rich = customer({ code: '1102700', name: 'MATAHARI ANUGERAH SEJATI', addr1: 'A', phone: '021', postal: '63171' })
    const thin = customer({ code: '1100272', name: 'MATAHARI ANUGERAH SEJATI', addr1: 'A' })
    expect(chooseWinner(thin, rich, none)[0].code).toBe('1102700')
    expect(chooseWinner(rich, thin, none)[0].code).toBe('1102700')
  })

  it('prefers a row that already carries a place match when fields tie', () => {
    const plain = customer({ code: 'MT250098', name: 'SINAR CIRACAS', addr1: 'A' })
    const linkedRow = customer({ code: 'MT250254', name: 'SINAR CIRACAS', addr1: 'A' })
    const linked = new Set([linkedRow.id])
    expect(chooseWinner(plain, linkedRow, linked)[0].code).toBe('MT250254')
  })

  it('prefers an exact geocode when fields and matches tie', () => {
    const rough = customer({ code: 'MT250401', name: 'ANUGRAH JAYA', addr1: 'A', geocodeStatus: 'approximate' })
    const precise = customer({ code: 'MT250403', name: 'ANUGRAH JAYA', addr1: 'A', geocodeStatus: 'exact' })
    expect(chooseWinner(rough, precise, none)[0].code).toBe('MT250403')
  })

  it('falls back to the lowest code so two runs cannot disagree', () => {
    // Every measured marketing-visit pair ties on all three tiers above:
    // six filled fields each, no match, both exact. Without this the winner
    // depends on row order.
    const a = customer({ code: 'MT250055', name: 'TOKO KACA SINAR RIAN', addr1: 'A', geocodeStatus: 'exact' })
    const b = customer({ code: 'MT250287', name: 'TOKO KACA SINAR RIAN', addr1: 'A', geocodeStatus: 'exact' })
    expect(chooseWinner(a, b, none)[0].code).toBe('MT250055')
    expect(chooseWinner(b, a, none)[0].code).toBe('MT250055')
  })
})

describe('filledFieldCount', () => {
  it('counts only non-empty values', () => {
    // The factory above fills city, kabCode and kecCode, so the emptiest row
    // this helper can be handed still scores 3. `name` is not counted: both
    // rows of a duplicate pair always have one.
    expect(filledFieldCount(customer({ code: 'X1', name: 'N' }))).toBe(3)
  })

  it('treats an empty string as absent, not present', () => {
    expect(filledFieldCount(customer({ code: 'X2', name: 'N', addr1: '', phone: null }))).toBe(3)
    expect(filledFieldCount(customer({ code: 'X3', name: 'N', addr1: 'JL. A' }))).toBe(4)
  })
})

describe('findDuplicates', () => {
  const linked = new Set<number>()

  it('puts a certain duplicate in auto even when 845 m apart', () => {
    // MATAHARI ANUGERAH SEJATI 1100272/1102700. Both ERP rows, both
    // approximate geocodes, and the gap is geocode error: the addresses agree
    // completely. Distance must not be able to veto this.
    const pairs = findDuplicates([
      customer({ code: '1100272', name: 'MATAHARI ANUGERAH SEJATI',
        addr1: 'JALAN RAYA PONOROGO KM 6 KERTOSARI', lat: -7.6, lng: 111.5 }),
      customer({ code: '1102700', name: 'MATAHARI ANUGERAH SEJATI',
        addr1: 'JL RAYA PONOROGO KM 6 RT.003 RW.001 KEL.KERTOSARI KEC.GEGER MADIUN',
        lat: -7.6076, lng: 111.5, phone: '0351' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(1)
    expect(pairs[0].klass).toBe('auto')
    expect(pairs[0].addressScore).toBe(1)
    expect(pairs[0].metres).toBeGreaterThan(500)
  })

  it('holds back an identical name whose addresses name different streets', () => {
    // GARUDA KACA BINTARO MT250164/MT260086, 184 m apart. Either two shops
    // with one name or one shop with a bad coordinate, and no machine can say.
    const pairs = findDuplicates([
      customer({ code: 'MT250164', name: 'GARUDA KACA BINTARO',
        addr1: 'JL. JOMBANG RAYA NO. 55', lat: -6.25, lng: 106.7, geocodeStatus: 'exact' }),
      customer({ code: 'MT260086', name: 'Garuda kaca bintaro',
        addr1: 'Jl. Arya Kemuning No.7, RT.003/RW.003, Periuk',
        lat: -6.2516, lng: 106.7, geocodeStatus: 'exact' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(1)
    expect(pairs[0].klass).toBe('confirm')
    expect(pairs[0].addressScore).toBe(0)
  })

  it('holds back a pair 3 m apart whose addresses disagree', () => {
    // CV. NATUNA GLASS MT250036/MT260134: [CAMAN] against [JATIBENING].
    // Both are true at different granularity, which is precisely why
    // proximity is not an alternative route into auto.
    const pairs = findDuplicates([
      customer({ code: 'MT250036', name: 'CV. NATUNA GLASS',
        addr1: 'JL. CAMAN RAYA NO.11-7 RT.002 RW.003', lat: -6.28, lng: 106.95, geocodeStatus: 'exact' }),
      customer({ code: 'MT260134', name: 'Natuna Glass',
        addr1: 'Jl. Jatibening', lat: -6.28003, lng: 106.95, geocodeStatus: 'exact' }),
    ], idf(), linked)

    expect(pairs[0].nameScore).toBe(1)
    expect(pairs[0].metres).toBeLessThan(10)
    expect(pairs[0].klass).toBe('confirm')
  })

  it('auto-merges on proximity only when no address can be compared', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250386', name: 'mandiri decorindo', lat: -7.2, lng: 107.9, geocodeStatus: 'exact' }),
      customer({ code: 'MT250387', name: 'mandiri decorindo', lat: -7.2, lng: 107.9, geocodeStatus: 'exact' }),
    ], idf(), linked)

    expect(pairs[0].addressScore).toBeNull()
    expect(pairs[0].klass).toBe('auto')
  })

  it('holds back an addressless pair that is far apart', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250500', name: 'mandiri decorindo', lat: -7.2, lng: 107.9 }),
      customer({ code: 'MT250501', name: 'mandiri decorindo', lat: -7.3, lng: 107.9 }),
    ], idf(), linked)

    expect(pairs[0].klass).toBe('confirm')
  })

  it('holds back an addressless pair with no coordinates at all', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250600', name: 'mandiri decorindo' }),
      customer({ code: 'MT250601', name: 'mandiri decorindo' }),
    ], idf(), linked)

    expect(pairs[0].klass).toBe('confirm')
  })

  it('offers a near-miss name as confirm, never as auto', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT260068', name: 'Makmur Jaya Sentosa', addr1: 'JL. KEBON JERUK' }),
      customer({ code: 'MT260095', name: 'Makmur Jaya Sentosa Kaca', addr1: 'JL. KEBON JERUK' }),
    ], idf(), linked)

    expect(pairs[0].nameScore).toBeLessThan(1)
    expect(pairs[0].klass).toBe('confirm')
  })

  it('ignores a pair whose names are not close enough to consider', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250137', name: 'Sumber Kaca Toko', addr1: 'JL. A' }),
      customer({ code: 'MT250252', name: 'TOKO BESI SUMBER BARU', addr1: 'JL. B' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(0)
  })

  it('never pairs rows in different kecamatan', () => {
    const pairs = findDuplicates([
      customer({ code: 'MT250700', name: 'TOKO KACA SINAR RIAN', kecCode: '3174031' }),
      customer({ code: 'MT250701', name: 'TOKO KACA SINAR RIAN', kecCode: '3275010' }),
    ], idf(), linked)

    expect(pairs).toHaveLength(0)
  })

  it('skips rows with no kecamatan rather than guessing', () => {
    // 85 of 740 customers have no kec_code. They are reported as skipped.
    const pairs = findDuplicates([
      customer({ code: 'MT250800', name: 'TOKO KACA SINAR RIAN', kecCode: null }),
      customer({ code: 'MT250801', name: 'TOKO KACA SINAR RIAN', kecCode: null }),
    ], idf(), linked)

    expect(pairs).toHaveLength(0)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/match/duplicates`
Expected: FAIL — `Failed to resolve import "./duplicates"`.

- [ ] **Step 3: Write minimal implementation**

Create `lib/zonasi/match/duplicates.ts`:

```ts
/**
 * Which customer rows are the same shop recorded twice.
 *
 * Pure: it is handed rows and a corpus and returns pairs. Reading the database
 * is `scripts/dedupe-customers.ts`, and writing it is `./merge.ts`.
 */
import { metresBetween } from './link'
import { nameTokens, nameScore, addressScore, type Idf } from './nameScore'
import type { CustomerRow } from '@/lib/zonasi/db/repository'

/** Below this a pair is not worth a person's time, let alone a merge. */
export const CONFIRM_NAME_FLOOR = 0.45

/** Address containment at or above this corroborates an identical name. */
export const AUTO_ADDRESS_CONTAINMENT = 0.5

/**
 * Used only when neither row has a comparable address.
 *
 * Deliberately not an alternative route into auto when an address exists and
 * disagrees: `ANUGRAH JAYA` sits 3 m apart on two different streets, and
 * `CV. NATUNA GLASS` 3 m apart with `[CAMAN]` against `[JATIBENING]`. A
 * distance fallback that outranked the address would merge both.
 */
export const AUTO_FALLBACK_METRES = 50

/** Completeness is counted over these, and `name` is excluded: both rows have one. */
export const WINNER_FIELDS = [
  'addr1', 'addr2', 'addr3', 'city', 'postal', 'phone', 'lat', 'kecCode', 'kabCode',
] as const satisfies readonly (keyof CustomerRow)[]

export interface DuplicatePair {
  winner: CustomerRow
  loser: CustomerRow
  nameScore: number
  addressScore: number | null
  metres: number | null
  klass: 'auto' | 'confirm'
}

export function customerAddress(c: CustomerRow): string {
  return [c.addr1, c.addr2, c.addr3].filter(Boolean).join(' ')
}

export function filledFieldCount(c: CustomerRow): number {
  return WINNER_FIELDS.filter((f) => {
    const v = c[f]
    return v !== null && v !== undefined && v !== ''
  }).length
}

/** Order-independent identity of a name: sorted canonical tokens. */
export function canonicalNameKey(name: string): string {
  return [...nameTokens(name)].sort().join(' ')
}

/**
 * Which of two duplicate rows survives.
 *
 * The tiers are measured, not preferred. Completeness settles the four ERP
 * pairs; an attached match settles three more and spares a repoint; an exact
 * geocode settles the rest of the mixed cases. The code comparison is the one
 * that matters most in practice: every marketing-visit pair in the data ties
 * on all three tiers — six filled fields, no match, both exact — so without a
 * deterministic last resort the survivor depends on row order and two runs of
 * the same command could delete different rows.
 */
export function chooseWinner(
  a: CustomerRow, b: CustomerRow, linked: ReadonlySet<number>,
): [CustomerRow, CustomerRow] {
  const tiers: ((c: CustomerRow) => number)[] = [
    (c) => filledFieldCount(c),
    (c) => (linked.has(c.id) ? 1 : 0),
    (c) => (c.geocodeStatus === 'exact' ? 1 : 0),
  ]

  for (const tier of tiers) {
    const delta = tier(a) - tier(b)
    if (delta !== 0) return delta > 0 ? [a, b] : [b, a]
  }
  return a.code <= b.code ? [a, b] : [b, a]
}

function metresApart(a: CustomerRow, b: CustomerRow): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null
  return metresBetween(a.lat, a.lng, b.lat, b.lng)
}

/**
 * Candidate duplicate pairs, within a kecamatan, above the name floor.
 *
 * The kecamatan gate is the correctness rule, not an optimisation, for the
 * reason `findMatch`'s province gate exists: a generic trade name repeats
 * across the country and two of them must never collapse into one shop. It is
 * also the only co-location evidence worth having here, because 17% of ERP
 * rows share a coordinate with another ERP row — street-level geocodes pile up
 * on the same point.
 *
 * Quadratic within a kecamatan, which is cheap: 740 customers spread over
 * hundreds of kecamatan.
 */
export function findDuplicates(
  customers: readonly CustomerRow[],
  idf: Idf,
  linked: ReadonlySet<number>,
): DuplicatePair[] {
  const byKec = new Map<string, CustomerRow[]>()
  for (const c of customers) {
    if (!c.kecCode) continue
    const group = byKec.get(c.kecCode)
    if (group) group.push(c)
    else byKec.set(c.kecCode, [c])
  }

  const pairs: DuplicatePair[] = []
  for (const group of byKec.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const score = nameScore(group[i].nameNorm, group[j].nameNorm, idf)
        if (score < CONFIRM_NAME_FLOOR) continue

        const [winner, loser] = chooseWinner(group[i], group[j], linked)
        const address = addressScore(customerAddress(winner), customerAddress(loser))
        const metres = metresApart(winner, loser)

        const identical = canonicalNameKey(winner.name) === canonicalNameKey(loser.name)
        const corroborated = address === null
          ? metres !== null && metres <= AUTO_FALLBACK_METRES
          : address >= AUTO_ADDRESS_CONTAINMENT

        pairs.push({
          winner, loser, nameScore: score, addressScore: address, metres,
          klass: identical && corroborated ? 'auto' : 'confirm',
        })
      }
    }
  }
  return pairs
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/match/duplicates`
Expected: PASS, 18 tests.

- [ ] **Step 5: Verify nothing else broke, then commit**

Run: `npm test -- lib/zonasi/match && npm run typecheck`
Expected: all match tests pass, typecheck silent.

```bash
git add lib/zonasi/match/duplicates.ts lib/zonasi/match/duplicates.test.ts
git commit -m "feat(match): classify duplicate customers as auto or confirm

Auto needs an identical name, the same kecamatan and address containment
>= 0.5. Measured on zonasi.db: 11 auto, 4 confirm of 15 identical-name
groups. Distance is never an alternative to an address that disagrees.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 6: `customer_merges` table and repository access

**Files:**
- Modify: `lib/zonasi/db/schema.sql`
- Modify: `lib/zonasi/db/repository.ts`
- Test: `lib/zonasi/db/customerMerges.test.ts` (create)

**Interfaces:**
- Consumes: `openDb`, `migrate` from `lib/zonasi/db/repository.ts`.
- Produces: `interface CustomerMergeRow { id: number; winnerCode: string; loserCode: string; status: 'pending' | 'merged' | 'rejected'; nameScore: number; addressScore: number | null; metres: number | null; reason: string | null; decidedAt: string | null; loserRow: string | null }`, `listCustomerMerges(db: DatabaseSync, status?: CustomerMergeRow['status']): CustomerMergeRow[]`, `insertPendingMerge(db: DatabaseSync, row: { winnerCode: string; loserCode: string; nameScore: number; addressScore: number | null; metres: number | null }): void`, `decidedMergePairs(db: DatabaseSync): Set<string>`, `mergePairKey(a: string, b: string): string`, `getCustomerMerge(db: DatabaseSync, id: number): CustomerMergeRow | null`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/db/customerMerges.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import {
  migrate, listCustomerMerges, insertPendingMerge, decidedMergePairs,
  mergePairKey, getCustomerMerge,
} from './repository'

let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  migrate(db)
})

describe('customer_merges', () => {
  it('is created by migrate', () => {
    const cols = db.prepare('PRAGMA table_info(customer_merges)').all()
      .map((c) => String((c as Record<string, unknown>).name))
    expect(cols).toEqual(expect.arrayContaining([
      'id', 'winner_code', 'loser_code', 'status', 'name_score',
      'address_score', 'metres', 'reason', 'decided_at', 'loser_row',
    ]))
  })

  it('stores and reads back a pending candidate', () => {
    insertPendingMerge(db, {
      winnerCode: 'MT250164', loserCode: 'MT260086',
      nameScore: 1, addressScore: 0, metres: 184,
    })

    const rows = listCustomerMerges(db, 'pending')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      winnerCode: 'MT250164', loserCode: 'MT260086',
      status: 'pending', nameScore: 1, addressScore: 0, metres: 184,
      decidedAt: null, loserRow: null,
    })
    expect(getCustomerMerge(db, rows[0].id)?.loserCode).toBe('MT260086')
  })

  it('keeps a null address score distinct from zero', () => {
    insertPendingMerge(db, {
      winnerCode: 'MT250386', loserCode: 'MT250387',
      nameScore: 1, addressScore: null, metres: 0,
    })
    expect(listCustomerMerges(db, 'pending')[0].addressScore).toBeNull()
  })

  it('does not insert the same pair twice', () => {
    const pair = {
      winnerCode: 'A', loserCode: 'B', nameScore: 1, addressScore: 1, metres: 0,
    }
    insertPendingMerge(db, pair)
    insertPendingMerge(db, pair)
    expect(listCustomerMerges(db)).toHaveLength(1)
  })

  it('reports a decided pair in both orders', () => {
    // The winner can swap when a field is filled in later, so a pair a person
    // already rejected must stay rejected whichever way round it is offered.
    insertPendingMerge(db, {
      winnerCode: 'A', loserCode: 'B', nameScore: 1, addressScore: 1, metres: 0,
    })
    const decided = decidedMergePairs(db)
    expect(decided.has(mergePairKey('A', 'B'))).toBe(true)
    expect(decided.has(mergePairKey('B', 'A'))).toBe(true)
  })

  it('returns null for an id that does not exist', () => {
    expect(getCustomerMerge(db, 999)).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/db/customerMerges`
Expected: FAIL — `no such table: customer_merges`.

- [ ] **Step 3a: Add the table to the schema**

Append to `lib/zonasi/db/schema.sql`:

```sql
-- Duplicate customer pairs: the queue awaiting a human decision, and the
-- record of what a merge destroyed. `loser_row` holds the deleted row as JSON,
-- which is the only way back from a hard merge. See
-- docs/superpowers/specs/2026-11-11-customer-dedupe-design.md.
CREATE TABLE IF NOT EXISTS customer_merges (
  id            INTEGER PRIMARY KEY,
  winner_code   TEXT NOT NULL,
  loser_code    TEXT NOT NULL,
  status        TEXT NOT NULL,
  name_score    REAL NOT NULL,
  address_score REAL,
  metres        REAL,
  reason        TEXT,
  decided_at    TEXT,
  loser_row     TEXT,
  UNIQUE(winner_code, loser_code)
);
```

Note: a new table goes in `schema.sql` directly, because `migrate()` executes the whole file on every open and `CREATE TABLE IF NOT EXISTS` is idempotent. Only a column added to an *existing* table needs `ensureColumn`.

- [ ] **Step 3b: Add the repository helpers**

Append to `lib/zonasi/db/repository.ts`:

```ts
export interface CustomerMergeRow {
  id: number
  winnerCode: string
  loserCode: string
  status: 'pending' | 'merged' | 'rejected'
  nameScore: number
  addressScore: number | null
  metres: number | null
  reason: string | null
  decidedAt: string | null
  loserRow: string | null
}

function toCustomerMergeRow(r: Record<string, unknown>): CustomerMergeRow {
  return {
    id: Number(r.id),
    winnerCode: String(r.winner_code),
    loserCode: String(r.loser_code),
    status: String(r.status) as CustomerMergeRow['status'],
    nameScore: Number(r.name_score),
    addressScore: r.address_score === null ? null : Number(r.address_score),
    metres: r.metres === null ? null : Number(r.metres),
    reason: r.reason === null ? null : String(r.reason),
    decidedAt: r.decided_at === null ? null : String(r.decided_at),
    loserRow: r.loser_row === null ? null : String(r.loser_row),
  }
}

/** Order-independent identity of a pair, so a decision holds whichever way it is offered. */
export function mergePairKey(a: string, b: string): string {
  return a <= b ? `${a}|${b}` : `${b}|${a}`
}

export function listCustomerMerges(
  db: DatabaseSync, status?: CustomerMergeRow['status'],
): CustomerMergeRow[] {
  const rows = (status
    ? db.prepare('SELECT * FROM customer_merges WHERE status = ? ORDER BY name_score DESC, id').all(status)
    : db.prepare('SELECT * FROM customer_merges ORDER BY name_score DESC, id').all()
  ) as Record<string, unknown>[]
  return rows.map(toCustomerMergeRow)
}

export function getCustomerMerge(db: DatabaseSync, id: number): CustomerMergeRow | null {
  const row = db.prepare('SELECT * FROM customer_merges WHERE id = ?').get(id)
  return row ? toCustomerMergeRow(row as Record<string, unknown>) : null
}

/**
 * `DO NOTHING` rather than an upsert: a row that is already here has either
 * been decided or is already waiting, and re-offering it would overwrite a
 * person's verdict with a machine's opinion.
 */
export function insertPendingMerge(db: DatabaseSync, row: {
  winnerCode: string; loserCode: string
  nameScore: number; addressScore: number | null; metres: number | null
}): void {
  db.prepare(`
    INSERT INTO customer_merges
      (winner_code, loser_code, status, name_score, address_score, metres)
    VALUES (?,?,'pending',?,?,?)
    ON CONFLICT(winner_code, loser_code) DO NOTHING
  `).run(row.winnerCode, row.loserCode, row.nameScore, row.addressScore, row.metres)
}

/** Every pair already recorded, in both orders, whatever its status. */
export function decidedMergePairs(db: DatabaseSync): Set<string> {
  const rows = db.prepare('SELECT winner_code, loser_code FROM customer_merges')
    .all() as Record<string, unknown>[]
  const out = new Set<string>()
  for (const r of rows) {
    out.add(mergePairKey(String(r.winner_code), String(r.loser_code)))
  }
  return out
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/db/customerMerges`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/db/schema.sql lib/zonasi/db/repository.ts lib/zonasi/db/customerMerges.test.ts
git commit -m "feat(db): add customer_merges, the dedupe queue and merge log

One table holds both the pairs awaiting a decision and the JSON of every
row a merge deleted. Pairs are keyed in both orders so a rejection
survives the winner swapping.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 7: Transactional merge

**Files:**
- Create: `lib/zonasi/match/merge.ts`
- Test: `lib/zonasi/match/merge.test.ts`

**Interfaces:**
- Consumes: `CustomerMergeRow`, `getCustomerMerge` from `lib/zonasi/db/repository.ts`.
- Produces: `mergeCustomers(db: DatabaseSync, args: { winnerCode: string; loserCode: string; mergeId?: number; reason?: string | null }): { ok: true } | { ok: false; error: string }`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/match/merge.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { migrate, listCustomerMerges, insertPendingMerge } from '@/lib/zonasi/db/repository'
import { mergeCustomers } from './merge'

let db: DatabaseSync

function addCustomer(code: string, name: string, over: Record<string, unknown> = {}) {
  db.prepare(`
    INSERT INTO customers (code, name, name_norm, city, province_code, phone, geocode_status)
    VALUES (?,?,?,?,?,?,?)
  `).run(code, name, name.toUpperCase(), 'JAKARTA', 'dki-jakarta',
         (over.phone as string) ?? null, 'exact')
  return Number((db.prepare('SELECT id FROM customers WHERE code = ?').get(code) as { id: number }).id)
}

function addPlace(placeId: string) {
  db.prepare(`
    INSERT INTO places (place_id, name, name_norm, province_code, lat, lng, first_seen_at, last_seen_at)
    VALUES (?,?,?,?,?,?,?,?)
  `).run(placeId, 'P', 'P', 'dki-jakarta', -6.2, 106.8, 'now', 'now')
}

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  migrate(db)
})

describe('mergeCustomers', () => {
  it('deletes the loser and keeps the winner', () => {
    addCustomer('MT250055', 'TOKO KACA SINAR RIAN')
    addCustomer('MT250287', 'TOKO KACA SINAR RIAN')

    expect(mergeCustomers(db, { winnerCode: 'MT250055', loserCode: 'MT250287' }))
      .toEqual({ ok: true })

    const codes = db.prepare('SELECT code FROM customers').all()
      .map((r) => String((r as Record<string, unknown>).code))
    expect(codes).toEqual(['MT250055'])
  })

  it('repoints a place match from the loser to the winner', () => {
    const winner = addCustomer('MT250098', 'SINAR CIRACAS')
    const loser = addCustomer('MT250254', 'SINAR CIRACAS')
    addPlace('place-1')
    db.prepare('INSERT INTO matches (place_id, customer_id, score, status) VALUES (?,?,?,?)')
      .run('place-1', loser, 1, 'confirmed')

    mergeCustomers(db, { winnerCode: 'MT250098', loserCode: 'MT250254' })

    const row = db.prepare('SELECT customer_id, status FROM matches WHERE place_id = ?')
      .get('place-1') as Record<string, unknown>
    expect(Number(row.customer_id)).toBe(winner)
    expect(String(row.status)).toBe('confirmed')
  })

  it('moves the loser overlay edit to the winner', () => {
    addCustomer('A1', 'SHOP')
    addCustomer('A2', 'SHOP')
    db.prepare('INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,?,?)')
      .run('A2', '{"phone":"021"}', 0, 'now')

    mergeCustomers(db, { winnerCode: 'A1', loserCode: 'A2' })

    const codes = db.prepare('SELECT customer_code FROM customer_edits').all()
      .map((r) => String((r as Record<string, unknown>).customer_code))
    expect(codes).toEqual(['A1'])
  })

  it('keeps the winner overlay edit when both rows have one', () => {
    addCustomer('B1', 'SHOP')
    addCustomer('B2', 'SHOP')
    const stmt = db.prepare('INSERT INTO customer_edits (customer_code, patch, deleted, updated_at) VALUES (?,?,?,?)')
    stmt.run('B1', '{"phone":"WINNER"}', 0, 'now')
    stmt.run('B2', '{"phone":"LOSER"}', 0, 'now')

    mergeCustomers(db, { winnerCode: 'B1', loserCode: 'B2' })

    const rows = db.prepare('SELECT customer_code, patch FROM customer_edits').all() as Record<string, unknown>[]
    expect(rows).toHaveLength(1)
    expect(String(rows[0].patch)).toContain('WINNER')
  })

  it('records the deleted row as JSON against the queue entry', () => {
    addCustomer('C1', 'SHOP')
    addCustomer('C2', 'SHOP', { phone: '0211234' })
    insertPendingMerge(db, {
      winnerCode: 'C1', loserCode: 'C2', nameScore: 1, addressScore: 1, metres: 0,
    })
    const id = listCustomerMerges(db, 'pending')[0].id

    mergeCustomers(db, { winnerCode: 'C1', loserCode: 'C2', mergeId: id, reason: 'same shop' })

    const row = listCustomerMerges(db, 'merged')[0]
    expect(row.status).toBe('merged')
    expect(row.reason).toBe('same shop')
    expect(row.decidedAt).not.toBeNull()
    expect(JSON.parse(row.loserRow!)).toMatchObject({ code: 'C2', phone: '0211234' })
  })

  it('refuses a loser that does not exist and changes nothing', () => {
    addCustomer('D1', 'SHOP')

    const result = mergeCustomers(db, { winnerCode: 'D1', loserCode: 'GONE' })

    expect(result.ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) n FROM customers').get())
      .toMatchObject({ n: 1 })
  })

  it('refuses to merge a row into itself', () => {
    addCustomer('E1', 'SHOP')
    expect(mergeCustomers(db, { winnerCode: 'E1', loserCode: 'E1' }).ok).toBe(false)
    expect(db.prepare('SELECT COUNT(*) n FROM customers').get()).toMatchObject({ n: 1 })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/match/merge`
Expected: FAIL — `Failed to resolve import "./merge"`.

- [ ] **Step 3: Write minimal implementation**

Create `lib/zonasi/match/merge.ts`:

```ts
/**
 * Collapse two customer rows into one, destructively, in one transaction.
 *
 * The losing row is deleted, which cannot be undone — so its full contents go
 * into `customer_merges.loser_row` as JSON first. That column is the only way
 * back from a wrong merge, and it is why the merge takes a `mergeId`.
 */
import type { DatabaseSync } from 'node:sqlite'

export function mergeCustomers(db: DatabaseSync, args: {
  winnerCode: string
  loserCode: string
  mergeId?: number
  reason?: string | null
}): { ok: true } | { ok: false; error: string } {
  const { winnerCode, loserCode, mergeId, reason = null } = args

  if (winnerCode === loserCode) {
    return { ok: false, error: 'Tidak bisa menggabungkan satu baris dengan dirinya sendiri.' }
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    const winner = db.prepare('SELECT id FROM customers WHERE code = ?').get(winnerCode) as
      { id: number } | undefined
    const loser = db.prepare('SELECT * FROM customers WHERE code = ?').get(loserCode) as
      Record<string, unknown> | undefined

    if (!winner || !loser) {
      db.exec('ROLLBACK')
      return { ok: false, error: 'Salah satu baris sudah tidak ada. Muat ulang halaman.' }
    }

    // A place maps to exactly one customer (matches.place_id is the primary
    // key), so repointing customer_id can never collide.
    db.prepare('UPDATE matches SET customer_id = ? WHERE customer_id = ?')
      .run(winner.id, Number(loser.id))

    // The winner's own hand edit outranks the loser's: it was made against the
    // row that survives. Only an unopposed loser edit carries over.
    const winnerHasEdit = db.prepare('SELECT 1 FROM customer_edits WHERE customer_code = ?')
      .get(winnerCode)
    if (winnerHasEdit) {
      db.prepare('DELETE FROM customer_edits WHERE customer_code = ?').run(loserCode)
    } else {
      db.prepare('UPDATE customer_edits SET customer_code = ? WHERE customer_code = ?')
        .run(winnerCode, loserCode)
    }

    if (mergeId !== undefined) {
      db.prepare(`
        UPDATE customer_merges
           SET status = 'merged', decided_at = ?, reason = ?, loser_row = ?
         WHERE id = ?
      `).run(new Date().toISOString(), reason, JSON.stringify(loser), mergeId)
    }

    db.prepare('DELETE FROM customers WHERE code = ?').run(loserCode)

    db.exec('COMMIT')
    return { ok: true }
  } catch (error) {
    db.exec('ROLLBACK')
    return { ok: false, error: error instanceof Error ? error.message : 'Gagal menggabungkan.' }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/match/merge`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/match/merge.ts lib/zonasi/match/merge.test.ts
git commit -m "feat(match): merge two customer rows in one transaction

Repoints matches, carries an unopposed overlay edit across, writes the
deleted row to customer_merges.loser_row, then deletes it. Rolls back
whole on any failure.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 8: The dedupe command

**Files:**
- Create: `scripts/dedupe-customers.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `findDuplicates`, `customerAddress` (Task 5); `buildIdf` (Task 2); `mergeCustomers` (Task 7); `insertPendingMerge`, `decidedMergePairs`, `mergePairKey`, `listCustomers`, `listMatches`, `listPlaces`, `openDb`, `migrate` from `lib/zonasi/db/repository.ts`.
- Produces: a CLI only. No module exports other code depends on.

- [ ] **Step 1: Write the script**

This task has no unit test of its own: it is composition over four modules that are each already tested, and its real verification is the measured before/after run in Step 3. Create `scripts/dedupe-customers.ts`:

```ts
/**
 * Find and collapse duplicate customer rows.
 *
 *   npm run dedupe:customers                   report only, write nothing
 *   npm run dedupe:customers -- --apply        merge the auto class, queue the rest
 *   npm run dedupe:customers -- --db path.db   operate on another database
 *   npm run dedupe:customers -- --apply --ignore-tripwire
 *
 * Reporting is the default, the opposite way round from import-visits. That
 * script writes rows; this one deletes them, and the safe default for deleting
 * is to do nothing.
 */
import fs from 'node:fs'
import path from 'node:path'
import { openDb, migrate, listCustomers, listMatches, listPlaces,
  insertPendingMerge, listCustomerMerges, decidedMergePairs,
  mergePairKey } from '@/lib/zonasi/db/repository'
import { buildIdf } from '@/lib/zonasi/match/nameScore'
import { findDuplicates, customerAddress } from '@/lib/zonasi/match/duplicates'
import { mergeCustomers } from '@/lib/zonasi/match/merge'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const ignoreTripwire = args.includes('--ignore-tripwire')

/**
 * The failure this guards against is a scorer bug that makes every name
 * resemble every other, which would merge the customer table down to nothing.
 * Five per cent is far above the 11 groups measured and far below a runaway.
 */
const TRIPWIRE_SHARE = 0.05

function dbPath(): string | undefined {  // undefined => openDb's own default
  const i = args.indexOf('--db')
  if (i === -1) return undefined
  const value = args[i + 1]
  if (!value || value.startsWith('--')) throw new Error('--db requires a local database path')
  return value
}

function main(): void {
  // openDb's parameter is optional and defaults to the project database, so
  // an absent --db needs no branch here.
  const db = openDb(dbPath())
  migrate(db)

  const customers = listCustomers(db)
  const places = listPlaces(db)
  const linked = new Set(
    listMatches(db).flatMap((m) => (m.customerId === null ? [] : [m.customerId])),
  )

  // The corpus is both tables: a token is boilerplate in this trade whether it
  // shows up in an ERP name or a Google one.
  const idf = buildIdf([
    ...customers.map((c) => c.nameNorm),
    ...places.map((p) => p.nameNorm),
  ])

  const already = decidedMergePairs(db)
  const pairs = findDuplicates(customers, idf, linked)
    .filter((p) => !already.has(mergePairKey(p.winner.code, p.loser.code)))

  const auto = pairs.filter((p) => p.klass === 'auto')
  const confirm = pairs.filter((p) => p.klass === 'confirm')
  const skipped = customers.filter((c) => !c.kecCode).length

  console.log(`customers=${customers.length}  auto=${auto.length}  confirm=${confirm.length}`)
  console.log(`skipped (no kecamatan)=${skipped}  already decided=${already.size}`)

  const rows = [
    'class,name_score,address_score,metres,winner_code,winner_name,winner_address,loser_code,loser_name,loser_address',
    ...pairs.map((p) => [
      p.klass, p.nameScore.toFixed(3),
      p.addressScore === null ? '' : p.addressScore.toFixed(3),
      p.metres === null ? '' : Math.round(p.metres),
      p.winner.code, JSON.stringify(p.winner.name), JSON.stringify(customerAddress(p.winner)),
      p.loser.code, JSON.stringify(p.loser.name), JSON.stringify(customerAddress(p.loser)),
    ].join(',')),
  ].join('\n')

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const report = path.resolve(process.cwd(), 'data', `dedupe-${stamp}.csv`)
  fs.writeFileSync(report, rows, 'utf-8')
  console.log(`report: ${report}`)

  for (const p of auto) {
    console.log(`  AUTO    ${p.winner.code} <- ${p.loser.code}  "${p.winner.name.trim()}"`)
  }

  if (!apply) {
    console.log('\nLaporan saja. Jalankan dengan --apply untuk menggabungkan.')
    return
  }

  if (auto.length > customers.length * TRIPWIRE_SHARE && !ignoreTripwire) {
    console.error(
      `\nTripwire: ${auto.length} penggabungan otomatis melebihi ` +
      `${(TRIPWIRE_SHARE * 100).toFixed(0)}% dari ${customers.length} customer.`,
    )
    console.error('Kalau memang disengaja: npm run dedupe:customers -- --apply --ignore-tripwire')
    process.exitCode = 1
    return
  }

  // Every merge must be logged, so an auto pair gets its queue row first and
  // is merged by that row's id. `mergeCustomers` requires the id for exactly
  // that reason: the record of what a merge destroyed cannot be optional, and
  // this loop is the path that runs with nobody watching.
  for (const p of auto) {
    insertPendingMerge(db, {
      winnerCode: p.winner.code, loserCode: p.loser.code,
      nameScore: p.nameScore, addressScore: p.addressScore, metres: p.metres,
    })
  }
  const idByPair = new Map(
    listCustomerMerges(db, 'pending')
      .map((m) => [mergePairKey(m.winnerCode, m.loserCode), m.id] as const),
  )

  let merged = 0
  for (const p of auto) {
    const mergeId = idByPair.get(mergePairKey(p.winner.code, p.loser.code))
    if (mergeId === undefined) {
      console.error(`  gagal ${p.winner.code} <- ${p.loser.code}: baris antrean tidak ditemukan`)
      continue
    }
    const result = mergeCustomers(db, {
      winnerCode: p.winner.code, loserCode: p.loser.code, mergeId,
    })
    if (result.ok) merged++
    else console.error(`  gagal ${p.winner.code} <- ${p.loser.code}: ${result.error}`)
  }

  for (const p of confirm) {
    insertPendingMerge(db, {
      winnerCode: p.winner.code, loserCode: p.loser.code,
      nameScore: p.nameScore, addressScore: p.addressScore, metres: p.metres,
    })
  }

  console.log(`\nmerged=${merged}  queued for confirmation=${confirm.length}`)
}

main()
```

- [ ] **Step 2: Add the npm script**

In `package.json`, inside `"scripts"`, after the `"import:visits"` line:

```json
    "dedupe:customers": "tsx --env-file-if-exists=.env scripts/dedupe-customers.ts",
```

- [ ] **Step 3: Verify against a copy of the real database**

Never run this against `data/zonasi.db` itself.

```bash
cp data/zonasi.db /tmp/dedupe-check.db
npm run dedupe:customers -- --db /tmp/dedupe-check.db
```

Expected, from the measurements in the spec: `auto=11`, `confirm` around 20, `skipped (no kecamatan)=85`. If `auto` is not 11, stop and compare the CSV against the evidence table in the spec before going further — a different number means a threshold moved.

Then apply to the copy and confirm the row count fell by exactly the auto count:

```bash
npm run dedupe:customers -- --db /tmp/dedupe-check.db --apply
npm run dedupe:customers -- --db /tmp/dedupe-check.db
```

Expected: the second run reports `auto=0` and `confirm=0`, with `already decided` equal to the queued count — proof that a decided pair is never re-offered.

- [ ] **Step 4: Confirm the build still passes**

Run: `npm run typecheck && npm run lint && npm test -- lib/zonasi/match lib/zonasi/db`
Expected: typecheck silent, lint clean on changed files, all tests pass.

- [ ] **Step 5: Commit**

```bash
git add scripts/dedupe-customers.ts package.json
git commit -m "feat(scripts): add dedupe:customers, reporting by default

Reports by default and writes only with --apply, the opposite of
import-visits, because this command deletes rows. A 5% tripwire catches a
scorer bug that would collapse the customer table.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 9: Server Actions for the confirm queue

**Files:**
- Modify: `app/manage/actions.ts`

**Interfaces:**
- Consumes: `requireSession` from `lib/zonasi/auth/session.ts`; `getDb`; `getCustomerMerge`, `listCustomerMerges` from `lib/zonasi/db/repository.ts`; `mergeCustomers` (Task 7); `TagResult` from `lib/zonasi/manage/tagging.ts`.
- Produces: `confirmMerge(form: FormData): Promise<TagResult>`, `rejectMerge(form: FormData): Promise<TagResult>`.

- [ ] **Step 1: Write the actions**

There is no unit test for these: the file is Server Actions over `next/headers`, and the repo's own note in `lib/zonasi/auth/session.test.ts` records the decision not to mock `next/headers` for thin wrappers. The logic they call is tested in Tasks 5–7. Verification is Step 3.

Add to `app/manage/actions.ts`. Extend the existing repository import with `getCustomerMerge` and add one new import:

```ts
import { mergeCustomers } from '@/lib/zonasi/match/merge'
```

Then append:

```ts
/**
 * Confirms one duplicate pair from the queue and merges it.
 *
 * Returns the outcome rather than `void`, for the reason `setTag` does: every
 * early return here is a case where nothing was written, and the caller must
 * not toast success over it. This one matters more than most — the toast would
 * be claiming a row was deleted.
 */
export async function confirmMerge(form: FormData): Promise<TagResult> {
  await requireSession()

  const id = Number(String(form.get('mergeId') ?? ''))
  if (!Number.isInteger(id)) {
    return { ok: false, error: 'Data tidak lengkap. Muat ulang halaman.' }
  }

  const db = getDb()
  const row = getCustomerMerge(db, id)
  if (!row) return { ok: false, error: 'Pasangan sudah tidak ada. Muat ulang halaman.' }
  if (row.status !== 'pending') {
    return { ok: false, error: 'Pasangan ini sudah diputuskan sebelumnya.' }
  }

  const reason = String(form.get('reason') ?? '').trim() || null
  const result = mergeCustomers(db, {
    winnerCode: row.winnerCode, loserCode: row.loserCode, mergeId: id, reason,
  })
  if (!result.ok) return { ok: false, error: result.error }

  revalidatePath('/manage/customers')
  revalidatePath('/')
  return { ok: true }
}

/**
 * Records that a pair is not a duplicate.
 *
 * The row stays in `customer_merges` as `rejected` rather than being deleted,
 * because that is what stops the dedupe command offering it again — and, more
 * to the point, what stops a later spelling fix that raises its score from
 * promoting it into the auto class and merging it without asking.
 */
export async function rejectMerge(form: FormData): Promise<TagResult> {
  await requireSession()

  const id = Number(String(form.get('mergeId') ?? ''))
  if (!Number.isInteger(id)) {
    return { ok: false, error: 'Data tidak lengkap. Muat ulang halaman.' }
  }

  const db = getDb()
  const row = getCustomerMerge(db, id)
  if (!row) return { ok: false, error: 'Pasangan sudah tidak ada. Muat ulang halaman.' }
  if (row.status !== 'pending') {
    return { ok: false, error: 'Pasangan ini sudah diputuskan sebelumnya.' }
  }

  db.prepare(`UPDATE customer_merges SET status = 'rejected', decided_at = ?, reason = ? WHERE id = ?`)
    .run(new Date().toISOString(), String(form.get('reason') ?? '').trim() || null, id)

  revalidatePath('/manage/customers')
  return { ok: true }
}
```

- [ ] **Step 2: Confirm it compiles**

Run: `npm run typecheck && npx eslint app/manage/actions.ts`
Expected: typecheck silent, eslint clean.

- [ ] **Step 3: Commit**

```bash
git add app/manage/actions.ts
git commit -m "feat(manage): add confirmMerge and rejectMerge actions

A rejection is stored rather than deleted: that is what stops the dedupe
command re-offering the pair, and stops a later score rise promoting it
into the auto class.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 10: The confirm queue UI

**Files:**
- Create: `components/manage/MergeQueue.tsx`
- Modify: `app/manage/(app)/customers/page.tsx`

**Interfaces:**
- Consumes: `confirmMerge`, `rejectMerge` (Task 9); `CustomerMergeRow`, `listCustomerMerges`, `listCustomers` from `lib/zonasi/db/repository.ts`; `customerAddress` (Task 5).
- Produces: `MergeQueue({ items }: { items: MergeQueueItem[] })`, `interface MergeQueueItem { id: number; nameScore: number; addressScore: number | null; metres: number | null; winner: MergeQueueSide; loser: MergeQueueSide }`, `interface MergeQueueSide { code: string; name: string; address: string; kecName: string | null }`.

- [ ] **Step 1: Write the component**

Before writing, read `components/manage/CustomerTable.tsx` and `components/zonasi/ReviewQueue.tsx` and follow whichever patterns they already use for a client component that calls a Server Action and toasts the result — including how they pass `toast` from `sonner` and how they disable a button while the action is pending. Match those patterns rather than inventing new ones.

Create `components/manage/MergeQueue.tsx` as a client component:

```tsx
'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { confirmMerge, rejectMerge } from '@/app/manage/actions'
import { Button } from '@/components/ui/button'

export interface MergeQueueSide {
  code: string
  name: string
  address: string
  kecName: string | null
}

export interface MergeQueueItem {
  id: number
  nameScore: number
  addressScore: number | null
  metres: number | null
  winner: MergeQueueSide
  loser: MergeQueueSide
}

/**
 * The pairs the dedupe pass refused to merge on its own.
 *
 * Both sides are shown in full, address included, because the address is what
 * the decision turns on: every pair here has an identical or near-identical
 * name, and three of the measured cases sit metres apart while naming
 * different streets.
 */
export function MergeQueue({ items }: { items: MergeQueueItem[] }) {
  const [pending, startTransition] = useTransition()
  const [done, setDone] = useState<Set<number>>(new Set())

  const open = items.filter((i) => !done.has(i.id))
  if (open.length === 0) return null

  function act(id: number, kind: 'merge' | 'reject') {
    const form = new FormData()
    form.set('mergeId', String(id))
    startTransition(async () => {
      const result = kind === 'merge' ? await confirmMerge(form) : await rejectMerge(form)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      setDone((prev) => new Set(prev).add(id))
      toast.success(kind === 'merge' ? 'Digabungkan.' : 'Ditandai bukan duplikat.')
    })
  }

  return (
    <section className="mb-8 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:p-6">
      <h2 className="font-heading text-base font-semibold tracking-tight">
        Dugaan duplikat ({open.length})
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Nama dan kecamatannya sama, tapi alamatnya belum tentu. Periksa alamat
        kedua baris sebelum memutuskan — yang dipilih akan dihapus.
      </p>

      <ul className="mt-4 flex flex-col gap-3">
        {open.map((item) => (
          <li key={item.id} className="rounded-lg ring-1 ring-foreground/10">
            <div className="grid gap-3 p-3 sm:grid-cols-2">
              {[
                { side: item.winner, label: 'Dipertahankan' },
                { side: item.loser, label: 'Akan dihapus' },
              ].map(({ side, label }) => (
                <div key={side.code}>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
                  <p className="mt-0.5 text-sm font-medium">{side.name.trim()}</p>
                  <p className="text-xs text-muted-foreground">{side.code}</p>
                  <p className="mt-1 text-xs">{side.address || '— tanpa alamat —'}</p>
                  {side.kecName ? (
                    <p className="text-xs text-muted-foreground">Kec. {side.kecName}</p>
                  ) : null}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-foreground/10 px-3 py-2">
              <span className="text-xs text-muted-foreground">
                nama {item.nameScore.toFixed(2)}
                {' · alamat '}
                {item.addressScore === null ? 'tidak ada' : item.addressScore.toFixed(2)}
                {item.metres === null ? '' : ` · ${Math.round(item.metres)} m`}
              </span>
              <div className="ml-auto flex gap-2">
                <Button size="sm" variant="outline" disabled={pending}
                        onClick={() => act(item.id, 'reject')}>
                  Bukan duplikat
                </Button>
                <Button size="sm" disabled={pending}
                        onClick={() => act(item.id, 'merge')}>
                  Gabungkan
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
```

- [ ] **Step 2: Render it on the customers page**

In `app/manage/(app)/customers/page.tsx`, build the items from the queue and the customer rows, then render `<MergeQueue items={mergeItems} />` above the existing table. Add the imports and, inside the component body after the existing `listCustomers(db)` call, insert:

```tsx
  const merges = listCustomerMerges(db, 'pending')
  const byCode = new Map(customers.map((c) => [c.code, c]))
  // `areaByCode` is the same lookup `lib/zonasi/export/rows.ts` uses to put a
  // kecamatan name in an export cell. It reads the static area vocabulary, not
  // the database, so it needs no `db` argument.
  const kecNameOf = (code: string | null) =>
    code === null ? null : areaByCode(code)?.name ?? null

  const mergeItems = merges.flatMap((m) => {
    const winner = byCode.get(m.winnerCode)
    const loser = byCode.get(m.loserCode)
    // A pair whose rows are gone is stale: the dedupe pass ran before an edit
    // deleted one of them. Drop it rather than render half a decision.
    if (!winner || !loser) return []
    return [{
      id: m.id,
      nameScore: m.nameScore,
      addressScore: m.addressScore,
      metres: m.metres,
      winner: {
        code: winner.code, name: winner.name,
        address: customerAddress(winner), kecName: kecNameOf(winner.kecCode),
      },
      loser: {
        code: loser.code, name: loser.name,
        address: customerAddress(loser), kecName: kecNameOf(loser.kecCode),
      },
    }]
  })
```

Add these imports to the page: `areaByCode` from `@/lib/zonasi/geo/areas`, `listCustomerMerges` from `@/lib/zonasi/db/repository`, `customerAddress` from `@/lib/zonasi/match/duplicates`, and `MergeQueue` from `@/components/manage/MergeQueue`.

- [ ] **Step 3: Verify it compiles and renders**

Run: `npm run typecheck && npx eslint components/manage/MergeQueue.tsx "app/manage/(app)/customers/page.tsx" && npm run build`
Expected: all clean, build succeeds.

Then run the app against a **copy** of the database, seed the queue, and look at the page:

```bash
cp data/zonasi.db /tmp/ui-check.db
npm run dedupe:customers -- --db /tmp/ui-check.db --apply
```

Open `/manage/customers` and confirm the queue lists the pairs with both addresses visible, that **Bukan duplikat** removes a pair without deleting a customer, and that **Gabungkan** removes the losing row. Use the `run` skill if the project has one for launching the app.

- [ ] **Step 4: Commit**

```bash
git add components/manage/MergeQueue.tsx "app/manage/(app)/customers/page.tsx"
git commit -m "feat(manage): show the duplicate confirm queue on /manage/customers

Both addresses are shown in full because that is what the decision turns
on: every queued pair has a near-identical name, and three measured cases
sit metres apart while naming different streets.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 11: Documentation

**Files:**
- Modify: `docs/zonasi-runbook.md`

**Interfaces:**
- Consumes: everything above.
- Produces: nothing in code.

- [ ] **Step 1: Document the command and the queue**

Add a `### Dedupe customers` subsection to `docs/zonasi-runbook.md`, near the other command documentation, covering: what the command does, that it reports by default and needs `--apply` to write, the tripwire and how to override it, where the CSV lands, that the auto class requires an identical name plus address containment, that the rest waits on `/manage/customers`, and that a rejection is permanent as far as the command is concerned. Add `dedupe:customers` to the command table at the end of the file if one lists the npm scripts.

- [ ] **Step 2: Commit**

```bash
git add docs/zonasi-runbook.md
git commit -m "docs: document the customer dedupe command and confirm queue

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

## Final verification

Run all of these and paste the output before calling the work done. Do not claim completion on any of them without having run it.

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

Expected: tests pass except the three pre-existing failures in `lib/zonasi/ingest/customers.test.ts`; typecheck silent; lint clean on every file this plan touched; build succeeds.

Then, on a fresh copy of the live database:

```bash
cp data/zonasi.db /tmp/final-check.db
npm run dedupe:customers -- --db /tmp/final-check.db
```

Report the `auto`, `confirm` and `skipped` counts and the top pairs from the CSV. The spec's measured expectation is `auto=11`, `confirm` near 20, `skipped=85`. A different `auto` count is not necessarily wrong, but it must be explained against the evidence table in the spec rather than accepted.

`data/zonasi.db` itself is never written by any step of this plan.
