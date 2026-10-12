# Data Origin and Status Consistency Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One shared function decides what a match means, the map and `/manage` both render that answer, and every marker shows where its data came from.

**Architecture:** Two new pure modules — `lib/zonasi/origin.ts` and `lib/zonasi/matchState.ts` — with no runtime imports, so `lib/zonasi/query/summarize.ts` can use them without dragging `node:sqlite` into the browser bundle. Four hand-mirrored copies of the match rule in `zones.ts`, `summary.ts` and `tagging.ts` collapse into imports from those modules. The marker gains two encodings on channels that are currently free: a dash pattern for the match state and an interior dot for visit origin.

**Tech Stack:** Next 16, React 19, TypeScript, SVG markers rendered by `components/zonasi/ZonaMap.tsx`, `node:sqlite` server-side, vitest.

**Spec:** `docs/superpowers/specs/2026-10-08-origin-and-status-consistency-design.md`

## Global Constraints

- **`lib/zonasi/origin.ts` and `lib/zonasi/matchState.ts` must have no runtime imports.** Type-only imports are fine. `lib/zonasi/query/summarize.ts` is bundled for the browser — its own header comment explains that pulling in `db/repository` would drag `node:sqlite` into the client chunk and fail the build.
- **The `/manage/places` cards and filters must look and count exactly the same after the refactor.** Pinned live values: `customer` 5, `saran` 10, `bukan` 0, `belum` 2,269, `prospek` 2,259, `total` 2,274.
- **`PLACE_TAGS` URL values do not change:** `prospek`, `customer`, `saran`, `belum`, `bukan`. They appear in links that may be bookmarked.
- **No new colour tokens.** Fill stays `--color-marker-customer` / `--color-marker-prospect`; the ring stays `--color-marker-halo`.
- **The map does not separate `prospect-rejected` from `prospect-none`.** Both are solid violet.
- **Dash patterns vary only on customer (green) markers:** solid = confirmed, `'1 2'` = auto, `'3 2'` = review.
- **The interior dot appears only on green markers**, and only when origin is `visit`.
- **Origin follows identity, not coordinate:** a place linked to a customer takes that customer's origin, never `scrape`.
- **FilterRail origin counts are marker counts, not customer counts**, and the label must say so. Today: ERP 124 while `customers` holds 121 ERP rows, because customer 90 has 3 linked places and customer 107 has 2, so 15 matches cover only 12 distinct customers.
- **Origin toggles follow the existing `cust`/`pros` URL pattern** — a param set to `'0'` when off, absent when on — so `ZonasiScreen`'s existing handler `patch({ [key]: on ? null : '0' })` needs no change.
- **Indonesian for all operator-facing copy.**
- **Test baseline (predates this work, not yours to fix):** `lib/zonasi/ingest/customers.test.ts` 7 failures from a deleted xlsx fixture; `lib/zonasi/client/scanState.test.ts > "offers a scan when idle"` 1; `app/api/analis/route.test.ts > "refuses with 503 when the key is missing"` flaky in roughly 2 of 3 runs. Your gate is your own tests passing and no failure outside that set.
- **Commit trailer, exactly:** `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`

---

### Task 1: `lib/zonasi/origin.ts`

Origin is derived from the customer code, not stored, which is why no migration is involved. `MANUAL_PREFIX` and `isManual` move here from `lib/zonasi/manage/records.ts` so that `summarize.ts` can reach `isManual` without reaching `records.ts`, which imports the repository.

**Files:**
- Create: `lib/zonasi/origin.ts`
- Create: `lib/zonasi/origin.test.ts`
- Modify: `lib/zonasi/manage/records.ts` — delete the local `MANUAL_PREFIX` and `isManual`, re-export them from the new module

**Interfaces:**
- Consumes: nothing
- Produces:
  - `export type Origin = 'erp' | 'visit' | 'manual' | 'scrape'`
  - `export const MANUAL_PREFIX = 'M-'`
  - `export const VISIT_PREFIX = 'MT'`
  - `export function isManual(key: string): boolean`
  - `export function originOf(customerCode: string | null | undefined): Origin`
  - `export const ORIGIN_LABEL: Record<Origin, string>`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/origin.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { originOf, isManual, ORIGIN_LABEL, MANUAL_PREFIX, VISIT_PREFIX } from './origin'

describe('originOf', () => {
  it('reads a numeric SAP code as ERP', () => {
    expect(originOf('1101319')).toBe('erp')
    expect(originOf('1100001')).toBe('erp')
  })

  it('reads an MT code as a marketing visit', () => {
    expect(originOf('MT250001')).toBe('visit')
    expect(originOf('MT260129')).toBe('visit')
  })

  it('reads an M- code as manual', () => {
    expect(originOf('M-1')).toBe('manual')
    expect(originOf('M-42')).toBe('manual')
  })

  it('reads a missing code as scrape', () => {
    expect(originOf(null)).toBe('scrape')
    expect(originOf(undefined)).toBe('scrape')
    expect(originOf('')).toBe('scrape')
  })

  // MT and M- differ by one character. Getting this wrong would make every
  // imported visit row hard-deletable, which is what isManual gates.
  it('does not confuse MT with M-', () => {
    expect(originOf('MT250001')).not.toBe('manual')
    expect(originOf('M-1')).not.toBe('visit')
  })
})

describe('isManual', () => {
  it('is true only for the M- prefix', () => {
    expect(isManual('M-1')).toBe(true)
    expect(isManual('1101319')).toBe(false)
  })

  // The visit import stakes its no-resurrection guarantee on this: a row that
  // isManual() matches gets hard-deleted and the next import brings it back.
  it('is false for an MT visit code', () => {
    expect(isManual('MT250001')).toBe(false)
  })
})

describe('ORIGIN_LABEL', () => {
  it('has Indonesian copy for every origin', () => {
    expect(ORIGIN_LABEL.erp).toBe('ERP (SAP)')
    expect(ORIGIN_LABEL.visit).toBe('Kunjungan Marketing')
    expect(ORIGIN_LABEL.manual).toBe('Manual')
    expect(ORIGIN_LABEL.scrape).toBe('Hasil Scraping')
  })
})

describe('prefixes', () => {
  it('exports the prefixes it tests against', () => {
    expect(MANUAL_PREFIX).toBe('M-')
    expect(VISIT_PREFIX).toBe('MT')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/origin.test.ts`
Expected: FAIL — `Failed to resolve import "./origin"`

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/origin.ts`:

```ts
/**
 * Where a row's data came from, derived from its customer code rather than
 * stored in a column.
 *
 * Deriving it means the value cannot drift out of step with reality, and it
 * needs no migration. The prefixes cannot collide: SAP codes are numeric, the
 * marketing-visit import uses `no_toko` verbatim (all `MT` + 6 digits), and
 * hand-created rows use `M-`.
 *
 * No runtime imports, deliberately. `lib/zonasi/query/summarize.ts` is bundled
 * for the browser and must not reach anything that pulls in `node:sqlite`,
 * which is why `MANUAL_PREFIX` and `isManual` live here rather than in
 * `lib/zonasi/manage/records.ts` with the rest of the manual-row logic.
 */
export type Origin = 'erp' | 'visit' | 'manual' | 'scrape'

/** Hand-created rows. One character away from VISIT_PREFIX — see isManual. */
export const MANUAL_PREFIX = 'M-'

/** Rows imported from the marketing-visit survey. */
export const VISIT_PREFIX = 'MT'

/**
 * A manual row has no machine source, so `deleteCustomer` hard-deletes it
 * instead of writing a tombstone. An imported visit row DOES have a machine
 * source, so it must not match: `'MT250001'.startsWith('M-')` is false, and a
 * test pins that, because getting it wrong would let every re-import resurrect
 * a row somebody deleted.
 */
export function isManual(key: string): boolean {
  return key.startsWith(MANUAL_PREFIX)
}

export function originOf(customerCode: string | null | undefined): Origin {
  // No customer means a bare scraped place.
  if (!customerCode) return 'scrape'
  if (isManual(customerCode)) return 'manual'
  if (customerCode.startsWith(VISIT_PREFIX)) return 'visit'
  // The SAP export is the only source that has ever produced an unprefixed
  // code, so anything else is reported as ERP rather than inventing an
  // 'unknown' state every call site would then have to render.
  return 'erp'
}

export const ORIGIN_LABEL: Record<Origin, string> = {
  erp: 'ERP (SAP)',
  visit: 'Kunjungan Marketing',
  manual: 'Manual',
  scrape: 'Hasil Scraping',
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/origin.test.ts`
Expected: PASS, 9 tests

- [ ] **Step 5: Move `MANUAL_PREFIX` and `isManual` out of `records.ts`**

In `lib/zonasi/manage/records.ts`, delete the local definitions (the `MANUAL_PREFIX` const with its doc comment, and the `isManual` function) and bring them in from the new module instead.

**It must be an import AND a re-export, not a bare re-export.** `records.ts` uses both names internally — `MANUAL_PREFIX` at lines 39 and 42 inside `nextManualCode`, and `isManual` at lines 74, 106 and 116 inside `updateManualCustomer`, `deleteCustomer` and `deletePlace`. A bare `export { … } from '…'` creates no local binding, so those five uses would fail to compile:

```ts
// Moved to lib/zonasi/origin.ts so summarize.ts can reach isManual without
// reaching this file, which imports the repository. Imported for the five uses
// below, and re-exported because three call sites import them from here.
import { MANUAL_PREFIX, isManual } from '@/lib/zonasi/origin'

export { MANUAL_PREFIX, isManual }
```

The three importers that must keep working unchanged are `app/manage/(app)/customers/page.tsx:7`, `app/manage/actions.ts:14` and `lib/zonasi/manage/summary.ts:10`. Do not edit them in this task.

- [ ] **Step 6: Verify nothing broke**

Run: `npx vitest run lib/zonasi/manage/ lib/zonasi/origin.test.ts`
Expected: PASS. `records.test.ts` and `summary.test.ts` must be unchanged and still green.

Run: `npx tsc --noEmit`
Expected: no errors in any file you touched.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/origin.ts lib/zonasi/origin.test.ts lib/zonasi/manage/records.ts
git commit -m "feat(origin): derive data origin from the customer code

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: `lib/zonasi/matchState.ts`

The single rule. Today it exists four times: inlined in `zones.ts`, hand-mirrored as `isProspect` in `summary.ts` (whose comment admits "Mirrored rather than re-derived"), duplicated privately as `tagFor`, and as the dead `tagOf` in `tagging.ts`. The first two are equivalent only because `MatchStatus` happens to have exactly four members.

**Files:**
- Create: `lib/zonasi/matchState.ts`
- Create: `lib/zonasi/matchState.test.ts`

**Interfaces:**
- Consumes: `MatchRow` (type-only) from `@/lib/zonasi/db/repository`; `MatchStatus` (type-only) from `@/lib/zonasi/types`
- Produces:
  - `export type MarkerState = 'customer-confirmed' | 'customer-auto' | 'customer-review' | 'prospect-rejected' | 'prospect-none'`
  - `export function markerStateOf(match: MatchRow | undefined, customerExists: (id: number) => boolean): MarkerState`
  - `export function isCustomerState(s: MarkerState): boolean`
  - `export function isSuggestion(s: MarkerState): boolean`
  - `export function isUndecided(s: MarkerState): boolean`
  - `export const STATE_LABEL: Record<MarkerState, string>`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/matchState.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { MatchRow } from '@/lib/zonasi/db/repository'
import type { MatchStatus } from '@/lib/zonasi/types'
import {
  markerStateOf, isCustomerState, isSuggestion, isUndecided, STATE_LABEL,
  type MarkerState,
} from './matchState'

function match(over: Partial<MatchRow> = {}): MatchRow {
  return { placeId: 'p1', customerId: 7, score: 0.9, status: 'auto', decidedAt: null, ...over }
}
const exists = (id: number) => id === 7
const noneExist = () => false

describe('markerStateOf', () => {
  it('is prospect-none with no match at all', () => {
    expect(markerStateOf(undefined, exists)).toBe('prospect-none')
  })

  it('is customer-confirmed when a human said yes', () => {
    expect(markerStateOf(match({ status: 'confirmed' }), exists)).toBe('customer-confirmed')
  })

  it('is customer-auto for the matcher own guess', () => {
    expect(markerStateOf(match({ status: 'auto' }), exists)).toBe('customer-auto')
  })

  it('is customer-review when the matcher asked for a look', () => {
    expect(markerStateOf(match({ status: 'review' }), exists)).toBe('customer-review')
  })

  it('is prospect-rejected when a human said no', () => {
    expect(markerStateOf(match({ status: 'rejected' }), exists)).toBe('prospect-rejected')
  })

  it('is prospect-none when the match names no customer', () => {
    expect(markerStateOf(match({ customerId: null }), exists)).toBe('prospect-none')
  })

  // A customer can be deleted while its match row survives. Today summary.ts's
  // tagFor would still call such a place a confirmed customer while its
  // isProspect calls it a prospect, so the place lands in both cards. One rule
  // cannot disagree with itself.
  it('is prospect-none when the named customer no longer exists', () => {
    expect(markerStateOf(match({ status: 'confirmed' }), noneExist)).toBe('prospect-none')
    expect(markerStateOf(match({ status: 'auto' }), noneExist)).toBe('prospect-none')
  })

  // rejected wins over a missing customer: a human said "not this one", and
  // that decision is about the place, not about the customer row.
  it('keeps prospect-rejected even when the customer is gone', () => {
    expect(markerStateOf(match({ status: 'rejected' }), noneExist)).toBe('prospect-rejected')
  })
})

describe('the derived predicates', () => {
  it('isCustomerState covers exactly the three customer states', () => {
    expect(isCustomerState('customer-confirmed')).toBe(true)
    expect(isCustomerState('customer-auto')).toBe(true)
    expect(isCustomerState('customer-review')).toBe(true)
    expect(isCustomerState('prospect-rejected')).toBe(false)
    expect(isCustomerState('prospect-none')).toBe(false)
  })

  it('isSuggestion is the matcher having a customer in mind, undecided', () => {
    expect(isSuggestion('customer-auto')).toBe(true)
    expect(isSuggestion('customer-review')).toBe(true)
    expect(isSuggestion('customer-confirmed')).toBe(false)
    expect(isSuggestion('prospect-none')).toBe(false)
  })

  it('isUndecided is everything no human has ruled on', () => {
    expect(isUndecided('customer-auto')).toBe(true)
    expect(isUndecided('customer-review')).toBe(true)
    expect(isUndecided('prospect-none')).toBe(true)
    expect(isUndecided('customer-confirmed')).toBe(false)
    expect(isUndecided('prospect-rejected')).toBe(false)
  })
})

// The test this whole module exists for. The map drew a customer when the
// status was in {auto, confirmed, review}; /manage decided the same thing by
// asking status !== 'rejected'. Those agree only because MatchStatus has
// exactly four members. This goes red the day somebody adds a fifth.
describe('the map rule and the /manage rule agree for every status', () => {
  const ALL: MatchStatus[] = ['auto', 'confirmed', 'rejected', 'review']

  it('covers every member of MatchStatus', () => {
    // If this fails, a status was added and the cases below are incomplete.
    expect(ALL).toHaveLength(4)
  })

  for (const status of ALL) {
    it(`agrees for status "${status}"`, () => {
      const m = match({ status })
      const mapRule = status === 'auto' || status === 'confirmed' || status === 'review'
      const manageRule = status !== 'rejected'
      expect(mapRule).toBe(manageRule)
      expect(isCustomerState(markerStateOf(m, exists))).toBe(mapRule)
    })
  }
})

describe('STATE_LABEL', () => {
  it('has Indonesian copy for every state', () => {
    const states: MarkerState[] = [
      'customer-confirmed', 'customer-auto', 'customer-review',
      'prospect-rejected', 'prospect-none',
    ]
    for (const s of states) expect(STATE_LABEL[s].length).toBeGreaterThan(0)
    expect(STATE_LABEL['customer-confirmed']).toBe('Customer (dikonfirmasi)')
    expect(STATE_LABEL['customer-auto']).toBe('Saran mesin, belum diputuskan')
    expect(STATE_LABEL['customer-review']).toBe('Minta dilihat')
    expect(STATE_LABEL['prospect-rejected']).toBe('Bukan customer')
    expect(STATE_LABEL['prospect-none']).toBe('Prospek, belum ada keputusan')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/matchState.test.ts`
Expected: FAIL — `Failed to resolve import "./matchState"`

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/matchState.ts`:

```ts
/**
 * What a `matches` row means, decided once.
 *
 * This rule used to exist four times: inlined in `lib/zonasi/query/zones.ts` to
 * colour a marker, hand-mirrored as `isProspect` in
 * `lib/zonasi/manage/summary.ts` (whose comment said "Mirrored rather than
 * re-derived, so this card and the map never disagree"), duplicated privately
 * there as `tagFor`, and once more as the unused `tagOf`. The map's version
 * asked `status ∈ {auto, confirmed, review}` and /manage's asked
 * `status !== 'rejected'` — the same question only because `MatchStatus` has
 * exactly four members. A fifth would have split them silently.
 *
 * Type-only imports, deliberately: `lib/zonasi/query/summarize.ts` is bundled
 * for the browser and a value import from `db/repository` would drag
 * `node:sqlite` into the client chunk.
 */
import type { MatchRow } from '@/lib/zonasi/db/repository'

export type MarkerState =
  /** A human said this place is that customer. */
  | 'customer-confirmed'
  /** The matcher linked it and nobody has ruled on it. */
  | 'customer-auto'
  /** The matcher was unsure and asked for a look. */
  | 'customer-review'
  /** A human said this place is NOT that customer. */
  | 'prospect-rejected'
  /** No match, or a match that resolves to nothing. */
  | 'prospect-none'

/**
 * `customerExists` is passed in rather than looked up so this module keeps no
 * database dependency. Both callers already hold the set they need.
 *
 * Order matters. `rejected` is checked before the customer's existence because
 * it is a decision about the place, not about the customer row, and it must
 * survive that customer being deleted.
 */
export function markerStateOf(
  match: MatchRow | undefined,
  customerExists: (id: number) => boolean,
): MarkerState {
  if (!match) return 'prospect-none'
  if (match.status === 'rejected') return 'prospect-rejected'
  if (match.customerId === null || !customerExists(match.customerId)) {
    return 'prospect-none'
  }
  if (match.status === 'confirmed') return 'customer-confirmed'
  if (match.status === 'review') return 'customer-review'
  return 'customer-auto'
}

/** Drawn green on the map. */
export function isCustomerState(s: MarkerState): boolean {
  return s === 'customer-confirmed' || s === 'customer-auto' || s === 'customer-review'
}

/** The matcher named a customer but no human has ruled — /manage's `saran`. */
export function isSuggestion(s: MarkerState): boolean {
  return s === 'customer-auto' || s === 'customer-review'
}

/** No human decision either way — /manage's `belum`. */
export function isUndecided(s: MarkerState): boolean {
  return s === 'customer-auto' || s === 'customer-review' || s === 'prospect-none'
}

export const STATE_LABEL: Record<MarkerState, string> = {
  'customer-confirmed': 'Customer (dikonfirmasi)',
  'customer-auto': 'Saran mesin, belum diputuskan',
  'customer-review': 'Minta dilihat',
  'prospect-rejected': 'Bukan customer',
  'prospect-none': 'Prospek, belum ada keputusan',
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/matchState.test.ts`
Expected: PASS, 17 tests

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/matchState.ts lib/zonasi/matchState.test.ts
git commit -m "feat(matchState): decide what a match means in one place

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: Adopt the shared rule, delete the duplicates

The riskiest task: the `/manage/places` cards must count identically before and after. It also fixes a latent double-count — a `confirmed` match naming a deleted customer is currently counted in both the `customer` card (via `tagFor`, which does not check existence) and the `prospek` card (via `isProspect`, which does). Measured: 0 such rows today, so no count moves.

**Files:**
- Modify: `lib/zonasi/manage/summary.ts` — delete `tagFor`, `isSuggestion`, `isProspect`; import the shared functions
- Modify: `lib/zonasi/query/zones.ts` — replace the inlined rule
- Modify: `lib/zonasi/manage/tagging.ts` — delete `tagOf` and `Tag`
- Modify: `lib/zonasi/manage/tagging.test.ts` — delete the `tagOf` block
- Test: `lib/zonasi/manage/summary.test.ts` — add the regression pin

**Interfaces:**
- Consumes: `markerStateOf`, `isCustomerState`, `isSuggestion`, `isUndecided` from `@/lib/zonasi/matchState`
- Produces: no new exports; `summarizePlaces` and `filterPlaces` keep their signatures

- [ ] **Step 1: Write the failing regression test**

Append to `lib/zonasi/manage/summary.test.ts`. **Do not add import statements** — that file already imports `summarizePlaces` from `./summary` and `type MatchRow` from `@/lib/zonasi/db/repository` at the top. Adding them again is a duplicate-identifier error:

```ts
describe('summarizePlaces — the cards must not move', () => {
  function m(over: Partial<MatchRow>): MatchRow {
    return { placeId: 'x', customerId: 7, score: 0.9, status: 'auto', decidedAt: null, ...over }
  }
  const places = [
    { placeId: 'confirmed', kind: 'retail' as const },
    { placeId: 'auto', kind: 'retail' as const },
    { placeId: 'review', kind: 'retail' as const },
    { placeId: 'rejected', kind: 'retail' as const },
    { placeId: 'bare', kind: 'retail' as const },
    { placeId: 'orphan', kind: 'retail' as const },
  ]
  const matches = new Map<string, MatchRow>([
    ['confirmed', m({ placeId: 'confirmed', status: 'confirmed' })],
    ['auto', m({ placeId: 'auto', status: 'auto' })],
    ['review', m({ placeId: 'review', status: 'review' })],
    ['rejected', m({ placeId: 'rejected', status: 'rejected' })],
    // Points at a customer that no longer exists.
    ['orphan', m({ placeId: 'orphan', status: 'confirmed', customerId: 999 })],
  ])
  const customerIds = new Set([7])

  it('counts each state once and only once', () => {
    const s = summarizePlaces(places, matches, customerIds)
    expect(s.total).toBe(6)
    expect(s.customer).toBe(1)   // only the live confirmed one
    expect(s.suggested).toBe(2)  // auto + review
    expect(s.rejected).toBe(1)
    expect(s.belum).toBe(4)      // auto, review, bare, orphan
    expect(s.prospects).toBe(3)  // rejected, bare, orphan
  })

  // The bug this refactor closes: before, `orphan` was counted in BOTH
  // `customer` (tagFor ignored existence) and `prospects` (isProspect did not).
  it('does not count a confirmed match to a deleted customer as a customer', () => {
    const s = summarizePlaces(places, matches, customerIds)
    expect(s.customer + s.suggested + s.rejected).toBeLessThanOrEqual(s.total)
    expect(s.customer).toBe(1)
  })
})
```

- [ ] **Step 2: Run it and record what the current code does**

Run: `npx vitest run lib/zonasi/manage/summary.test.ts`
Expected: FAIL on the orphan assertions — the current `tagFor` reports `customer` 2, which is the latent double-count. Record the actual numbers in your report before changing anything; they are the evidence that the bug was real.

- [ ] **Step 3: Rewrite `summary.ts` to use the shared rule**

In `lib/zonasi/manage/summary.ts`, delete `HumanTag`, `HUMAN`, `tagFor`, `isSuggestion` and `isProspect` entirely, and replace the match-related imports with:

```ts
import {
  markerStateOf, isCustomerState, isSuggestion, isUndecided,
} from '@/lib/zonasi/matchState'
```

Rewrite `summarizePlaces`'s loop body so each place is classified once:

```ts
  for (const r of rows) {
    out[r.kind]++
    const state = markerStateOf(matches.get(r.placeId), (id) => customerIds.has(id))
    if (state === 'customer-confirmed') out.customer++
    if (state === 'prospect-rejected') out.rejected++
    if (isUndecided(state)) out.belum++
    if (isSuggestion(state)) out.suggested++
    if (!isCustomerState(state)) out.prospects++
  }
```

And `filterPlaces`:

```ts
export function filterPlaces<T extends SummarizablePlace>(
  rows: T[], tag: string, matches: Map<string, MatchRow>, customerIds: Set<number>,
): T[] {
  const stateOf = (r: T) =>
    markerStateOf(matches.get(r.placeId), (id) => customerIds.has(id))
  switch (tag) {
    case 'prospek': return rows.filter((r) => !isCustomerState(stateOf(r)))
    case 'saran': return rows.filter((r) => isSuggestion(stateOf(r)))
    case 'customer': return rows.filter((r) => stateOf(r) === 'customer-confirmed')
    case 'bukan': return rows.filter((r) => stateOf(r) === 'prospect-rejected')
    case 'belum': return rows.filter((r) => isUndecided(stateOf(r)))
    default: return rows
  }
}
```

Keep the doc comments on `PlaceSummary`'s fields. Replace the `isProspect` comment that said "Mirrored rather than re-derived" with one saying the rule now comes from `lib/zonasi/matchState.ts`, so there is nothing left to mirror.

- [ ] **Step 4: Replace the inlined rule in `zones.ts`**

In `lib/zonasi/query/zones.ts`, add to the imports:

```ts
import { markerStateOf, isCustomerState } from '@/lib/zonasi/matchState'
```

Replace the `linked` computation (the `const linked = ... : null` block with its `'rejected' means...` comment) with:

```ts
    const state = markerStateOf(m, (id) => customerById.has(id))
    const linked = isCustomerState(state) && m?.customerId != null
      ? customerById.get(m.customerId) ?? null
      : null
```

Leave `if (m?.status === 'review') reviewCount++` alone for now; Task 4 moves it onto `state`.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/zonasi/manage/ lib/zonasi/query/`
Expected: PASS, including the new regression test. `zones.test.ts` must pass unchanged — if it does not, the rule was translated wrongly, so stop and report rather than editing that test.

- [ ] **Step 6: Verify the live cards did not move**

Write `check-cards.mts` in your scratch directory and run it from the repo root with `npx tsx --tsconfig ./tsconfig.json <path>`:

```ts
import path from 'node:path'
import { openDb, listPlaces, listCustomers, listMatches } from '@/lib/zonasi/db/repository'
import { summarizePlaces } from '@/lib/zonasi/manage/summary'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'

const db = openDb(path.join(process.cwd(), 'data/zonasi.db'))
const places = listPlaces(db)
const matches = new Map(listMatches(db).map((m) => [m.placeId, m]))
const customerIds = new Set(listCustomers(db).map((c) => c.id))
const s = summarizePlaces(places.map((p) => ({ placeId: p.placeId, kind: p.kind })), matches, customerIds)
console.log('customer', s.customer, '| saran', s.suggested, '| bukan', s.rejected,
            '| belum', s.belum, '| prospek', s.prospects, '| total', s.total)

const z = buildZonesPayload(db)
const pm = z.markers.filter((m) => m.source === 'place')
console.log('peta place-marker customer', pm.filter((m) => m.kind === 'customer').length,
            '| prospect', pm.filter((m) => m.kind === 'prospect').length)
```

Expected, exactly:

```
customer 5 | saran 10 | bukan 0 | belum 2269 | prospek 2259 | total 2274
peta place-marker customer 15 | prospect 2259
```

Any difference means the refactor changed behaviour. Stop and report rather than adjusting the expected values. Delete the scratch file afterwards.

- [ ] **Step 7: Delete `tagOf` and `Tag`**

In `lib/zonasi/manage/tagging.ts`, delete the `Tag` type, the `tagOf` function and its doc comment, and the now-unused `MatchRow` type import. Keep `resolveCustomerId` and its comment untouched — it is live and unrelated.

In `lib/zonasi/manage/tagging.test.ts`, delete the `describe('tagOf', ...)` block and the `tagOf` import, plus the `match()` helper if nothing else uses it.

- [ ] **Step 8: Confirm nothing referenced them**

Run: `npx tsc --noEmit`
Expected: no errors. If anything imported `tagOf` or `Tag`, this is where it surfaces.

Run: `npx eslint lib/zonasi/manage/ lib/zonasi/query/`
Expected: clean for these files.

- [ ] **Step 9: Commit**

```bash
git add lib/zonasi/manage/summary.ts lib/zonasi/manage/summary.test.ts \
        lib/zonasi/manage/tagging.ts lib/zonasi/manage/tagging.test.ts \
        lib/zonasi/query/zones.ts
git commit -m "refactor(matchState): one rule for the map and /manage

Replaces four hand-mirrored copies of the match rule and fixes a latent
double-count where a confirmed match naming a deleted customer landed in both
the customer card and the prospek card.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 4: Carry origin, state and distance in the payload

**Files:**
- Modify: `lib/zonasi/query/summarize.ts` — add three fields to `Marker`
- Modify: `lib/zonasi/query/zones.ts` — populate them for both marker shapes
- Test: `lib/zonasi/query/zones.test.ts`

**Interfaces:**
- Consumes: `Origin`/`originOf` (Task 1), `MarkerState`/`markerStateOf` (Task 2), `metresBetween` from `@/lib/zonasi/match/link`
- Produces: `Marker.origin: Origin`, `Marker.state: MarkerState`, `Marker.matchMetres: number | null`

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/query/zones.test.ts`, following the file's existing setup:

```ts
describe('marker origin, state and distance', () => {
  // Uses the helpers already at the top of this file: cust(), addPlaces(), JKT.
  beforeEach(() => {
    addPlaces(['bare', 'linked-visit'])
    upsertCustomers(db, [cust('MT250111'), cust('MT250999'), cust('1100001')])
    for (const code of ['MT250111', 'MT250999', '1100001']) {
      // place() puts every fixture place at -6.2 / 106.8, so a customer there
      // is co-located and the link distance comes out at 0.
      setCustomerGeocode(db, code, { lat: -6.2, lng: 106.8, status: 'exact' })
      setCustomerLocation(db, code, {
        provinceCode: JKT, kabCode: null, kecCode: null, located: 'exact',
      })
    }
    const id = listCustomers(db).find((c) => c.code === 'MT250111')!.id
    putMatch(db, { placeId: 'linked-visit', customerId: id, score: 0.3, status: 'auto' })
  })

  it('gives a bare scraped place origin scrape and state prospect-none', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'bare')
    expect(marker?.origin).toBe('scrape')
    expect(marker?.state).toBe('prospect-none')
    expect(marker?.matchMetres).toBeNull()
  })

  it('gives a place linked to an MT customer origin visit, not scrape', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.placeId === 'linked-visit')
    expect(marker?.origin).toBe('visit')
    expect(marker?.state).toBe('customer-auto')
    expect(marker?.matchMetres).toBe(0)
  })

  it('gives an ERP customer with no place its own origin', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.id === 'customer:1100001')
    expect(marker?.origin).toBe('erp')
    expect(marker?.matchMetres).toBeNull()
  })

  it('gives a standalone visit customer origin visit and a null distance', () => {
    const marker = buildZonesPayload(db).markers.find((m) => m.id === 'customer:MT250999')
    expect(marker?.origin).toBe('visit')
    expect(marker?.state).toBe('prospect-none')
    expect(marker?.matchMetres).toBeNull()
  })

  it('keeps needsReview in step with the review state', () => {
    for (const m of buildZonesPayload(db).markers) {
      expect(m.needsReview).toBe(m.state === 'customer-review')
    }
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/query/zones.test.ts`
Expected: FAIL — `origin` is undefined on the returned markers.

- [ ] **Step 3: Add the fields to the `Marker` type**

In `lib/zonasi/query/summarize.ts`, add to the type-only imports:

```ts
import type { Origin } from '@/lib/zonasi/origin'
import type { MarkerState } from '@/lib/zonasi/matchState'
```

and to the `Marker` interface, after `source`:

```ts
  /** Which registry this marker's identity came from. A place linked to a
   *  customer takes that customer's origin, never 'scrape', so filtering to
   *  survey data includes survey shops Google also found. */
  origin: Origin
  /** What the match means, from lib/zonasi/matchState.ts. Drives the ring. */
  state: MarkerState
  /** Metres between the place and the customer it is linked to, for the
   *  review queue: links are decided by distance while matches.score holds
   *  name similarity, which reads misleadingly low. Null when not linked. */
  matchMetres: number | null
```

- [ ] **Step 4: Populate them in `zones.ts`**

Add to the imports:

```ts
import { originOf } from '@/lib/zonasi/origin'
import { metresBetween } from '@/lib/zonasi/match/link'
```

In the place loop, after `const state = markerStateOf(...)` from Task 3, compute the distance and change `reviewCount` to read from the state:

```ts
    if (state === 'customer-review') reviewCount++

    const matchMetres = linked && linked.lat !== null && linked.lng !== null
      ? metresBetween(p.lat, p.lng, linked.lat, linked.lng)
      : null
```

Then change `needsReview` so it cannot disagree with `state`. It currently reads
`m?.status === 'review'` at `zones.ts:59`, which stays true even when the named
customer has been deleted — while `state` becomes `prospect-none` in that case.
Leaving it would make the two fields contradict each other:

```ts
      needsReview: state === 'customer-review',
```

and add to the pushed marker object:

```ts
      origin: originOf(linked?.code ?? null),
      state,
      matchMetres,
```

In the customer loop, add to the pushed marker object:

```ts
      origin: originOf(c.code),
      state: 'prospect-none',
      matchMetres: null,
```

A customer-sourced marker has no match at all, so `prospect-none` is the honest state; Task 5 renders those as solid because `isCustomerState` is false for them yet their `kind` is `'customer'`. That split is intentional — `kind` answers "is this served?", `state` answers "did a human decide?".

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/zonasi/query/`
Expected: PASS, including the four new cases.

- [ ] **Step 6: Verify against live data**

Write `check-payload.mts` in your scratch directory and run it from the repo root:

```ts
import path from 'node:path'
import { openDb } from '@/lib/zonasi/db/repository'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'
import type { Origin } from '@/lib/zonasi/origin'

const z = buildZonesPayload(openDb(path.join(process.cwd(), 'data/zonasi.db')))
const by: Record<string, number> = {}
for (const m of z.markers) by[m.origin] = (by[m.origin] ?? 0) + 1
console.log('per origin:', by)
console.log('total marker:', z.markers.length)
console.log('jumlah origin:', Object.values(by).reduce((a, b) => a + b, 0))
const st: Record<string, number> = {}
for (const m of z.markers) st[m.state] = (st[m.state] ?? 0) + 1
console.log('per state:', st)
console.log('needsReview sejalan:', z.markers.every((m) => m.needsReview === (m.state === 'customer-review')))
```

Expected: `erp 124`, `scrape 2259`, no `visit` and no `manual` key (there are no such rows yet); the origin counts sum to the marker total, which is 2,383; and `needsReview sejalan: true`.

The partition is the invariant to check — the specific numbers move once the visit import runs. Delete the scratch file afterwards.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/query/summarize.ts lib/zonasi/query/zones.ts lib/zonasi/query/zones.test.ts
git commit -m "feat(zones): carry origin, match state and link distance on every marker

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 5: Marker encoding

**Files:**
- Modify: `components/zonasi/ZonaMap.tsx:444-470`

**Interfaces:**
- Consumes: `Marker.state`, `Marker.origin` (Task 4); `isCustomerState` from `@/lib/zonasi/matchState`

No unit test: this is SVG attribute selection with no logic worth isolating, and the next task's visual check covers it. Verify by eye against the seeded copy in Step 3.

- [ ] **Step 1: Replace the stroke and add the interior dot**

In `components/zonasi/ZonaMap.tsx`, add to the imports:

```ts
import { isCustomerState } from '@/lib/zonasi/matchState'
```

Near the other module-level constants, add:

```ts
/**
 * The ring carries the match state, and only on green markers — a prospect is
 * solid violet either way, so the complexity lands only where it informs.
 *
 * Arithmetic, not taste: a customer marker's circumference is 2*pi*5.5 which is
 * about 35 screen px, so '1 2' reads as roughly 11 fine segments and '3 2' as
 * about 7 coarse ones. Both are distinguishable from solid and from each other.
 */
const STATE_DASH: Record<string, string | undefined> = {
  'customer-confirmed': undefined,
  'customer-auto': '1 2',
  'customer-review': '3 2',
  'prospect-rejected': undefined,
  'prospect-none': undefined,
}
```

In the marker loop, replace the `strokeDasharray: m.needsReview ? '2 2' : undefined` line with:

```ts
                      strokeDasharray: isCustomerState(m.state)
                        ? STATE_DASH[m.state]
                        : undefined,
```

and immediately after that `<circle>`, before the selection ring, add:

```ts
                  {/* Interior dot = marketing visit. Only on green markers: an
                      unlinked place is scrape-origin by definition, so a violet
                      marker never carries one. After the import this commonly
                      coincides with the dotted ring, because all 174 links are
                      visit-origin and auto or review — that combined glyph is
                      the intended reading, not a collision. */}
                  {m.origin === 'visit' && isCustomer && (
                    <circle
                      cx={pt[0]}
                      cy={pt[1]}
                      r={1.75 / view.k}
                      vectorEffect="non-scaling-stroke"
                      style={{ fill: 'var(--color-marker-halo)' }}
                    />
                  )}
```

- [ ] **Step 2: Typecheck and lint**

Run: `npx tsc --noEmit` and `npx eslint components/zonasi/ZonaMap.tsx`
Expected: both clean for this file.

- [ ] **Step 3: Pin the state-to-dash mapping with a test instead of a browser**

The original plan had you copy `data/zonasi.db`, seed fake `MT` rows, rename the real database aside, run the dev server and look. That is dropped: it moves the human's live database with two `mv` calls, and a failure between them leaves the real file renamed while the app silently creates an empty one. The human has also said they will do the visual check themselves.

Instead, make the mapping testable. Export the constant from `ZonaMap.tsx`:

```ts
export const STATE_DASH: Record<MarkerState, string | undefined> = {
```

and create `components/zonasi/ZonaMap.dash.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { STATE_DASH } from './ZonaMap'
import type { MarkerState } from '@/lib/zonasi/matchState'

describe('STATE_DASH', () => {
  it('gives each state exactly the ring the spec asks for', () => {
    expect(STATE_DASH['customer-confirmed']).toBeUndefined()
    expect(STATE_DASH['customer-auto']).toBe('1 2')
    expect(STATE_DASH['customer-review']).toBe('3 2')
  })

  // Both prospect states are solid violet: the dash only ever carries
  // information on a green marker.
  it('leaves both prospect states solid', () => {
    expect(STATE_DASH['prospect-rejected']).toBeUndefined()
    expect(STATE_DASH['prospect-none']).toBeUndefined()
  })

  // Record<MarkerState, …> already guarantees this at compile time; the
  // runtime check catches a key being added without the type being updated.
  it('covers every state and nothing else', () => {
    const states: MarkerState[] = [
      'customer-confirmed', 'customer-auto', 'customer-review',
      'prospect-rejected', 'prospect-none',
    ]
    expect(Object.keys(STATE_DASH).sort()).toEqual([...states].sort())
  })
})
```

`vitest.config.mts` includes only `lib/**`, `app/**` and `scripts/**`, so add `'components/**/*.test.ts'` to that `include` array. Report what the full suite count becomes.

**Do not touch `data/zonasi.db` or any file in `data/` in this task.** If you believe the change cannot be verified without doing so, stop and report rather than proceeding.

- [ ] **Step 4: Commit**

```bash
git add components/zonasi/ZonaMap.tsx
git commit -m "feat(map): ring carries match state, interior dot marks a marketing visit

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 6: Origin filters and the legend

**Files:**
- Modify: `lib/zonasi/client/useZones.ts:42-64` — three fields on `Filters`
- Modify: `components/zonasi/ZonasiScreen.tsx:59-65,282` — filter by origin, widen the toggle key
- Modify: `components/zonasi/FilterRail.tsx` — three toggles and the marker legend

**Interfaces:**
- Consumes: `Marker.origin`, `Marker.state` (Task 4); `ORIGIN_LABEL` (Task 1)
- Produces: `Filters.erp`, `Filters.visit`, `Filters.scrape` (all `boolean`, default true)

- [ ] **Step 1: Add the three filters**

In `lib/zonasi/client/useZones.ts`, add to the `Filters` interface:

```ts
  /** Origin toggles. Absent param means on, matching cust/pros. */
  erp: boolean
  visit: boolean
  scrape: boolean
```

and to the `useMemo` that builds it:

```ts
    erp: params.get('erp') !== '0',
    visit: params.get('visit') !== '0',
    scrape: params.get('scrape') !== '0',
```

- [ ] **Step 2: Apply them**

In `components/zonasi/ZonasiScreen.tsx`, inside `visibleMarkers`, after the two `kind` checks:

```ts
      if (m.origin === 'erp' && !filters.erp) return false
      if (m.origin === 'visit' && !filters.visit) return false
      if (m.origin === 'scrape' && !filters.scrape) return false
      // 'manual' has no toggle while its count is zero; it is never hidden.
```

Widen the `onToggle` key where `FilterRail` is rendered. The handler body is unchanged, because the origin params use the same `'0'`-means-off convention:

```tsx
            onToggle={(key, on) => patch({ [key]: on ? null : '0' })}
```

- [ ] **Step 3: Widen the prop type and add the toggles**

In `components/zonasi/FilterRail.tsx`, change the prop:

```ts
  onToggle: (key: 'cust' | 'pros' | 'erp' | 'visit' | 'scrape', on: boolean) => void
```

Add to the imports:

```ts
import { ORIGIN_LABEL } from '@/lib/zonasi/origin'
```

Compute the counts beside the existing two:

```ts
  // Marker counts, not customer counts. A customer linked to several scraped
  // places is drawn once per place, so ERP reads 124 against 121 ERP rows in
  // `customers`. Saying "marker" in the heading is what stops that reading as
  // a contradiction.
  const erp = data.markers.filter((m) => m.origin === 'erp').length
  const visit = data.markers.filter((m) => m.origin === 'visit').length
  const scrape = data.markers.filter((m) => m.origin === 'scrape').length
```

Add a section after `Kategori`:

```tsx
      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Asal data · marker
        </h2>
        <LegendRow
          label={ORIGIN_LABEL.erp}
          count={erp}
          on={filters.erp}
          color="var(--color-marker-customer)"
          onClick={() => onToggle('erp', !filters.erp)}
        />
        <LegendRow
          label={ORIGIN_LABEL.visit}
          count={visit}
          on={filters.visit}
          color="var(--color-marker-customer)"
          dot
          onClick={() => onToggle('visit', !filters.visit)}
        />
        <LegendRow
          label={ORIGIN_LABEL.scrape}
          count={scrape}
          on={filters.scrape}
          color="var(--color-marker-prospect)"
          onClick={() => onToggle('scrape', !filters.scrape)}
        />
      </section>
```

Give `LegendRow` an optional `dot` prop so the survey row's swatch shows the interior dot the map uses:

```tsx
function LegendRow({
  label, count, on, color, dot = false, onClick,
}: {
  label: string
  count: number
  on: boolean
  color: string
  dot?: boolean
  onClick: () => void
}) {
```

and inside its swatch `<span>`, render the dot:

```tsx
      <span
        className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center rounded-full"
        style={{
          background: color,
          boxShadow: '0 0 0 2px var(--color-marker-halo)',
          opacity: on ? 1 : 0.35,
        }}
      >
        {dot && (
          <span
            aria-hidden
            className="h-1 w-1 rounded-full"
            style={{ background: 'var(--color-marker-halo)' }}
          />
        )}
      </span>
```

- [ ] **Step 4: Add the marker legend**

Still in `FilterRail.tsx`, add a section after `Warna wilayah`. Without this, none of the encoding is discoverable:

```tsx
      <section>
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Arti marker
        </h2>
        <ul className="space-y-1">
          <MarkerKey label="Dikonfirmasi orang" />
          <MarkerKey label="Saran mesin" dash="1 2" />
          <MarkerKey label="Minta dilihat" dash="3 2" />
          <MarkerKey label="Kunjungan marketing" dot />
          <MarkerKey label="Koordinat tebakan" thin />
        </ul>
      </section>
```

and the component beside `ZoneKey`:

```tsx
/** One row of the marker key. The swatch is drawn with the same SVG attributes
 *  ZonaMap uses, so the legend cannot drift from the map by styling alone. */
function MarkerKey({
  label, dash, dot = false, thin = false,
}: { label: string; dash?: string; dot?: boolean; thin?: boolean }) {
  return (
    <li className="flex items-center gap-2 text-[12px]">
      <svg aria-hidden width="24" height="16" viewBox="0 0 24 16" className="shrink-0">
        <circle
          cx="12" cy="8" r="5.5"
          fill="var(--color-marker-customer)"
          stroke="var(--color-marker-halo)"
          strokeWidth={thin ? 1 : 2}
          strokeDasharray={dash}
        />
        {dot && <circle cx="12" cy="8" r="1.75" fill="var(--color-marker-halo)" />}
      </svg>
      {label}
    </li>
  )
}
```

- [ ] **Step 5: Typecheck, lint and check the partition**

Run: `npx tsc --noEmit` and `npx eslint components/zonasi/ lib/zonasi/client/useZones.ts`
Expected: both clean for these files.

Then confirm by eye in the running app that the three counts sum to the total marker count, and that switching one off removes exactly that many markers. With today's data: ERP 124, Kunjungan Marketing 0, Hasil Scraping 2,259.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/client/useZones.ts components/zonasi/ZonasiScreen.tsx components/zonasi/FilterRail.tsx
git commit -m "feat(map): origin toggles and a marker legend in the filter rail

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 7: Badges in the detail panel and the customer table

**Files:**
- Modify: `components/zonasi/DetailPanel.tsx:68-110`
- Modify: `components/manage/CustomerTable.tsx:153-155`
- Modify: `app/manage/(app)/customers/page.tsx:133`

**Interfaces:**
- Consumes: `ORIGIN_LABEL`, `originOf` (Task 1); `STATE_LABEL` (Task 2); `Marker.origin`, `Marker.state`, `Marker.matchMetres` (Task 4)

- [ ] **Step 1: Show origin and state in the detail panel**

In `components/zonasi/DetailPanel.tsx`, add to the imports:

```ts
import { ORIGIN_LABEL } from '@/lib/zonasi/origin'
import { STATE_LABEL } from '@/lib/zonasi/matchState'
```

In `MarkerDetail`, add a line under the name, before the existing `needsReview` and `approximate` blocks:

```tsx
      <p className="text-[12px] text-muted-foreground">
        {ORIGIN_LABEL[marker.origin]}
        {marker.matchMetres !== null && (
          <> · dicocokkan dengan hasil scraping, {Math.round(marker.matchMetres)} m</>
        )}
      </p>
      <p className="text-[12px] text-muted-foreground">{STATE_LABEL[marker.state]}</p>
```

The two facts are shown separately on purpose: a surveyed shop that Google also found is still a surveyed shop, so its origin stays `visit` while the distance line records the corroboration.

- [ ] **Step 2: Add the origin badge to the customer table**

In `app/manage/(app)/customers/page.tsx`, add the import and the field beside the existing `manual` one at line 133:

```ts
import { originOf } from '@/lib/zonasi/origin'
```

```ts
          manual: isManual(c.code),
          origin: originOf(c.code),
```

In `components/manage/CustomerTable.tsx`, add `origin` to the row type beside `manual`, add the import:

```ts
import { ORIGIN_LABEL, type Origin } from '@/lib/zonasi/origin'
```

and render it next to the existing Manual badge at line 155:

```tsx
                        {row.origin !== 'erp' && (
                          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
                            {ORIGIN_LABEL[row.origin]}
                          </Badge>
                        )}
```

ERP gets no badge because it is the default for an unprefixed code and badging 121 of 121 rows today would be noise. The `manual` badge stays as it is; a manual row shows both, which is correct and rare.

- [ ] **Step 3: Typecheck and lint**

Run: `npx tsc --noEmit` and `npx eslint components/zonasi/DetailPanel.tsx components/manage/CustomerTable.tsx "app/manage/(app)/customers/page.tsx"`
Expected: clean for these files.

- [ ] **Step 4: Check it by eye**

In the running app: click a marker and confirm the origin line and the state line read correctly for an ERP customer and for a bare scraped place. Open `/manage/customers` and confirm no badge appears on the 121 ERP rows.

- [ ] **Step 5: Commit**

```bash
git add components/zonasi/DetailPanel.tsx components/manage/CustomerTable.tsx "app/manage/(app)/customers/page.tsx"
git commit -m "feat(ui): show data origin and match state where a row is read

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 8: Distance in the review queue

Links created by the visit import are decided by **distance**, while `matches.score` holds **name similarity**. The measured case: `GABINA GLASS` against `Toko Kaca Gabina` at 28 m scores 0.25. A reviewer shown 0.25 would reject a correct pair, so the distance has to lead.

**Files:**
- Modify: `components/zonasi/ReviewQueue.tsx:58-66`

**Interfaces:**
- Consumes: `Marker.matchMetres` (Task 4)

- [ ] **Step 1: Show the distance as the primary evidence**

In `components/zonasi/ReviewQueue.tsx`, replace the metadata line (the `font-mono` div showing `customerCode` and `city`) with:

```tsx
            <div className="mb-3 font-mono text-[11px] text-muted-foreground">
              {m.customerCode ?? '—'}
              {m.city ? ` · ${m.city}` : ''}
            </div>
            {/* Distance leads because the link was decided by distance, while
                matches.score holds name similarity and reads misleadingly low:
                "GABINA GLASS" against "Toko Kaca Gabina" at 28 m scores 0.25.
                A reviewer shown only the score would reject a correct pair. */}
            {m.matchMetres !== null && (
              <div className="mb-3 text-[12px]">
                <span className="font-medium">{Math.round(m.matchMetres)} m</span>
                <span className="text-muted-foreground"> dari lokasi customer</span>
              </div>
            )}
```

- [ ] **Step 2: Typecheck and lint**

Run: `npx tsc --noEmit` and `npx eslint components/zonasi/ReviewQueue.tsx`
Expected: clean for this file.

- [ ] **Step 3: Confirm the guard, and leave the visual check to the human**

There are no `review`-status matches today, so the queue is empty and there is nothing to look at. Do **not** seed or rename anything under `data/` — the human does the visual check.

What you must confirm instead, by reading your own diff: the render guard is `m.matchMetres !== null`, not a truthiness test. `0` is a legitimate distance for a co-located pair, and `{m.matchMetres && …}` would silently hide exactly the closest, most certain matches. State in your report which form you used and why.

- [ ] **Step 4: Run the whole suite**

Run: `npm test`
Expected: your new tests pass and no failure appears outside the baseline named in Global Constraints.

- [ ] **Step 5: Commit**

```bash
git add components/zonasi/ReviewQueue.tsx
git commit -m "feat(review): lead with distance, since the link was decided by distance

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```
