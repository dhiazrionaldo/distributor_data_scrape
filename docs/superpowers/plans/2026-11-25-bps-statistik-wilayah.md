# BPS Regional Statistics — Implementation Plan (Phases 0–2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pull BPS regional statistics for all 514 kabupaten/kota and 38 provinces into the zone map, show them per area with a deterministic demand index, without changing a single existing number on screen.

**Architecture:** A fetch client and an ingest script write three new SQLite tables that are deliberately separate from `areas`, the way `matches` and `place_scores` are separate from `places`. A pure `demandIndex` module scores each area against fixed thresholds in each indicator's own unit. The browser gets the figures from a new lazy `/api/stats`, never from `/api/zones`.

**Tech Stack:** Next.js (App Router), TypeScript, `node:sqlite` (`DatabaseSync`, synchronous), vitest, `tsx` for scripts, BPS WebAPI.

**Spec:** `docs/superpowers/specs/2026-11-25-bps-statistik-wilayah-design.md`

**Phase coverage:** This plan is Phases 0, 1 and 2 only. Phase 3 (map fill toggle, AreaList `prioritas` ordering), Phase 4 (`area_scores` and the analyst) and Phase 5 (BPS buckets in `ScoreInput`, `PROMPT_VERSION` → 2) get their own plan, written after the figures are visible on screen and judged. **Do not create the `area_scores` table in this plan.**

## Global Constraints

- **Read the Next.js docs before writing route code.** `AGENTS.md` states this version of Next.js has breaking changes versus training data. Before Task 8, read the route-handler guide under `node_modules/next/dist/docs/`.
- **Database:** `node:sqlite` `DatabaseSync` — synchronous, no `await` on queries. Open with `openDb()`, migrate with `migrate()` from `lib/zonasi/db/repository.ts`.
- **Schema changes go in `lib/zonasi/db/schema.sql`** as `CREATE TABLE IF NOT EXISTS`; `migrate()` execs the whole file. New tables need no `ensureColumn` migration — that helper exists only for columns added to tables that already shipped.
- **Tests:** vitest, colocated as `<module>.test.ts`. `vitest.config.mts` `include` covers only `lib/**`, `app/**`, `scripts/**`, `components/**` with the `.test.ts` extension, and `environment: 'node'` — **so there is no React rendering in tests.** Test pure modules, never component trees. `@/` resolves to the repo root.
- **No network in tests.** Stub `fetch` with `vi.stubGlobal('fetch', vi.fn(...))` and `vi.unstubAllGlobals()` in `afterEach`, following `lib/zonasi/scrape/placesClient.test.ts`.
- **Code comments and spec prose in English; every user-visible string in Indonesian.** Numbers formatted with `new Intl.NumberFormat('id-ID')`.
- **Thresholds are fixed, never quantile-derived.** Reason, from `lib/zonasi/query/bins.ts`: a shade must mean the same thing before and after new data arrives.
- **A value is never displayed without its year.**
- **Indicator codes are exactly these strings**, used identically in the catalogue, in `INDICATOR_EDGES` and in every test: `pdrb_konstruksi_adhk`, `laju_konstruksi`, `pdrb_total_adhk`, `laju_pdrb`, `rumah_tangga`, `laju_rumah_tangga`, `penduduk`, `laju_penduduk`, `rumah_layak`, `luas_lantai`.
- **`prospects`, `bin`, `whitespace` and `visit_score` are not touched by this plan.**

## File Structure

| File | Responsibility |
|---|---|
| `lib/zonasi/bps/contract.ts` | Shared types, free of any database or Node import, so the client can import it |
| `lib/zonasi/bps/bpsClient.ts` | HTTP against BPS WebAPI: keys, errors, raw JSON. No parsing |
| `lib/zonasi/bps/parse.ts` | Raw BPS JSON → typed rows. Pure, fixture-tested |
| `lib/zonasi/bps/codes.ts` | BPS numeric codes → `areas` codes. Pure |
| `lib/zonasi/bps/catalogue.ts` | The ten indicator definitions as data |
| `lib/zonasi/db/schema.sql` | Three new tables |
| `lib/zonasi/db/repository.ts` | Read/write functions for them |
| `lib/zonasi/stats/contract.ts` | `AreaStats`, `StatValue`, `DemandIndex` — crosses to the browser |
| `lib/zonasi/stats/demandIndex.ts` | Fixed thresholds, weights, the index. Pure |
| `lib/zonasi/stats/areaStats.ts` | Builds `AreaStats` per area from database rows, including kecamatan inheritance |
| `app/api/stats/route.ts` | `GET /api/stats` |
| `lib/zonasi/client/useAreaStats.ts` | Lazy fetch + client cache |
| `lib/zonasi/client/statsDisplay.ts` | Pure display rows for the panel. Tested |
| `components/zonasi/AreaStatsBlock.tsx` | The "Statistik wilayah" block |
| `scripts/import-bps.ts` | CLI: `--probe`, dry run by default, `--apply` |

`bpsClient` is split from `parse` on purpose: the HTTP half can only be tested with a stubbed `fetch`, while the parsing half is the part whose correctness matters and is best tested against a recorded real response.

---

### Task 1: BPS client and the probe that records a real response

Phase 0. The only genuine unknown in this feature is what BPS WebAPI actually returns and which variable ids exist per domain. This task's deliverable is a **recorded real response on disk**, which later tasks parse. Nothing is written to the database.

**Files:**
- Create: `lib/zonasi/bps/bpsClient.ts`
- Create: `lib/zonasi/bps/bpsClient.test.ts`
- Create: `scripts/import-bps.ts`
- Modify: `package.json` (scripts)
- Modify: `.env.example`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `class MissingBpsKeyError extends Error`
  - `class BpsApiError extends Error` with `readonly status: number`
  - `fetchBpsJson(path: string, apiKey: string): Promise<unknown>`
  - `listVariables(opts: { apiKey: string; domain: string }): Promise<unknown>`
  - `fetchSeries(opts: { apiKey: string; domain: string; varId: string }): Promise<unknown>`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/bps/bpsClient.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest'
import { listVariables, MissingBpsKeyError, BpsApiError } from './bpsClient'

afterEach(() => vi.unstubAllGlobals())

describe('listVariables', () => {
  it('refuses to call without a key', async () => {
    const spy = vi.fn()
    vi.stubGlobal('fetch', spy)
    await expect(listVariables({ apiKey: '', domain: '3200' }))
      .rejects.toThrow(MissingBpsKeyError)
    // The point of the guard: no request was made at all.
    expect(spy).not.toHaveBeenCalled()
  })

  it('returns the parsed body on 200', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ status: 'OK', data: [] }), { status: 200 })))
    const raw = await listVariables({ apiKey: 'k', domain: '3200' })
    expect(raw).toEqual({ status: 'OK', data: [] })
  })

  it('puts the key in the URL and never in a header', async () => {
    const spy = vi.fn(async () =>
      new Response(JSON.stringify({ status: 'OK' }), { status: 200 }))
    vi.stubGlobal('fetch', spy)
    await listVariables({ apiKey: 'SECRET', domain: '3200' })
    const [url, init] = spy.mock.calls[0] as [string, RequestInit | undefined]
    expect(url).toContain('/domain/3200/')
    expect(url).toContain('SECRET')
    expect(init?.headers ?? {}).toEqual({})
  })

  it('throws BpsApiError carrying the status on a non-200', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })))
    await expect(listVariables({ apiKey: 'k', domain: '3200' }))
      .rejects.toMatchObject({ name: 'BpsApiError', status: 503 })
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/bps/bpsClient.test.ts`
Expected: FAIL — cannot resolve `./bpsClient`.

- [ ] **Step 3: Write the client**

Create `lib/zonasi/bps/bpsClient.ts`:

```ts
/**
 * HTTP against the BPS WebAPI. Deliberately does no parsing: the response
 * shape is the unknown this feature starts with, so the raw body is handed on
 * untouched and interpreted in ./parse.ts, which is fixture-tested.
 *
 * Shaped after scrape/placesClient.ts: the key arrives through opts rather
 * than being read from the environment here, so tests never need an env var
 * and the script keeps the one place that reads process.env.
 */
const BASE = 'https://webapi.bps.go.id/v1/api'

export class MissingBpsKeyError extends Error {
  constructor() {
    super('BPS_API_KEY is not set')
    this.name = 'MissingBpsKeyError'
  }
}

export class BpsApiError extends Error {
  readonly status: number
  constructor(status: number, body: string) {
    super(`BPS API returned ${status}: ${body.slice(0, 200)}`)
    this.name = 'BpsApiError'
    this.status = status
  }
}

export async function fetchBpsJson(path: string, apiKey: string): Promise<unknown> {
  if (!apiKey) throw new MissingBpsKeyError()
  // No headers at all: the BPS key travels in the path, and sending it twice
  // would put a secret somewhere nobody expects to redact.
  const res = await fetch(`${BASE}${path}`, { headers: {} })
  if (!res.ok) throw new BpsApiError(res.status, await res.text())
  return (await res.json()) as unknown
}

export function listVariables(
  opts: { apiKey: string; domain: string },
): Promise<unknown> {
  return fetchBpsJson(
    `/list/model/var/domain/${opts.domain}/key/${opts.apiKey}`,
    opts.apiKey,
  )
}

export function fetchSeries(
  opts: { apiKey: string; domain: string; varId: string },
): Promise<unknown> {
  return fetchBpsJson(
    `/list/model/data/domain/${opts.domain}/var/${opts.varId}/key/${opts.apiKey}`,
    opts.apiKey,
  )
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/bps/bpsClient.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Write the probe script**

Create `scripts/import-bps.ts`. In this task it supports `--probe` only; Task 6 adds the ingest.

```ts
/**
 * Pull BPS regional statistics.
 *
 *   npm run import:bps -- --probe 3200       list the variables one domain offers
 *
 * The probe exists because BPS variable ids differ between domains, so the
 * indicator catalogue has to be filled from what the API actually returns
 * rather than from an assumption. It writes nothing to the database.
 */
import fs from 'node:fs'
import path from 'node:path'
import { listVariables } from '@/lib/zonasi/bps/bpsClient'

function fail(message: string): void {
  console.error(message)
  process.exitCode = 1
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const probeIdx = args.indexOf('--probe')

  if (probeIdx < 0) {
    fail('Belum ada mode selain --probe. Gunakan: npm run import:bps -- --probe 3200')
    return
  }
  const domain = args[probeIdx + 1]
  if (!domain || !/^\d{4}$/.test(domain)) {
    fail(`--probe butuh kode domain 4 angka (diterima: "${domain ?? ''}"). ` +
         'Contoh: --probe 3200 untuk Jawa Barat.')
    return
  }

  const apiKey = process.env.BPS_API_KEY
  if (!apiKey) {
    fail('BPS_API_KEY belum diisi di .env — tidak ada yang ditarik.')
    return
  }

  const raw = await listVariables({ apiKey, domain })

  // Recorded verbatim, because this file becomes the fixture the parser in
  // Task 2 is tested against. A summary would lose exactly the shape we are
  // probing for.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = path.resolve(process.cwd(), `data/bps-probe-${domain}-${stamp}.json`)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(raw, null, 2), 'utf-8')

  console.log(`tersimpan: ${out}`)
  console.log(JSON.stringify(raw, null, 2).slice(0, 4000))
}

main().catch((err) => {
  console.error(`Gagal: ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
```

- [ ] **Step 6: Wire the npm script and the env var**

In `package.json`, add to `"scripts"`, after `"import:visits"`:

```json
"import:bps": "tsx --env-file-if-exists=.env scripts/import-bps.ts",
```

In `.env.example`, add:

```
# BPS WebAPI key, from https://webapi.bps.go.id/developer/
BPS_API_KEY=
```

- [ ] **Step 7: Run the probe against the live API and record the response**

Run: `npm run import:bps -- --probe 3200`

Expected: a `data/bps-probe-3200-<timestamp>.json` file and a printed excerpt.

Then **report back before continuing**, with:
1. Whether the response lists variables for PDRB and construction at all.
2. Whether a data response carries `vervar` entries for the kabupaten inside the province, or only the province itself.

Answer 2 decides the request count: province domains with `vervar` is roughly 38 domains × indicators × years; per-domain fallback is 514 × the same. The spec requires this number to be reported to the user before Task 6 proceeds.

- [ ] **Step 8: Keep probe dumps out of git**

Append to `.gitignore`:

```
data/bps-probe-*.json
```

- [ ] **Step 9: Commit**

```bash
git add lib/zonasi/bps/bpsClient.ts lib/zonasi/bps/bpsClient.test.ts \
        scripts/import-bps.ts package.json .env.example .gitignore
git commit -m "feat(bps): add WebAPI client and a probe that records a real response"
```

---

### Task 2: Parse the variable list and the data series

**Files:**
- Create: `lib/zonasi/bps/contract.ts`
- Create: `lib/zonasi/bps/parse.ts`
- Create: `lib/zonasi/bps/parse.test.ts`
- Create: `lib/zonasi/bps/fixtures/variables-3200.json` (copied from Task 1's dump)
- Create: `lib/zonasi/bps/fixtures/series-3200.json` (recorded in Step 1)

**Interfaces:**
- Consumes: `fetchSeries`, `listVariables` from Task 1.
- Produces:
  - `interface BpsVariable { varId: string; title: string }`
  - `interface SeriesPoint { vervarId: string; vervarLabel: string; year: number; value: number }`
  - `parseVariableList(raw: unknown): BpsVariable[]`
  - `parseSeries(raw: unknown): SeriesPoint[]`

- [ ] **Step 1: Record a data-series response**

Extend the probe in `scripts/import-bps.ts` so it can also record one series. Add the import `fetchSeries` beside `listVariables`, then inside the probe branch, after the `domain` guard, insert:

```ts
  const seriesIdx = args.indexOf('--series')
  const varId = seriesIdx >= 0 ? args[seriesIdx + 1] : null
  if (seriesIdx >= 0 && (!varId || !/^\d+$/.test(varId))) {
    fail(`--series butuh id variabel berupa angka (diterima: "${varId ?? ''}").`)
    return
  }
```

and replace the single `listVariables` call with:

```ts
  const raw = varId
    ? await fetchSeries({ apiKey, domain, varId })
    : await listVariables({ apiKey, domain })
  const kind = varId ? `series-${domain}-${varId}` : `probe-${domain}`
```

using `kind` in place of `probe-${domain}` in the output filename. Add `--series` and its value to the `consumed`/`unknownArgs` guard when Task 5 adds it.

Run it for one PDRB construction variable id found in Task 1:

```bash
npm run import:bps -- --probe 3200 --series <varId>
```

Then copy both dumps into `lib/zonasi/bps/fixtures/` as `variables-3200.json` and `series-3200.json`.

Fixtures are committed, unlike the raw dumps: they are the only thing that keeps the parser honest, and they must travel with the test.

- [ ] **Step 2: Write the failing test**

Create `lib/zonasi/bps/parse.test.ts`. The assertions below are written against the shape BPS documents — `data[0]` pagination and `data[1]` the item array for a variable list, and a `datacontent` map keyed by concatenated ids for a series. **Verify each against the recorded fixture and correct the parser, not the test's intent, if the real shape differs.**

```ts
import { describe, it, expect } from 'vitest'
import { parseVariableList, parseSeries } from './parse'
import variables from './fixtures/variables-3200.json'
import series from './fixtures/series-3200.json'

describe('parseVariableList', () => {
  it('reads every variable out of the recorded response', () => {
    const out = parseVariableList(variables)
    expect(out.length).toBeGreaterThan(0)
    for (const v of out) {
      expect(v.varId).toMatch(/^\d+$/)
      expect(v.title.length).toBeGreaterThan(0)
    }
  })

  it('returns an empty array rather than throwing on an unexpected body', () => {
    // An unavailable domain answers with a body that has no item array at all.
    // Returning empty lets the caller report "nothing for this domain" instead
    // of aborting a 38-domain pass on one of them.
    expect(parseVariableList({ status: 'Error' })).toEqual([])
    expect(parseVariableList(null)).toEqual([])
  })
})

describe('parseSeries', () => {
  it('reads year and value pairs out of the recorded response', () => {
    const out = parseSeries(series)
    expect(out.length).toBeGreaterThan(0)
    for (const p of out) {
      expect(p.year).toBeGreaterThan(2000)
      expect(p.year).toBeLessThan(2100)
      expect(Number.isFinite(p.value)).toBe(true)
      expect(p.vervarLabel.length).toBeGreaterThan(0)
    }
  })

  it('drops a point whose value is not a number instead of writing NaN', () => {
    // BPS marks a suppressed or unavailable figure with a non-numeric
    // placeholder. NaN in bps_values would survive every later check and
    // silently colour an area.
    const out = parseSeries({
      vervar: [{ val: '3216', label: 'Bekasi' }],
      tahun: [{ val: '2024', label: '2024' }],
      datacontent: { '32161000002024': '-' },
    })
    expect(out).toEqual([])
  })

  it('returns an empty array on an unexpected body', () => {
    expect(parseSeries({ status: 'Error' })).toEqual([])
    expect(parseSeries(undefined)).toEqual([])
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/bps/parse.test.ts`
Expected: FAIL — cannot resolve `./parse`.

- [ ] **Step 4: Write the contract and the parser**

Create `lib/zonasi/bps/contract.ts`:

```ts
/** One variable BPS offers for a domain. */
export interface BpsVariable {
  varId: string
  title: string
}

/** One figure: an area, a year, a number. */
export interface SeriesPoint {
  /** BPS vervar id, digits only — '3216'. Mapped in ./codes.ts. */
  vervarId: string
  /** BPS's own label for the area, used to resolve provinces by name. */
  vervarLabel: string
  year: number
  value: number
}
```

Create `lib/zonasi/bps/parse.ts`:

```ts
/**
 * Raw BPS JSON into typed rows.
 *
 * Every function returns an empty array rather than throwing on a shape it
 * does not recognise. A 38-domain pass must not abort because one domain
 * answers with an error body; the caller counts what came back and reports the
 * domains that gave nothing.
 */
import type { BpsVariable, SeriesPoint } from './contract'

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null
}

/** BPS wraps list payloads as `data: [pagination, items]`. */
function itemsOf(raw: unknown): unknown[] {
  const root = asRecord(raw)
  const data = root?.data
  if (!Array.isArray(data)) return []
  const items = data.find((d) => Array.isArray(d))
  return Array.isArray(items) ? items : []
}

export function parseVariableList(raw: unknown): BpsVariable[] {
  const out: BpsVariable[] = []
  for (const item of itemsOf(raw)) {
    const r = asRecord(item)
    if (!r) continue
    const varId = r.var_id ?? r.val
    const title = r.title ?? r.label
    if (varId === undefined || title === undefined) continue
    out.push({ varId: String(varId), title: String(title) })
  }
  return out
}

interface Labelled { val: string; label: string }

function labelled(v: unknown): Labelled[] {
  if (!Array.isArray(v)) return []
  const out: Labelled[] = []
  for (const item of v) {
    const r = asRecord(item)
    if (!r || r.val === undefined) continue
    out.push({ val: String(r.val), label: String(r.label ?? r.val) })
  }
  return out
}

/**
 * `datacontent` keys concatenate vervar + var + turvar + year + turtahun ids,
 * so a key cannot be split reliably by position. Instead every (vervar, year)
 * pair we know about is looked for as a prefix-and-suffix match, which is what
 * makes this robust to the turvar/turtahun segments in the middle.
 */
export function parseSeries(raw: unknown): SeriesPoint[] {
  const root = asRecord(raw)
  if (!root) return []
  const content = asRecord(root.datacontent)
  if (!content) return []

  const vervars = labelled(root.vervar)
  const years = labelled(root.tahun)
  if (vervars.length === 0 || years.length === 0) return []

  const out: SeriesPoint[] = []
  for (const [key, rawValue] of Object.entries(content)) {
    const vervar = vervars.find((v) => key.startsWith(v.val))
    if (!vervar) continue
    const rest = key.slice(vervar.val.length)
    const year = years.find((y) => rest.endsWith(y.val) || rest.includes(y.val))
    if (!year) continue

    // A suppressed figure is a placeholder string, not a number. Number('-')
    // is NaN, which would survive into bps_values and colour an area with
    // nothing behind it.
    const value = typeof rawValue === 'number' ? rawValue : Number(rawValue)
    if (!Number.isFinite(value)) continue

    out.push({
      vervarId: vervar.val,
      vervarLabel: vervar.label,
      year: Number(year.val),
      value,
    })
  }
  return out
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/bps/parse.test.ts`
Expected: PASS, 5 tests. If the fixture's real shape differs from the assumptions above, adjust `parse.ts` until it passes against the fixture — the fixture is the authority, not this plan.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/bps/contract.ts lib/zonasi/bps/parse.ts \
        lib/zonasi/bps/parse.test.ts lib/zonasi/bps/fixtures scripts/import-bps.ts
git commit -m "feat(bps): parse the variable list and data series against recorded responses"
```

---

### Task 3: Map BPS codes to `areas` codes

**Files:**
- Create: `lib/zonasi/bps/codes.ts`
- Create: `lib/zonasi/bps/codes.test.ts`

**Interfaces:**
- Consumes: `resolveProvince` from `lib/zonasi/provinces.ts`; `areaByCode` from `lib/zonasi/geo/areas.ts`.
- Produces:
  - `bpsToAreaCode(vervarId: string): string | null`
  - `provinceAreaCode(label: string): string | null`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/bps/codes.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { bpsToAreaCode, provinceAreaCode } from './codes'

describe('bpsToAreaCode', () => {
  it('dots a four-digit kabupaten code', () => {
    expect(bpsToAreaCode('3216')).toBe('32.16')
  })

  it('rejects a code of the wrong length instead of guessing', () => {
    // No padding, deliberately: province numbers run 11 to 94, so no
    // kabupaten or kecamatan code ever begins with a zero and a "lost leading
    // zero" cannot happen. Guessing one would turn an unrecognised id into a
    // confident wrong area.
    expect(bpsToAreaCode('101')).toBeNull()
    expect(bpsToAreaCode('32')).toBeNull()
    expect(bpsToAreaCode('321601')).toBeNull()
  })

  it('dots a seven-digit kecamatan code', () => {
    expect(bpsToAreaCode('3216010')).toBe('32.16.010')
  })

  it('returns null for a code no area has', () => {
    expect(bpsToAreaCode('9999')).toBeNull()
  })

  it('returns null for something that is not a code', () => {
    expect(bpsToAreaCode('')).toBeNull()
    expect(bpsToAreaCode('Jawa Barat')).toBeNull()
  })
})

describe('provinceAreaCode', () => {
  it('resolves a province by its BPS label, not by KODE_PROV', () => {
    expect(provinceAreaCode('JAWA BARAT')).toBe('jawa-barat')
    expect(provinceAreaCode('Papua Tengah')).toBe('papua-tengah')
  })

  it('tells the four Papua provinces apart', () => {
    // The whole reason this goes through the name: the shipped GeoJSON gives
    // KODE_PROV 91 to all four Papua provinces, so a numeric mapping would
    // merge them. See lib/zonasi/provinces.ts.
    const codes = ['Papua', 'Papua Tengah', 'Papua Selatan', 'Papua Pegunungan']
      .map(provinceAreaCode)
    expect(new Set(codes).size).toBe(4)
  })

  it('returns null for an unknown label', () => {
    expect(provinceAreaCode('Negeri Dongeng')).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/bps/codes.test.ts`
Expected: FAIL — cannot resolve `./codes`.

- [ ] **Step 3: Write the mapping**

Create `lib/zonasi/bps/codes.ts`:

```ts
/**
 * BPS numeric codes to `areas` codes.
 *
 * Kabupaten and kecamatan codes in `areas` are the official numeric codes with
 * dots ('32.16', '32.16.010'), so the mapping is punctuation plus an existence
 * check against the shipped index — an unmatched code is reported, never
 * written.
 *
 * Provinces are different and must stay different: `areas` keys them by name
 * slug because KODE_PROV is not unique across the Papua provinces, so a
 * province is resolved through its BPS label and never through its number.
 */
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { resolveProvince } from '@/lib/zonasi/provinces'

export function bpsToAreaCode(vervarId: string): string | null {
  const digits = String(vervarId).trim()
  if (!/^\d+$/.test(digits)) return null

  // Only the two real lengths, and no padding. Province numbers run 11 to 94,
  // so no kabupaten or kecamatan code begins with a zero: a "lost leading
  // zero" cannot happen, and padding for one would turn an unrecognised id
  // into a confident wrong area.
  const dotted = digits.length === 4
    ? `${digits.slice(0, 2)}.${digits.slice(2)}`
    : digits.length === 7
      ? `${digits.slice(0, 2)}.${digits.slice(2, 4)}.${digits.slice(4)}`
      : null
  if (dotted === null) return null

  // Existence decides. A code that parses but names no area we hold is a
  // kabupaten from a pemekaran our geometry predates, and the caller reports it.
  return areaByCode(dotted) ? dotted : null
}

export function provinceAreaCode(label: string): string | null {
  const code = resolveProvince(label)
  return code && areaByCode(code) ? code : null
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/bps/codes.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/bps/codes.ts lib/zonasi/bps/codes.test.ts
git commit -m "feat(bps): map BPS codes to area codes, provinces by name"
```

---

### Task 4: Schema and repository

**Files:**
- Modify: `lib/zonasi/db/schema.sql` (append)
- Modify: `lib/zonasi/db/repository.ts` (append)
- Create: `lib/zonasi/db/bps.test.ts`
- Create: `lib/zonasi/bps/catalogue.ts`

**Interfaces:**
- Consumes: `BpsVariable` from Task 2.
- Produces:
  - `interface BpsIndicator { code: string; label: string; unit: string; level: 'province' | 'kabupaten'; bpsVar: string | null; enabled: boolean }`
  - `interface BpsValueRow { areaCode: string; indicatorCode: string; year: number; value: number; runId: number | null }`
  - `interface BpsRunRow { id: number; startedAt: string; finishedAt: string | null; requestsUsed: number; rowsWritten: number; years: string; status: 'running' | 'ok' | 'partial' | 'failed'; error: string | null }`
  - `putBpsIndicators(db, rows: BpsIndicator[]): number`
  - `listBpsIndicators(db): BpsIndicator[]`
  - `putBpsValues(db, rows: BpsValueRow[]): number`
  - `listBpsValues(db): BpsValueRow[]`
  - `startBpsRun(db, startedAt: string, years: string): number`
  - `finishBpsRun(db, id: number, patch: { finishedAt: string; requestsUsed: number; rowsWritten: number; status: BpsRunRow['status']; error: string | null }): void`
  - `latestBpsRun(db): BpsRunRow | null`
  - `CATALOGUE: BpsIndicator[]` from `lib/zonasi/bps/catalogue.ts`

- [ ] **Step 1: Append the tables to `lib/zonasi/db/schema.sql`**

```sql
-- BPS regional statistics. Three tables kept out of `areas` for the reason
-- `matches` and `place_scores` are kept out of `places`: syncAreas() rewrites
-- `areas` on every geo build, and fetched data must outlive that.
--
-- See docs/superpowers/specs/2026-11-25-bps-statistik-wilayah-design.md.
--
-- The catalogue is rows rather than columns because the figures are about ten
-- indicators over several years: as columns, every new indicator and every new
-- year would be a schema migration.
CREATE TABLE IF NOT EXISTS bps_indicators (
  code     TEXT PRIMARY KEY,
  label    TEXT NOT NULL,
  unit     TEXT NOT NULL,
  level    TEXT NOT NULL CHECK (level IN ('province','kabupaten')),
  bps_var  TEXT,
  enabled  INTEGER NOT NULL DEFAULT 1
);

-- `area_code` is deliberately NOT a foreign key to `areas`. BPS publishes for
-- kabupaten created by pemekaran that our geometry does not hold yet, and a FK
-- would abort a 5,000-row ingest over one of them. Unmatched codes never reach
-- this table: bpsToAreaCode returns null for them and the run reports them.
CREATE TABLE IF NOT EXISTS bps_values (
  area_code      TEXT NOT NULL,
  indicator_code TEXT NOT NULL REFERENCES bps_indicators(code),
  year           INTEGER NOT NULL,
  value          REAL NOT NULL,
  run_id         INTEGER,
  PRIMARY KEY (area_code, indicator_code, year)
);
CREATE INDEX IF NOT EXISTS idx_bps_values_area ON bps_values(area_code);

-- Mirrors scrape_runs, for the same reason: an external, rate-limited fetch
-- needs a record of what was pulled and when.
CREATE TABLE IF NOT EXISTS bps_runs (
  id            INTEGER PRIMARY KEY,
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  requests_used INTEGER NOT NULL DEFAULT 0,
  rows_written  INTEGER NOT NULL DEFAULT 0,
  years         TEXT NOT NULL,
  status        TEXT NOT NULL,
  error         TEXT
);
```

- [ ] **Step 2: Write the failing test**

Create `lib/zonasi/db/bps.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import {
  openDb, migrate,
  putBpsIndicators, listBpsIndicators,
  putBpsValues, listBpsValues,
  startBpsRun, finishBpsRun, latestBpsRun,
} from './repository'
import { CATALOGUE } from '@/lib/zonasi/bps/catalogue'

const db = openDb(':memory:')
migrate(db)

beforeEach(() => {
  db.exec('DELETE FROM bps_values; DELETE FROM bps_indicators; DELETE FROM bps_runs;')
})

describe('bps_indicators', () => {
  it('stores the catalogue and reads it back', () => {
    expect(putBpsIndicators(db, CATALOGUE)).toBe(CATALOGUE.length)
    const back = listBpsIndicators(db)
    expect(back).toHaveLength(CATALOGUE.length)
    expect(back.find((i) => i.code === 'laju_konstruksi')?.unit).toBe('persen')
  })

  it('is idempotent and updates in place', () => {
    putBpsIndicators(db, CATALOGUE)
    putBpsIndicators(db, [{ ...CATALOGUE[0], bpsVar: '999' }])
    expect(listBpsIndicators(db)).toHaveLength(CATALOGUE.length)
    expect(listBpsIndicators(db).find((i) => i.code === CATALOGUE[0].code)?.bpsVar)
      .toBe('999')
  })
})

describe('bps_values', () => {
  beforeEach(() => { putBpsIndicators(db, CATALOGUE) })

  it('stores one figure per area, indicator and year', () => {
    const n = putBpsValues(db, [
      { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2024, value: 6.1, runId: null },
      { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2023, value: 5.4, runId: null },
    ])
    expect(n).toBe(2)
    expect(listBpsValues(db)).toHaveLength(2)
  })

  it('replaces a re-fetched figure rather than duplicating it', () => {
    putBpsValues(db, [
      { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2024, value: 6.1, runId: null },
    ])
    putBpsValues(db, [
      { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2024, value: 6.3, runId: null },
    ])
    const rows = listBpsValues(db)
    expect(rows).toHaveLength(1)
    expect(rows[0].value).toBe(6.3)
  })
})

describe('bps_runs', () => {
  it('records a run from start to finish', () => {
    const id = startBpsRun(db, '2026-11-25T01:00:00Z', '2022,2023,2024')
    expect(latestBpsRun(db)?.status).toBe('running')
    finishBpsRun(db, id, {
      finishedAt: '2026-11-25T01:05:00Z',
      requestsUsed: 120, rowsWritten: 4800, status: 'ok', error: null,
    })
    const run = latestBpsRun(db)
    expect(run).toMatchObject({ status: 'ok', rowsWritten: 4800, requestsUsed: 120 })
  })

  it('returns null when nothing has run', () => {
    expect(latestBpsRun(db)).toBeNull()
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/db/bps.test.ts`
Expected: FAIL — `putBpsIndicators` is not exported.

- [ ] **Step 4: Write the catalogue**

Create `lib/zonasi/bps/catalogue.ts`:

```ts
/**
 * The indicators this feature holds, as data.
 *
 * `bpsVar` is null until a probe fills it: BPS variable ids differ between
 * domains, so the ingest resolves them per domain by matching `label` against
 * the variable titles the API returns, and caches what it found here.
 *
 * Codes are the contract between this file, demandIndex's INDICATOR_EDGES and
 * every test. They do not change without changing all three.
 */
import type { BpsIndicator } from '@/lib/zonasi/db/repository'

export const CATALOGUE: BpsIndicator[] = [
  { code: 'pdrb_konstruksi_adhk', label: 'PDRB sektor konstruksi (ADHK)', unit: 'miliar rupiah', level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'laju_konstruksi',      label: 'Laju pertumbuhan konstruksi',   unit: 'persen',        level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'pdrb_total_adhk',      label: 'PDRB total (ADHK)',             unit: 'miliar rupiah', level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'laju_pdrb',            label: 'Laju pertumbuhan ekonomi',      unit: 'persen',        level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'rumah_tangga',         label: 'Jumlah rumah tangga',           unit: 'rumah tangga',  level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'laju_rumah_tangga',    label: 'Laju pertumbuhan rumah tangga', unit: 'persen',        level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'penduduk',             label: 'Jumlah penduduk',               unit: 'jiwa',          level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'laju_penduduk',        label: 'Laju pertumbuhan penduduk',     unit: 'persen',        level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'rumah_layak',          label: 'Rumah tangga dengan hunian layak', unit: 'persen',     level: 'kabupaten', bpsVar: null, enabled: true },
  { code: 'luas_lantai',          label: 'Rata-rata luas lantai per kapita', unit: 'm²',         level: 'kabupaten', bpsVar: null, enabled: true },
]
```

- [ ] **Step 5: Write the repository functions**

Append to `lib/zonasi/db/repository.ts`:

```ts
export interface BpsIndicator {
  code: string
  label: string
  unit: string
  level: 'province' | 'kabupaten'
  /** The BPS variable id, once a probe has resolved it. */
  bpsVar: string | null
  enabled: boolean
}

export interface BpsValueRow {
  areaCode: string
  indicatorCode: string
  year: number
  value: number
  runId: number | null
}

export interface BpsRunRow {
  id: number
  startedAt: string
  finishedAt: string | null
  requestsUsed: number
  rowsWritten: number
  years: string
  status: 'running' | 'ok' | 'partial' | 'failed'
  error: string | null
}

export function putBpsIndicators(db: DatabaseSync, rows: BpsIndicator[]): number {
  const stmt = db.prepare(`
    INSERT INTO bps_indicators (code, label, unit, level, bps_var, enabled)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET
      label=excluded.label, unit=excluded.unit, level=excluded.level,
      bps_var=excluded.bps_var, enabled=excluded.enabled
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.code, r.label, r.unit, r.level, r.bpsVar, r.enabled ? 1 : 0)
    n++
  }
  return n
}

export function listBpsIndicators(db: DatabaseSync): BpsIndicator[] {
  const rows = db.prepare('SELECT * FROM bps_indicators').all() as Record<string, unknown>[]
  return rows.map((r) => ({
    code: String(r.code),
    label: String(r.label),
    unit: String(r.unit),
    level: String(r.level) as BpsIndicator['level'],
    bpsVar: (r.bps_var as string) ?? null,
    enabled: Number(r.enabled) === 1,
  }))
}

export function putBpsValues(db: DatabaseSync, rows: BpsValueRow[]): number {
  const stmt = db.prepare(`
    INSERT INTO bps_values (area_code, indicator_code, year, value, run_id)
    VALUES (?,?,?,?,?)
    ON CONFLICT(area_code, indicator_code, year) DO UPDATE SET
      value=excluded.value, run_id=excluded.run_id
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.areaCode, r.indicatorCode, r.year, r.value, r.runId)
    n++
  }
  return n
}

export function listBpsValues(db: DatabaseSync): BpsValueRow[] {
  const rows = db.prepare('SELECT * FROM bps_values').all() as Record<string, unknown>[]
  return rows.map((r) => ({
    areaCode: String(r.area_code),
    indicatorCode: String(r.indicator_code),
    year: Number(r.year),
    value: Number(r.value),
    runId: r.run_id === null || r.run_id === undefined ? null : Number(r.run_id),
  }))
}

export function startBpsRun(db: DatabaseSync, startedAt: string, years: string): number {
  db.prepare(
    "INSERT INTO bps_runs (started_at, years, status) VALUES (?,?,'running')",
  ).run(startedAt, years)
  const r = db.prepare('SELECT id FROM bps_runs ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown>
  return Number(r.id)
}

export function finishBpsRun(
  db: DatabaseSync,
  id: number,
  patch: {
    finishedAt: string
    requestsUsed: number
    rowsWritten: number
    status: BpsRunRow['status']
    error: string | null
  },
): void {
  db.prepare(`
    UPDATE bps_runs
       SET finished_at=?, requests_used=?, rows_written=?, status=?, error=?
     WHERE id=?
  `).run(patch.finishedAt, patch.requestsUsed, patch.rowsWritten,
         patch.status, patch.error, id)
}

export function latestBpsRun(db: DatabaseSync): BpsRunRow | null {
  const r = db.prepare('SELECT * FROM bps_runs ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined
  if (!r) return null
  return {
    id: Number(r.id),
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string) ?? null,
    requestsUsed: Number(r.requests_used),
    rowsWritten: Number(r.rows_written),
    years: String(r.years),
    status: String(r.status) as BpsRunRow['status'],
    error: (r.error as string) ?? null,
  }
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/db/bps.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 7: Run the whole suite — the schema file is shared**

Run: `npm test`
Expected: PASS. Every existing test calls `migrate()`, which execs the whole of `schema.sql`, so a syntax error in the appended SQL breaks all of them at once.

- [ ] **Step 8: Commit**

```bash
git add lib/zonasi/db/schema.sql lib/zonasi/db/repository.ts \
        lib/zonasi/db/bps.test.ts lib/zonasi/bps/catalogue.ts
git commit -m "feat(bps): add indicator, value and run tables with their repository"
```

---

### Task 5: The ingest run

**Files:**
- Create: `lib/zonasi/bps/runImport.ts`
- Create: `lib/zonasi/bps/runImport.test.ts`
- Modify: `scripts/import-bps.ts`
- Modify: `docs/zonasi-runbook.md`

**Interfaces:**
- Consumes: `fetchSeries`, `listVariables` (Task 1); `parseSeries`, `parseVariableList` (Task 2); `bpsToAreaCode`, `provinceAreaCode` (Task 3); `putBpsValues`, `putBpsIndicators`, `startBpsRun`, `finishBpsRun`, `CATALOGUE` (Task 4).
- Produces:
  - `interface ImportResult { requests: number; rows: BpsValueRow[]; written: number; unknownCodes: string[]; domainsWithNothing: string[] }`
  - `runImport(opts: { db: DatabaseSync; apiKey: string; years: number[]; apply: boolean; domains?: string[]; fetchSeriesFn?: typeof fetchSeries; listVariablesFn?: typeof listVariables }): Promise<ImportResult>`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/bps/runImport.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { openDb, migrate, listBpsValues, latestBpsRun } from '@/lib/zonasi/db/repository'
import { runImport } from './runImport'

const db = openDb(':memory:')
migrate(db)

beforeEach(() => {
  db.exec('DELETE FROM bps_values; DELETE FROM bps_indicators; DELETE FROM bps_runs;')
})

const VARIABLES = {
  status: 'OK',
  data: [{ page: 1 }, [{ var_id: '52', title: 'Laju Pertumbuhan Konstruksi' }]],
}

/**
 * Bekasi is in the shipped geometry; 9999 is not. '3200' is the province's own
 * row, which a province domain returns alongside its kabupaten.
 */
const SERIES = {
  vervar: [
    { val: '3216', label: 'Bekasi' },
    { val: '9999', label: 'Kabupaten Baru' },
    { val: '3200', label: 'JAWA BARAT' },
  ],
  tahun: [{ val: '2024', label: '2024' }],
  datacontent: { '3216522024': 6.1, '9999522024': 4.2, '3200522024': 5.5 },
}

function fakeApi() {
  let requests = 0
  return {
    requests: () => requests,
    listVariablesFn: async () => { requests++; return VARIABLES },
    fetchSeriesFn: async () => { requests++; return SERIES },
  }
}

describe('runImport', () => {
  it('writes nothing unless apply is true', async () => {
    const api = fakeApi()
    const result = await runImport({
      db, apiKey: 'k', years: [2024], apply: false, domains: ['3200'],
      listVariablesFn: api.listVariablesFn, fetchSeriesFn: api.fetchSeriesFn,
    })
    expect(result.rows.length).toBeGreaterThan(0)
    expect(result.written).toBe(0)
    expect(listBpsValues(db)).toEqual([])
    // A dry run still has to have asked, or it is not a preview of anything.
    expect(result.requests).toBeGreaterThan(0)
  })

  it('writes the rows under apply and records the run', async () => {
    const api = fakeApi()
    const result = await runImport({
      db, apiKey: 'k', years: [2024], apply: true, domains: ['3200'],
      listVariablesFn: api.listVariablesFn, fetchSeriesFn: api.fetchSeriesFn,
    })
    // Bekasi and the province's own row. 9999 is not an area we hold.
    expect(result.written).toBe(2)
    const rows = listBpsValues(db)
    expect(rows.find((r) => r.areaCode === '32.16')).toMatchObject({
      indicatorCode: 'laju_konstruksi', year: 2024, value: 6.1,
    })
    expect(latestBpsRun(db)).toMatchObject({ status: 'ok', rowsWritten: 2 })
    expect(rows[0].runId).toBe(latestBpsRun(db)!.id)
  })

  it('files a province row under its slug, not under a dotted number', async () => {
    // Without the label fallback every province figure would land in
    // unknownCodes: '3200' dots to '32.00', which names no area.
    const api = fakeApi()
    await runImport({
      db, apiKey: 'k', years: [2024], apply: true, domains: ['3200'],
      listVariablesFn: api.listVariablesFn, fetchSeriesFn: api.fetchSeriesFn,
    })
    const rows = listBpsValues(db)
    expect(rows.find((r) => r.areaCode === 'jawa-barat')?.value).toBe(5.5)
    expect(rows.some((r) => r.areaCode === '32.00')).toBe(false)
  })

  it('reports an unknown area code and still writes the rest', async () => {
    const api = fakeApi()
    const result = await runImport({
      db, apiKey: 'k', years: [2024], apply: true, domains: ['3200'],
      listVariablesFn: api.listVariablesFn, fetchSeriesFn: api.fetchSeriesFn,
    })
    expect(result.unknownCodes).toContain('9999')
    expect(result.written).toBe(2)
  })

  it('reports a domain that offers no matching variable instead of throwing', async () => {
    const result = await runImport({
      db, apiKey: 'k', years: [2024], apply: true, domains: ['3200'],
      listVariablesFn: async () => ({ status: 'Error' }),
      fetchSeriesFn: async () => SERIES,
    })
    expect(result.domainsWithNothing).toEqual(['3200'])
    expect(result.written).toBe(0)
    expect(latestBpsRun(db)?.status).toBe('partial')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/bps/runImport.test.ts`
Expected: FAIL — cannot resolve `./runImport`.

- [ ] **Step 3: Write the run**

Create `lib/zonasi/bps/runImport.ts`:

```ts
/**
 * One ingest pass.
 *
 * Dry run is the default and `apply` is what writes, following runScrape. The
 * reason is not cost — BPS is free — but rate limits and wrong variable ids:
 * once 5,000 rows are in against the wrong variable, there is no way to tell
 * which figures are wrong.
 *
 * The fetch functions are injected so the test drives a fake API with no
 * network and no key.
 */
import type { DatabaseSync } from 'node:sqlite'
import {
  putBpsValues, putBpsIndicators, startBpsRun, finishBpsRun,
  type BpsValueRow, type BpsIndicator,
} from '@/lib/zonasi/db/repository'
import { listVariables as realListVariables, fetchSeries as realFetchSeries } from './bpsClient'
import { parseVariableList, parseSeries } from './parse'
import { bpsToAreaCode, provinceAreaCode } from './codes'
import { CATALOGUE } from './catalogue'

export interface ImportResult {
  requests: number
  rows: BpsValueRow[]
  written: number
  /** BPS vervar ids that name no area we hold. Reported, never written. */
  unknownCodes: string[]
  /** Domains that offered no variable matching any catalogue label. */
  domainsWithNothing: string[]
}

/** Province domains: '1100' for Aceh through to the Papua provinces. */
export function defaultDomains(): string[] {
  const out: string[] = []
  for (let p = 11; p <= 94; p++) out.push(`${String(p).padStart(2, '0')}00`)
  return out
}

/**
 * Which catalogue indicator a BPS variable title is. Matched on words rather
 * than on an id, because the ids differ between domains — that is the whole
 * reason the catalogue carries a label.
 */
function indicatorFor(title: string, catalogue: BpsIndicator[]): BpsIndicator | null {
  const t = title.toLowerCase()
  for (const ind of catalogue) {
    const words = ind.label.toLowerCase().split(/\s+/).filter((w) => w.length > 4)
    if (words.length > 0 && words.every((w) => t.includes(w))) return ind
  }
  return null
}

export async function runImport(opts: {
  db: DatabaseSync
  apiKey: string
  years: number[]
  apply: boolean
  domains?: string[]
  listVariablesFn?: typeof realListVariables
  fetchSeriesFn?: typeof realFetchSeries
}): Promise<ImportResult> {
  const listVariablesFn = opts.listVariablesFn ?? realListVariables
  const fetchSeriesFn = opts.fetchSeriesFn ?? realFetchSeries
  const domains = opts.domains ?? defaultDomains()

  const runId = opts.apply
    ? startBpsRun(opts.db, new Date().toISOString(), opts.years.join(','))
    : null
  if (opts.apply) putBpsIndicators(opts.db, CATALOGUE)

  const result: ImportResult = {
    requests: 0, rows: [], written: 0, unknownCodes: [], domainsWithNothing: [],
  }
  const unknown = new Set<string>()
  const years = new Set(opts.years)

  for (const domain of domains) {
    const variables = parseVariableList(await listVariablesFn({ apiKey: opts.apiKey, domain }))
    result.requests++

    const wanted = variables
      .map((v) => ({ v, ind: indicatorFor(v.title, CATALOGUE) }))
      .filter((x): x is { v: typeof variables[number]; ind: BpsIndicator } => x.ind !== null)

    if (wanted.length === 0) {
      // Not fatal. A 38-domain pass must not abort because one province
      // answers with an error body; the caller sees which ones gave nothing.
      result.domainsWithNothing.push(domain)
      continue
    }

    for (const { v, ind } of wanted) {
      const points = parseSeries(
        await fetchSeriesFn({ apiKey: opts.apiKey, domain, varId: v.varId }),
      )
      result.requests++

      for (const p of points) {
        if (!years.has(p.year)) continue
        // A province domain's vervar list holds the province itself alongside
        // its kabupaten, and a province's own code is a name slug rather than
        // a number — '3200' would dot to '32.00', which names no area. So the
        // numeric mapping is tried first and the label second; without the
        // fallback every province figure would be filed as an unknown code.
        const areaCode = bpsToAreaCode(p.vervarId) ?? provinceAreaCode(p.vervarLabel)
        if (areaCode === null) { unknown.add(p.vervarId); continue }
        result.rows.push({
          areaCode,
          indicatorCode: ind.code,
          year: p.year,
          value: p.value,
          runId,
        })
      }
    }
  }

  result.unknownCodes = [...unknown]

  if (opts.apply && runId !== null) {
    result.written = putBpsValues(opts.db, result.rows)
    finishBpsRun(opts.db, runId, {
      finishedAt: new Date().toISOString(),
      requestsUsed: result.requests,
      rowsWritten: result.written,
      // 'partial' when any domain gave nothing: the pass completed, but it did
      // not bring back what it set out for, and a bare 'ok' would hide that.
      status: result.domainsWithNothing.length > 0 ? 'partial' : 'ok',
      error: null,
    })
  }

  return result
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/bps/runImport.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Wire the script**

In `scripts/import-bps.ts`, keep `--probe` and add the ingest. Replace the `if (probeIdx < 0) { fail(...) }` guard with:

```ts
  const apply = args.includes('--apply')
  const yearArg = args.find((a) => a.startsWith('--years='))
  const years = yearArg
    ? yearArg.slice('--years='.length).split(',').map(Number).filter(Number.isInteger)
    : [new Date().getFullYear() - 1, new Date().getFullYear() - 2, new Date().getFullYear() - 3]

  // Refuse anything unrecognised before a single row can be written: a typo
  // such as `--year=2024` would otherwise be ignored and silently turn into a
  // pass over the three default years.
  const consumed = new Set<number>()
  if (probeIdx >= 0) consumed.add(probeIdx + 1)
  const unknownArgs = args.filter((a, i) =>
    !consumed.has(i) && a !== '--probe' && a !== '--apply' && !a.startsWith('--years='))
  if (unknownArgs.length) {
    fail(`Argumen tidak dikenal: ${unknownArgs.join(' ')}. ` +
         'Yang tersedia: --probe <domain>, --years=2022,2023,2024, --apply. ' +
         'Tidak ada yang ditarik.')
    return
  }
  if (years.length === 0) {
    fail('--years= kosong atau bukan angka. Contoh: --years=2022,2023,2024.')
    return
  }
```

and after the `--probe` branch returns, add:

```ts
  const db = openDb()
  migrate(db)

  const result = await runImport({ db, apiKey, years, apply })

  const nf = new Intl.NumberFormat('id-ID')
  console.log(`${nf.format(result.requests)} permintaan, ` +
              `${nf.format(result.rows.length)} angka terbaca, tahun ${years.join(', ')}`)
  if (result.unknownCodes.length) {
    console.log(`kode wilayah tak dikenal (dilewati): ${result.unknownCodes.join(', ')}`)
  }
  if (result.domainsWithNothing.length) {
    console.log(`domain tanpa variabel yang cocok: ${result.domainsWithNothing.join(', ')}`)
  }
  console.log(apply
    ? `selesai — ${nf.format(result.written)} baris ditulis.`
    : 'uji coba saja — belum ada yang ditulis. Tambahkan --apply untuk menyimpan.')
```

Add the imports `openDb, migrate` from `@/lib/zonasi/db/repository` and `runImport` from `@/lib/zonasi/bps/runImport`.

- [ ] **Step 6: Verify the dry run against the live API**

Run: `npm run import:bps -- --years=2024`
Expected: a count of requests and figures read, an unknown-code list if any, and `uji coba saja — belum ada yang ditulis.` The database is unchanged.

- [ ] **Step 7: Apply**

Run: `npm run import:bps -- --years=2022,2023,2024 --apply`
Expected: `selesai — <n> baris ditulis.`

Then confirm with:

```bash
sqlite3 data/zonasi.db "SELECT indicator_code, year, COUNT(*) FROM bps_values GROUP BY 1,2 ORDER BY 1,2;"
```

- [ ] **Step 8: Document it in the runbook**

Add a section to `docs/zonasi-runbook.md` covering: where `BPS_API_KEY` comes from, `--probe`, the dry-run default, `--years=`, what the unknown-code report means and why it is not an error, and that re-running replaces figures rather than duplicating them.

- [ ] **Step 9: Commit**

```bash
git add lib/zonasi/bps/runImport.ts lib/zonasi/bps/runImport.test.ts \
        scripts/import-bps.ts docs/zonasi-runbook.md
git commit -m "feat(bps): ingest regional statistics, dry run by default"
```

---

### Task 6: The demand index

Phase 2 starts here. Nothing in this task or the next three changes an existing number.

**Files:**
- Create: `lib/zonasi/stats/contract.ts`
- Create: `lib/zonasi/stats/demandIndex.ts`
- Create: `lib/zonasi/stats/demandIndex.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `interface StatValue { code: string; label: string; unit: string; year: number; value: number }`
  - `interface DemandComponent { code: string; subScore: number; weight: number }`
  - `interface DemandIndex { score: number; components: DemandComponent[] }`
  - `interface AreaStats { areaCode: string; basis: 'measured' | 'inherited'; sourceAreaCode: string; values: StatValue[]; demand: DemandIndex | null }`
  - `INDICATOR_EDGES: Record<string, readonly number[]>`
  - `WEIGHTS: Record<string, number>`
  - `subScoreFor(code: string, value: number): number | null`
  - `demandIndex(values: readonly { code: string; value: number }[]): DemandIndex | null`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/stats/demandIndex.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { subScoreFor, demandIndex, INDICATOR_EDGES, WEIGHTS } from './demandIndex'

describe('subScoreFor', () => {
  // Asserted exactly at each edge, never mid-bin: an off-by-one in a
  // choropleth is only ever visible at a boundary.
  it('scores laju_konstruksi at every edge', () => {
    const edges = INDICATOR_EDGES.laju_konstruksi
    expect(edges).toEqual([0, 2, 4, 6, 8, 10])
    expect(subScoreFor('laju_konstruksi', 0)).toBe(0)
    expect(subScoreFor('laju_konstruksi', 1.9)).toBe(0)
    expect(subScoreFor('laju_konstruksi', 2)).toBe(1)
    expect(subScoreFor('laju_konstruksi', 4)).toBe(2)
    expect(subScoreFor('laju_konstruksi', 6)).toBe(3)
    expect(subScoreFor('laju_konstruksi', 8)).toBe(4)
    expect(subScoreFor('laju_konstruksi', 10)).toBe(5)
    expect(subScoreFor('laju_konstruksi', 97)).toBe(5)
  })

  it('floors a contraction at the bottom bin rather than going negative', () => {
    expect(subScoreFor('laju_konstruksi', -3.2)).toBe(0)
  })

  it('returns null for an indicator that is not part of the index', () => {
    // Housing figures are stored and displayed but deliberately kept out of
    // the index: Susenas coverage is patchy, so including them would let a
    // publication gap decide an area's colour.
    expect(subScoreFor('rumah_layak', 80)).toBeNull()
    expect(subScoreFor('luas_lantai', 20)).toBeNull()
  })
})

describe('demandIndex', () => {
  it('is 0 when every indicator sits in the bottom bin', () => {
    const out = demandIndex([
      { code: 'laju_konstruksi', value: 0 },
      { code: 'pdrb_konstruksi_adhk', value: 0 },
      { code: 'laju_rumah_tangga', value: 0 },
      { code: 'laju_pdrb', value: 0 },
    ])
    expect(out?.score).toBe(0)
  })

  it('is 100 when every indicator tops out', () => {
    const out = demandIndex([
      { code: 'laju_konstruksi', value: 12 },
      { code: 'pdrb_konstruksi_adhk', value: 30000 },
      { code: 'laju_rumah_tangga', value: 9 },
      { code: 'laju_pdrb', value: 9 },
    ])
    expect(out?.score).toBe(100)
  })

  it('returns a component per scored indicator, weights summing to 1', () => {
    const out = demandIndex([
      { code: 'laju_konstruksi', value: 6 },
      { code: 'pdrb_konstruksi_adhk', value: 2000 },
      { code: 'laju_rumah_tangga', value: 2 },
      { code: 'laju_pdrb', value: 5 },
    ])
    expect(out!.components).toHaveLength(4)
    const total = out!.components.reduce((n, c) => n + c.weight, 0)
    expect(total).toBeCloseTo(1, 6)
  })

  it('renormalises the weights when an indicator is missing', () => {
    // Half the kabupaten will be missing one series in the first ingest. A
    // missing indicator must not read as a zero, which would make an area with
    // incomplete data look worse than one measured and genuinely poor.
    const out = demandIndex([{ code: 'laju_konstruksi', value: 10 }])
    expect(out!.score).toBe(100)
    expect(out!.components).toHaveLength(1)
    expect(out!.components[0].weight).toBeCloseTo(1, 6)
  })

  it('ignores indicators that are not part of the index', () => {
    expect(demandIndex([{ code: 'rumah_layak', value: 80 }])).toBeNull()
  })

  it('returns null when there is nothing to score', () => {
    expect(demandIndex([])).toBeNull()
  })

  it('weights construction growth heaviest', () => {
    const codes = Object.keys(WEIGHTS)
    const heaviest = codes.reduce((a, b) => (WEIGHTS[a] >= WEIGHTS[b] ? a : b))
    expect(heaviest).toBe('laju_konstruksi')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/stats/demandIndex.test.ts`
Expected: FAIL — cannot resolve `./demandIndex`.

- [ ] **Step 3: Write the contract**

Create `lib/zonasi/stats/contract.ts`:

```ts
/**
 * The shared vocabulary of regional statistics.
 *
 * Free of any database import on purpose: these types cross to the browser
 * through /api/stats, and importing node:sqlite here would fail the client
 * build. Same rule as score/contract.ts and analis/contract.ts.
 */

/** One figure, carrying everything needed to print it honestly. */
export interface StatValue {
  code: string
  label: string
  unit: string
  /** Always displayed. A 2023 figure shown bare in 2026 is misleading. */
  year: number
  value: number
}

export interface DemandComponent {
  code: string
  /** 0-5, from the fixed thresholds in ./demandIndex. */
  subScore: number
  /** Share of the index, renormalised over the indicators actually present. */
  weight: number
}

export interface DemandIndex {
  score: number
  components: DemandComponent[]
}

export interface AreaStats {
  areaCode: string
  /**
   * 'measured' for a province or kabupaten, which BPS publishes directly.
   * 'inherited' for a kecamatan, which carries its kabupaten's figures — the
   * UI must say so rather than present them as a kecamatan measurement.
   */
  basis: 'measured' | 'inherited'
  /** Which area the figures actually describe. Equals areaCode when measured. */
  sourceAreaCode: string
  values: StatValue[]
  /** Null when no indicator in the index has a figure for this area. */
  demand: DemandIndex | null
}
```

- [ ] **Step 4: Write the index**

Create `lib/zonasi/stats/demandIndex.ts`:

```ts
/**
 * The demand index: how much building a kabupaten is doing, on a 0-100 scale.
 *
 * Thresholds are FIXED, in each indicator's own unit, never quantiles over the
 * 514. query/bins.ts sets the precedent and gives the reason: a shade must
 * mean the same thing before and after new data arrives. A percentile ranking
 * would recolour a kabupaten because BPS published a new year, not because
 * anything about the kabupaten changed.
 *
 * The index measures DEMAND ONLY, never MGF coverage. Coverage lives in
 * `prospects` and `whitespace`; folding the two together would leave nobody
 * able to say which half made a score high.
 */
import type { DemandComponent, DemandIndex } from './contract'

/** Lower bound of each of six bins. Codes match bps/catalogue.ts exactly. */
export const INDICATOR_EDGES: Record<string, readonly number[]> = {
  laju_konstruksi: [0, 2, 4, 6, 8, 10],
  laju_pdrb: [0, 2, 4, 5, 6, 7],
  pdrb_konstruksi_adhk: [0, 500, 1500, 4000, 10000, 25000],
  laju_rumah_tangga: [0, 1, 2, 3, 4, 5],
}

/** Construction growth heaviest: it is the closest thing to the demand for
 *  sheet glass that BPS publishes per kabupaten. Sums to 1. */
export const WEIGHTS: Record<string, number> = {
  laju_konstruksi: 0.40,
  pdrb_konstruksi_adhk: 0.25,
  laju_rumah_tangga: 0.20,
  laju_pdrb: 0.15,
}

const MAX_SUB = 5

/** 0-5, or null when the indicator is not part of the index. */
export function subScoreFor(code: string, value: number): number | null {
  const edges = INDICATOR_EDGES[code]
  if (!edges) return null
  let sub = 0
  for (let i = 1; i < edges.length; i++) {
    if (value >= edges[i]) sub = i
  }
  return sub
}

export function demandIndex(
  values: readonly { code: string; value: number }[],
): DemandIndex | null {
  const scored: { code: string; subScore: number; rawWeight: number }[] = []
  for (const v of values) {
    const subScore = subScoreFor(v.code, v.value)
    if (subScore === null) continue
    scored.push({ code: v.code, subScore, rawWeight: WEIGHTS[v.code] ?? 0 })
  }
  if (scored.length === 0) return null

  // Renormalised over what is present, so a missing series does not read as a
  // zero. An area with incomplete data must not rank below one that was
  // measured and genuinely poor.
  const totalWeight = scored.reduce((n, s) => n + s.rawWeight, 0)
  if (totalWeight === 0) return null

  const components: DemandComponent[] = scored.map((s) => ({
    code: s.code,
    subScore: s.subScore,
    weight: s.rawWeight / totalWeight,
  }))

  const score = Math.round(
    components.reduce((n, c) => n + (c.subScore / MAX_SUB) * c.weight, 0) * 100,
  )
  return { score, components }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/stats/demandIndex.test.ts`
Expected: PASS, 11 tests.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/stats/contract.ts lib/zonasi/stats/demandIndex.ts \
        lib/zonasi/stats/demandIndex.test.ts
git commit -m "feat(stats): add the demand index on fixed thresholds"
```

---

### Task 7: Build `AreaStats` per area, with kecamatan inheritance

**Files:**
- Create: `lib/zonasi/stats/areaStats.ts`
- Create: `lib/zonasi/stats/areaStats.test.ts`

**Interfaces:**
- Consumes: `BpsValueRow`, `BpsIndicator` (Task 4); `AreaStats`, `StatValue`, `demandIndex` (Task 6); `allAreas` from `lib/zonasi/geo/areas.ts`.
- Produces:
  - `buildAreaStats(opts: { values: readonly BpsValueRow[]; indicators: readonly BpsIndicator[] }): Record<string, AreaStats>`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/stats/areaStats.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { buildAreaStats } from './areaStats'
import { CATALOGUE } from '@/lib/zonasi/bps/catalogue'
import type { BpsValueRow } from '@/lib/zonasi/db/repository'

/** '32.16' is Bekasi; '32.16.010' is a kecamatan inside it. */
const VALUES: BpsValueRow[] = [
  { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2024, value: 6.1, runId: 1 },
  { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2023, value: 5.2, runId: 1 },
  { areaCode: '32.16', indicatorCode: 'rumah_layak', year: 2024, value: 72.4, runId: 1 },
]

const built = () => buildAreaStats({ values: VALUES, indicators: CATALOGUE })

describe('buildAreaStats', () => {
  it('keeps only the latest year per indicator', () => {
    const stats = built()['32.16']
    const laju = stats.values.filter((v) => v.code === 'laju_konstruksi')
    expect(laju).toHaveLength(1)
    expect(laju[0]).toMatchObject({ year: 2024, value: 6.1 })
  })

  it('carries the label and unit from the catalogue', () => {
    const v = built()['32.16'].values.find((x) => x.code === 'laju_konstruksi')!
    expect(v.label).toBe('Laju pertumbuhan konstruksi')
    expect(v.unit).toBe('persen')
  })

  it('marks a kabupaten as measured', () => {
    expect(built()['32.16']).toMatchObject({
      basis: 'measured', sourceAreaCode: '32.16',
    })
  })

  it('gives a kecamatan its kabupaten figures, marked inherited', () => {
    const kec = built()['32.16.010']
    expect(kec).toBeDefined()
    expect(kec.basis).toBe('inherited')
    expect(kec.sourceAreaCode).toBe('32.16')
    expect(kec.values.find((v) => v.code === 'laju_konstruksi')?.value).toBe(6.1)
  })

  it('scores the demand index from the indicators in it', () => {
    // 6.1 lands in bin 3 of laju_konstruksi, the only index indicator present,
    // so the renormalised score is 3/5.
    expect(built()['32.16'].demand?.score).toBe(60)
  })

  it('leaves housing figures out of the index but keeps them in values', () => {
    const stats = built()['32.16']
    expect(stats.values.some((v) => v.code === 'rumah_layak')).toBe(true)
    expect(stats.demand!.components.some((c) => c.code === 'rumah_layak')).toBe(false)
  })

  it('omits an area with no figures rather than inventing an empty one', () => {
    expect(built()['11.01']).toBeUndefined()
  })

  it('ignores a value whose indicator is not in the catalogue', () => {
    const stats = buildAreaStats({
      values: [{ areaCode: '32.16', indicatorCode: 'tidak_ada', year: 2024, value: 1, runId: null }],
      indicators: CATALOGUE,
    })
    expect(stats['32.16']).toBeUndefined()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/stats/areaStats.test.ts`
Expected: FAIL — cannot resolve `./areaStats`.

- [ ] **Step 3: Write the builder**

Create `lib/zonasi/stats/areaStats.ts`:

```ts
/**
 * Database rows into one AreaStats per area.
 *
 * Only the latest year per indicator reaches the browser. Earlier years stay
 * in bps_values because a re-fetch is rate-limited and the analyst can be
 * asked about a trend without a new ingest — but nothing on screen reads them
 * yet, so shipping them would be payload nobody opens.
 *
 * Provinces and kabupaten are measured: BPS publishes both directly, so this
 * module does no aggregation at all. A kecamatan inherits its kabupaten's
 * figures and says so through `basis`.
 */
import { allAreas } from '@/lib/zonasi/geo/areas'
import { demandIndex } from './demandIndex'
import type { AreaStats, StatValue } from './contract'
import type { BpsIndicator, BpsValueRow } from '@/lib/zonasi/db/repository'

export function buildAreaStats(opts: {
  values: readonly BpsValueRow[]
  indicators: readonly BpsIndicator[]
}): Record<string, AreaStats> {
  const byCode = new Map(opts.indicators.map((i) => [i.code, i]))

  // Latest year wins, per (area, indicator).
  const latest = new Map<string, BpsValueRow>()
  for (const row of opts.values) {
    if (!byCode.has(row.indicatorCode)) continue
    const key = `${row.areaCode}|${row.indicatorCode}`
    const held = latest.get(key)
    if (!held || row.year > held.year) latest.set(key, row)
  }

  const grouped = new Map<string, StatValue[]>()
  for (const row of latest.values()) {
    const ind = byCode.get(row.indicatorCode)!
    const list = grouped.get(row.areaCode) ?? []
    list.push({
      code: ind.code,
      label: ind.label,
      unit: ind.unit,
      year: row.year,
      value: row.value,
    })
    grouped.set(row.areaCode, list)
  }

  const out: Record<string, AreaStats> = {}
  for (const [areaCode, values] of grouped) {
    values.sort((a, b) => a.code.localeCompare(b.code))
    out[areaCode] = {
      areaCode,
      basis: 'measured',
      sourceAreaCode: areaCode,
      values,
      demand: demandIndex(values),
    }
  }

  // Kecamatan inherit. Done after the measured pass so a kecamatan BPS ever
  // does publish for keeps its own figures instead of being overwritten.
  for (const area of allAreas()) {
    if (area.level !== 'kecamatan' || area.parentCode === null) continue
    if (out[area.code]) continue
    const parent = out[area.parentCode]
    if (!parent) continue
    out[area.code] = { ...parent, areaCode: area.code, basis: 'inherited' }
  }

  return out
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/stats/areaStats.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/stats/areaStats.ts lib/zonasi/stats/areaStats.test.ts
git commit -m "feat(stats): build per-area statistics, kecamatan marked inherited"
```

---

### Task 8: `GET /api/stats`

**Files:**
- Create: `app/api/stats/route.ts`
- Create: `app/api/stats/route.test.ts`

**Interfaces:**
- Consumes: `buildAreaStats` (Task 7); `getDb` from `lib/zonasi/db/connection.ts`; `listBpsValues`, `listBpsIndicators` (Task 4).
- Produces: `GET(): Promise<Response>` returning `{ areas: Record<string, AreaStats> }`.

- [ ] **Step 1: Read the Next.js route-handler docs**

`AGENTS.md` states this version of Next.js differs from training data and that the relevant guide must be read before writing code. Find and read the route-handler guide:

```bash
ls node_modules/next/dist/docs/
grep -ril "route handler" node_modules/next/dist/docs/ | head
```

Confirm the signature and the caching defaults for a `GET` route handler before writing the file. `app/api/zones/route.ts` is the in-repo example and sets `export const dynamic = 'force-dynamic'`.

- [ ] **Step 2: Write the failing test**

Create `app/api/stats/route.test.ts`, following `app/api/zones/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { openDb, migrate, putBpsIndicators, putBpsValues } from '@/lib/zonasi/db/repository'
import { CATALOGUE } from '@/lib/zonasi/bps/catalogue'

const db = openDb(':memory:')
migrate(db)
vi.mock('@/lib/zonasi/db/connection', () => ({ getDb: () => db }))

beforeEach(() => {
  db.exec('DELETE FROM bps_values; DELETE FROM bps_indicators;')
})

describe('GET /api/stats', () => {
  it('returns an empty map before any ingest', async () => {
    const { GET } = await import('./route')
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ areas: {} })
  })

  it('returns one entry per area that has figures', async () => {
    putBpsIndicators(db, CATALOGUE)
    putBpsValues(db, [
      { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2024, value: 6.1, runId: null },
    ])
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.areas['32.16']).toMatchObject({
      basis: 'measured',
      demand: { score: 60 },
    })
    expect(body.areas['32.16'].values[0]).toMatchObject({
      code: 'laju_konstruksi', unit: 'persen', year: 2024, value: 6.1,
    })
  })

  it('marks an inherited kecamatan entry', async () => {
    putBpsIndicators(db, CATALOGUE)
    putBpsValues(db, [
      { areaCode: '32.16', indicatorCode: 'laju_konstruksi', year: 2024, value: 6.1, runId: null },
    ])
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.areas['32.16.010'].basis).toBe('inherited')
    expect(body.areas['32.16.010'].sourceAreaCode).toBe('32.16')
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run app/api/stats/route.test.ts`
Expected: FAIL — cannot resolve `./route`.

- [ ] **Step 4: Write the route**

Create `app/api/stats/route.ts`:

```ts
/**
 * BPS regional statistics for every area that has them.
 *
 * A route of its own rather than fields on /api/zones. score/contract.ts
 * already refuses to ship 2,315 hashes to the browser — "150KB of payload
 * nobody reads" — and 514 areas with ten indicators each on every page load
 * would repeat exactly that. The client fetches this lazily, the first time
 * something on screen needs a figure.
 */
import { getDb } from '@/lib/zonasi/db/connection'
import { listBpsValues, listBpsIndicators } from '@/lib/zonasi/db/repository'
import { buildAreaStats } from '@/lib/zonasi/stats/areaStats'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const db = getDb()
  const areas = buildAreaStats({
    values: listBpsValues(db),
    indicators: listBpsIndicators(db),
  })
  return Response.json({ areas })
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run app/api/stats/route.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 6: Commit**

```bash
git add app/api/stats/route.ts app/api/stats/route.test.ts
git commit -m "feat(stats): serve regional statistics from a lazy /api/stats"
```

---

### Task 9: Lazy client fetch and display rows

**Files:**
- Create: `lib/zonasi/client/useAreaStats.ts`
- Create: `lib/zonasi/client/statsDisplay.ts`
- Create: `lib/zonasi/client/statsDisplay.test.ts`

**Interfaces:**
- Consumes: `AreaStats`, `StatValue`, `DemandIndex` (Task 6).
- Produces:
  - `useAreaStats(enabled: boolean): { stats: Record<string, AreaStats> | null; loading: boolean; error: string | null }`
  - `interface StatRow { label: string; value: string; year: number }`
  - `formatStatValue(v: StatValue): string`
  - `statRowsFor(stats: AreaStats | undefined): StatRow[]`
  - `demandLabel(demand: DemandIndex | null): string | null`
  - `basisNote(stats: AreaStats | undefined, sourceName: string | null): string | null`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/client/statsDisplay.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { formatStatValue, statRowsFor, demandLabel, basisNote } from './statsDisplay'
import type { AreaStats } from '@/lib/zonasi/stats/contract'

const KAB: AreaStats = {
  areaCode: '32.16',
  basis: 'measured',
  sourceAreaCode: '32.16',
  values: [
    { code: 'laju_konstruksi', label: 'Laju pertumbuhan konstruksi', unit: 'persen', year: 2024, value: 6.14 },
    { code: 'rumah_tangga', label: 'Jumlah rumah tangga', unit: 'rumah tangga', year: 2024, value: 987654 },
  ],
  demand: { score: 60, components: [{ code: 'laju_konstruksi', subScore: 3, weight: 1 }] },
}

describe('formatStatValue', () => {
  it('writes a percentage with one decimal and a percent sign', () => {
    expect(formatStatValue(KAB.values[0])).toBe('6,1%')
  })

  it('groups a count the Indonesian way and names the unit', () => {
    expect(formatStatValue(KAB.values[1])).toBe('987.654 rumah tangga')
  })
})

describe('statRowsFor', () => {
  it('carries the year on every row', () => {
    // The spec requires it: a 2023 figure shown bare in 2026 is misleading.
    const rows = statRowsFor(KAB)
    expect(rows).toHaveLength(2)
    for (const r of rows) expect(r.year).toBe(2024)
  })

  it('returns nothing when there are no statistics', () => {
    expect(statRowsFor(undefined)).toEqual([])
  })
})

describe('demandLabel', () => {
  it('reads as a word and a number, never a colour alone', () => {
    // Same rule as scoreBand in score/contract.ts: survive greyscale and a
    // colour-blind reader.
    expect(demandLabel({ score: 80, components: [] })).toBe('Permintaan tinggi (80)')
    expect(demandLabel({ score: 50, components: [] })).toBe('Permintaan sedang (50)')
    expect(demandLabel({ score: 10, components: [] })).toBe('Permintaan rendah (10)')
  })

  it('returns null when nothing could be scored', () => {
    expect(demandLabel(null)).toBeNull()
  })
})

describe('basisNote', () => {
  it('says plainly when a figure belongs to the kabupaten, not this kecamatan', () => {
    const kec: AreaStats = { ...KAB, areaCode: '32.16.010', basis: 'inherited' }
    expect(basisNote(kec, 'Bekasi')).toBe('Angka kabupaten (Bekasi), bukan pengukuran kecamatan.')
  })

  it('adds no note to a measured area', () => {
    expect(basisNote(KAB, 'Bekasi')).toBeNull()
  })

  it('adds no note when there are no statistics', () => {
    expect(basisNote(undefined, null)).toBeNull()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/zonasi/client/statsDisplay.test.ts`
Expected: FAIL — cannot resolve `./statsDisplay`.

- [ ] **Step 3: Write the display module**

Create `lib/zonasi/client/statsDisplay.ts`:

```ts
/**
 * How a BPS figure is written on screen.
 *
 * Pure — no React, no DOM — so it is unit-tested directly, which is the only
 * way these rules get tested: vitest runs in a node environment here and
 * renders no components.
 */
import type { AreaStats, DemandIndex, StatValue } from '@/lib/zonasi/stats/contract'

const nf = new Intl.NumberFormat('id-ID')
const pf = new Intl.NumberFormat('id-ID', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

export interface StatRow {
  label: string
  value: string
  /** Never optional: a figure is not displayed without the year it is from. */
  year: number
}

export function formatStatValue(v: StatValue): string {
  if (v.unit === 'persen') return `${pf.format(v.value)}%`
  if (v.unit === 'miliar rupiah') return `Rp ${nf.format(Math.round(v.value))} M`
  return `${nf.format(Math.round(v.value))} ${v.unit}`
}

export function statRowsFor(stats: AreaStats | undefined): StatRow[] {
  if (!stats) return []
  return stats.values.map((v) => ({
    label: v.label,
    value: formatStatValue(v),
    year: v.year,
  }))
}

/** A word and the number together, never a colour alone — the same rule as
 *  scoreBand in score/contract.ts, for the same readers. */
export function demandLabel(demand: DemandIndex | null): string | null {
  if (!demand) return null
  const band = demand.score >= 70 ? 'tinggi' : demand.score >= 40 ? 'sedang' : 'rendah'
  return `Permintaan ${band} (${demand.score})`
}

export function basisNote(
  stats: AreaStats | undefined,
  sourceName: string | null,
): string | null {
  if (!stats || stats.basis !== 'inherited') return null
  return sourceName
    ? `Angka kabupaten (${sourceName}), bukan pengukuran kecamatan.`
    : 'Angka kabupaten, bukan pengukuran kecamatan.'
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run lib/zonasi/client/statsDisplay.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Write the hook**

Create `lib/zonasi/client/useAreaStats.ts`:

```ts
'use client'

import { useEffect, useRef, useState } from 'react'
import type { AreaStats } from '@/lib/zonasi/stats/contract'

/**
 * The BPS figures, fetched the first time something on screen needs them.
 *
 * Lazy and once: /api/stats is not part of the server-rendered payload — see
 * app/api/stats/route.ts for why — so anyone who never opens a kabupaten never
 * pays for it, and anyone who opens ten pays once.
 */
export function useAreaStats(enabled: boolean): {
  stats: Record<string, AreaStats> | null
  loading: boolean
  error: string | null
} {
  const [stats, setStats] = useState<Record<string, AreaStats> | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A ref, not state: this guards the fetch and must not itself cause a
  // render, or the effect would run again on the render it caused.
  const started = useRef(false)

  useEffect(() => {
    if (!enabled || started.current) return
    started.current = true
    setLoading(true)
    void (async () => {
      try {
        const res = await fetch('/api/stats', { cache: 'no-store' })
        if (!res.ok) throw new Error(`gagal memuat statistik (${res.status})`)
        const body = (await res.json()) as { areas: Record<string, AreaStats> }
        setStats(body.areas)
      } catch (err) {
        // Allow a later retry: a failed fetch left nothing cached.
        started.current = false
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    })()
  }, [enabled])

  return { stats, loading, error }
}
```

- [ ] **Step 6: Typecheck and commit**

Run: `npm run typecheck`
Expected: PASS.

```bash
git add lib/zonasi/client/useAreaStats.ts lib/zonasi/client/statsDisplay.ts \
        lib/zonasi/client/statsDisplay.test.ts
git commit -m "feat(stats): fetch statistics lazily and format them for display"
```

---

### Task 10: The "Statistik wilayah" block in the detail panel

**Files:**
- Create: `components/zonasi/AreaStatsBlock.tsx`
- Modify: `components/zonasi/DetailPanel.tsx`
- Modify: `components/zonasi/ZonasiScreen.tsx`

**Interfaces:**
- Consumes: `statRowsFor`, `demandLabel`, `basisNote` (Task 9); `useAreaStats` (Task 9); `AreaStats` (Task 6).
- Produces: `AreaStatsBlock({ stats, sourceName, loading }: { stats: AreaStats | undefined; sourceName: string | null; loading: boolean })`.

- [ ] **Step 1: Write the component**

Create `components/zonasi/AreaStatsBlock.tsx`:

```tsx
'use client'

import { statRowsFor, demandLabel, basisNote } from '@/lib/zonasi/client/statsDisplay'
import type { AreaStats } from '@/lib/zonasi/stats/contract'

/**
 * BPS figures for the open area.
 *
 * Renders nothing at all when there are none: the first ingest will not cover
 * every kabupaten, and a block of dashes reads as broken — the same reasoning
 * as the Field helper in DetailPanel.tsx, which omits a missing field entirely.
 *
 * Every decision about what the text says lives in client/statsDisplay.ts,
 * which is tested. This file only arranges it.
 */
export function AreaStatsBlock({
  stats, sourceName, loading,
}: {
  stats: AreaStats | undefined
  sourceName: string | null
  loading: boolean
}) {
  const rows = statRowsFor(stats)
  if (loading && rows.length === 0) {
    return (
      <p className="mb-4 text-[11px] text-muted-foreground">Memuat statistik wilayah…</p>
    )
  }
  if (rows.length === 0) return null

  const demand = demandLabel(stats?.demand ?? null)
  const note = basisNote(stats, sourceName)

  return (
    <div className="mb-4">
      <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Statistik wilayah
      </div>

      {demand && (
        <div className="mb-2 text-[13px] font-medium">{demand}</div>
      )}

      <dl className="mb-2">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-2 py-1">
            <dt className="text-[12px] text-muted-foreground">{r.label}</dt>
            <dd className="text-right text-[12px]">
              {r.value}{' '}
              <span className="text-muted-foreground">({r.year})</span>
            </dd>
          </div>
        ))}
      </dl>

      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
      <p className="text-[11px] text-muted-foreground">Sumber: BPS.</p>
    </div>
  )
}
```

- [ ] **Step 2: Accept the props in `DetailPanel`**

In `components/zonasi/DetailPanel.tsx`:

Add the import beside the existing component imports:

```tsx
import { AreaStatsBlock } from './AreaStatsBlock'
import type { AreaStats } from '@/lib/zonasi/stats/contract'
```

Change the `DetailPanel` signature to take and forward the two new props:

```tsx
export function DetailPanel({
  marker, area, areaMarkers, areaStats, statsLoading, onSelectMarker, onDrill,
}: {
  marker: Marker | null
  area: AreaSummary | null
  areaMarkers: Marker[]
  areaStats: AreaStats | undefined
  statsLoading: boolean
  onSelectMarker: (id: string) => void
  onDrill: (area: Area | null) => void
}) {
```

and inside the `if (area)` branch:

```tsx
      <AreaDetail
        area={area}
        markers={areaMarkers}
        stats={areaStats}
        statsLoading={statsLoading}
        onSelectMarker={onSelectMarker}
        onDrill={onDrill}
      />
```

- [ ] **Step 3: Render the block in `AreaDetail`**

In the same file, change `AreaDetail`'s signature to:

```tsx
function AreaDetail({
  area, markers, stats, statsLoading, onSelectMarker, onDrill,
}: {
  area: AreaSummary
  markers: Marker[]
  stats: AreaStats | undefined
  statsLoading: boolean
  onSelectMarker: (id: string) => void
  onDrill: (area: Area | null) => void
}) {
```

and insert the block immediately after the three-up `Stat` grid and before the `canDrill` button — after our own counts, because those are what the map is about, and before the drill-down, which ends the summary:

```tsx
      <AreaStatsBlock
        stats={stats}
        sourceName={
          stats && stats.basis === 'inherited'
            ? areaByCode(stats.sourceAreaCode)?.name ?? null
            : null
        }
        loading={statsLoading}
      />
```

`areaByCode` is already imported in this file.

- [ ] **Step 4: Wire it in `ZonasiScreen`**

In `components/zonasi/ZonasiScreen.tsx`:

Add the import:

```tsx
import { useAreaStats } from '@/lib/zonasi/client/useAreaStats'
```

Beside the existing `selectedArea` memo (around line 123), add:

```tsx
  // Fetched only once an area is actually open, so the national view costs
  // nothing. See lib/zonasi/client/useAreaStats.ts.
  const { stats: areaStats, loading: statsLoading } = useAreaStats(selectedArea !== null)
```

And pass them to `DetailPanel` (around line 565):

```tsx
                    <DetailPanel
                      marker={selectedMarker}
                      area={selectedArea}
                      areaMarkers={areaMarkers}
                      areaStats={selectedArea ? areaStats?.[selectedArea.code] : undefined}
                      statsLoading={statsLoading}
                      onSelectMarker={(id) => patch({ sel: `marker:${id}` })}
                      onDrill={(area) =>
                        onNavigate(area ? { kind: 'area', area } : null)
                      }
                    />
```

- [ ] **Step 5: Typecheck, lint and run the whole suite**

Run: `npm run typecheck && npm run lint && npm test`
Expected: all PASS. Any existing test that renders `DetailPanel` would fail on the new required props — there is none, because vitest runs in a node environment here, but the typecheck catches every call site.

- [ ] **Step 6: Verify in the running app**

Run: `npm run dev`, open <http://localhost:3000>, drill into a province and open a kabupaten that the ingest covered.

Confirm, by eye:
1. The "Statistik wilayah" block appears with values, units and a year on each row.
2. The demand index reads as a word plus a number.
3. `prospects`, `Distributor` and `Cakupan` are unchanged from before this plan.
4. Drilling to a kecamatan shows the note that the figures are the kabupaten's.
5. A kabupaten the ingest did not cover shows no block at all, not a row of dashes.
6. The network tab shows `/api/stats` requested once, on the first area opened, and not again.

- [ ] **Step 7: Commit**

```bash
git add components/zonasi/AreaStatsBlock.tsx components/zonasi/DetailPanel.tsx \
        components/zonasi/ZonasiScreen.tsx
git commit -m "feat(stats): show BPS regional statistics on the area detail panel"
```

---

## Done when

- `npm run import:bps -- --probe 3200` records a real response; `npm run import:bps -- --years=...` previews and `--apply` writes.
- `bps_indicators`, `bps_values` and `bps_runs` hold the catalogue, the figures and the run record.
- `npm test`, `npm run typecheck` and `npm run lint` pass.
- Opening a kabupaten shows its BPS figures with years and a demand index; a kecamatan says its figures are the kabupaten's.
- `prospects`, `bin`, `whitespace` and `visit_score` are byte-for-byte unchanged in behaviour, and no file under `lib/zonasi/score/` was modified by this plan.

## Not in this plan

Phase 3 (map fill toggle `prospek`/`permintaan`, AreaList `prioritas` ordering), Phase 4 (`area_scores`, the area scorer, analyst brief and `area_stats` tool) and Phase 5 (BPS buckets in `ScoreInput`, `PROMPT_VERSION` → 2, the deliberate re-score). Each gets its own plan. Phase 5 in particular must not be started without the hash-stability test the spec requires.
