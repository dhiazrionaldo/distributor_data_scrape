# Visit Worthiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `/manage/places` a second decision axis — layak / tidak layak dikunjungi, with a mandatory reason on both verdicts — where an unworthy place leaves the map entirely while its row, reason and full history stay in `/manage`.

**Architecture:** An append-only `visit_rulings` table; the ruling in force for a place is its highest `id`. One pure predicate, `hiddenFromMap(state, verdict)`, is read by both `buildZonesPayload` (which drops the marker before it is created, so every count derived from `markers` cleans up with it) and `/manage` (which filters and counts rows). Decisions are entered only on `/manage/places`, per row or over a multi-selection, each through one dialog that refuses to save without a reason.

**Tech Stack:** Next.js 16 (App Router, server actions), React 19, `node:sqlite` (`DatabaseSync`), vitest, Tailwind v4 + shadcn/ui, lucide-react, sonner.

**Spec:** `docs/superpowers/specs/2026-11-02-visit-worthiness-design.md`

## Global Constraints

- All operator-facing copy is Indonesian. Comments and identifiers are English, as everywhere in this repo.
- `REASON_MAX = 500`, imported from `lib/zonasi/manage/tagging.ts`. Never re-declared.
- Verdict values are exactly `'layak'` and `'tidak_layak'`. There is no third value and no way back to "belum diputuskan".
- `lib/zonasi/visit/verdict.ts` must never import `node:sqlite`, `@/lib/zonasi/db/*` values, or any server-only module: it is bundled for the browser, like `lib/zonasi/matchState.ts`. Type-only imports are fine.
- A customer is always worth visiting. `hiddenFromMap` must return `false` for every customer state regardless of verdict, and the UI must not offer the buttons on a customer row.
- The AI's `visit_score` never hides anything and never writes a ruling.
- `/manage` has one admin account, so no ruling carries a user identity.
- Test command: `npx vitest run <file>` (add `-t "<name>"` for one case). Typecheck: `npx tsc --noEmit`.
- Known pre-existing failures, not caused by this work and not to be "fixed" here: 3 cases in `lib/zonasi/ingest/customers.test.ts` (they assert facts about the retired ceramics workbook), and `app/api/analis/route.test.ts > refuses with 503 when the key is missing`, which times out only under full-suite load.

---

## File Structure

**Created**

- `lib/zonasi/visit/verdict.ts` — the vocabulary and the two rules (`hiddenFromMap`, `validateVisitReason`). Pure, browser-safe.
- `lib/zonasi/visit/verdict.test.ts`
- `components/manage/VisitControl.tsx` — the Kelayakan cell, the reason dialog, the selection bar, the history dialog.
- `components/manage/VisitControl.test.ts`

**Modified**

- `lib/zonasi/db/schema.sql` — the `visit_rulings` table and its index.
- `lib/zonasi/db/repository.ts` — `latestVisitRulings`, `listVisitRulingHistory`, `putVisitRulings`.
- `lib/zonasi/db/repository.test.ts`
- `lib/zonasi/manage/tagging.ts` — extract `validateReasonText`, which `validateReason` and the visit rules then share.
- `lib/zonasi/manage/tagging.test.ts`
- `lib/zonasi/query/summarize.ts` — two new `Marker` fields.
- `lib/zonasi/query/zones.ts` — load rulings, drop the hidden, carry the rest.
- `lib/zonasi/query/zones.test.ts`
- `lib/zonasi/analis/fixtures.ts` — the two new fields in `makeMarker`'s defaults.
- `lib/zonasi/score/run.ts` — stop paying to re-judge a place a human ruled out.
- `lib/zonasi/score/run.test.ts`
- `lib/zonasi/manage/summary.ts` — the Kelayakan counts and filter.
- `lib/zonasi/manage/summary.test.ts`
- `app/manage/actions.ts` — `setVisitVerdict`, `visitHistory`.
- `components/manage/PlaceTable.tsx` — the column, the checkboxes, the selection bar, the new filter chip.
- `app/manage/(app)/places/page.tsx` — the `kelayakan` param, the count card, the per-row verdict prop.
- `components/zonasi/DetailPanel.tsx` — one line for a confirmed-worthy prospect.

---

### Task 1: The rules

**Files:**
- Create: `lib/zonasi/visit/verdict.ts`
- Create: `lib/zonasi/visit/verdict.test.ts`
- Modify: `lib/zonasi/manage/tagging.ts:59-76` (the body of `validateReason`)
- Modify: `lib/zonasi/manage/tagging.test.ts`

**Interfaces:**
- Consumes: `MarkerState`, `isCustomerState` from `@/lib/zonasi/matchState`; `REASON_MAX`, `ReasonResult` from `@/lib/zonasi/manage/tagging`.
- Produces:
  - `type VisitVerdict = 'layak' | 'tidak_layak'`
  - `VERDICT_LABEL: Record<VisitVerdict, string>`
  - `isVisitVerdict(v: unknown): v is VisitVerdict`
  - `hiddenFromMap(state: MarkerState, verdict: VisitVerdict | null): boolean`
  - `validateVisitReason(raw: unknown): ReasonResult`
  - `validateReasonText(raw: unknown, opts: { required: boolean; missingError?: string }): ReasonResult` exported from `manage/tagging.ts`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/visit/verdict.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { MarkerState } from '@/lib/zonasi/matchState'
import {
  hiddenFromMap, isVisitVerdict, validateVisitReason, VERDICT_LABEL,
  type VisitVerdict,
} from './verdict'

const CUSTOMER_STATES: MarkerState[] = [
  'customer-confirmed', 'customer-auto', 'customer-review',
]
const PROSPECT_STATES: MarkerState[] = ['prospect-rejected', 'prospect-none']
const VERDICTS: (VisitVerdict | null)[] = [null, 'layak', 'tidak_layak']

describe('hiddenFromMap', () => {
  // The whole matrix, because the one rule this feature must never break is
  // "a customer is always worth visiting": a customer vanishing from the map
  // would read as lost data, not as a judgement.
  it('never hides a customer, whatever the ruling says', () => {
    for (const state of CUSTOMER_STATES) {
      for (const verdict of VERDICTS) {
        expect(hiddenFromMap(state, verdict)).toBe(false)
      }
    }
  })

  it('hides a prospect only once a human ruled it unworthy', () => {
    for (const state of PROSPECT_STATES) {
      expect(hiddenFromMap(state, null)).toBe(false)
      expect(hiddenFromMap(state, 'layak')).toBe(false)
      expect(hiddenFromMap(state, 'tidak_layak')).toBe(true)
    }
  })
})

describe('isVisitVerdict', () => {
  it('accepts the two verdicts and nothing else', () => {
    expect(isVisitVerdict('layak')).toBe(true)
    expect(isVisitVerdict('tidak_layak')).toBe(true)
    expect(isVisitVerdict('belum')).toBe(false)
    expect(isVisitVerdict('')).toBe(false)
    expect(isVisitVerdict(null)).toBe(false)
    expect(isVisitVerdict(1)).toBe(false)
  })
})

describe('validateVisitReason', () => {
  it('demands a reason on both verdicts', () => {
    expect(validateVisitReason(null).ok).toBe(false)
    expect(validateVisitReason('').ok).toBe(false)
    expect(validateVisitReason('   ').ok).toBe(false)
  })

  it('trims what it keeps', () => {
    expect(validateVisitReason('  sudah tutup  ')).toEqual({
      ok: true, reason: 'sudah tutup',
    })
  })

  it('accepts 500 characters and refuses 501', () => {
    expect(validateVisitReason('a'.repeat(500)).ok).toBe(true)
    expect(validateVisitReason('a'.repeat(501)).ok).toBe(false)
  })

  // A File from FormData.get, or anything at all from a JSON body.
  it('refuses a non-string', () => {
    expect(validateVisitReason({ reason: 'x' }).ok).toBe(false)
  })
})

describe('VERDICT_LABEL', () => {
  it('names both verdicts in Indonesian', () => {
    expect(VERDICT_LABEL.layak).toBe('Layak dikunjungi')
    expect(VERDICT_LABEL.tidak_layak).toBe('Tidak layak dikunjungi')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/visit/verdict.test.ts`
Expected: FAIL — `Failed to resolve import "./verdict"`.

- [ ] **Step 3: Extract the shared reason validator**

In `lib/zonasi/manage/tagging.ts`, add `validateReasonText` above `validateReason` and make `validateReason` call it. Replace the whole body of `validateReason` (currently lines 59–76) with this:

```ts
/**
 * The text half of a reason check, with no opinion about what is being
 * decided: trim, reject empty, reject over REASON_MAX.
 *
 * Shared by `validateReason` here and `validateVisitReason` in
 * `lib/zonasi/visit/verdict.ts`. Two copies of "trim and measure" is how the
 * tag dialog and the kelayakan dialog would end up disagreeing about what a
 * 501-character reason is.
 */
export function validateReasonText(
  raw: unknown, opts: { required: boolean; missingError?: string },
): ReasonResult {
  const reason = typeof raw === 'string' && raw.trim().length ? raw.trim() : null

  if (reason === null) {
    return opts.required
      ? { ok: false, error: opts.missingError ?? 'Alasan wajib diisi.' }
      : { ok: true, reason: null }
  }
  if (reason.length > REASON_MAX) {
    return { ok: false, error: `Alasan terlalu panjang (maksimal ${REASON_MAX} karakter).` }
  }
  return { ok: true, reason }
}

export function validateReason(tag: TagChoice, raw: unknown): ReasonResult {
  // 'belum' deletes the matches row outright, so there is nowhere left to keep
  // a reason. Accepting one and dropping it silently is the one outcome worth
  // ruling out explicitly.
  if (tag === 'belum') return { ok: true, reason: null }

  return validateReasonText(raw, {
    required: requiresReason(tag),
    missingError: 'Alasan wajib diisi untuk menandai bukan Customer.',
  })
}
```

Keep the existing doc comment above `validateReason` where it is.

- [ ] **Step 4: Write `lib/zonasi/visit/verdict.ts`**

```ts
/**
 * The second decision axis: is this place worth a visit at all.
 *
 * Separate from `matchState.ts`, which answers a different question — whether
 * this place is the same business as an MGF customer. A place can be "bukan
 * Customer" and still worth the trip, and that is the normal case.
 *
 * Free of any database import on purpose, exactly as `matchState.ts` is: the
 * manage table and the map's detail panel both read these rules in the
 * browser, and a value import from `db/repository` would drag `node:sqlite`
 * into the client chunk and fail the build.
 */
import { isCustomerState, type MarkerState } from '@/lib/zonasi/matchState'
import { validateReasonText, type ReasonResult } from '@/lib/zonasi/manage/tagging'

export type VisitVerdict = 'layak' | 'tidak_layak'

/** What a verdict is called on screen. Here rather than in a component so the
 *  table cell, the dialog and the map's detail panel cannot word the same
 *  judgement differently. */
export const VERDICT_LABEL: Record<VisitVerdict, string> = {
  layak: 'Layak dikunjungi',
  tidak_layak: 'Tidak layak dikunjungi',
}

/** Guards a form value or a JSON body, both of which can hold anything. */
export function isVisitVerdict(v: unknown): v is VisitVerdict {
  return v === 'layak' || v === 'tidak_layak'
}

/**
 * Whether the map must leave this place out entirely.
 *
 * The only rule, read by `query/zones.ts` and by /manage alike, so "gone from
 * the map" and "marked tidak layak in manage" cannot drift apart.
 *
 * A customer is never hidden, whatever the ruling says. The ruling is about
 * prospecting; a customer disappearing from the map would read as lost data.
 * The UI does not offer the buttons on a customer row, but a row can become a
 * customer after being ruled unworthy, and this is where that is settled.
 */
export function hiddenFromMap(state: MarkerState, verdict: VisitVerdict | null): boolean {
  if (isCustomerState(state)) return false
  return verdict === 'tidak_layak'
}

/**
 * Required on both verdicts, unlike `matches.reason`, which only a rejection
 * must carry. A "layak" with no reason is the kind of row that makes the next
 * operator re-do the survey: the number of reviews it was based on, or the
 * fact that someone phoned ahead, is the whole value of the decision.
 */
export function validateVisitReason(raw: unknown): ReasonResult {
  return validateReasonText(raw, {
    required: true,
    missingError: 'Alasan wajib diisi untuk setiap penilaian kelayakan.',
  })
}
```

- [ ] **Step 5: Run both test files to verify they pass**

Run: `npx vitest run lib/zonasi/visit/verdict.test.ts lib/zonasi/manage/tagging.test.ts`
Expected: PASS, including every existing tagging case — the refactor must not change a single message.

- [ ] **Step 6: Typecheck and commit**

Run: `npx tsc --noEmit`

```bash
git add lib/zonasi/visit/verdict.ts lib/zonasi/visit/verdict.test.ts lib/zonasi/manage/tagging.ts
git commit -m "feat(visit): the rules for whether a prospect is worth a visit"
```

---

### Task 2: The table and the repository

**Files:**
- Modify: `lib/zonasi/db/schema.sql` (append at the end)
- Modify: `lib/zonasi/db/repository.ts` (add beside `listPlaceScores` / `putPlaceScores`, around line 367)
- Modify: `lib/zonasi/db/repository.test.ts`

**Interfaces:**
- Consumes: `VisitVerdict` from `@/lib/zonasi/visit/verdict` (type-only).
- Produces:
  - `interface VisitRulingRow { id: number; placeId: string; verdict: VisitVerdict; reason: string; decidedAt: string }`
  - `interface VisitRulingInput { placeId: string; verdict: VisitVerdict; reason: string; decidedAt: string }`
  - `latestVisitRulings(db: DatabaseSync): Map<string, VisitRulingRow>`
  - `listVisitRulingHistory(db: DatabaseSync, placeId: string): VisitRulingRow[]` — newest first
  - `putVisitRulings(db: DatabaseSync, rows: VisitRulingInput[]): number` — all or nothing

No migration function is needed, and this is a deliberate departure from the spec, which asked for one in the shape of `migrateMatchReason`. That helper exists because `matches` gained a column after the fact; `visit_rulings` is a brand-new table, and `migrate()` already runs `schema.sql`, whose `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` serve a fresh database and an existing one identically. Step 1 proves that on a database created before the table existed.

- [ ] **Step 1: Write the failing test**

Add to `lib/zonasi/db/repository.test.ts`. Extend the existing import block from `./repository` with `latestVisitRulings, listVisitRulingHistory, putVisitRulings`, and append:

```ts
describe('visit_rulings', () => {
  const PLACE = 'vr1'
  // The table has a foreign key to places and openDb turns foreign_keys ON,
  // so a ruling needs a place to point at.
  const seed = () => upsertPlaces(db, [{
    placeId: PLACE, name: 'TOKO KACA', nameNorm: 'TOKO KACA',
    address: null, city: 'JAKARTA', provinceCode: JKT,
    lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
  } as PlaceInput])

  it('exists on a database built before the table did', () => {
    const old = openDb(':memory:')
    old.exec(`CREATE TABLE places (
      id INTEGER PRIMARY KEY AUTOINCREMENT, place_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL, name_norm TEXT NOT NULL, address TEXT, city TEXT,
      province_code TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL,
      phone TEXT, website TEXT, rating REAL, rating_count INTEGER,
      raw_types TEXT NOT NULL DEFAULT '[]', kind TEXT NOT NULL DEFAULT 'unknown',
      first_seen_at TEXT NOT NULL DEFAULT '', last_seen_at TEXT NOT NULL DEFAULT ''
    )`)
    migrate(old)
    expect(latestVisitRulings(old).size).toBe(0)
  })

  it('keeps the later ruling in force and the earlier one in history', () => {
    seed()
    putVisitRulings(db, [{
      placeId: PLACE, verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T01:00:00.000Z',
    }])
    putVisitRulings(db, [{
      placeId: PLACE, verdict: 'layak', reason: 'buka lagi, ganti nama',
      decidedAt: '2026-11-03T01:00:00.000Z',
    }])

    const inForce = latestVisitRulings(db).get(PLACE)!
    expect(inForce.verdict).toBe('layak')
    expect(inForce.reason).toBe('buka lagi, ganti nama')

    const history = listVisitRulingHistory(db, PLACE)
    expect(history.map((h) => h.verdict)).toEqual(['layak', 'tidak_layak'])
    expect(history[1].reason).toBe('sudah tutup')
  })

  it('writes a whole batch under one decidedAt', () => {
    upsertPlaces(db, [
      { ...place('b1') }, { ...place('b2') }, { ...place('b3') },
    ] as PlaceInput[])
    const n = putVisitRulings(db, ['b1', 'b2', 'b3'].map((placeId) => ({
      placeId, verdict: 'tidak_layak' as const, reason: 'bukan usaha kaca',
      decidedAt: '2026-11-02T02:00:00.000Z',
    })))
    expect(n).toBe(3)
    expect(latestVisitRulings(db).size).toBe(3)
  })

  // The whole point of one transaction: a half-applied bulk decision would
  // hide some of the selection and leave the rest, with nothing on screen to
  // say which.
  it('writes nothing when one row of a batch is invalid', () => {
    seed()
    expect(() => putVisitRulings(db, [
      { placeId: PLACE, verdict: 'layak', reason: 'ok', decidedAt: '2026-11-02T03:00:00.000Z' },
      { placeId: 'does-not-exist', verdict: 'layak', reason: 'ok', decidedAt: '2026-11-02T03:00:00.000Z' },
    ])).toThrow()
    expect(latestVisitRulings(db).size).toBe(0)
  })

  it('refuses a verdict outside the two', () => {
    seed()
    expect(() => putVisitRulings(db, [{
      placeId: PLACE,
      // The DB is the last line of defence; the action guards with
      // isVisitVerdict before it ever gets here.
      verdict: 'mungkin' as unknown as 'layak',
      reason: 'ragu', decidedAt: '2026-11-02T04:00:00.000Z',
    }])).toThrow()
    expect(latestVisitRulings(db).size).toBe(0)
  })
})
```

If `place(...)` is not in scope at that point in the file, use the literal from `seed()` with a different `placeId` instead — the file already defines a `place` helper inside one `describe` block only.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/db/repository.test.ts -t "visit_rulings"`
Expected: FAIL — `latestVisitRulings is not exported`.

- [ ] **Step 3: Add the table**

Append to `lib/zonasi/db/schema.sql`:

```sql
-- A human's answer to "is this place worth a visit at all", which is a
-- different question from `matches` ("is this the same business as a customer")
-- and from `place_scores` (the AI's guess at both).
--
-- Append-only: a change of mind inserts a new row, so the history is a
-- consequence of the write path rather than a feature bolted onto it. The
-- ruling in force for a place is its highest id.
--
-- `reason` is NOT NULL with no default, unlike `matches.reason`: every row
-- here is written by a dialog that refuses to save without one, so a blank
-- reason could only mean a bug.
CREATE TABLE IF NOT EXISTS visit_rulings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  place_id   TEXT NOT NULL REFERENCES places(place_id) ON DELETE CASCADE,
  verdict    TEXT NOT NULL CHECK (verdict IN ('layak', 'tidak_layak')),
  reason     TEXT NOT NULL,
  decided_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS visit_rulings_place ON visit_rulings(place_id, id DESC);
```

- [ ] **Step 4: Add the three repository functions**

In `lib/zonasi/db/repository.ts`, add `import type { VisitVerdict } from '@/lib/zonasi/visit/verdict'` to the type imports, and this after `putPlaceScores`:

```ts
export interface VisitRulingInput {
  placeId: string
  verdict: VisitVerdict
  reason: string
  decidedAt: string
}

export interface VisitRulingRow extends VisitRulingInput {
  id: number
}

function toVisitRuling(r: Record<string, unknown>): VisitRulingRow {
  return {
    id: Number(r.id),
    placeId: String(r.place_id),
    verdict: String(r.verdict) as VisitVerdict,
    reason: String(r.reason),
    decidedAt: String(r.decided_at),
  }
}

/**
 * The ruling in force per place: the highest id, which is the latest write.
 *
 * MAX(id) rather than MAX(decided_at): a bulk decision gives every row in it
 * the same timestamp, so ordering by time alone has ties this cannot afford.
 */
export function latestVisitRulings(db: DatabaseSync): Map<string, VisitRulingRow> {
  const rows = db.prepare(`
    SELECT * FROM visit_rulings
    WHERE id IN (SELECT MAX(id) FROM visit_rulings GROUP BY place_id)
  `).all() as Record<string, unknown>[]
  const out = new Map<string, VisitRulingRow>()
  for (const r of rows) {
    const row = toVisitRuling(r)
    out.set(row.placeId, row)
  }
  return out
}

/** Every ruling ever written for one place, newest first. Read on demand by
 *  the history dialog, never for a whole page of rows. */
export function listVisitRulingHistory(db: DatabaseSync, placeId: string): VisitRulingRow[] {
  const rows = db.prepare(
    'SELECT * FROM visit_rulings WHERE place_id = ? ORDER BY id DESC',
  ).all(placeId) as Record<string, unknown>[]
  return rows.map(toVisitRuling)
}

/**
 * Appends rulings, all or none.
 *
 * One transaction because a bulk decision is one decision: a half-applied
 * batch would hide part of the operator's selection and leave the rest, with
 * nothing on screen to say which half. The CHECK constraint and the foreign
 * key are what make a bad row throw in here rather than land.
 */
export function putVisitRulings(db: DatabaseSync, rows: VisitRulingInput[]): number {
  if (rows.length === 0) return 0
  const stmt = db.prepare(`
    INSERT INTO visit_rulings (place_id, verdict, reason, decided_at)
    VALUES (?,?,?,?)
  `)
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const r of rows) {
      stmt.run(r.placeId, r.verdict, r.reason, r.decidedAt)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return rows.length
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/db/repository.test.ts`
Expected: PASS, all cases in the file.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/db/schema.sql lib/zonasi/db/repository.ts lib/zonasi/db/repository.test.ts
git commit -m "feat(visit): an append-only table for visit rulings"
```

---

### Task 3: The map drops what a human ruled out

**Files:**
- Modify: `lib/zonasi/query/summarize.ts:18-62` (the `Marker` interface)
- Modify: `lib/zonasi/query/zones.ts:26-90` (`buildZonesPayload`, the place loop) and its customer loop
- Modify: `lib/zonasi/query/zones.test.ts`
- Modify: `lib/zonasi/analis/fixtures.ts` (`makeMarker` defaults)

**Interfaces:**
- Consumes: `hiddenFromMap`, `VisitVerdict` from Task 1; `latestVisitRulings` from Task 2.
- Produces: `Marker.visitVerdict: VisitVerdict | null` and `Marker.visitReason: string | null`, read by Task 8 (`DetailPanel`).

- [ ] **Step 1: Write the failing test**

Add to `lib/zonasi/query/zones.test.ts`. Extend its import from `@/lib/zonasi/db/repository` with `putVisitRulings`, and append inside the existing `describe('buildZonesPayload', …)`:

```ts
  it('drops a prospect ruled unworthy, and stops counting it', () => {
    addPlaces(['p1', 'p2'])
    putVisitRulings(db, [{
      placeId: 'p2', verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const p = buildZonesPayload(db)
    expect(p.markers.map((m) => m.placeId)).toEqual(['p1'])
    expect(p.provinces.find((x) => x.code === JKT)!.prospects).toBe(1)
  })

  // Whitespace is "prospects but no customers", and it drives the violet edge
  // on the zone fill. A province whose only prospect was ruled out is not
  // whitespace any more — it is a province with nothing worth visiting.
  it('clears whitespace when the last worthy prospect is ruled out', () => {
    addPlaces(['p1'])
    putVisitRulings(db, [{
      placeId: 'p1', verdict: 'tidak_layak', reason: 'tukang kaca rumahan',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(0)
    expect(p.provinces.find((x) => x.code === JKT)!.whitespace).toBe(false)
    expect(p.whitespaceCount).toBe(0)
  })

  it('carries a worthy ruling and its reason to the marker', () => {
    addPlaces(['p1'])
    putVisitRulings(db, [{
      placeId: 'p1', verdict: 'layak', reason: '340 ulasan, dekat gudang',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const m = buildZonesPayload(db).markers[0]
    expect(m.visitVerdict).toBe('layak')
    expect(m.visitReason).toBe('340 ulasan, dekat gudang')
  })

  it('leaves both fields null when nobody has ruled', () => {
    addPlaces(['p1'])
    const m = buildZonesPayload(db).markers[0]
    expect(m.visitVerdict).toBeNull()
    expect(m.visitReason).toBeNull()
  })

  // A place can be ruled unworthy and later confirmed as a customer. The
  // customer must stay on the map: the ruling was about prospecting.
  it('keeps a customer on the map despite an unworthy ruling', () => {
    upsertCustomers(db, [cust('C1')])
    addPlaces(['p1'])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 1, status: 'confirmed',
    })
    putVisitRulings(db, [{
      placeId: 'p1', verdict: 'tidak_layak', reason: 'ruled before the link',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])

    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].kind).toBe('customer')
    expect(p.provinces.find((x) => x.code === JKT)!.customers).toBe(1)
  })
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/query/zones.test.ts -t "ruled unworthy"`
Expected: FAIL — two markers come back instead of one.

- [ ] **Step 3: Add the two `Marker` fields**

In `lib/zonasi/query/summarize.ts`, add the type import and the fields at the end of `Marker`, beside `score`:

```ts
import type { VisitVerdict } from '@/lib/zonasi/visit/verdict'
```

```ts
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
```

- [ ] **Step 4: Filter in `buildZonesPayload`**

In `lib/zonasi/query/zones.ts`: add the imports,

```ts
import { listCustomers, listPlaces, listMatches, latestRun, listPlaceScores, latestVisitRulings } from '@/lib/zonasi/db/repository'
import { hiddenFromMap } from '@/lib/zonasi/visit/verdict'
```

load the rulings beside the other four reads,

```ts
  const rulings = latestVisitRulings(db)
```

and inside `for (const p of places)`, directly after `const state = markerStateOf(...)` and **before** `const linked = …`, insert:

```ts
    // Dropped before the marker exists, not filtered later: `provinces`, the
    // AreaList counts and `whitespaceCount` are all derived from `markers` by
    // summarize(), so leaving it out here is what keeps every number honest.
    // hiddenFromMap refuses customer states, so this can never remove a
    // customer, never disturb `coveredCustomers`, and never move reviewCount.
    const ruling = rulings.get(p.placeId) ?? null
    if (hiddenFromMap(state, ruling?.verdict ?? null)) continue
```

Then, in the marker literal pushed for a place, add beside `score`:

```ts
      visitVerdict: linked ? null : ruling?.verdict ?? null,
      visitReason: linked ? null : ruling?.reason ?? null,
```

And in the customer-registry marker literal (the second loop), add:

```ts
      // A customer with no scraped place has no prospecting decision to carry.
      visitVerdict: null,
      visitReason: null,
```

- [ ] **Step 5: Fix every `Marker` fixture the new fields broke**

In `lib/zonasi/analis/fixtures.ts`, add to `makeMarker`'s defaults:

```ts
    visitVerdict: null,
    visitReason: null,
```

Run: `npx tsc --noEmit`

Every remaining error is a `Marker` literal that predates these fields. Add `visitVerdict: null, visitReason: null` to each. Expect them in `lib/zonasi/export/rows.test.ts`, `lib/zonasi/client/zoneSummary.test.ts` and `app/api/export/route.test.ts`; trust the compiler's list over this one.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run lib/zonasi/query lib/zonasi/client lib/zonasi/export lib/zonasi/analis app/api/export`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/query lib/zonasi/analis/fixtures.ts lib/zonasi/export lib/zonasi/client app/api/export
git commit -m "feat(map): leave out the prospects a human ruled not worth visiting"
```

---

### Task 4: Scoring stops paying for the ruled-out

**Files:**
- Modify: `lib/zonasi/score/run.ts:60-90` (`staleCandidates`)
- Modify: `lib/zonasi/score/run.test.ts`

**Interfaces:**
- Consumes: `latestVisitRulings` (Task 2).
- Produces: no new exports. `countStale` and `scorePlaces` keep their signatures.

- [ ] **Step 1: Write the failing test**

Add to `lib/zonasi/score/run.test.ts`. Extend its repository import with `putVisitRulings`, and its `./run` import with `countStale` (the file imports only `scorePlaces` and `ScoreClient` today). The file's existing `place(placeId)` helper builds a `PlaceInput`; `countStale` reads `listPlaces`, so a fixture needs no location.

```ts
  it('does not count a place a human ruled not worth visiting', () => {
    // Two unscored prospects; one of them already ruled out.
    upsertPlaces(db, [place('s1'), place('s2')])
    putVisitRulings(db, [{
      placeId: 's2', verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])
    expect(countStale(db)).toBe(1)
  })

  it('reaches a ruled-out place when a human forces it', () => {
    upsertPlaces(db, [place('s1')])
    putVisitRulings(db, [{
      placeId: 's1', verdict: 'tidak_layak', reason: 'sudah tutup',
      decidedAt: '2026-11-02T00:00:00.000Z',
    }])
    expect(countStale(db, { force: true })).toBe(1)
  })
```


- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/score/run.test.ts -t "ruled not worth"`
Expected: FAIL — `countStale` returns 2.

- [ ] **Step 3: Add the guard**

In `lib/zonasi/score/run.ts`, extend the repository import with `latestVisitRulings`, add `import { hiddenFromMap } from '@/lib/zonasi/visit/verdict'`, and inside `staleCandidates`, load the rulings beside `customerIds`:

```ts
  const rulings = latestVisitRulings(db)
```

then, in the `for (const p of places)` loop, right after the `isCustomerState(state)` guard:

```ts
    // A human has already answered the question this model is asked. Paying
    // Opus to re-judge it buys an answer nobody will read — the same reason
    // customers are skipped above. `force` still reaches it, because that is
    // a human asking for exactly this.
    if (!force && hiddenFromMap(state, rulings.get(p.placeId)?.verdict ?? null)) continue
```

`force` is already a parameter of `staleCandidates`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run lib/zonasi/score`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/score/run.ts lib/zonasi/score/run.test.ts
git commit -m "feat(score): stop paying to re-judge a place a human ruled out"
```

---

### Task 5: Counts, filter, and the two server actions

**Files:**
- Modify: `lib/zonasi/manage/summary.ts:83-141`
- Modify: `lib/zonasi/manage/summary.test.ts`
- Modify: `app/manage/actions.ts` (append)

**Interfaces:**
- Consumes: `VisitVerdict`, `isVisitVerdict`, `validateVisitReason` (Task 1); `putVisitRulings`, `listVisitRulingHistory`, `VisitRulingRow` (Task 2).
- Produces:
  - `VISIT_FILTERS = ['layak', 'tidak-layak', 'belum'] as const` in `manage/summary.ts`
  - `summarizeVisits(rows, rulings): { layak: number; tidakLayak: number; belum: number }`
  - `filterByVerdict<T extends { placeId: string }>(rows: T[], filter: string, rulings: Map<string, { verdict: VisitVerdict }>): T[]`
  - `setVisitVerdict(form: FormData): Promise<TagResult>` in `app/manage/actions.ts`
  - `visitHistory(placeId: string): Promise<VisitRulingRow[]>`

Note the URL value `tidak-layak` (hyphen) versus the stored verdict `tidak_layak` (underscore). The hyphen is for the address bar; the underscore is the column value. `filterByVerdict` is the only place that maps one to the other.

- [ ] **Step 1: Write the failing test**

Add to `lib/zonasi/manage/summary.test.ts`:

```ts
import { filterByVerdict, summarizeVisits, VISIT_FILTERS } from './summary'
import type { VisitVerdict } from '@/lib/zonasi/visit/verdict'

const rulingMap = (entries: [string, VisitVerdict][]) =>
  new Map(entries.map(([placeId, verdict]) => [placeId, { verdict }]))

describe('summarizeVisits', () => {
  const rows = [{ placeId: 'a' }, { placeId: 'b' }, { placeId: 'c' }, { placeId: 'd' }]
  const rulings = rulingMap([['a', 'layak'], ['b', 'tidak_layak'], ['c', 'tidak_layak']])

  it('counts each verdict and what is left undecided', () => {
    expect(summarizeVisits(rows, rulings)).toEqual({ layak: 1, tidakLayak: 2, belum: 1 })
  })

  // The invariant this file is built around: a card that says 2 and filters to
  // 1 teaches the operator to stop trusting every card on the page.
  it('agrees with the filter its card links to', () => {
    const s = summarizeVisits(rows, rulings)
    expect(filterByVerdict(rows, 'layak', rulings)).toHaveLength(s.layak)
    expect(filterByVerdict(rows, 'tidak-layak', rulings)).toHaveLength(s.tidakLayak)
    expect(filterByVerdict(rows, 'belum', rulings)).toHaveLength(s.belum)
  })
})

describe('filterByVerdict', () => {
  const rows = [{ placeId: 'a' }, { placeId: 'b' }]
  const rulings = rulingMap([['a', 'tidak_layak']])

  it('returns every row when no filter is set', () => {
    expect(filterByVerdict(rows, '', rulings)).toHaveLength(2)
    expect(filterByVerdict(rows, 'nonsense', rulings)).toHaveLength(2)
  })

  it('finds the hidden rows by their URL spelling', () => {
    expect(filterByVerdict(rows, 'tidak-layak', rulings).map((r) => r.placeId)).toEqual(['a'])
  })

  it('offers exactly the three filters the page links to', () => {
    expect([...VISIT_FILTERS]).toEqual(['layak', 'tidak-layak', 'belum'])
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/manage/summary.test.ts -t "summarizeVisits"`
Expected: FAIL — `summarizeVisits is not exported`.

- [ ] **Step 3: Add the counts and the filter**

Append to `lib/zonasi/manage/summary.ts`:

```ts
/** URL values for the Kelayakan filter. Hyphenated for the address bar; the
 *  stored verdict is `tidak_layak`, and filterByVerdict is the only place that
 *  maps between the two spellings. */
export const VISIT_FILTERS = ['layak', 'tidak-layak', 'belum'] as const

/** Just enough of a ruling for counting and filtering, so the manage screen
 *  can pass repository rows and a test can pass two-field literals. */
type Ruled = { verdict: VisitVerdict }

export interface VisitSummary {
  layak: number
  tidakLayak: number
  /** No ruling either way. */
  belum: number
}

export function summarizeVisits(
  rows: { placeId: string }[], rulings: Map<string, Ruled>,
): VisitSummary {
  const out: VisitSummary = { layak: 0, tidakLayak: 0, belum: 0 }
  for (const r of rows) {
    const verdict = rulings.get(r.placeId)?.verdict ?? null
    if (verdict === 'layak') out.layak++
    else if (verdict === 'tidak_layak') out.tidakLayak++
    else out.belum++
  }
  return out
}

export function filterByVerdict<T extends { placeId: string }>(
  rows: T[], filter: string, rulings: Map<string, Ruled>,
): T[] {
  const verdictOf = (r: T) => rulings.get(r.placeId)?.verdict ?? null
  switch (filter) {
    case 'layak': return rows.filter((r) => verdictOf(r) === 'layak')
    case 'tidak-layak': return rows.filter((r) => verdictOf(r) === 'tidak_layak')
    case 'belum': return rows.filter((r) => verdictOf(r) === null)
    default: return rows
  }
}
```

Add `import type { VisitVerdict } from '@/lib/zonasi/visit/verdict'` at the top.

- [ ] **Step 4: Add the server actions**

Append to `app/manage/actions.ts`, extending its existing imports with `putVisitRulings, listVisitRulingHistory, listPlaces, type VisitRulingRow` from `@/lib/zonasi/db/repository` (keep what is already imported) and adding:

```ts
import { isVisitVerdict, validateVisitReason } from '@/lib/zonasi/visit/verdict'
```

```ts
/**
 * Records one visit ruling, or the same ruling over a whole selection.
 *
 * `placeId` may appear more than once in the form: the selection bar sets one
 * entry per selected row, and they are written in a single transaction under
 * one `decidedAt`, because a bulk decision is one decision.
 *
 * Returns the outcome rather than `void`, for the reason `setTag` does: every
 * early return here is a case where nothing was written, and the caller must
 * not toast success over it.
 */
export async function setVisitVerdict(form: FormData): Promise<TagResult> {
  await requireSession()
  const placeIds = form.getAll('placeId').map(String).filter(Boolean)
  const verdict = String(form.get('verdict') ?? '')

  if (placeIds.length === 0) {
    return { ok: false, error: 'Tidak ada lokasi yang dipilih.' }
  }
  if (!isVisitVerdict(verdict)) {
    return { ok: false, error: 'Pilihan kelayakan tidak dikenal.' }
  }

  const checked = validateVisitReason(form.get('reason'))
  if (!checked.ok) return checked
  // validateVisitReason requires a reason, so `reason` is non-null here; the
  // shared ReasonResult type cannot express that, hence the guard.
  if (checked.reason === null) {
    return { ok: false, error: 'Alasan wajib diisi untuk setiap penilaian kelayakan.' }
  }

  const db = getDb()
  // Refused rather than silently dropped, the way resolveCustomerId refuses a
  // customer deleted since the picker listed it: a selection made against a
  // stale page must not half-apply.
  const known = new Set(listPlaces(db).map((p) => p.placeId))
  const missing = placeIds.filter((id) => !known.has(id))
  if (missing.length > 0) {
    return { ok: false, error: 'Sebagian lokasi sudah tidak ada. Muat ulang halaman.' }
  }

  const decidedAt = new Date().toISOString()
  try {
    putVisitRulings(db, placeIds.map((placeId) => ({
      placeId, verdict, reason: checked.reason!, decidedAt,
    })))
  } catch {
    return { ok: false, error: 'Gagal menyimpan penilaian.' }
  }

  revalidatePath('/manage/places')
  revalidatePath('/')
  return { ok: true }
}

/** Every ruling ever written for one place, newest first. Called when the
 *  history dialog opens, never for a whole page of rows. */
export async function visitHistory(placeId: string): Promise<VisitRulingRow[]> {
  await requireSession()
  if (!placeId) return []
  return listVisitRulingHistory(getDb(), placeId)
}
```

- [ ] **Step 5: Run the tests and typecheck**

Run: `npx vitest run lib/zonasi/manage` then `npx tsc --noEmit`
Expected: PASS and clean.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/manage/summary.ts lib/zonasi/manage/summary.test.ts app/manage/actions.ts
git commit -m "feat(manage): count, filter and record visit rulings"
```

---

### Task 6: The Kelayakan cell and its dialog

**Files:**
- Create: `components/manage/VisitControl.tsx`
- Create: `components/manage/VisitControl.test.ts`

**Interfaces:**
- Consumes: `VERDICT_LABEL`, `validateVisitReason`, `VisitVerdict` (Task 1); `REASON_MAX` from `@/lib/zonasi/manage/tagging`; `setVisitVerdict` (Task 5); `isCustomerState`, `MarkerState`; `shortDate` from `@/lib/zonasi/client/shortDate`; `StatusDot` from `./labels`.
- Produces:
  - `interface PlaceVisit { verdict: VisitVerdict; reason: string; decidedAt: string }`
  - `VISIT_COPY: Record<VisitVerdict, { title: string; label: string; placeholder: string; save: string }>`
  - `useVisitAction(placeIds: string[]): { apply(verdict, reason): Promise<TagResult>; pending: boolean }`
  - `VisitReasonDialog({ placeIds, placeName, verdict, onDone })`
  - `VisitCell({ placeId, placeName, state, visit })`
  - Task 7 reuses `useVisitAction`, `VisitReasonDialog` and `VISIT_COPY`; Task 8 adds the history dialog in this same file.

- [ ] **Step 1: Write the failing test**

Create `components/manage/VisitControl.test.ts`, mirroring `TagControl.test.ts`'s render-to-string approach:

```ts
import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The server action pulls in the database; the cell under test never calls it.
vi.mock('@/app/manage/actions', () => ({ setVisitVerdict: vi.fn(), visitHistory: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { VisitCell, VISIT_COPY, type PlaceVisit } from './VisitControl'
import type { MarkerState } from '@/lib/zonasi/matchState'

const visit = (over: Partial<PlaceVisit> = {}): PlaceVisit => ({
  verdict: 'layak', reason: 'banyak ulasan, dekat gudang',
  decidedAt: '2026-11-02T01:00:00.000Z', ...over,
})

const html = (state: MarkerState, v: PlaceVisit | null) =>
  renderToStaticMarkup(createElement(VisitCell, {
    placeId: 'P1', placeName: 'Toko Kaca', state, visit: v,
  }))

describe('VisitCell', () => {
  it('offers both decisions when nobody has ruled', () => {
    const out = html('prospect-none', null)
    expect(out).toContain('Belum diputuskan')
    expect(out).toContain('Layak')
    expect(out).toContain('Tidak layak')
  })

  it('shows a worthy ruling with its reason and date', () => {
    const out = html('prospect-none', visit())
    expect(out).toContain('Layak dikunjungi')
    expect(out).toContain('banyak ulasan, dekat gudang')
    expect(out).toContain('2 Nov')
  })

  it('shows an unworthy ruling as hidden from the map', () => {
    const out = html('prospect-rejected', visit({ verdict: 'tidak_layak', reason: 'sudah tutup' }))
    expect(out).toContain('Tidak layak dikunjungi')
    expect(out).toContain('sudah tutup')
    expect(out).toContain('Disembunyikan dari peta')
  })

  // A customer is always worth visiting, so the axis does not apply and must
  // not be offered — the same rule hiddenFromMap enforces on the map.
  it('does not offer the decision on a customer row', () => {
    const out = html('customer-confirmed', null)
    expect(out).not.toContain('Belum diputuskan')
    expect(out).not.toContain('Tidak layak')
  })
})

describe('VISIT_COPY', () => {
  it('asks why, in both directions', () => {
    expect(VISIT_COPY.layak.title).toContain('layak dikunjungi')
    expect(VISIT_COPY.tidak_layak.title).toContain('tidak layak dikunjungi')
  })

  it('marks the reason as required in both, never optional', () => {
    expect(VISIT_COPY.layak.label).not.toContain('opsional')
    expect(VISIT_COPY.tidak_layak.label).not.toContain('opsional')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/manage/VisitControl.test.ts`
Expected: FAIL — cannot resolve `./VisitControl`.

- [ ] **Step 3: Write `components/manage/VisitControl.tsx`**

```tsx
'use client'

import { useState, useTransition } from 'react'
import { Ban, Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { setVisitVerdict } from '@/app/manage/actions'
import { isCustomerState, type MarkerState } from '@/lib/zonasi/matchState'
import { REASON_MAX, type TagResult } from '@/lib/zonasi/manage/tagging'
import {
  validateVisitReason, VERDICT_LABEL, type VisitVerdict,
} from '@/lib/zonasi/visit/verdict'
import { shortDate } from '@/lib/zonasi/client/shortDate'
import { StatusDot } from './labels'

/** The ruling in force, as the page hands it to a row. Null when nobody has
 *  ruled. `reason` is never empty: the dialog refuses to save without one. */
export interface PlaceVisit {
  verdict: VisitVerdict
  reason: string
  decidedAt: string
}

/** Exported so the wording is checked where it is written, not in a portal the
 *  test renderer cannot see. */
export const VISIT_COPY: Record<VisitVerdict, {
  title: string
  label: string
  placeholder: string
  save: string
}> = {
  layak: {
    title: 'Tandai layak dikunjungi',
    label: 'Kenapa tempat ini layak dikunjungi?',
    placeholder: 'Mis. distributor kaca lembaran, 340 ulasan, dekat gudang Cikarang…',
    save: 'Tandai layak',
  },
  tidak_layak: {
    title: 'Tandai tidak layak dikunjungi',
    label: 'Kenapa tempat ini tidak layak dikunjungi?',
    placeholder: 'Mis. sudah tutup, cuma tukang kaca rumahan, duplikat lokasi…',
    save: 'Tandai tidak layak',
  },
}

/**
 * Sends one ruling, or the same ruling over a selection, and says what
 * happened.
 *
 * Resolves with the server's own answer rather than toasting optimistically:
 * `setVisitVerdict` has several ways to write nothing — a place deleted since
 * the page rendered, a reason that fails the shared check — and reporting
 * those as success is the one failure an operator cannot see for themselves.
 */
export function useVisitAction(placeIds: string[]) {
  const [pending, start] = useTransition()

  function apply(verdict: VisitVerdict, reason: string): Promise<TagResult> {
    const fd = new FormData()
    for (const id of placeIds) fd.append('placeId', id)
    fd.set('verdict', verdict)
    fd.set('reason', reason)

    return new Promise((resolve) => {
      start(async () => {
        let res: TagResult
        try {
          res = await setVisitVerdict(fd)
        } catch {
          res = { ok: false, error: 'Gagal menyimpan' }
        }
        if (res.ok) {
          const what = VERDICT_LABEL[verdict].toLowerCase()
          toast.success(
            placeIds.length > 1
              ? `${placeIds.length} lokasi ditandai ${what}`
              : `Ditandai ${what}`,
          )
        } else {
          toast.error(res.error)
        }
        resolve(res)
      })
    })
  }

  return { apply, pending }
}

/**
 * Asks why, then records the ruling. Required on both verdicts, unlike the tag
 * dialog, where only a rejection must be justified.
 *
 * Mounted only while open, so every open starts from an empty box.
 */
export function VisitReasonDialog({
  placeIds, placeName, verdict, onDone,
}: {
  placeIds: string[]
  /** One place's name, or "N lokasi" for a selection. */
  placeName: string
  verdict: VisitVerdict
  onDone: () => void
}) {
  const [reason, setReason] = useState('')
  const { apply, pending } = useVisitAction(placeIds)
  const copy = VISIT_COPY[verdict]
  // The same function the server action calls, so the button is dead in
  // exactly the cases the action would refuse — including a reason past
  // REASON_MAX, which no separate client check would have caught.
  const checked = validateVisitReason(reason)
  const problem = checked.ok ? null : checked.error

  function save() {
    if (!checked.ok) return
    void apply(verdict, reason).then((res) => {
      // A failure keeps the dialog open with the text intact: the operator
      // either has something to fix, or has typing worth not losing.
      if (res.ok) onDone()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onDone() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{placeName}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <div className="flex items-baseline justify-between">
            <Label htmlFor="visit-reason">
              {copy.label}
              <span className="text-destructive" aria-hidden> *</span>
            </Label>
            <span className="text-xs tabular-nums text-muted-foreground">
              {reason.length}/{REASON_MAX}
            </span>
          </div>
          <Textarea
            id="visit-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={REASON_MAX}
            required
            disabled={pending}
            placeholder={copy.placeholder}
            className="min-h-24"
            autoFocus
          />
          {problem && reason.length > 0 ? (
            <p className="text-xs text-destructive">{problem}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {verdict === 'tidak_layak'
                ? 'Lokasi ini akan disembunyikan dari peta, tapi datanya tetap tersimpan di sini.'
                : 'Catatan ini tampil di peta pada panel detail lokasi.'}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onDone}>Batal</Button>
          <Button
            variant={verdict === 'tidak_layak' ? 'destructive' : 'default'}
            disabled={pending || !checked.ok}
            onClick={save}
          >
            {pending ? <Loader2 className="animate-spin" /> : verdict === 'tidak_layak' ? <Ban /> : <Check />}
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The Kelayakan cell.
 *
 * Branches on `state` before anything else: a customer is always worth
 * visiting, so the axis does not apply and offering the buttons would invite a
 * decision the map would then ignore. Same rule as `hiddenFromMap`.
 */
export function VisitCell({
  placeId, placeName, state, visit,
}: {
  placeId: string
  placeName: string
  state: MarkerState
  visit: PlaceVisit | null
}) {
  const [asking, setAsking] = useState<VisitVerdict | null>(null)

  if (isCustomerState(state)) {
    return <span className="text-sm text-muted-foreground">—</span>
  }

  if (visit) {
    const decided = shortDate(visit.decidedAt)
    const unworthy = visit.verdict === 'tidak_layak'
    return (
      <div className="min-w-0">
        <StatusDot
          color={unworthy ? 'var(--muted-foreground)' : 'var(--marker-prospect)'}
          label={VERDICT_LABEL[visit.verdict]}
        />
        <p className="mt-0.5 line-clamp-2 pl-3.5 text-xs leading-snug" title={visit.reason}>
          {visit.reason}
        </p>
        <p className="mt-0.5 truncate pl-3.5 text-[11px] text-muted-foreground">
          {[decided, unworthy && 'Disembunyikan dari peta'].filter(Boolean).join(' · ')}
        </p>
      </div>
    )
  }

  return (
    <div className="min-w-0">
      <StatusDot color="var(--muted-foreground)" label="Belum diputuskan" />
      <div className="mt-1 flex items-center gap-1 pl-3.5">
        <Button
          size="xs" variant="outline"
          onClick={() => setAsking('layak')}
          aria-label={`${placeName} layak dikunjungi`}
        >
          <Check /> Layak
        </Button>
        <Button
          size="xs" variant="ghost"
          onClick={() => setAsking('tidak_layak')}
          aria-label={`${placeName} tidak layak dikunjungi`}
        >
          <Ban /> Tidak layak
        </Button>
      </div>
      {asking && (
        <VisitReasonDialog
          placeIds={[placeId]}
          placeName={placeName}
          verdict={asking}
          onDone={() => setAsking(null)}
        />
      )}
    </div>
  )
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run components/manage/VisitControl.test.ts`
Expected: PASS. `shortDate` formats that timestamp as `2 Nov 2026` (`Intl` with `id-ID`, day numeric / month short / year numeric), which is why `toContain('2 Nov')` holds.

- [ ] **Step 5: Commit**

```bash
git add components/manage/VisitControl.tsx components/manage/VisitControl.test.ts
git commit -m "feat(manage): a Kelayakan cell that asks why before it saves"
```

---

### Task 7: Wire it into the table and the page

**Files:**
- Modify: `components/manage/PlaceTable.tsx` (row type, head, body, filter chip)
- Modify: `app/manage/(app)/places/page.tsx`

**Interfaces:**
- Consumes: `VisitCell`, `PlaceVisit` (Task 6); `VISIT_FILTERS`, `summarizeVisits`, `filterByVerdict` (Task 5); `latestVisitRulings` (Task 2).
- Produces: `PlaceTableRow.visit: PlaceVisit | null`, `PlaceTable`'s new `kelayakan: string` prop, and the `?kelayakan=` URL param. Task 8 adds the history dialog to the same cell.

- [ ] **Step 1: Add the column to the table**

In `components/manage/PlaceTable.tsx`:

Add the import:

```tsx
import { VisitCell, type PlaceVisit } from './VisitControl'
```

Add to `PlaceTableRow`:

```tsx
  /** The visit ruling in force, or null. Null on a customer row too, where the
   *  cell renders an em dash rather than an offer. */
  visit: PlaceVisit | null
```

Add to the component's props, beside `tag: string`:

```tsx
  kelayakan: string
```

Add the filter label map beside `TAG_FILTER_LABEL`:

```tsx
export const VISIT_FILTER_LABEL: Record<string, string> = {
  layak: 'Layak dikunjungi',
  'tidak-layak': 'Tidak layak dikunjungi',
  belum: 'Kelayakan belum diputuskan',
}
```

Include it in `clearAll` and in the chips:

```tsx
  const clearAll = () => push({ q: null, prov: null, kind: null, tag: null, kelayakan: null, page: null })
```

```tsx
  if (kelayakan) {
    filters.push({
      label: VISIT_FILTER_LABEL[kelayakan] ?? kelayakan,
      clear: () => push({ kelayakan: null, page: null }),
    })
  }
```

Add the header cell after `<TableHead className="hidden lg:table-cell">Alasan</TableHead>`:

```tsx
                <TableHead className="hidden xl:table-cell">Kelayakan</TableHead>
```

And the body cell after the `TagReason` cell:

```tsx
                  <TableCell className="hidden max-w-[240px] xl:table-cell">
                    <VisitCell
                      placeId={row.placeId}
                      placeName={row.name}
                      state={row.tag?.state ?? 'prospect-none'}
                      visit={row.visit}
                    />
                  </TableCell>
```

`row.tag?.state ?? 'prospect-none'` is the same default the rest of this file uses for a row with no match: no match row means no customer, which is `prospect-none`.

- [ ] **Step 2: Feed it from the page**

In `app/manage/(app)/places/page.tsx`:

Add to the imports:

```tsx
import { listCustomers, listMatches, listPlaces, latestVisitRulings } from '@/lib/zonasi/db/repository'
import { filterByVerdict, filterPlaces, PLACE_TAGS, summarizePlaces, summarizeVisits, VISIT_FILTERS } from '@/lib/zonasi/manage/summary'
import { CircleHelp, Crosshair, EyeOff, Sparkles, Store, UserCheck, UserX } from 'lucide-react'
```

Add `kelayakan?: string` to `Params`, and after the `tag` line:

```tsx
  const kelayakan = sp.kelayakan && (VISIT_FILTERS as readonly string[]).includes(sp.kelayakan)
    ? sp.kelayakan
    : ''
```

Load the rulings beside the matches:

```tsx
  const rulings = latestVisitRulings(db)
```

Count them over the same `scoped` rows the other cards count, and apply both filters to the page:

```tsx
  const v = summarizeVisits(scoped, rulings)
  const page = paginate(
    filterByVerdict(filterPlaces(scoped, tag, matchByPlace, customerIds), kelayakan, rulings),
    Number(sp.page ?? 1),
    PER_PAGE,
  )
```

Teach `href` to keep the kelayakan filter when a tag card is clicked, and add a second helper for the new card:

```tsx
  const href = (next: string) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (prov) params.set('prov', prov)
    if (kind) params.set('kind', kind)
    if (kelayakan) params.set('kelayakan', kelayakan)
    if (next && next !== tag) params.set('tag', next)
    const qs = params.toString()
    return qs ? `/manage/places?${qs}` : '/manage/places'
  }

  const visitHref = (next: string) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (prov) params.set('prov', prov)
    if (kind) params.set('kind', kind)
    if (tag) params.set('tag', tag)
    if (next && next !== kelayakan) params.set('kelayakan', next)
    const qs = params.toString()
    return qs ? `/manage/places?${qs}` : '/manage/places'
  }
```

Add the card to the grid (change the grid's `xl:grid-cols-6` to `xl:grid-cols-7` so seven cards still sit on one row):

```tsx
          <StatCard
            label="Tidak Layak"
            value={v.tidakLayak}
            icon={EyeOff}
            hint="Disembunyikan dari peta"
            href={visitHref('tidak-layak')}
            active={kelayakan === 'tidak-layak'}
          />
```

Pass the per-row ruling and the filter to the table — inside `rows={page.rows.map(...)}`, beside `tag:`:

```tsx
            visit: rulings.get(p.placeId)
              ? {
                  verdict: rulings.get(p.placeId)!.verdict,
                  reason: rulings.get(p.placeId)!.reason,
                  decidedAt: rulings.get(p.placeId)!.decidedAt,
                }
              : null,
```

and beside `tag={tag}`:

```tsx
        kelayakan={kelayakan}
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean. Any error here is a `PlaceTableRow` literal or a `PlaceTable` call missing one of the two new fields.

- [ ] **Step 4: Run the suite**

Run: `npx vitest run components/manage lib/zonasi/manage`
Expected: PASS.

- [ ] **Step 5: Check it in the running app**

Run: `npm run dev`, sign in to `/manage/places`, and confirm all five:

1. The Kelayakan column shows "Belum diputuskan" with both buttons on a prospect row, and `—` on a Customer MGF row.
2. "Tidak layak" refuses to save with an empty reason, and saves with one.
3. The row now reads "Tidak layak dikunjungi · Disembunyikan dari peta" with the reason.
4. The "Tidak Layak" card reads 1 and its click filters to exactly that row.
5. On `/`, that pin is gone and the province's prospect count fell by exactly one.

- [ ] **Step 6: Commit**

```bash
git add components/manage/PlaceTable.tsx "app/manage/(app)/places/page.tsx"
git commit -m "feat(manage): a Kelayakan column, its filter and its card"
```

---

### Task 8: Multi-select, and the history

**Files:**
- Modify: `components/manage/PlaceTable.tsx` (checkbox column, selection bar)
- Modify: `components/manage/VisitControl.tsx` (history dialog, trigger in the cell)
- Modify: `components/manage/VisitControl.test.ts`
- Modify: `components/zonasi/DetailPanel.tsx:95`

**Interfaces:**
- Consumes: `useVisitAction`, `VisitReasonDialog` (Task 6); `visitHistory` (Task 5); `Marker.visitVerdict` / `visitReason` (Task 3).
- Produces: `VisitHistoryDialog({ placeId, placeName, onDone })` in `VisitControl.tsx`.

- [ ] **Step 1: Write the failing test**

Append to `components/manage/VisitControl.test.ts`:

```ts
import { SelectionBar } from './VisitControl'

const barHtml = (count: number) =>
  renderToStaticMarkup(createElement(SelectionBar, {
    placeIds: Array.from({ length: count }, (_, i) => `P${i + 1}`),
    onDone: () => {},
  }))

describe('SelectionBar', () => {
  it('says how many rows the next decision covers', () => {
    expect(barHtml(12)).toContain('12 dipilih')
  })

  it('offers both decisions for the selection', () => {
    const out = barHtml(2)
    expect(out).toContain('Tandai layak')
    expect(out).toContain('Tandai tidak layak')
  })

  it('renders nothing when nothing is selected', () => {
    expect(barHtml(0)).toBe('')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run components/manage/VisitControl.test.ts -t "SelectionBar"`
Expected: FAIL — `SelectionBar` is not exported.

- [ ] **Step 3: Add the selection bar and the history dialog**

Append to `components/manage/VisitControl.tsx` (and add `History` to the lucide import, plus `useEffect` to the React import):

```tsx
/**
 * The bar that appears once rows are ticked. One reason covers the whole
 * selection, written in one transaction — a bulk decision is one decision.
 */
export function SelectionBar({
  placeIds, onDone,
}: {
  placeIds: string[]
  /** Called after a successful write, so the caller can clear its ticks. */
  onDone: () => void
}) {
  const [asking, setAsking] = useState<VisitVerdict | null>(null)

  if (placeIds.length === 0) return null

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2">
      <span className="text-sm font-medium tabular-nums">{placeIds.length} dipilih</span>
      <div className="flex items-center gap-1">
        <Button size="xs" variant="outline" onClick={() => setAsking('layak')}>
          <Check /> Tandai layak
        </Button>
        <Button size="xs" variant="ghost" onClick={() => setAsking('tidak_layak')}>
          <Ban /> Tandai tidak layak
        </Button>
      </div>
      {asking && (
        <VisitReasonDialog
          placeIds={placeIds}
          placeName={`${placeIds.length} lokasi`}
          verdict={asking}
          onDone={() => { setAsking(null); onDone() }}
        />
      )}
    </div>
  )
}

/** Every ruling this place ever carried, newest first. Fetched when the dialog
 *  opens — the way CustomerPicker fetches customers — rather than shipped for
 *  every row of every page. */
export function VisitHistoryDialog({
  placeId, placeName, onDone,
}: {
  placeId: string
  placeName: string
  onDone: () => void
}) {
  const [rows, setRows] = useState<PlaceVisit[] | null>(null)

  useEffect(() => {
    void visitHistory(placeId).then((h) => setRows(h.map((r) => ({
      verdict: r.verdict, reason: r.reason, decidedAt: r.decidedAt,
    }))))
  }, [placeId])

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onDone() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Riwayat kelayakan</DialogTitle>
          <DialogDescription>{placeName}</DialogDescription>
        </DialogHeader>

        {rows === null ? (
          <p className="text-sm text-muted-foreground">Memuat…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Belum ada keputusan.</p>
        ) : (
          <ol className="space-y-3">
            {rows.map((r, i) => (
              <li key={i} className="border-l-2 border-border pl-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] font-medium">{VERDICT_LABEL[r.verdict]}</span>
                  <span className="text-[11px] text-muted-foreground">{shortDate(r.decidedAt)}</span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed">{r.reason}</p>
              </li>
            ))}
          </ol>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onDone}>Tutup</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
```

Add `visitHistory` to the `@/app/manage/actions` import at the top of the file.

In `VisitCell`, add a second piece of state and a trigger inside the `if (visit)` branch, so a decided row can show its past:

```tsx
  const [history, setHistory] = useState(false)
```

```tsx
        <button
          type="button"
          onClick={() => setHistory(true)}
          className="mt-1 ml-3.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
        >
          <History className="size-3" aria-hidden /> Riwayat
        </button>
        {history && (
          <VisitHistoryDialog
            placeId={placeId}
            placeName={placeName}
            onDone={() => setHistory(false)}
          />
        )}
```

- [ ] **Step 4: Add the checkboxes to the table**

This repo has no `components/ui/checkbox.tsx`, and it stays that way: `npx shadcn@latest add checkbox` would pull `@radix-ui/react-checkbox` in for two ticks that a native input does better. Add this small component at the top of `components/manage/VisitControl.tsx` instead, and export it:

```tsx
/**
 * A native checkbox, styled.
 *
 * Deliberately not a shadcn/Radix checkbox: this repo does not have one, and a
 * new dependency for a tick that the platform already renders accessibly —
 * keyboard, screen reader, indeterminate-free — is not worth the bundle.
 */
export function RowCheckbox({
  checked, disabled, onChange, label,
}: {
  checked: boolean
  disabled?: boolean
  onChange: () => void
  label: string
}) {
  return (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      aria-label={label}
      className="size-4 cursor-pointer rounded border-border accent-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-40"
    />
  )
}
```

Then in `components/manage/PlaceTable.tsx`, add the imports:

```tsx
import { RowCheckbox, SelectionBar, VisitCell, type PlaceVisit } from './VisitControl'
```

Add the state and the helpers inside the component:

```tsx
  // Ticks live per page on purpose. "Select every row matching this filter"
  // would be one click that hides thousands of places.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const selectable = rows.filter((r) => !isCustomerState(r.tag?.state ?? 'prospect-none'))
  const allTicked = selectable.length > 0 && selectable.every((r) => selected.has(r.placeId))

  const toggle = (placeId: string) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(placeId)) next.delete(placeId)
    else next.add(placeId)
    return next
  })
  const toggleAll = () => setSelected(
    allTicked ? new Set() : new Set(selectable.map((r) => r.placeId)),
  )
```

Add `import { isCustomerState } from '@/lib/zonasi/matchState'`.

Put the bar directly above the table, inside the header `div` that already holds the chips:

```tsx
        <SelectionBar
          placeIds={[...selected]}
          onDone={() => setSelected(new Set())}
        />
```

Add the header cell as the first `TableHead`:

```tsx
                <TableHead className="w-10 pl-4">
                  <RowCheckbox
                    checked={allTicked}
                    onChange={toggleAll}
                    label="Pilih semua lokasi di halaman ini"
                  />
                </TableHead>
```

and change the existing `<TableHead className="pl-4">Nama usaha</TableHead>` to `<TableHead>Nama usaha</TableHead>`.

Add the matching body cell as the first `TableCell` of each row, and drop `pl-4` from the name cell:

```tsx
                  <TableCell className="w-10 pl-4">
                    <RowCheckbox
                      checked={selected.has(row.placeId)}
                      disabled={isCustomerState(row.tag?.state ?? 'prospect-none')}
                      onChange={() => toggle(row.placeId)}
                      label={`Pilih ${row.name}`}
                    />
                  </TableCell>
```

- [ ] **Step 5: Add the line to the map's detail panel**

In `components/zonasi/DetailPanel.tsx`, directly after the `<ProspectScore …/>` line (currently line 95). No date: the payload carries no ruling timestamp, and inventing a third field for one would be payload nobody reads.

```tsx
      {!isCustomer && marker.visitVerdict === 'layak' && marker.visitReason && (
        <p className="mb-4 text-[11px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Dinilai layak dikunjungi.</span>{' '}
          {marker.visitReason}
        </p>
      )}
```

- [ ] **Step 6: Run everything and typecheck**

Run: `npx tsc --noEmit` then `npx vitest run`
Expected: clean, and PASS except the four known pre-existing failures named in Global Constraints.

- [ ] **Step 7: Check it in the running app**

Run `npm run dev` and confirm:

1. Ticking three prospect rows shows "3 dipilih"; a Customer MGF row's checkbox is disabled.
2. "Tandai tidak layak" with one reason writes all three, and the ticks clear.
3. "Riwayat" on a row that changed its mind lists both decisions, newest first.
4. On `/`, a prospect ruled worthy shows "Dinilai layak dikunjungi." plus its reason in the detail panel.

- [ ] **Step 8: Commit**

```bash
git add components/manage/VisitControl.tsx components/manage/VisitControl.test.ts components/manage/PlaceTable.tsx components/zonasi/DetailPanel.tsx
git commit -m "feat(manage): rule on many places at once, and keep the history"
```

---

## Self-Review

**Spec coverage**

| Spec section | Task |
|---|---|
| Data model (`visit_rulings`, append-only, MAX(id), CHECK, index) | 2 |
| `visit/verdict.ts`, `hiddenFromMap`, `validateReasonText` extraction | 1 |
| Repository reads/writes, one transaction | 2 |
| Map filtering, three invariants, `Marker` fields | 3 |
| Scoring skip, `force` override | 4 |
| Count card, `?kelayakan=` filter | 5, 7 |
| Kelayakan cell, dialog, required reason both ways | 6 |
| Multi-select, page-only select-all, one shared reason | 8 |
| History on demand | 8 |
| `DetailPanel` line | 8 |
| Error handling (missing place, bad verdict, bad reason, failed batch) | 2, 5 |
| Testing plan items 1–6 | 1, 2, 3, 4, 5, 6, 8 |
| Manual check | 7 (partly), 8 |

**Deliberate departures from the spec**, both noted inline where they occur:

- No `migrateVisitRulings`: a new table arrives through `schema.sql`'s `CREATE TABLE IF NOT EXISTS`, and Task 2's first test proves it on an old database. `migrateMatchReason` exists only because `matches` gained a *column*.
- The map's "Dinilai layak" line carries no date, because the payload carries no ruling timestamp and the spec's UI section never asked for one. Adding a third field for it would be payload nobody reads.
- The multi-select ticks are a native `<input type="checkbox">` in a local `RowCheckbox`, not a new shadcn/Radix component: this repo has no `components/ui/checkbox.tsx`, and the platform already renders a tick accessibly.

**Placeholder scan:** none. Every code step holds the code to paste; the two places that defer to the compiler (Task 3 Step 5, Task 7 Step 3) name the files to expect and the exact two fields to add.

**Type consistency:** `VisitVerdict` is the stored spelling (`tidak_layak`) everywhere, and `tidak-layak` appears only as a URL value, converted in `filterByVerdict` alone. `PlaceVisit` (UI) and `VisitRulingRow` (DB) are distinct on purpose: the UI type carries no `id`, and Task 7 maps between them explicitly. `useVisitAction(placeIds: string[])` takes an array in both its callers, the cell passing `[placeId]`.
