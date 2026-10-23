# AI Prospect Scoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every scraped prospect an AI judgement — what kind of business it really is, with a confidence, and how worth a visit it is — stored in the database and shown in the detail card.

**Architecture:** A new `place_scores` table holds the judgement, keyed by `place_id`, written by nothing but the scorer (the scraper only ever writes `places`, so a score survives every re-scrape). A pure module `lib/zonasi/score/` decides who is stale, builds one request per 25 prospects, and parses the reply; only `run.ts` touches the network, through a client seam a fake can drive. Three callers drive it: the tail of a scrape run, a bounded top-up behind the green Refresh button, and a one-off backfill script. The zones payload carries a trimmed score onto each prospect marker, so the card reads it with no extra fetch.

**Tech Stack:** TypeScript, Next.js 16 (App Router), `node:sqlite` (`DatabaseSync`), `@anthropic-ai/sdk` 0.124.0, vitest, Tailwind v4 with the project's OKLCH tokens.

**Spec:** `docs/superpowers/specs/2026-10-22-ai-prospect-scoring-design.md`

## Global Constraints

- Model is `claude-opus-5-5`. **Never send a `thinking` parameter** — on this model thinking is always on, and both `{type:'disabled'}` and `budget_tokens` return a 400.
- Never use `tool_choice` to force JSON on this model (400). The reply shape is constrained with `output_config.format` of type `json_schema`, verified present in `@anthropic-ai/sdk@0.124.0` (`OutputConfig`/`JSONOutputFormat` in `resources/messages/messages.d.ts`).
- `output_config.effort` is `'low'` for this workload, set explicitly — the model's default is `'medium'`.
- `lib/zonasi/score/contract.ts` must not import the Anthropic SDK: it is reached from browser code through `summarize.ts`. Same rule, same reason, as `lib/zonasi/analis/contract.ts`.
- No test may call the real API. Every network-touching test drives a fake client.
- UI copy is Indonesian. Code comments are English, and say *why*, not *what* — match the surrounding files.
- Score bands never rely on colour alone: the word and the number always appear together.
- `BATCH_SIZE = 25`, `TOP_UP_LIMIT = 25` (exactly one request per Refresh click — see Task 9), `PROMPT_VERSION = 1`.

---

### Task 1: `place_scores` table and repository access

**Files:**
- Modify: `lib/zonasi/db/schema.sql` (append)
- Create: `lib/zonasi/score/contract.ts`
- Modify: `lib/zonasi/db/repository.ts` (add two functions near `listMatches`)
- Test: `lib/zonasi/db/repository.test.ts` (append cases)

**Interfaces:**
- Consumes: `openDb`, `migrate`, `upsertPlaces`, `PlaceInput` from `lib/zonasi/db/repository.ts`.
- Produces: `BusinessType`, `PlaceScore`, `PlaceScoreRow`, `MarkerScore`, `MODEL`, `PROMPT_VERSION`, `BATCH_SIZE`, `TOP_UP_LIMIT`, `MAX_TOKENS` from `lib/zonasi/score/contract.ts`; `listPlaceScores(db): Map<string, PlaceScoreRow>` and `putPlaceScores(db, rows: PlaceScoreRow[]): number` from the repository.

- [ ] **Step 1: Write the contract**

Create `lib/zonasi/score/contract.ts`:

```ts
/**
 * The shared vocabulary of prospect scoring.
 *
 * Free of any Anthropic SDK import on purpose: `MarkerScore` reaches the
 * browser through `query/summarize.ts`, and importing the server SDK here
 * would ship it to the client. Same rule as `analis/contract.ts`.
 */

/** Opus 5.5. Never send `thinking` with it — always on; `disabled` is a 400. */
export const MODEL = 'claude-opus-5-5'

/** Bumped by hand when RUBRIC or SCORE_SCHEMA changes. Older rows re-score. */
export const PROMPT_VERSION = 1

/** Prospects per request. */
export const BATCH_SIZE = 25

/** One request per Refresh click, so a free button never hangs for minutes. */
export const TOP_UP_LIMIT = 25

/** 25 items of ~80 tokens, with headroom for thinking, which is always on. */
export const MAX_TOKENS = 8000

export type BusinessType = 'distributor' | 'processor' | 'retail' | 'not_glass'

/** Exactly the fields the model is shown. The hash is taken over these, so a
 *  change to a field it never sees does not force a re-score. */
export interface ScoreInput {
  placeId: string
  name: string
  types: string[]
  rating: number | null
  ratingCount: number | null
  city: string | null
  address: string | null
  hasWebsite: boolean
  hasPhone: boolean
}

/** What the model returns, per prospect. */
export interface PlaceScore {
  placeId: string
  businessType: BusinessType
  typeConfidence: number
  visitScore: number
  reason: string
}

/** The stored shape: the judgement plus what produced it. */
export interface PlaceScoreRow extends PlaceScore {
  model: string
  promptVersion: number
  inputHash: string
  scoredAt: string
}

/** What travels to the browser on a marker. `inputHash` and `model` are left
 *  behind deliberately: 2,315 hashes is 150KB of payload nobody reads. */
export interface MarkerScore {
  businessType: BusinessType
  typeConfidence: number
  visitScore: number
  reason: string
  scoredAt: string
}
```

- [ ] **Step 2: Append the DDL to `lib/zonasi/db/schema.sql`**

```sql
-- Written only by lib/zonasi/score, never by the scraper, for the same reason
-- `matches` is its own table: a sweep rewrites `places` wholesale, and a
-- judgement must outlive that.
--
-- `input_hash` is a hash of exactly the fields sent to the model, and
-- `prompt_version` of the rubric that produced the numbers. Together they
-- define staleness, which is what keeps a re-run from paying for work already
-- done.
CREATE TABLE IF NOT EXISTS place_scores (
  place_id        TEXT PRIMARY KEY REFERENCES places(place_id) ON DELETE CASCADE,
  business_type   TEXT NOT NULL,
  type_confidence INTEGER NOT NULL,
  visit_score     INTEGER NOT NULL,
  reason          TEXT NOT NULL,
  model           TEXT NOT NULL,
  prompt_version  INTEGER NOT NULL,
  input_hash      TEXT NOT NULL,
  scored_at       TEXT NOT NULL
);
```

- [ ] **Step 3: Write the failing repository test**

Append to `lib/zonasi/db/repository.test.ts` (and add `listPlaceScores, putPlaceScores` to the import list at the top of that file):

```ts
describe('place scores', () => {
  const row = {
    placeId: 'p1',
    businessType: 'processor' as const,
    typeConfidence: 82,
    visitScore: 71,
    reason: 'Nama menyebut tempered.',
    model: 'claude-opus-5-5',
    promptVersion: 1,
    inputHash: 'abc',
    scoredAt: '2026-10-22T00:00:00.000Z',
  }

  function place(placeId: string): PlaceInput {
    return {
      placeId, name: 'KACA TEMPERED JAYA', nameNorm: 'KACA TEMPERED JAYA',
      address: 'JL TEST', city: 'BANDUNG', provinceCode: JABAR,
      lat: -6.9, lng: 107.6, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }
  }

  it('round-trips a score', () => {
    upsertPlaces(db, [place('p1')])
    expect(putPlaceScores(db, [row])).toBe(1)
    expect(listPlaceScores(db).get('p1')).toEqual(row)
  })

  it('replaces the score for a place that is scored again', () => {
    upsertPlaces(db, [place('p1')])
    putPlaceScores(db, [row])
    putPlaceScores(db, [{ ...row, visitScore: 10, inputHash: 'def' }])
    const stored = listPlaceScores(db).get('p1')
    expect(stored?.visitScore).toBe(10)
    expect(stored?.inputHash).toBe('def')
    expect(listPlaceScores(db).size).toBe(1)
  })

  it('returns an empty map when nothing is scored', () => {
    expect(listPlaceScores(db).size).toBe(0)
  })
})
```

- [ ] **Step 4: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/db/repository.test.ts`
Expected: FAIL — `listPlaceScores is not exported` / import error.

- [ ] **Step 5: Implement the two repository functions**

Add to `lib/zonasi/db/repository.ts`, directly after `listMatches`, and add
`import type { PlaceScoreRow, BusinessType } from '@/lib/zonasi/score/contract'`
to the imports:

```ts
export function listPlaceScores(db: DatabaseSync): Map<string, PlaceScoreRow> {
  const rows = db.prepare('SELECT * FROM place_scores').all() as Record<string, unknown>[]
  const out = new Map<string, PlaceScoreRow>()
  for (const r of rows) {
    out.set(String(r.place_id), {
      placeId: String(r.place_id),
      businessType: String(r.business_type) as BusinessType,
      typeConfidence: Number(r.type_confidence),
      visitScore: Number(r.visit_score),
      reason: String(r.reason),
      model: String(r.model),
      promptVersion: Number(r.prompt_version),
      inputHash: String(r.input_hash),
      scoredAt: String(r.scored_at),
    })
  }
  return out
}

export function putPlaceScores(db: DatabaseSync, rows: PlaceScoreRow[]): number {
  const stmt = db.prepare(`
    INSERT INTO place_scores
      (place_id, business_type, type_confidence, visit_score, reason,
       model, prompt_version, input_hash, scored_at)
    VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(place_id) DO UPDATE SET
      business_type=excluded.business_type,
      type_confidence=excluded.type_confidence,
      visit_score=excluded.visit_score, reason=excluded.reason,
      model=excluded.model, prompt_version=excluded.prompt_version,
      input_hash=excluded.input_hash, scored_at=excluded.scored_at
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.placeId, r.businessType, r.typeConfidence, r.visitScore, r.reason,
             r.model, r.promptVersion, r.inputHash, r.scoredAt)
    n++
  }
  return n
}
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/db/repository.test.ts`
Expected: PASS, all cases.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/db/schema.sql lib/zonasi/db/repository.ts lib/zonasi/db/repository.test.ts lib/zonasi/score/contract.ts
git commit -m "feat(score): add place_scores table and repository access"
```

---

### Task 2: Score inputs and their hash

**Files:**
- Create: `lib/zonasi/score/input.ts`
- Test: `lib/zonasi/score/input.test.ts`

**Interfaces:**
- Consumes: `ScoreInput` from `contract.ts`; `PlaceRow` from `lib/zonasi/db/repository.ts`.
- Produces: `toScoreInput(p: PlaceRow): ScoreInput`, `hashInput(i: ScoreInput): string`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/score/input.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { toScoreInput, hashInput } from './input'
import type { PlaceRow } from '@/lib/zonasi/db/repository'

function place(over: Partial<PlaceRow> = {}): PlaceRow {
  return {
    id: 1, placeId: 'p1', name: 'CV SINAR KACA', nameNorm: 'CV SINAR KACA',
    address: 'JL MERDEKA 1', city: 'BANDUNG', provinceCode: 'jawa-barat',
    lat: -6.9, lng: 107.6, phone: '022-1234', website: 'https://x.test',
    rating: 4.5, ratingCount: 12, rawTypes: ['hardware_store', 'store'],
    kind: 'unknown', firstSeenAt: 'x', lastSeenAt: 'y',
    kabCode: null, kecCode: null, located: 'none',
    ...over,
  } as PlaceRow
}

describe('toScoreInput', () => {
  it('carries only the fields the model is shown, with types sorted', () => {
    expect(toScoreInput(place())).toEqual({
      placeId: 'p1',
      name: 'CV SINAR KACA',
      types: ['hardware_store', 'store'],
      rating: 4.5,
      ratingCount: 12,
      city: 'BANDUNG',
      address: 'JL MERDEKA 1',
      hasWebsite: true,
      hasPhone: true,
    })
  })

  it('reports absent contact details as false, not as the value', () => {
    const i = toScoreInput(place({ website: null, phone: null }))
    expect(i.hasWebsite).toBe(false)
    expect(i.hasPhone).toBe(false)
  })
})

describe('hashInput', () => {
  it('is stable across raw_types order', () => {
    const a = toScoreInput(place({ rawTypes: ['store', 'hardware_store'] }))
    const b = toScoreInput(place({ rawTypes: ['hardware_store', 'store'] }))
    expect(hashInput(a)).toBe(hashInput(b))
  })

  it('changes when a field the model sees changes', () => {
    const base = hashInput(toScoreInput(place()))
    expect(hashInput(toScoreInput(place({ name: 'CV SINAR KACA JAYA' })))).not.toBe(base)
    expect(hashInput(toScoreInput(place({ ratingCount: 13 })))).not.toBe(base)
  })

  it('ignores a change to a field the model never sees', () => {
    const base = hashInput(toScoreInput(place()))
    expect(hashInput(toScoreInput(place({ lat: 1, lastSeenAt: 'z' })))).toBe(base)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/score/input.test.ts`
Expected: FAIL — cannot resolve `./input`.

- [ ] **Step 3: Implement**

Create `lib/zonasi/score/input.ts`:

```ts
import { createHash } from 'node:crypto'
import type { PlaceRow } from '@/lib/zonasi/db/repository'
import type { ScoreInput } from './contract'

/**
 * The projection of a place the model is allowed to judge on.
 *
 * Contact details become booleans rather than values: whether a business is
 * reachable is a signal about the business, while the number itself is noise
 * that would change the hash every time Google re-formats it.
 */
export function toScoreInput(p: PlaceRow): ScoreInput {
  return {
    placeId: p.placeId,
    name: p.name,
    // Sorted so Google returning the same set in a new order is not a change.
    types: [...p.rawTypes].sort(),
    rating: p.rating,
    ratingCount: p.ratingCount,
    city: p.city,
    address: p.address,
    hasWebsite: p.website !== null && p.website !== '',
    hasPhone: p.phone !== null && p.phone !== '',
  }
}

/**
 * Hashed over an ordered array, never over the object: JSON.stringify follows
 * insertion order, so two equal inputs built by different code paths would
 * otherwise hash differently.
 */
export function hashInput(i: ScoreInput): string {
  const canonical = JSON.stringify([
    i.name, i.types, i.rating, i.ratingCount,
    i.city, i.address, i.hasWebsite, i.hasPhone,
  ])
  return createHash('sha256').update(canonical).digest('hex')
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/score/input.test.ts`
Expected: PASS, 5 cases.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/score/input.ts lib/zonasi/score/input.test.ts
git commit -m "feat(score): project a place to what the model may judge, and hash it"
```

---

### Task 3: Selecting what is stale

**Files:**
- Create: `lib/zonasi/score/select.ts`
- Test: `lib/zonasi/score/select.test.ts`

**Interfaces:**
- Consumes: `ScoreInput`, `PlaceScoreRow`, `PROMPT_VERSION` from `contract.ts`; `hashInput` from `input.ts`.
- Produces: `selectStale(inputs: ScoreInput[], scores: Map<string, PlaceScoreRow>, limit: number, force?: boolean): ScoreInput[]`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/score/select.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { selectStale } from './select'
import { hashInput } from './input'
import { PROMPT_VERSION, type ScoreInput, type PlaceScoreRow } from './contract'

function input(placeId: string, name = 'KACA JAYA'): ScoreInput {
  return {
    placeId, name, types: ['store'], rating: null, ratingCount: null,
    city: 'BANDUNG', address: null, hasWebsite: false, hasPhone: false,
  }
}

function scored(i: ScoreInput, over: Partial<PlaceScoreRow> = {}): PlaceScoreRow {
  return {
    placeId: i.placeId, businessType: 'retail', typeConfidence: 50,
    visitScore: 50, reason: 'x', model: 'claude-opus-5-5',
    promptVersion: PROMPT_VERSION, inputHash: hashInput(i),
    scoredAt: '2026-10-22T00:00:00.000Z',
    ...over,
  }
}

describe('selectStale', () => {
  it('selects a place that has never been scored', () => {
    const a = input('p1')
    expect(selectStale([a], new Map(), 10)).toEqual([a])
  })

  it('skips a place whose stored hash and prompt version both match', () => {
    const a = input('p1')
    expect(selectStale([a], new Map([['p1', scored(a)]]), 10)).toEqual([])
  })

  it('selects a place whose input changed under it', () => {
    const before = input('p1')
    const after = input('p1', 'KACA JAYA TEMPERED')
    expect(selectStale([after], new Map([['p1', scored(before)]]), 10)).toEqual([after])
  })

  it('selects a place scored by an older prompt', () => {
    const a = input('p1')
    const old = scored(a, { promptVersion: PROMPT_VERSION - 1 })
    expect(selectStale([a], new Map([['p1', old]]), 10)).toEqual([a])
  })

  it('never returns more than the limit', () => {
    const all = [input('p1'), input('p2'), input('p3')]
    expect(selectStale(all, new Map(), 2)).toHaveLength(2)
  })

  it('selects everything when forced, fresh rows included', () => {
    const a = input('p1')
    expect(selectStale([a], new Map([['p1', scored(a)]]), 10, true)).toEqual([a])
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/score/select.test.ts`
Expected: FAIL — cannot resolve `./select`.

- [ ] **Step 3: Implement**

Create `lib/zonasi/score/select.ts`:

```ts
import { hashInput } from './input'
import { PROMPT_VERSION, type ScoreInput, type PlaceScoreRow } from './contract'

/**
 * Who still needs judging, capped at `limit`.
 *
 * Three ways to be stale: never scored, scored from different input, or scored
 * by an older rubric. A row that is none of those is skipped, which is the
 * whole reason a second Refresh click costs nothing.
 *
 * `promptVersion <` rather than `!==`: a row written by a NEWER rubric than
 * this build knows about belongs to a deployment ahead of us, and re-scoring
 * it with an older prompt would be a downgrade.
 */
export function selectStale(
  inputs: ScoreInput[],
  scores: Map<string, PlaceScoreRow>,
  limit: number,
  force = false,
): ScoreInput[] {
  const out: ScoreInput[] = []
  for (const input of inputs) {
    if (out.length >= limit) break
    if (force) { out.push(input); continue }
    const row = scores.get(input.placeId)
    if (!row) { out.push(input); continue }
    if (row.promptVersion < PROMPT_VERSION) { out.push(input); continue }
    if (row.inputHash !== hashInput(input)) out.push(input)
  }
  return out
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/score/select.test.ts`
Expected: PASS, 6 cases.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/score/select.ts lib/zonasi/score/select.test.ts
git commit -m "feat(score): select the prospects whose judgement is stale"
```

---

### Task 4: The rubric, the schema and the parser

**Files:**
- Create: `lib/zonasi/score/prompt.ts`
- Create: `lib/zonasi/score/parse.ts`
- Test: `lib/zonasi/score/prompt.test.ts`
- Test: `lib/zonasi/score/parse.test.ts`

**Interfaces:**
- Consumes: `ScoreInput`, `PlaceScore`, `BusinessType` from `contract.ts`.
- Produces: `RUBRIC: string`, `SCORE_SCHEMA: Record<string, unknown>`, `buildUserText(inputs: ScoreInput[]): string` from `prompt.ts`; `parseScores(text: string, inputs: ScoreInput[]): PlaceScore[]` from `parse.ts`.

- [ ] **Step 1: Write the failing prompt test**

Create `lib/zonasi/score/prompt.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { RUBRIC, SCORE_SCHEMA, buildUserText } from './prompt'
import type { ScoreInput } from './contract'

const one: ScoreInput = {
  placeId: 'p1', name: 'CV SINAR TEMPERED', types: ['store'],
  rating: 4.5, ratingCount: 30, city: 'BANDUNG', address: 'JL MERDEKA 1',
  hasWebsite: true, hasPhone: false,
}

describe('buildUserText', () => {
  it('names every prospect it was given, by id', () => {
    const text = buildUserText([one, { ...one, placeId: 'p2', name: 'TOKO KACA' }])
    expect(text).toContain('p1')
    expect(text).toContain('p2')
    expect(text).toContain('CV SINAR TEMPERED')
  })

  it('sends contact details as presence, never as the value', () => {
    expect(buildUserText([one])).not.toContain('https')
  })
})

describe('RUBRIC', () => {
  it('forbids the model from guessing at customer coverage', () => {
    // Whitespace is what the map shading already encodes. A model that also
    // scored it would make one fact count twice.
    expect(RUBRIC.toLowerCase()).toContain('whitespace')
  })

  it('states that not_glass is an allowed answer', () => {
    expect(RUBRIC).toContain('not_glass')
  })
})

describe('SCORE_SCHEMA', () => {
  it('pins the four business types and forbids extra properties', () => {
    const item = (SCORE_SCHEMA as Record<string, never>)
    const props = JSON.stringify(item)
    expect(props).toContain('distributor')
    expect(props).toContain('processor')
    expect(props).toContain('retail')
    expect(props).toContain('not_glass')
    expect(props).toContain('"additionalProperties":false')
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/score/prompt.test.ts`
Expected: FAIL — cannot resolve `./prompt`.

- [ ] **Step 3: Implement the prompt module**

Create `lib/zonasi/score/prompt.ts`:

```ts
import type { ScoreInput } from './contract'

/**
 * The rubric. Cached as a frozen prefix, so it must not contain a date, a
 * count, or anything else that changes between calls.
 *
 * Bump PROMPT_VERSION in contract.ts whenever this text changes, or stored
 * rows will keep their old numbers forever.
 */
export const RUBRIC = `Anda menilai calon pembeli kaca lembaran (flat glass) di Indonesia untuk tim penjualan Mulia Glass.

Untuk setiap tempat, Anda hanya diberi data hasil scraping Google Places: nama usaha, kategori Google, rating dan jumlah ulasan, kota, alamat, serta apakah tempat itu punya website dan nomor telepon. Anda TIDAK punya sumber lain. Nilailah dari itu saja, dan katakan tidak yakin kalau memang tidak yakin.

business_type — jenis usahanya:
- "distributor": menyetok dan menjual kaca lembaran dalam jumlah besar (agen, gudang kaca, supplier kaca lembaran).
- "processor": mengolah kaca lembaran — tempered, laminated, cermin, IGU, kusen aluminium, shower box, partisi, grafir.
- "retail": toko kaca yang memotong sesuai pesanan pelanggan eceran, atau toko bangunan yang menjual kaca.
- "not_glass": bukan pembeli kaca lembaran. Termasuk optik/kacamata, kaca film, botol dan gelas, kaca mobil tanpa tanda mengolah kaca lembaran, serta usaha yang jelas di luar bidang kaca.

type_confidence (0-100) — seberapa yakin Anda pada business_type di atas. Nama yang menyebut produknya secara langsung ("Tempered", "Aluminium", "Kaca") layak tinggi. Nama yang tidak mengatakan apa-apa tentang produk, seperti "CV Sinar Abadi", harus rendah walaupun kategori Google terdengar relevan — kategori Google kasar dan sering salah.

visit_score (0-100) — seberapa layak tempat ini dikunjungi tim penjualan, dinilai dari: jenis usaha (distributor dan processor bernilai paling besar, retail lebih kecil, not_glass mendekati nol), lalu tanda ukuran dan keseriusan usaha yang ada di data — jumlah ulasan sebagai perkiraan kasar seberapa mapan, ada tidaknya website dan telepon sebagai tanda bisa dihubungi. Jangan menaikkan nilai hanya karena rating tinggi: rating lima dari dua ulasan tidak berarti apa-apa.

Anda TIDAK tahu wilayah mana yang sudah punya customer Mulia Glass dan mana yang belum (whitespace). Jangan menebaknya dan jangan memasukkannya ke dalam visit_score — peta sudah menunjukkan hal itu lewat warna wilayah, dan kalau Anda ikut menghitungnya, satu fakta yang sama dihitung dua kali.

reason — satu kalimat Bahasa Indonesia yang menyebut bukti yang Anda pakai, maksimal 140 karakter. Tulis bukti, bukan kesimpulan: "Nama menyebut tempered dan punya 30 ulasan" lebih berguna daripada "Prospek bagus".

Kembalikan satu entri untuk SETIAP id yang diberikan, dengan id yang sama persis.`

/** The reply shape. `additionalProperties: false` plus `required` is what makes
 *  the constraint strict rather than advisory. */
export const SCORE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['scores'],
  properties: {
    scores: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'business_type', 'type_confidence', 'visit_score', 'reason'],
        properties: {
          id: { type: 'string' },
          business_type: {
            type: 'string',
            enum: ['distributor', 'processor', 'retail', 'not_glass'],
          },
          type_confidence: { type: 'integer', minimum: 0, maximum: 100 },
          visit_score: { type: 'integer', minimum: 0, maximum: 100 },
          reason: { type: 'string' },
        },
      },
    },
  },
}

/** One compact JSON line per prospect — the volatile half of the request, so
 *  it lives after the cached rubric, never inside it. */
export function buildUserText(inputs: ScoreInput[]): string {
  const lines = inputs.map((i) => JSON.stringify({
    id: i.placeId,
    nama: i.name,
    kategori_google: i.types,
    rating: i.rating,
    jumlah_ulasan: i.ratingCount,
    kota: i.city,
    alamat: i.address,
    punya_website: i.hasWebsite,
    punya_telepon: i.hasPhone,
  }))
  return `Nilai ${inputs.length} tempat berikut:\n${lines.join('\n')}`
}
```

- [ ] **Step 4: Run the prompt test to verify it passes**

Run: `npx vitest run lib/zonasi/score/prompt.test.ts`
Expected: PASS, 5 cases.

- [ ] **Step 5: Write the failing parser test**

Create `lib/zonasi/score/parse.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { parseScores } from './parse'
import type { ScoreInput } from './contract'

function input(placeId: string): ScoreInput {
  return {
    placeId, name: 'KACA JAYA', types: [], rating: null, ratingCount: null,
    city: null, address: null, hasWebsite: false, hasPhone: false,
  }
}

const asked = [input('p1'), input('p2')]

function reply(scores: unknown[]): string {
  return JSON.stringify({ scores })
}

const good = {
  id: 'p1', business_type: 'processor',
  type_confidence: 82, visit_score: 71, reason: 'Nama menyebut tempered.',
}

describe('parseScores', () => {
  it('reads a well-formed reply', () => {
    expect(parseScores(reply([good]), asked)).toEqual([{
      placeId: 'p1', businessType: 'processor',
      typeConfidence: 82, visitScore: 71, reason: 'Nama menyebut tempered.',
    }])
  })

  it('drops an id that was never asked about', () => {
    expect(parseScores(reply([{ ...good, id: 'ghost' }]), asked)).toEqual([])
  })

  it('keeps the first entry when an id is answered twice', () => {
    const out = parseScores(reply([good, { ...good, visit_score: 9 }]), asked)
    expect(out).toHaveLength(1)
    expect(out[0].visitScore).toBe(71)
  })

  it('clamps numbers that fall outside 0-100', () => {
    const out = parseScores(reply([{ ...good, type_confidence: 140, visit_score: -5 }]), asked)
    expect(out[0].typeConfidence).toBe(100)
    expect(out[0].visitScore).toBe(0)
  })

  it('drops an entry with a business type outside the four', () => {
    expect(parseScores(reply([{ ...good, business_type: 'bengkel' }]), asked)).toEqual([])
  })

  it('drops an entry whose reason is empty', () => {
    expect(parseScores(reply([{ ...good, reason: '   ' }]), asked)).toEqual([])
  })

  it('returns nothing for malformed JSON rather than throwing', () => {
    expect(parseScores('not json at all', asked)).toEqual([])
  })

  it('returns nothing when the reply has no scores array', () => {
    expect(parseScores(JSON.stringify({ result: 'ok' }), asked)).toEqual([])
  })
})
```

- [ ] **Step 6: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/score/parse.test.ts`
Expected: FAIL — cannot resolve `./parse`.

- [ ] **Step 7: Implement the parser**

Create `lib/zonasi/score/parse.ts`:

```ts
import type { BusinessType, PlaceScore, ScoreInput } from './contract'

const TYPES: ReadonlySet<string> = new Set([
  'distributor', 'processor', 'retail', 'not_glass',
])

function clamp(value: unknown): number | null {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.min(100, Math.max(0, Math.round(n)))
}

/**
 * The reply, trusted only as far as it can be checked.
 *
 * The schema makes a malformed reply unlikely, not impossible: a truncated
 * response, a stop at max_tokens, or an id the model invented all still arrive
 * as text. Anything that does not match a place we actually asked about is
 * dropped — a judgement attached to the wrong shop is worse than no judgement.
 */
export function parseScores(text: string, inputs: ScoreInput[]): PlaceScore[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }

  const scores = (parsed as { scores?: unknown })?.scores
  if (!Array.isArray(scores)) return []

  const asked = new Set(inputs.map((i) => i.placeId))
  const seen = new Set<string>()
  const out: PlaceScore[] = []

  for (const raw of scores) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>

    const placeId = typeof r.id === 'string' ? r.id : ''
    if (!asked.has(placeId) || seen.has(placeId)) continue

    const businessType = String(r.business_type)
    if (!TYPES.has(businessType)) continue

    const typeConfidence = clamp(r.type_confidence)
    const visitScore = clamp(r.visit_score)
    if (typeConfidence === null || visitScore === null) continue

    const reason = typeof r.reason === 'string' ? r.reason.trim() : ''
    if (reason === '') continue

    seen.add(placeId)
    out.push({
      placeId,
      businessType: businessType as BusinessType,
      typeConfidence,
      visitScore,
      reason,
    })
  }

  return out
}
```

- [ ] **Step 8: Run both tests to verify they pass**

Run: `npx vitest run lib/zonasi/score/prompt.test.ts lib/zonasi/score/parse.test.ts`
Expected: PASS, 13 cases.

- [ ] **Step 9: Commit**

```bash
git add lib/zonasi/score/prompt.ts lib/zonasi/score/parse.ts lib/zonasi/score/prompt.test.ts lib/zonasi/score/parse.test.ts
git commit -m "feat(score): add the rubric, the reply schema and a guarded parser"
```

---

### Task 5: The run loop

**Files:**
- Create: `lib/zonasi/score/run.ts`
- Test: `lib/zonasi/score/run.test.ts`

**Interfaces:**
- Consumes: `listPlaces`, `listMatches`, `listPlaceScores`, `putPlaceScores` from the repository; `markerStateOf`, `isCustomerState` from `lib/zonasi/matchState.ts`; `toScoreInput`, `selectStale`, `RUBRIC`, `SCORE_SCHEMA`, `buildUserText`, `parseScores`, and the contract constants.
- Produces: `ScoreClient`, `ScoreRunResult`, `scorePlaces(opts): Promise<ScoreRunResult>`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/score/run.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import type Anthropic from '@anthropic-ai/sdk'
import { openDb, migrate, upsertPlaces, putMatch, upsertCustomers, listCustomers, listPlaceScores } from '@/lib/zonasi/db/repository'
import type { PlaceInput } from '@/lib/zonasi/db/repository'
import { scorePlaces, type ScoreClient } from './run'

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

function place(placeId: string): PlaceInput {
  return {
    placeId, name: `KACA ${placeId}`, nameNorm: `KACA ${placeId}`,
    address: null, city: 'BANDUNG', provinceCode: 'jawa-barat',
    lat: -6.9, lng: 107.6, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
  }
}

/** Answers every id it is asked about. Records each request for assertions. */
function fakeClient(over: { fail?: boolean } = {}): ScoreClient & { calls: number } {
  const client = {
    calls: 0,
    async create(params: Anthropic.MessageCreateParamsNonStreaming) {
      client.calls++
      if (over.fail) throw new Error('boom')
      const text = String(
        (params.messages[0].content as string) ?? '',
      )
      const ids = [...text.matchAll(/"id":"([^"]+)"/g)].map((m) => m[1])
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            scores: ids.map((id) => ({
              id, business_type: 'processor',
              type_confidence: 80, visit_score: 60, reason: 'Nama menyebut kaca.',
            })),
          }),
        }],
      } as unknown as Anthropic.Message
    },
  }
  return client
}

describe('scorePlaces', () => {
  it('scores every stale prospect and stores the result', async () => {
    upsertPlaces(db, [place('p1'), place('p2')])
    const client = fakeClient()
    const result = await scorePlaces({ client, db })
    expect(result).toEqual({ scored: 2, failed: 0, remaining: 0 })
    expect(listPlaceScores(db).get('p1')?.businessType).toBe('processor')
  })

  it('does nothing on a second run, because nothing is stale', async () => {
    upsertPlaces(db, [place('p1')])
    const client = fakeClient()
    await scorePlaces({ client, db })
    const second = await scorePlaces({ client, db })
    expect(second).toEqual({ scored: 0, failed: 0, remaining: 0 })
    expect(client.calls).toBe(1)
  })

  it('splits the work into batches of BATCH_SIZE', async () => {
    upsertPlaces(db, Array.from({ length: 26 }, (_, i) => place(`p${i}`)))
    const client = fakeClient()
    await scorePlaces({ client, db })
    expect(client.calls).toBe(2)
  })

  it('reports what is left when the limit stops it short', async () => {
    upsertPlaces(db, [place('p1'), place('p2'), place('p3')])
    const result = await scorePlaces({ client: fakeClient(), db, limit: 2 })
    expect(result.scored).toBe(2)
    expect(result.remaining).toBe(1)
  })

  it('keeps a failed batch out of the database and counts it', async () => {
    upsertPlaces(db, [place('p1')])
    const result = await scorePlaces({ client: fakeClient({ fail: true }), db })
    expect(result).toEqual({ scored: 0, failed: 1, remaining: 1 })
    expect(listPlaceScores(db).size).toBe(0)
  })

  it('skips a place that is already a confirmed customer', async () => {
    upsertCustomers(db, [{
      code: 'C1', title: 'PT', name: 'PT KACA', nameNorm: 'PT KACA',
      addr1: null, addr2: null, addr3: null, city: 'BANDUNG',
      provinceCode: 'jawa-barat', postal: null, phone: null,
    }])
    upsertPlaces(db, [place('p1')])
    // Looked up rather than assumed: the id is assigned by the insert.
    const customerId = listCustomers(db)[0].id
    putMatch(db, { placeId: 'p1', customerId, score: 1, status: 'confirmed' })
    const result = await scorePlaces({ client: fakeClient(), db })
    expect(result.scored).toBe(0)
  })

  it('scores only the places it is told to, when told', async () => {
    upsertPlaces(db, [place('p1'), place('p2')])
    const result = await scorePlaces({ client: fakeClient(), db, only: new Set(['p2']) })
    expect(result.scored).toBe(1)
    expect(listPlaceScores(db).has('p2')).toBe(true)
    expect(listPlaceScores(db).has('p1')).toBe(false)
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/score/run.test.ts`
Expected: FAIL — cannot resolve `./run`.

- [ ] **Step 3: Implement the run loop**

Create `lib/zonasi/score/run.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite'
import type Anthropic from '@anthropic-ai/sdk'
import {
  listPlaces, listMatches, listPlaceScores, putPlaceScores,
} from '@/lib/zonasi/db/repository'
import { markerStateOf, isCustomerState } from '@/lib/zonasi/matchState'
import { toScoreInput, hashInput } from './input'
import { selectStale } from './select'
import { RUBRIC, SCORE_SCHEMA, buildUserText } from './prompt'
import { parseScores } from './parse'
import {
  MODEL, MAX_TOKENS, BATCH_SIZE, TOP_UP_LIMIT, PROMPT_VERSION,
  type PlaceScoreRow, type ScoreInput,
} from './contract'

/** Structurally satisfied by `client.messages`. Keeps the network out of every
 *  test but this module's, exactly as `AgentClient` does in analis/agent.ts. */
export interface ScoreClient {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>
}

export interface ScoreRunResult {
  scored: number
  failed: number
  /** Still stale when the run stopped — what a next pass would pick up. */
  remaining: number
}

export interface ScoreRunOptions {
  client: ScoreClient
  db: DatabaseSync
  /** Default TOP_UP_LIMIT. The script raises it; the scrape tail sets its own. */
  limit?: number
  /** Restrict to these place ids — the scrape tail passes the run's places. */
  only?: ReadonlySet<string>
  /** Re-score rows that are not stale. For a rubric change mid-version. */
  force?: boolean
  onBatch?: (done: number, total: number) => void
}

function textOf(message: Anthropic.Message): string {
  return message.content
    .map((b) => (b.type === 'text' ? b.text : ''))
    .join('')
}

/**
 * Judge the prospects that need it, in batches, writing each batch as it
 * lands.
 *
 * Written per batch rather than at the end so a failure half way through a
 * national pass keeps the half already paid for — the same stance runScrape
 * takes on partial results.
 */
export async function scorePlaces(opts: ScoreRunOptions): Promise<ScoreRunResult> {
  const { client, db, only, force = false } = opts
  const limit = opts.limit ?? TOP_UP_LIMIT

  const matches = new Map(listMatches(db).map((m) => [m.placeId, m]))
  const places = listPlaces(db)
  // Spread, not `.values().map()`: iterator helpers are not in this project's
  // lib target.
  const customerIds = new Set([...matches.values()].map((m) => m.customerId))

  const candidates: ScoreInput[] = []
  for (const p of places) {
    if (only && !only.has(p.placeId)) continue
    // A place the map already draws as a customer is not a prospect, and
    // judging it would be money spent on an answer nobody reads. Asked of
    // matchState, never re-derived here: the repo keeps one rule for this.
    const state = markerStateOf(matches.get(p.placeId), (id) => customerIds.has(id))
    if (isCustomerState(state)) continue
    candidates.push(toScoreInput(p))
  }

  const scores = listPlaceScores(db)
  const staleAll = selectStale(candidates, scores, Number.MAX_SAFE_INTEGER, force)
  const todo = staleAll.slice(0, limit)

  let scored = 0
  let failed = 0
  const scoredAt = new Date().toISOString()

  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    const batch = todo.slice(i, i + BATCH_SIZE)
    try {
      const message = await client.create({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        // No `thinking`: always on for this model, and any explicit value 400s.
        output_config: {
          effort: 'low',
          format: { type: 'json_schema', schema: SCORE_SCHEMA },
        },
        system: [{
          type: 'text',
          text: RUBRIC,
          cache_control: { type: 'ephemeral' },
        }],
        messages: [{ role: 'user', content: buildUserText(batch) }],
      })

      const parsed = parseScores(textOf(message), batch)
      const byId = new Map(batch.map((b) => [b.placeId, b]))
      const rows: PlaceScoreRow[] = parsed.map((s) => ({
        ...s,
        model: MODEL,
        promptVersion: PROMPT_VERSION,
        inputHash: hashInput(byId.get(s.placeId)!),
        scoredAt,
      }))
      putPlaceScores(db, rows)
      scored += rows.length
      // An answer short of the batch is a partial failure, not a silent pass.
      failed += batch.length - rows.length
    } catch {
      // Logged by the caller through the result, never thrown: one bad batch
      // must not discard the batches already written.
      failed += batch.length
    }
    opts.onBatch?.(Math.min(i + BATCH_SIZE, todo.length), todo.length)
  }

  return { scored, failed, remaining: staleAll.length - scored }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/score/run.test.ts`
Expected: PASS, 7 cases.

- [ ] **Step 5: Typecheck**

Run: `npm run typecheck`
Expected: no errors. If `client.messages` is later rejected where `ScoreClient`
is expected (overload resolution), that surfaces in Task 7, not here.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/score/run.ts lib/zonasi/score/run.test.ts
git commit -m "feat(score): batch prospects to Opus 5.5 and store each batch as it lands"
```

---

### Task 6: Carry the score to the browser

**Files:**
- Modify: `lib/zonasi/query/summarize.ts` (the `Marker` interface)
- Modify: `lib/zonasi/query/zones.ts` (the place loop and the customer loop)
- Test: `lib/zonasi/query/zones.test.ts` (append a case)

**Interfaces:**
- Consumes: `listPlaceScores` from the repository, `MarkerScore` from `score/contract.ts`.
- Produces: `Marker.score: MarkerScore | null`, populated for place markers that have a row and `null` everywhere else.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/query/zones.test.ts`, using that file's own `addPlaces`
helper — it records the geometric location too, and an aggregate ignores a row
whose `located` is `'none'`. Add `putPlaceScores` to its import list from
`@/lib/zonasi/db/repository`:

```ts
it('carries a stored score onto the prospect marker, and nothing onto a customer', () => {
  addPlaces(['p1'])
  putPlaceScores(db, [{
    placeId: 'p1', businessType: 'distributor', typeConfidence: 90,
    visitScore: 77, reason: 'Nama menyebut distributor kaca.',
    model: 'claude-opus-5-5', promptVersion: 1, inputHash: 'abc',
    scoredAt: '2026-10-22T00:00:00.000Z',
  }])

  const payload = buildZonesPayload(db)
  const marker = payload.markers.find((m) => m.placeId === 'p1')

  expect(marker?.score).toEqual({
    businessType: 'distributor',
    typeConfidence: 90,
    visitScore: 77,
    reason: 'Nama menyebut distributor kaca.',
    scoredAt: '2026-10-22T00:00:00.000Z',
  })
  // The hash and the model stay on the server: payload weight nobody reads.
  expect(marker?.score).not.toHaveProperty('inputHash')
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/query/zones.test.ts`
Expected: FAIL — `score` is not a property of `Marker`.

- [ ] **Step 3: Add the field to `Marker`**

In `lib/zonasi/query/summarize.ts`, add the import and the field at the end of
the `Marker` interface, after `needsReview`:

```ts
import type { MarkerScore } from '@/lib/zonasi/score/contract'
```

```ts
  /** The AI judgement, or null when this prospect has not been scored yet.
   *  Always null on a customer marker: there is no scrape row to judge. */
  score: MarkerScore | null
```

- [ ] **Step 4: Populate it in `lib/zonasi/query/zones.ts`**

Add the import:

```ts
import { listCustomers, listPlaces, listMatches, latestRun, listPlaceScores } from '@/lib/zonasi/db/repository'
```

Read the map once, beside the other three lookups:

```ts
  const scores = listPlaceScores(db)
```

In the place loop, after `needsReview: state === 'customer-review',` add:

```ts
      // Trimmed to what the card reads. A place that became a customer keeps
      // its row in the database but stops showing it: the card for a customer
      // is about the customer, not about a guess at a shop's trade.
      score: linked ? null : scoreOf(scores.get(p.placeId)),
```

In the customer loop, after `needsReview: false,` add:

```ts
      score: null,
```

And add the mapper above `buildZonesPayload`:

```ts
function scoreOf(row: PlaceScoreRow | undefined): MarkerScore | null {
  if (!row) return null
  return {
    businessType: row.businessType,
    typeConfidence: row.typeConfidence,
    visitScore: row.visitScore,
    reason: row.reason,
    scoredAt: row.scoredAt,
  }
}
```

with `import type { MarkerScore, PlaceScoreRow } from '@/lib/zonasi/score/contract'`.

- [ ] **Step 5: Run the test and the typecheck**

Run: `npx vitest run lib/zonasi/query/zones.test.ts && npm run typecheck`
Expected: PASS. The typecheck will list every other place that builds a
`Marker` literal — fixtures and tests. Add `score: null` to each; that is the
honest default everywhere outside `zones.ts`.

- [ ] **Step 6: Run the whole suite**

Run: `npm test`
Expected: no NEW failures. Nine failures pre-date this work (xlsx fixtures in
`lib/zonasi/ingest/customers.test.ts`, `scanState`, and `app/api/analis`
needing a key) — compare against `git stash && npm test` if unsure.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/query/summarize.ts lib/zonasi/query/zones.ts lib/zonasi/query/zones.test.ts
git commit -m "feat(score): carry the prospect judgement onto its marker"
```

---

### Task 7: `POST /api/score/top-up`

**Files:**
- Create: `app/api/score/top-up/route.ts`
- Test: `app/api/score/top-up/route.test.ts`

**Interfaces:**
- Consumes: `scorePlaces`, `ScoreClient` from `score/run.ts`; `TOP_UP_LIMIT` from `score/contract.ts`; `newRateState`, `allowRequest`, `clientKey` from `lib/zonasi/analis/guard.ts`; `getDb`.
- Produces: an endpoint returning `{ scored, failed, remaining }` as JSON.

- [ ] **Step 1: Write the failing test**

Create `app/api/score/top-up/route.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const ORIGINAL = process.env.ANTHROPIC_API_KEY

beforeEach(() => { vi.resetModules() })
afterEach(() => { process.env.ANTHROPIC_API_KEY = ORIGINAL })

function post(): Request {
  return new Request('http://localhost/api/score/top-up', { method: 'POST' })
}

describe('POST /api/score/top-up', () => {
  it('refuses with 503 when the key is missing', async () => {
    delete process.env.ANTHROPIC_API_KEY
    const { POST } = await import('./route')
    const res = await POST(post())
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/)
  })

  it('rate-limits a caller that will not stop', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    vi.doMock('@/lib/zonasi/score/run', () => ({
      scorePlaces: async () => ({ scored: 0, failed: 0, remaining: 0 }),
    }))
    const { POST } = await import('./route')
    let last: Response | null = null
    for (let i = 0; i < 25; i++) last = await POST(post())
    expect(last?.status).toBe(429)
  })

  it('returns the run result', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    vi.doMock('@/lib/zonasi/score/run', () => ({
      scorePlaces: async () => ({ scored: 3, failed: 1, remaining: 7 }),
    }))
    const { POST } = await import('./route')
    const res = await POST(post())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ scored: 3, failed: 1, remaining: 7 })
  })
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run app/api/score/top-up/route.test.ts`
Expected: FAIL — cannot resolve `./route`.

- [ ] **Step 3: Implement the route**

Create `app/api/score/top-up/route.ts`:

```ts
/**
 * A bounded top-up, called by the Refresh button.
 *
 * Bounded on purpose: Refresh is a free, frequently-clicked button, and a full
 * pass over every unscored prospect would hang it for minutes the first time
 * anyone pressed it. One batch per click keeps the wait in seconds; the
 * backfill script exists for the rest.
 */
import Anthropic from '@anthropic-ai/sdk'
import { getDb } from '@/lib/zonasi/db/connection'
import { scorePlaces } from '@/lib/zonasi/score/run'
import { TOP_UP_LIMIT } from '@/lib/zonasi/score/contract'
import { allowRequest, clientKey, newRateState } from '@/lib/zonasi/analis/guard'

export const dynamic = 'force-dynamic'

const rateState = newRateState()

export async function POST(request: Request): Promise<Response> {
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: 'ANTHROPIC_API_KEY belum dikonfigurasi.' },
      { status: 503 },
    )
  }

  if (!allowRequest(rateState, clientKey(request.headers), Date.now())) {
    return Response.json(
      { error: 'Terlalu banyak permintaan. Coba lagi beberapa menit lagi.' },
      { status: 429 },
    )
  }

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

  try {
    const result = await scorePlaces({
      client: client.messages,
      db: getDb(),
      limit: TOP_UP_LIMIT,
    })
    return Response.json(result)
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  }
}
```

- [ ] **Step 4: Run the test and typecheck**

Run: `npx vitest run app/api/score/top-up/route.test.ts && npm run typecheck`
Expected: PASS, 3 cases, no type errors.

If `client.messages` is rejected against `ScoreClient` because `create` is
overloaded, change the seam in `run.ts` to a plain function and pass a closure:

```ts
export type ScoreClient = {
  create: (p: Anthropic.MessageCreateParamsNonStreaming) => Promise<Anthropic.Message>
}
// caller: { create: (p) => client.messages.create(p) }
```

- [ ] **Step 5: Commit**

```bash
git add app/api/score/top-up/route.ts app/api/score/top-up/route.test.ts
git commit -m "feat(score): add a bounded top-up endpoint"
```

---

### Task 8: Score new places at the tail of a scrape

**Files:**
- Modify: `lib/zonasi/scrape/runScrape.ts:13-23` (`ScrapeOptions`) and the block between the `catch` and `finishRun`
- Test: `lib/zonasi/scrape/runScrape.test.ts` (append a case)

**Interfaces:**
- Consumes: `scorePlaces`, `ScoreClient` from `score/run.ts`.
- Produces: `ScrapeOptions.scoreClient?: ScoreClient` — a seam so the test drives a fake and no scrape test ever reaches the network.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/scrape/runScrape.test.ts`, using that file's `stubPlaces`
helper (it stubs `fetch` with a Places reply; `afterEach` already unstubs it).
`KACA JAYA` is deliberate — a name without a glass word is dropped by
`glassRelevance` before it ever reaches the scorer:

```ts
it('scores the places a sweep found, and a scoring failure does not fail the sweep', async () => {
  stubPlaces(['KACA JAYA'])
  let asked = 0
  const scoreClient = {
    async create() {
      asked++
      throw new Error('scoring is down')
    },
  }

  const result = await runScrape(db, {
    dryRun: false,
    provinceCodes: [JKT],
    apiKey: 'k',
    retryDelayMs: 0,
    scoreClient,
  })

  expect(asked).toBeGreaterThan(0)
  expect(result.status).toBe('ok')
})
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/zonasi/scrape/runScrape.test.ts`
Expected: FAIL — `scoreClient` is not a property of `ScrapeOptions`.

- [ ] **Step 3: Add the option**

In `lib/zonasi/scrape/runScrape.ts`, add to `ScrapeOptions`:

```ts
  /** Judges the places this sweep found. Tests pass a fake; production builds
   *  one from ANTHROPIC_API_KEY. Absent and unkeyed means no scoring. */
  scoreClient?: ScoreClient
```

with `import { scorePlaces, type ScoreClient } from '@/lib/zonasi/score/run'`.

- [ ] **Step 4: Score between the catch and `finishRun`**

Insert directly after the `catch` block closes and **before** the
`finishRun(...)` call:

```ts
  // Outside the try above on purpose: a scoring failure is not a scrape
  // failure, and must not turn an 'ok' sweep into 'partial'.
  if (!dryRun && placesFound > 0) {
    const client = opts.scoreClient ?? defaultScoreClient()
    if (client) {
      try {
        await scorePlaces({
          client,
          db,
          // Everything this sweep touched; the cap is the sweep's own size.
          limit: Number.MAX_SAFE_INTEGER,
          only: scoredIds,
        })
      } catch {
        // Already swallowed per batch inside scorePlaces; this guards the
        // call itself (a bad key, a constructor throw).
      }
    }
  }
```

Collect `scoredIds` as the sweep runs: declare `const scoredIds = new Set<string>()`
beside `placesFound`, and add `scoredIds.add(p.placeId)` inside the existing
`for (const p of places)` loop.

Add the lazy constructor at the bottom of the file:

```ts
/** Built here rather than imported at module load, so a scrape on a machine
 *  with no Anthropic key does not construct a client it will never use. */
function defaultScoreClient(): ScoreClient | null {
  if (!process.env.ANTHROPIC_API_KEY) return null
  // Imported lazily for the same reason.
  const Anthropic = require('@anthropic-ai/sdk').default as typeof import('@anthropic-ai/sdk').default
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }).messages
}
```

If the project's ESLint rejects `require` (`@typescript-eslint/no-require-imports`),
import `Anthropic` at the top of the file instead and keep only the key check in
the function body — the SDK is already a server dependency, so the import costs
nothing at runtime.

- [ ] **Step 5: Run the test, the typecheck and the linter**

Run: `npx vitest run lib/zonasi/scrape/runScrape.test.ts && npm run typecheck && npx eslint lib/zonasi/scrape/runScrape.ts`
Expected: PASS, no type errors, no lint errors.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/scrape/runScrape.ts lib/zonasi/scrape/runScrape.test.ts
git commit -m "feat(score): judge new prospects at the tail of a sweep"
```

---

### Task 9: The Refresh button tops up

**Files:**
- Modify: `components/zonasi/ZonasiScreen.tsx` (the header Refresh button and a new callback)

**Interfaces:**
- Consumes: `POST /api/score/top-up`; `refresh` from `useZones`.
- Produces: nothing other tasks use.

Read the file first — it has changed on disk since this plan was written.

- [ ] **Step 1: Add the callback**

In `ZonasiScreenInner`, beside the other `useCallback` declarations:

```ts
  // Scores whatever is still unjudged, then re-reads the data, so the numbers
  // the user sees after a Refresh include what this click just paid for.
  //
  // Every failure is swallowed deliberately. This button's real job — re-read
  // the database — is free and always works; a missing API key (503), a rate
  // limit (429) or an offline scorer must not take that away.
  const refreshAll = useCallback(async () => {
    try {
      await fetch('/api/score/top-up', { method: 'POST' })
    } catch {
      // ignored, see above
    }
    await refresh()
  }, [refresh])
```

- [ ] **Step 2: Point the green button at it**

Change the header button's handler from `onClick={() => void refresh()}` to
`onClick={() => void refreshAll()}`. Leave `ScanControl`'s
`onFinished={() => void refresh()}` alone: a sweep already scores its own
places at the tail (Task 8), so topping up there would pay twice.

- [ ] **Step 3: Verify by hand against the running app**

Run: the dev server is already up on `http://localhost:3000`.
Expected: clicking Refresh still re-reads the data and finishes in seconds.
With no `ANTHROPIC_API_KEY` set, the console shows a 503 from
`/api/score/top-up` and the refresh still completes — that is the designed
behaviour, not a defect.

- [ ] **Step 4: Typecheck and lint**

Run: `npm run typecheck && npx eslint components/zonasi/ZonasiScreen.tsx`
Expected: no errors (two pre-existing `MapModeToggle` / `setMode` warnings stay).

- [ ] **Step 5: Commit**

```bash
git add components/zonasi/ZonasiScreen.tsx
git commit -m "feat(score): top up unjudged prospects when Refresh is pressed"
```

---

### Task 10: The score block in the prospect card

**Files:**
- Create: `components/zonasi/ProspectScore.tsx`
- Modify: `components/zonasi/DetailPanel.tsx` (inside `MarkerDetail`)

**Interfaces:**
- Consumes: `MarkerScore`, `BusinessType` from `score/contract.ts`; `Marker.score`.
- Produces: `<ProspectScore score={marker.score} />`.

- [ ] **Step 1: Write the component**

Create `components/zonasi/ProspectScore.tsx`:

```tsx
import type { BusinessType, MarkerScore } from '@/lib/zonasi/score/contract'

const TYPE_LABEL: Record<BusinessType, string> = {
  distributor: 'Distributor kaca',
  processor: 'Prosesor kaca',
  retail: 'Toko kaca',
  not_glass: 'Kemungkinan bukan usaha kaca',
}

/** Word and number together, never colour alone: the band has to survive a
 *  greyscale print and a colour-blind reader. */
function band(score: number): string {
  if (score >= 70) return 'Prioritas tinggi'
  if (score >= 40) return 'Prioritas sedang'
  return 'Prioritas rendah'
}

const df = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric', month: 'short', year: 'numeric',
})

export function ProspectScore({ score }: { score: MarkerScore | null }) {
  if (!score) {
    // No spinner: nothing is running on this user's behalf at this moment.
    return (
      <p className="mb-4 text-[11px] text-muted-foreground">Belum dinilai AI.</p>
    )
  }

  return (
    <section
      className="mb-4 rounded-md border border-border p-3"
      aria-label="Penilaian AI"
    >
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-medium">
          {TYPE_LABEL[score.businessType]}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {score.typeConfidence}% yakin
        </span>
      </div>

      <div className="mb-1 flex items-baseline justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Kelayakan kunjungan
        </span>
        <span className="text-[13px]">
          <span className="font-mono font-medium">{score.visitScore}</span>
          <span className="text-muted-foreground"> · {band(score.visitScore)}</span>
        </span>
      </div>

      {/* A thin bar anchored to its track, the prospect hue it describes.
          role=img with a label, because a bar that repeats a number already
          on screen is decoration to a screen reader otherwise. */}
      <div
        role="img"
        aria-label={`Kelayakan kunjungan ${score.visitScore} dari 100, ${band(score.visitScore)}`}
        className="mb-2 h-1.5 w-full overflow-hidden rounded-full"
        style={{ background: 'var(--color-muted)' }}
      >
        <div
          className="h-full rounded-full"
          style={{
            width: `${score.visitScore}%`,
            background: 'var(--color-marker-prospect)',
          }}
        />
      </div>

      <p className="text-[12px] leading-relaxed">{score.reason}</p>

      <p className="mt-2 text-[11px] text-muted-foreground">
        Penilaian AI · {df.format(new Date(score.scoredAt))} · bukan hasil verifikasi lapangan
      </p>
    </section>
  )
}
```

- [ ] **Step 2: Mount it in the card**

In `components/zonasi/DetailPanel.tsx`, add
`import { ProspectScore } from './ProspectScore'` and, inside `MarkerDetail`,
place the block directly after the origin/match paragraph `</div>` and before
the `{marker.needsReview && ...}` warning:

```tsx
      {/* Prospects only: a customer card is about the customer, and there is
          no scrape row behind it to judge. Kept apart from the keyword guess
          in the "Jenis" field below — two sources, never merged. */}
      {!isCustomer && <ProspectScore score={marker.score} />}
```

- [ ] **Step 3: Relabel the keyword guess so the two cannot be confused**

In the same file, change the `Jenis` field's label from `"Jenis"` to
`"Perkiraan sistem"`, leaving its value expression untouched. The AI block
already says what it is; two unlabelled guesses side by side is the confusion
this avoids.

- [ ] **Step 4: Typecheck and lint**

Run: `npm run typecheck && npx eslint components/zonasi/ProspectScore.tsx components/zonasi/DetailPanel.tsx`
Expected: no errors.

- [ ] **Step 5: Look at it**

With the dev server on `http://localhost:3000`, click a violet prospect marker.
Expected: an unscored prospect shows `Belum dinilai AI.`; after Task 11's
backfill (or one Refresh click with a key set) the same card shows the type
chip, the meter and the reason. Check it in both themes — the meter's two
colours are tokens that are redefined for dark mode, so nothing should need a
second pass.

- [ ] **Step 6: Commit**

```bash
git add components/zonasi/ProspectScore.tsx components/zonasi/DetailPanel.tsx
git commit -m "feat(score): show the AI judgement in the prospect card"
```

---

### Task 11: The backfill script

**Files:**
- Create: `scripts/score-places.ts`
- Modify: `package.json` (scripts)
- Modify: `docs/zonasi-runbook.md` (a section)

**Interfaces:**
- Consumes: `openDb`, `migrate`, `scorePlaces`, `TOP_UP_LIMIT`.
- Produces: `npm run score`.

- [ ] **Step 1: Write the script**

Create `scripts/score-places.ts`, following `scripts/recheck-places.ts` for
shape and argument handling:

```ts
/**
 * Judge every prospect that has no judgement yet.
 *
 *   npm run score                       score all stale prospects
 *   npm run score -- --province=jawa-barat
 *   npm run score -- --limit 100        stop after 100
 *   npm run score -- --force            re-score rows that are not stale
 *
 * Exists because the Refresh button scores one batch per click: the 2,315
 * prospects already in the database would otherwise take 93 clicks.
 *
 * Costs real money — roughly $4-5 for a full pass at Opus 5.5 rates. It spends
 * nothing on a prospect that is already judged.
 */
import Anthropic from '@anthropic-ai/sdk'
import { openDb, migrate, listPlaces } from '@/lib/zonasi/db/repository'
import { scorePlaces } from '@/lib/zonasi/score/run'

const args = process.argv.slice(2)
const force = args.includes('--force')
const provinceArg = args.find((a) => a.startsWith('--province='))
const province = provinceArg ? provinceArg.slice('--province='.length) : null
const limitIdx = args.indexOf('--limit')
const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : Number.MAX_SAFE_INTEGER

const nf = new Intl.NumberFormat('id-ID')

async function main(): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('ANTHROPIC_API_KEY belum diisi di .env — tidak ada yang dinilai.')
    process.exitCode = 1
    return
  }

  const db = openDb()
  migrate(db)

  const only = province
    ? new Set(listPlaces(db).filter((p) => p.provinceCode === province).map((p) => p.placeId))
    : undefined

  if (only && only.size === 0) {
    console.error(`Tidak ada tempat di provinsi "${province}".`)
    process.exitCode = 1
    return
  }

  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

  const result = await scorePlaces({
    client: client.messages,
    db,
    limit,
    only,
    force,
    onBatch: (done, total) => {
      process.stdout.write(`\r  dinilai ${nf.format(done)}/${nf.format(total)}`)
    },
  })

  process.stdout.write('\n')
  console.log(`selesai — ${nf.format(result.scored)} dinilai, ` +
              `${nf.format(result.failed)} gagal, ${nf.format(result.remaining)} sisa`)
}

void main()
```

- [ ] **Step 2: Add the npm script**

In `package.json`, beside `"recheck"`:

```json
    "score": "tsx --env-file-if-exists=.env scripts/score-places.ts",
```

- [ ] **Step 3: Dry-run the cheap paths first**

Run: `npm run score -- --province=tidak-ada`
Expected: exits non-zero with `Tidak ada tempat di provinsi "tidak-ada".` and
spends nothing.

Run (with the key unset): `npm run score`
Expected: the `ANTHROPIC_API_KEY belum diisi` message, exit code 1, no spend.

- [ ] **Step 4: Score one small province for real**

Run: `npm run score -- --province=dki-jakarta --limit 25`
Expected: one batch, a progress line, and a summary. Confirm the money bought
something: `sqlite3` is not a dependency here, so check through the app — open
a Jakarta prospect's card and read the block.

**Stop and report the result before running a full pass.** The full pass costs
real money, and whoever is executing this plan should not spend it unasked.

- [ ] **Step 5: Document it in the runbook**

Add to `docs/zonasi-runbook.md`, after the `npm run recheck` section:

```markdown
## Scoring prospects

`npm run score` asks Claude to judge every unjudged prospect: what kind of
business it is, how confident that is, and how worth a visit it is. Results
land in `place_scores` and show in the prospect's detail card.

- Needs `ANTHROPIC_API_KEY` in `.env`. Without it the script exits and the
  cards read "Belum dinilai AI."
- Roughly $4-5 for a full pass over the ~2,300 prospects, at Opus 5.5 rates.
- Incremental: a prospect already judged with the current rubric costs nothing
  on a re-run. `--force` overrides that.
- `--province=<code>` narrows the pass; `--limit <n>` stops it short.

Two other things score prospects, both incremental in the same way: the tail of
a Pindai sweep judges the places that sweep found, and the green Refresh button
tops up one batch of 25 per click.

Changing the rubric in `lib/zonasi/score/prompt.ts` means bumping
`PROMPT_VERSION` in `lib/zonasi/score/contract.ts` — otherwise every stored row
keeps its old numbers forever.
```

- [ ] **Step 6: Commit**

```bash
git add scripts/score-places.ts package.json docs/zonasi-runbook.md
git commit -m "feat(score): add the backfill script and document scoring"
```

---

## Final verification

- [ ] Run `npm run typecheck` — no errors.
- [ ] Run `npx eslint .` — no new errors.
- [ ] Run `npm test` — no failures beyond the nine that pre-date this work
      (`lib/zonasi/ingest/customers.test.ts`, `lib/zonasi/client/scanState.test.ts`,
      `app/api/analis/route.test.ts`).
- [ ] Open a prospect card in both light and dark mode and read the block.
- [ ] Confirm a second `npm run score` immediately after the first reports
      `0 dinilai` — if it does not, staleness is broken and every run will be
      charged twice.
