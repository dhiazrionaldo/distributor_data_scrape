# Marketing Visit Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import 616 marketing-visit customers from MySQL into `customers`, link the ones a Google scrape already found, and report every row whose GPS cannot be trusted.

**Architecture:** Pure decision logic in `lib/zonasi/ingest/visits.ts`, unit-tested with no database and no network. A thin script in `scripts/import-visits.ts` does the I/O: read MySQL read-only, call existing repository functions, write a CSV report. Every write goes through a repository function that already exists; no schema change, no new table.

**Tech Stack:** TypeScript, Next 16, `node:sqlite` (synchronous), `mysql2/promise` (devDependency, already installed), vitest, `tsx` for scripts.

**Spec:** `docs/superpowers/specs/2026-10-07-marketing-visit-import-design.md`

## Global Constraints

- **MySQL access is read-only.** `SELECT` only. Never `UPDATE`, `INSERT` or `DELETE` against `mionetrans_prod` or `mioneext_prod`.
- **`LEFT JOIN`, never `INNER JOIN`** when joining `ext_addr_*`. An inner join silently drops rows whose kelurahan, kecamatan or kota is null.
- **Filter `isDeleted`.** Every read uses `WHERE isDeleted = 0 OR isDeleted IS NULL`. 617 rows exist; 616 are live.
- **`customers.code` = `no_toko` verbatim**, e.g. `MT250001`. All 617 are `MT`-prefixed, exactly 8 characters, `MT250001`–`MT260129`, none empty. No existing customer code starts with `MT`.
- **`geocode_status = 'exact'` only when the regency cross-check passed.** A retained bad fix must never be labelled `exact`.
- **Never overwrite a human decision in `matches`.** Skip any row whose existing `status` is `confirmed` or `rejected`.
- **Coordinate bounding box for Indonesia:** latitude `-11.2 .. 6.1`, longitude `94.9 .. 141.1`.
- **Distance thresholds:** `SAME_BUILDING_METRES = 50` (new, in `visits.ts`), outer bound reuses `SAME_SITE_METRES = 120` from `lib/zonasi/match/link.ts:35`.
- **Expected dry-run counts on the 2026-10-07 snapshot:** of 616 live rows — **526 clean**, **86 address-only**, **4 blocked** as suspected ERP duplicates. Link split over the 526: **145** at `<=50m`, **29** at `50-120m`, **352** standalone. Customers written 612, links written 174.
- **The ERP duplicate check does NOT apply a province gate.** Measured: with a province gate it catches nothing, because all four real duplicates sit 36–116 km away in a different province — `MULIA INDUSTRINDO`, Mulia's own plant, would be imported as a new customer. The output is a held-back CSV row for a human, not an automatic merge, so a false flag costs one line and a miss costs a phantom customer.
- **Indonesian for all user-facing output** (console, CSV headers), matching `scripts/seed.ts` and `scripts/recheck-places.ts`.

---

### Task 1: Coordinate parsing

`lat` and `long` are `varchar(100)` in MySQL. Two known defects live in the data: a trailing comma (`"-6.188951,"`, which `Number()` turns into `NaN`) and a missing minus sign (`"6.2986637"`, which plots in the South China Sea).

**Files:**
- Create: `lib/zonasi/ingest/visits.ts`
- Test: `lib/zonasi/ingest/visits.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `export const INDONESIA_BOX: { latMin: number; latMax: number; lngMin: number; lngMax: number }`
  - `export type VisitIssue = 'koordinat-tidak-terbaca' | 'luar-kotak-indonesia' | 'wilayah-tidak-ditemukan' | 'bentrok-kota' | 'provinsi-tidak-bisa-ditentukan' | 'dugaan-duplikat-erp'`
  - `export function parseCoord(raw: string | null | undefined): number | null`
  - `export function readCoord(lat: string | null | undefined, lng: string | null | undefined): { lat: number; lng: number } | VisitIssue`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/ingest/visits.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { parseCoord, readCoord } from './visits'

describe('parseCoord', () => {
  it('reads a plain decimal', () => {
    expect(parseCoord('-6.2665789')).toBe(-6.2665789)
  })

  // MT250043 "TOKO KACA OBOR" is stored as "-6.188951," in production.
  it('tolerates a trailing comma', () => {
    expect(parseCoord('-6.188951,')).toBe(-6.188951)
  })

  it('tolerates a comma used as the decimal separator', () => {
    expect(parseCoord('-6,188951')).toBe(-6.188951)
  })

  it('tolerates surrounding whitespace', () => {
    expect(parseCoord('  106.7400084 ')).toBe(106.7400084)
  })

  it('rejects null, undefined and empty', () => {
    expect(parseCoord(null)).toBeNull()
    expect(parseCoord(undefined)).toBeNull()
    expect(parseCoord('')).toBeNull()
    expect(parseCoord('   ')).toBeNull()
  })

  it('rejects text', () => {
    expect(parseCoord('tidak ada')).toBeNull()
  })
})

describe('readCoord', () => {
  it('accepts a coordinate inside Indonesia', () => {
    expect(readCoord('-6.2665789', '106.810206')).toEqual({
      lat: -6.2665789, lng: 106.810206,
    })
  })

  it('reports an unparseable coordinate', () => {
    expect(readCoord('tidak ada', '106.81')).toBe('koordinat-tidak-terbaca')
    expect(readCoord(null, null)).toBe('koordinat-tidak-terbaca')
  })

  // MT260103 "KODA GLASS" lost its minus sign, so it lands in the sea.
  it('reports a coordinate outside the Indonesia box', () => {
    expect(readCoord('6.2986637', '106.9365214')).toBe('luar-kotak-indonesia')
  })

  it('accepts the box edges', () => {
    expect(readCoord('6.1', '94.9')).toEqual({ lat: 6.1, lng: 94.9 })
    expect(readCoord('-11.2', '141.1')).toEqual({ lat: -11.2, lng: 141.1 })
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: FAIL — `Failed to resolve import "./visits"`

- [ ] **Step 3: Write the minimal implementation**

Create `lib/zonasi/ingest/visits.ts`:

```ts
/**
 * Pure decision logic for the marketing-visit import.
 *
 * Kept free of database, filesystem and network imports so every rule here is
 * unit-testable on plain objects — the same split `lib/zonasi/auth/token.ts`
 * exists for. `scripts/import-visits.ts` supplies the I/O.
 */

/** Rough land-and-water envelope for Indonesia. Wide on purpose: this rejects
 *  gross errors (a lost minus sign), not near-coast imprecision. */
export const INDONESIA_BOX = {
  latMin: -11.2, latMax: 6.1,
  lngMin: 94.9, lngMax: 141.1,
} as const

export type VisitIssue =
  | 'koordinat-tidak-terbaca'
  | 'luar-kotak-indonesia'
  | 'wilayah-tidak-ditemukan'
  | 'bentrok-kota'
  | 'provinsi-tidak-bisa-ditentukan'
  | 'dugaan-duplikat-erp'

/**
 * MySQL stores both coordinates as varchar(100), so nothing rejected junk on
 * the way in. Two real defects are handled here: a trailing comma, which makes
 * `Number()` return NaN, and a comma used as the decimal separator.
 */
export function parseCoord(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  const cleaned = String(raw).trim().replace(/[,;\s]+$/, '').replace(',', '.')
  if (cleaned === '') return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

export function readCoord(
  lat: string | null | undefined,
  lng: string | null | undefined,
): { lat: number; lng: number } | VisitIssue {
  const y = parseCoord(lat)
  const x = parseCoord(lng)
  if (y === null || x === null) return 'koordinat-tidak-terbaca'
  const b = INDONESIA_BOX
  if (y < b.latMin || y > b.latMax || x < b.lngMin || x > b.lngMax) {
    return 'luar-kotak-indonesia'
  }
  return { lat: y, lng: x }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: PASS, 10 tests

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/ingest/visits.ts lib/zonasi/ingest/visits.test.ts
git commit -m "feat(visits): parse coordinates stored as varchar"
```

---

### Task 2: Regency name matching

The MySQL address tables use plain autoincrement ids, not BPS codes, so they cannot be joined to `areas.code`. The regency *name* is the only bridge, and the two systems spell some regencies differently. Three production rows fail a naive key: `KABUPATEN PANGKAJENE DAN KEPULAUAN` versus `areas` `Pangkajene Kepulauan`, and `KABUPATEN MUKOMUKO` versus `Muko Muko`.

**Files:**
- Modify: `lib/zonasi/ingest/visits.ts`
- Test: `lib/zonasi/ingest/visits.test.ts`

**Interfaces:**
- Consumes: Task 1's module
- Produces:
  - `export function kabKey(raw: string): string`
  - `export function buildRegencyIndex(areas: { name: string; level: string; parentCode: string | null }[]): Map<string, string>`
  - `export function provinceOfRegency(index: Map<string, string>, kotaName: string | null | undefined): string | null`

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/ingest/visits.test.ts`:

```ts
import { kabKey, buildRegencyIndex, provinceOfRegency } from './visits'

describe('kabKey', () => {
  it('strips the KABUPATEN prefix', () => {
    expect(kabKey('KABUPATEN ACEH BARAT')).toBe(kabKey('Aceh Barat'))
  })

  it('strips KOTA and KOTA ADMINISTRASI', () => {
    expect(kabKey('KOTA JAKARTA TIMUR'))
      .toBe(kabKey('Kota Administrasi Jakarta Timur'))
  })

  // areas keeps the Kota prefix on some names, so stripping must be symmetric.
  it('matches Kota Banda Aceh from either spelling', () => {
    expect(kabKey('KOTA BANDA ACEH')).toBe(kabKey('Kota Banda Aceh'))
  })

  // The two production mismatches this function exists to close.
  it('ignores the word DAN', () => {
    expect(kabKey('KABUPATEN PANGKAJENE DAN KEPULAUAN'))
      .toBe(kabKey('Pangkajene Kepulauan'))
  })

  it('ignores spacing differences', () => {
    expect(kabKey('KABUPATEN MUKOMUKO')).toBe(kabKey('Muko Muko'))
  })

  it('ignores punctuation', () => {
    expect(kabKey('Kab. Bandung')).toBe(kabKey('BANDUNG'))
  })

  it('does not collapse two genuinely different regencies', () => {
    expect(kabKey('KOTA BEKASI')).not.toBe(kabKey('KABUPATEN BEKASI'))
  })
})

describe('provinceOfRegency', () => {
  const index = buildRegencyIndex([
    { name: 'Kota Bekasi', level: 'kabupaten', parentCode: 'jawa-barat' },
    { name: 'Pangkajene Kepulauan', level: 'kabupaten', parentCode: 'sulawesi-selatan' },
    { name: 'Muko Muko', level: 'kabupaten', parentCode: 'bengkulu' },
    { name: 'Jawa Barat', level: 'province', parentCode: null },
  ])

  it('resolves a regency to its province', () => {
    expect(provinceOfRegency(index, 'KOTA BEKASI')).toBe('jawa-barat')
  })

  it('resolves the two awkward spellings', () => {
    expect(provinceOfRegency(index, 'KABUPATEN PANGKAJENE DAN KEPULAUAN'))
      .toBe('sulawesi-selatan')
    expect(provinceOfRegency(index, 'KABUPATEN MUKOMUKO')).toBe('bengkulu')
  })

  it('returns null for an unknown or missing name', () => {
    expect(provinceOfRegency(index, 'KOTA TIDAK ADA')).toBeNull()
    expect(provinceOfRegency(index, null)).toBeNull()
    expect(provinceOfRegency(index, '')).toBeNull()
  })

  // Province rows must not pollute a regency lookup.
  it('indexes only kabupaten rows', () => {
    expect(provinceOfRegency(index, 'JAWA BARAT')).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: FAIL — `kabKey is not a function`

- [ ] **Step 3: Write the minimal implementation**

Append to `lib/zonasi/ingest/visits.ts`:

```ts
/**
 * A comparison key for an Indonesian regency name.
 *
 * MySQL writes "KABUPATEN PANGKAJENE DAN KEPULAUAN" where `areas` writes
 * "Pangkajene Kepulauan", and "KABUPATEN MUKOMUKO" where `areas` writes
 * "Muko Muko". Dropping the tier prefix, the connective DAN and all spacing
 * makes both pairs agree.
 *
 * "KOTA BEKASI" and "KABUPATEN BEKASI" are different regencies, so the tier
 * prefix is removed only from the front and the remainder must still differ —
 * which it does, because the city is "Kota Bekasi" in `areas` too.
 */
export function kabKey(raw: string): string {
  const upper = String(raw).toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
  const withoutTier = upper
    .replace(/^KABUPATEN\s+/, '')
    .replace(/^KAB\s+/, '')
    .replace(/^KOTA\s+ADMINISTRASI\s+/, 'KOTA ')
  return withoutTier
    .split(' ')
    .filter((tok) => tok !== 'DAN' && tok.length > 0)
    .join('')
}

/** Regency key -> province code, built once from the `areas` table. */
export function buildRegencyIndex(
  areas: { name: string; level: string; parentCode: string | null }[],
): Map<string, string> {
  const index = new Map<string, string>()
  for (const a of areas) {
    if (a.level !== 'kabupaten' || a.parentCode === null) continue
    index.set(kabKey(a.name), a.parentCode)
  }
  return index
}

export function provinceOfRegency(
  index: Map<string, string>,
  kotaName: string | null | undefined,
): string | null {
  if (!kotaName) return null
  return index.get(kabKey(kotaName)) ?? null
}
```

Note on `KOTA ADMINISTRASI`: it collapses to `KOTA ` rather than being dropped, because `areas` stores the DKI cities as `Kota Administrasi Jakarta Timur` while MySQL stores `KOTA JAKARTA TIMUR` — both must reduce to `KOTAJAKARTATIMUR`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: PASS, 21 tests

- [ ] **Step 5: Verify against the real `areas` table**

The three production spellings must resolve. `tsx -e` does not resolve the `@/` tsconfig alias, so this goes in a throwaway
file. Write `check-regency.mts` in your scratch directory:

```ts
import { DatabaseSync } from 'node:sqlite'
import { buildRegencyIndex, provinceOfRegency } from '@/lib/zonasi/ingest/visits'
const db = new DatabaseSync('data/zonasi.db')
const rows = db.prepare('SELECT name, level, parent_code FROM areas').all() as Record<string, unknown>[]
const idx = buildRegencyIndex(rows.map((r) => ({
  name: String(r.name), level: String(r.level),
  parentCode: r.parent_code === null ? null : String(r.parent_code),
})))
for (const n of ['KABUPATEN PANGKAJENE DAN KEPULAUAN', 'KABUPATEN MUKOMUKO',
                 'KOTA JAKARTA TIMUR', 'KOTA BEKASI', 'KOTA DEPOK']) {
  console.log(n, '->', provinceOfRegency(idx, n))
}
```

Run it from the repo root so the alias resolves, and delete it afterwards:

```bash
npx tsx --tsconfig ./tsconfig.json <path-to>/check-regency.mts
```

Expected output:

```
KABUPATEN PANGKAJENE DAN KEPULAUAN -> sulawesi-selatan
KABUPATEN MUKOMUKO -> bengkulu
KOTA JAKARTA TIMUR -> dki-jakarta
KOTA BEKASI -> jawa-barat
KOTA DEPOK -> jawa-barat
```

If any prints `null`, fix `kabKey` before continuing — a null here becomes a row that cannot be imported at all.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/ingest/visits.ts lib/zonasi/ingest/visits.test.ts
git commit -m "feat(visits): match MySQL regency names to areas"
```

---

### Task 3: Verdict for one visit

The decision every row passes through. A clean row keeps its GPS and is labelled `exact`. A row whose coordinate contradicts its stated regency keeps its address and loses its coordinate. A row that can resolve neither is reported and not imported.

**Files:**
- Modify: `lib/zonasi/ingest/visits.ts`
- Test: `lib/zonasi/ingest/visits.test.ts`

**Interfaces:**
- Consumes: `VisitIssue`, `readCoord` (Task 1); `provinceOfRegency` (Task 2)
- Produces:
  - `export interface VisitRow { extId: number; noToko: string; namaOutlet: string; namaPemilik: string | null; alamat: string | null; noTlp: string | null; jenisUsaha: string | null; lat: string | null; lng: string | null; kotaName: string | null }`
  - `export type VisitVerdict = { kind: 'clean'; lat: number; lng: number; provinceCode: string; kabCode: string | null; kecCode: string | null; located: LocatedKind } | { kind: 'address-only'; provinceCode: string; issue: VisitIssue; geoRegency: string | null } | { kind: 'blocked'; issue: VisitIssue; geoRegency: string | null }`
  - `export function classifyVisit(input: { row: VisitRow; located: Located | null; statedProvince: string | null; geoRegencyName: string | null; erpDuplicate: boolean }): VisitVerdict`

`Located` and `LocatedKind` are imported as types only, from `@/lib/zonasi/geo/locate` and `@/lib/zonasi/types`. The caller runs `locate()`; this function only judges its result, so no filesystem access enters the pure module.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/ingest/visits.test.ts`:

```ts
import { classifyVisit, type VisitRow } from './visits'
import type { Located } from '@/lib/zonasi/geo/locate'

function row(over: Partial<VisitRow> = {}): VisitRow {
  return {
    extId: 1, noToko: 'MT250001', namaOutlet: 'TOKO KACA CONTOH',
    namaPemilik: 'BUDI', alamat: 'JL CONTOH NO 1', noTlp: '021-1234',
    jenisUsaha: 'Retail', lat: '-6.3421395', lng: '106.724906',
    kotaName: 'KOTA JAKARTA TIMUR',
    ...over,
  }
}

const inJakarta: Located = {
  provinceCode: 'dki-jakarta', kabCode: '31.75', kecCode: '31.75.08',
  located: 'exact',
}
const inTangsel: Located = {
  provinceCode: 'banten', kabCode: '36.74', kecCode: '36.74.03',
  located: 'exact',
}

describe('classifyVisit', () => {
  it('accepts a row whose coordinate agrees with its regency', () => {
    const v = classifyVisit({
      row: row(), located: inJakarta, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Administrasi Jakarta Timur', erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'clean', lat: -6.3421395, lng: 106.724906,
      provinceCode: 'dki-jakarta', kabCode: '31.75', kecCode: '31.75.08',
      located: 'exact',
    })
  })

  // MT250001: address says East Jakarta, coordinate lands in South Tangerang.
  it('drops the coordinate when it contradicts the stated regency', () => {
    const v = classifyVisit({
      row: row(), located: inTangsel, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Tangerang Selatan', erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'dki-jakarta',
      issue: 'bentrok-kota', geoRegency: 'Kota Tangerang Selatan',
    })
  })

  // A different regency inside the same province is an ordinary border case.
  it('accepts a different regency within the same province', () => {
    const v = classifyVisit({
      row: row({ kotaName: 'KOTA JAKARTA SELATAN' }),
      located: inJakarta, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Administrasi Jakarta Timur', erpDuplicate: false,
    })
    expect(v.kind).toBe('clean')
  })

  it('falls back to the address when locate finds no area', () => {
    const v = classifyVisit({
      row: row({ kotaName: 'KOTA SINGKAWANG' }), located: null,
      statedProvince: 'kalimantan-barat', geoRegencyName: null,
      erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'kalimantan-barat',
      issue: 'wilayah-tidak-ditemukan', geoRegency: null,
    })
  })

  it('falls back to the address when the coordinate is outside Indonesia', () => {
    const v = classifyVisit({
      row: row({ lat: '6.2986637', lng: '106.9365214' }), located: null,
      statedProvince: 'dki-jakarta', geoRegencyName: null, erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'dki-jakarta',
      issue: 'luar-kotak-indonesia', geoRegency: null,
    })
  })

  it('falls back to the address when the coordinate is unreadable', () => {
    const v = classifyVisit({
      row: row({ lat: 'tidak ada', lng: null }), located: null,
      statedProvince: 'jawa-barat', geoRegencyName: null, erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'address-only', provinceCode: 'jawa-barat',
      issue: 'koordinat-tidak-terbaca', geoRegency: null,
    })
  })

  it('blocks a row with no usable coordinate and no resolvable province', () => {
    const v = classifyVisit({
      row: row({ lat: null, lng: null, kotaName: 'KOTA TIDAK ADA' }),
      located: null, statedProvince: null, geoRegencyName: null,
      erpDuplicate: false,
    })
    expect(v).toEqual({
      kind: 'blocked', issue: 'provinsi-tidak-bisa-ditentukan', geoRegency: null,
    })
  })

  // MT250097 "PT. MULIA INDUSTRINDO" already exists as ERP 1101179.
  it('blocks a suspected ERP duplicate even when the coordinate is clean', () => {
    const v = classifyVisit({
      row: row(), located: inJakarta, statedProvince: 'dki-jakarta',
      geoRegencyName: 'Kota Administrasi Jakarta Timur', erpDuplicate: true,
    })
    expect(v).toEqual({
      kind: 'blocked', issue: 'dugaan-duplikat-erp',
      geoRegency: 'Kota Administrasi Jakarta Timur',
    })
  })

  // Nothing in the data proves the coordinate right when the name is unknown,
  // so an unverifiable row keeps its GPS rather than being thrown away.
  it('accepts a clean coordinate whose regency name cannot be verified', () => {
    const v = classifyVisit({
      row: row({ kotaName: 'KOTA TIDAK ADA' }), located: inJakarta,
      statedProvince: null, geoRegencyName: 'Kota Administrasi Jakarta Timur',
      erpDuplicate: false,
    })
    expect(v.kind).toBe('clean')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: FAIL — `classifyVisit is not a function`

- [ ] **Step 3: Write the minimal implementation**

Append to `lib/zonasi/ingest/visits.ts`:

```ts
import type { Located } from '@/lib/zonasi/geo/locate'
import type { LocatedKind } from '@/lib/zonasi/types'

/** One row of `ext_marketingsur_toko`, joined to its regency name. */
export interface VisitRow {
  extId: number
  noToko: string
  namaOutlet: string
  namaPemilik: string | null
  alamat: string | null
  noTlp: string | null
  jenisUsaha: string | null
  /** varchar in MySQL, hence string. */
  lat: string | null
  lng: string | null
  /** `ext_addr_regencies.name` via LEFT JOIN; null when unjoined. */
  kotaName: string | null
}

export type VisitVerdict =
  /** GPS verified against the stated regency. Imported with `exact`. */
  | {
      kind: 'clean'
      lat: number
      lng: number
      provinceCode: string
      kabCode: string | null
      kecCode: string | null
      located: LocatedKind
    }
  /** The shop is real and its address is good, but the GPS is not usable.
   *  Imported with a null coordinate for the geocoder to fill in later. */
  | { kind: 'address-only'; provinceCode: string; issue: VisitIssue; geoRegency: string | null }
  /** Cannot be imported at all. Reported in the CSV only. */
  | { kind: 'blocked'; issue: VisitIssue; geoRegency: string | null }

/**
 * `alamat` and `kota` are filled in by the surveyor independently of the GPS
 * fix, so when the coordinate's regency disagrees with the stated one, two
 * fields agree against one and the coordinate is the suspect. Measured on
 * 2026-10-07: 67 of 596 verifiable rows (11.2%) disagree, with longitudes
 * 20-40 km too far west.
 *
 * Conflict is tested at province level, not regency level: a shop near a
 * boundary can legitimately sit in the next regency, but not in the next
 * province.
 */
export function classifyVisit(input: {
  row: VisitRow
  /** `locate(lng, lat)`, or null when the coordinate was unusable. */
  located: Located | null
  /** Province derived from `row.kotaName`, or null when unresolvable. */
  statedProvince: string | null
  /** Regency name `locate()` landed in, for the CSV report. */
  geoRegencyName: string | null
  erpDuplicate: boolean
}): VisitVerdict {
  const { row, located, statedProvince, geoRegencyName, erpDuplicate } = input

  // Checked first: a duplicate must not be created however good its GPS is.
  if (erpDuplicate) {
    return { kind: 'blocked', issue: 'dugaan-duplikat-erp', geoRegency: geoRegencyName }
  }

  const addressOnly = (issue: VisitIssue): VisitVerdict =>
    statedProvince === null
      ? { kind: 'blocked', issue: 'provinsi-tidak-bisa-ditentukan', geoRegency: geoRegencyName }
      : { kind: 'address-only', provinceCode: statedProvince, issue, geoRegency: geoRegencyName }

  const coord = readCoord(row.lat, row.lng)
  if (typeof coord === 'string') return addressOnly(coord)
  if (located === null || located.provinceCode === null) {
    return addressOnly('wilayah-tidak-ditemukan')
  }

  // Only a province-level disagreement condemns the coordinate, and only when
  // the stated regency resolved at all — an unknown spelling proves nothing.
  if (statedProvince !== null && statedProvince !== located.provinceCode) {
    return addressOnly('bentrok-kota')
  }

  return {
    kind: 'clean',
    lat: coord.lat,
    lng: coord.lng,
    provinceCode: located.provinceCode,
    kabCode: located.kabCode,
    kecCode: located.kecCode,
    located: located.located,
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: PASS, 30 tests

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/ingest/visits.ts lib/zonasi/ingest/visits.test.ts
git commit -m "feat(visits): classify each visit against its stated regency"
```

---

### Task 4: Map a visit to a customer row

**Files:**
- Modify: `lib/zonasi/ingest/visits.ts`
- Test: `lib/zonasi/ingest/visits.test.ts`

**Interfaces:**
- Consumes: `VisitRow` (Task 3); `RawCustomer` and `normalizeCompanyName` from `@/lib/zonasi/ingest/customers`
- Produces: `export function toRawCustomer(row: VisitRow, provinceCode: string, fallbackCity: string | null): RawCustomer`

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/ingest/visits.test.ts`:

```ts
import { toRawCustomer } from './visits'

describe('toRawCustomer', () => {
  it('maps every column the customers table needs', () => {
    expect(toRawCustomer(row({
      noToko: 'MT250006', namaOutlet: 'CV. MITRA JAYA ALUMINIUM',
      namaPemilik: 'SUGENG', alamat: 'JL. ALTERNATIF CIBUBUR NO.56',
      noTlp: '021-8765', kotaName: 'KOTA BEKASI',
    }), 'jawa-barat', null)).toEqual({
      code: 'MT250006',
      // The owner's name, which sales needs; `title` is otherwise unused here.
      title: 'SUGENG',
      name: 'CV. MITRA JAYA ALUMINIUM',
      // normalizeCompanyName strips the CV legal form and the punctuation.
      nameNorm: 'MITRA JAYA ALUMINIUM',
      addr1: 'JL. ALTERNATIF CIBUBUR NO.56',
      addr2: null, addr3: null,
      city: 'KOTA BEKASI',
      provinceCode: 'jawa-barat',
      postal: null,
      phone: '021-8765',
    })
  })

  it('uses the fallback city when MySQL has no regency', () => {
    const c = toRawCustomer(row({ kotaName: null }), 'dki-jakarta', 'Kota Administrasi Jakarta Timur')
    expect(c.city).toBe('Kota Administrasi Jakarta Timur')
  })

  // city is NOT NULL, so something must always land in it.
  it('never leaves city empty', () => {
    const c = toRawCustomer(row({ kotaName: null }), 'dki-jakarta', null)
    expect(c.city).toBe('')
    expect(c.city).not.toBeNull()
  })

  it('trims blank strings to null', () => {
    const c = toRawCustomer(row({ namaPemilik: '  ', alamat: '', noTlp: '   ' }), 'dki-jakarta', null)
    expect(c.title).toBeNull()
    expect(c.addr1).toBeNull()
    expect(c.phone).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: FAIL — `toRawCustomer is not a function`

- [ ] **Step 3: Write the minimal implementation**

Append to `lib/zonasi/ingest/visits.ts`:

```ts
import { normalizeCompanyName, type RawCustomer } from '@/lib/zonasi/ingest/customers'

/** MySQL writes '' and '   ' where it means "nothing". */
function blankToNull(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s.length ? s : null
}

/**
 * `code` is `no_toko` verbatim. All 617 values are `MT`-prefixed and 8
 * characters, no existing customer code starts with `MT`, and — deliberately —
 * `MT` is not the `M-` that `isManual()` looks for. A visit row therefore
 * behaves like a machine-sourced row: deleted by tombstone, never hard-deleted,
 * so a re-import cannot resurrect it.
 */
export function toRawCustomer(
  row: VisitRow,
  provinceCode: string,
  fallbackCity: string | null,
): RawCustomer {
  return {
    code: row.noToko,
    title: blankToNull(row.namaPemilik),
    name: row.namaOutlet,
    nameNorm: normalizeCompanyName(row.namaOutlet ?? ''),
    addr1: blankToNull(row.alamat),
    addr2: null,
    addr3: null,
    // NOT NULL in the schema, so an empty string is the last resort.
    city: blankToNull(row.kotaName) ?? fallbackCity ?? '',
    provinceCode,
    postal: null,
    phone: blankToNull(row.noTlp),
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: PASS, 34 tests

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/ingest/visits.ts lib/zonasi/ingest/visits.test.ts
git commit -m "feat(visits): map a visit row to a customer row"
```

---

### Task 5: Link a visit to a nearby place

Distance gates; the name never acts alone. The spike measured why: among visits sitting within 50 m of a scraped place — in practice the same shop — 61% score below the review threshold on name, while 195 visits score above it against a place more than a kilometre away. `findMatch()` is left untouched for its own job.

**Files:**
- Modify: `lib/zonasi/ingest/visits.ts`
- Test: `lib/zonasi/ingest/visits.test.ts`

**Interfaces:**
- Consumes: `metresBetween`, `SAME_SITE_METRES` from `@/lib/zonasi/match/link`
- Produces:
  - `export const SAME_BUILDING_METRES = 50`
  - `export interface PlaceCandidate { placeId: string; lat: number; lng: number }`
  - `export function nearestPlace(lat: number, lng: number, places: PlaceCandidate[]): { placeId: string; metres: number } | null`
  - `export function linkStatusFor(metres: number): 'auto' | 'review' | null`

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/ingest/visits.test.ts`:

```ts
import { nearestPlace, linkStatusFor, SAME_BUILDING_METRES } from './visits'
import { SAME_SITE_METRES } from '@/lib/zonasi/match/link'

describe('linkStatusFor', () => {
  it('auto-links at the same building', () => {
    expect(linkStatusFor(0)).toBe('auto')
    expect(linkStatusFor(7)).toBe('auto')
    expect(linkStatusFor(SAME_BUILDING_METRES)).toBe('auto')
  })

  it('sends the same-site band to review', () => {
    expect(linkStatusFor(SAME_BUILDING_METRES + 0.1)).toBe('review')
    expect(linkStatusFor(119)).toBe('review')
    expect(linkStatusFor(SAME_SITE_METRES)).toBe('review')
  })

  it('writes no link beyond the same-site bound', () => {
    expect(linkStatusFor(SAME_SITE_METRES + 0.1)).toBeNull()
    expect(linkStatusFor(5000)).toBeNull()
  })
})

describe('nearestPlace', () => {
  const places = [
    { placeId: 'near', lat: -6.3421400, lng: 106.7249100 },
    { placeId: 'far', lat: -6.9000000, lng: 107.6000000 },
  ]

  it('returns the closest place and its distance', () => {
    const hit = nearestPlace(-6.3421395, 106.724906, places)
    expect(hit?.placeId).toBe('near')
    expect(hit?.metres).toBeLessThan(5)
  })

  it('returns null when there are no places', () => {
    expect(nearestPlace(-6.34, 106.72, [])).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: FAIL — `nearestPlace is not a function`

- [ ] **Step 3: Write the minimal implementation**

Append to `lib/zonasi/ingest/visits.ts`:

```ts
import { metresBetween, SAME_SITE_METRES } from '@/lib/zonasi/match/link'

/**
 * Two points this close are the same shop front.
 *
 * The matcher's name score cannot be used here. Measured on 2026-10-07: of 147
 * visits within 50 m of a scraped place, only 26 scored at or above the auto
 * threshold and 90 fell below the review threshold — "GABINA GLASS" against
 * "Toko Kaca Gabina" at 28 m scores 0.25, because Jaccard divides by the union
 * and the generic words Google prepends inflate it. Meanwhile 195 visits score
 * above the review threshold against a place over a kilometre away. For this
 * data the distance is the evidence and the name is noise.
 */
export const SAME_BUILDING_METRES = 50

export interface PlaceCandidate {
  placeId: string
  lat: number
  lng: number
}

export function nearestPlace(
  lat: number, lng: number, places: PlaceCandidate[],
): { placeId: string; metres: number } | null {
  let best: { placeId: string; metres: number } | null = null
  for (const p of places) {
    const metres = metresBetween(lat, lng, p.lat, p.lng)
    if (!best || metres < best.metres) best = { placeId: p.placeId, metres }
  }
  return best
}

/** Beyond SAME_SITE_METRES no row is written at all, so the visit stands as a
 *  customer of its own with no place. */
export function linkStatusFor(metres: number): 'auto' | 'review' | null {
  if (metres <= SAME_BUILDING_METRES) return 'auto'
  if (metres <= SAME_SITE_METRES) return 'review'
  return null
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: PASS, 39 tests

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/ingest/visits.ts lib/zonasi/ingest/visits.test.ts
git commit -m "feat(visits): link visits to places by distance, not by name"
```

---

### Task 6: ERP duplicate gate

Three surveyed shops already have an SAP code: `BINTANG MULIA` (ERP 1100251), `PT. MULIA INDUSTRINDO` (1101179) and `PT. POPULER KACA UTAMA` (1102583). The second is Mulia's own float plant — `lib/zonasi/match/link.ts:19` already documents what happens when our own site is imported as a separate record.

**Files:**
- Modify: `lib/zonasi/ingest/visits.ts`
- Test: `lib/zonasi/ingest/visits.test.ts`

**Interfaces:**
- Consumes: `tokenSetScore`, `AUTO_THRESHOLD` from `@/lib/zonasi/match/link`
- Produces:
  - `export interface ErpCandidate { code: string; name: string; nameNorm: string }`
  - `export function findErpDuplicate(nameNorm: string, erp: ErpCandidate[]): { code: string; name: string; score: number } | null`

**No province gate here, deliberately.** `findMatch()` gates on province because it
*auto-links* records, and two unrelated companies sharing a generic name must
never collapse. This function only moves a row into a CSV for a human to judge,
so the costs are asymmetric: a false flag is one extra line, a miss is a phantom
customer. Measured on 2026-10-07 — with a province gate this catches **zero**
rows, because all four duplicates sit 36–116 km away across a provincial
boundary, including Mulia's own float plant.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/ingest/visits.test.ts`:

```ts
import { findErpDuplicate } from './visits'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import { tokenSetScore } from '@/lib/zonasi/match/link'
import { AUTO_THRESHOLD } from '@/lib/zonasi/match/link'

const erp = [
  { code: '1101179', name: 'MULIA INDUSTRINDO Tbk', nameNorm: normalizeCompanyName('MULIA INDUSTRINDO Tbk') },
  { code: '1100251', name: 'BINTANG MULIA', nameNorm: normalizeCompanyName('BINTANG MULIA') },
  { code: '1100148', name: 'MULIA', nameNorm: normalizeCompanyName('MULIA') },
  { code: '1102677', name: 'BINTANG MAS JAYA', nameNorm: normalizeCompanyName('BINTANG MAS JAYA') },
]

describe('findErpDuplicate', () => {
  // The three real duplicates measured on 2026-10-07.
  it('finds an identical name regardless of province', () => {
    const hit = findErpDuplicate(normalizeCompanyName('PT. MULIA INDUSTRINDO, Tbk'), erp)
    expect(hit?.code).toBe('1101179')
    expect(hit?.score).toBeGreaterThanOrEqual(AUTO_THRESHOLD)
  })

  it('finds BINTANG MULIA', () => {
    expect(findErpDuplicate(normalizeCompanyName('BINTANG MULIA'), erp)?.code)
      .toBe('1100251')
  })

  // normalizeCompanyName strips UD as a legal form, so "MULIA UD" reduces to
  // "MULIA" and scores 1.00. Probably a different company 588 km away — which
  // is exactly why a human decides rather than the script.
  it('flags MULIA UD, leaving the judgement to a human', () => {
    expect(findErpDuplicate(normalizeCompanyName('MULIA UD'), erp)?.code)
      .toBe('1100148')
  })

  it('ignores a partial overlap below the auto threshold', () => {
    // "BINTANG MAS" vs "BINTANG MAS JAYA" scores 0.67.
    expect(findErpDuplicate(normalizeCompanyName('BINTANG MAS'), erp)).toBeNull()
  })

  it('ignores an unrelated name', () => {
    expect(findErpDuplicate(normalizeCompanyName('TOKO KACA OBOR'), erp)).toBeNull()
  })

  it('returns null against an empty ERP list', () => {
    expect(findErpDuplicate('APA SAJA', [])).toBeNull()
  })

  it('returns the highest-scoring candidate when several pass', () => {
    const hit = findErpDuplicate(normalizeCompanyName('BINTANG MULIA'), [
      { code: 'A', name: 'BINTANG', nameNorm: 'BINTANG' },
      { code: 'B', name: 'BINTANG MULIA', nameNorm: 'BINTANG MULIA' },
    ])
    expect(hit?.code).toBe('B')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: FAIL — `findErpDuplicate is not a function`

- [ ] **Step 3: Write the minimal implementation**

Append to `lib/zonasi/ingest/visits.ts`:

```ts
import { tokenSetScore, AUTO_THRESHOLD } from '@/lib/zonasi/match/link'

export interface ErpCandidate {
  code: string
  name: string
  nameNorm: string
}

/**
 * A surveyed shop that already holds an SAP code must not be imported again
 * under an MT code.
 *
 * Neither distance nor province is used, and both omissions are deliberate.
 * Every ERP coordinate is an `approximate` geocode of an address string and can
 * be kilometres out: the three real duplicates found on 2026-10-07 sit 36, 92
 * and 116 km from their survey point, each across a provincial boundary. A
 * province gate — the rule `findMatch()` correctly applies when it *auto-links*
 * — catches zero of them, and would let Mulia's own float plant in as a new
 * customer.
 *
 * The output here is a row held back for a human to judge, so the error costs
 * are asymmetric: a false flag adds one line to a CSV, a miss adds a phantom
 * customer that inflates the map for good. Name alone, at the auto threshold.
 */
export function findErpDuplicate(
  nameNorm: string,
  erp: ErpCandidate[],
): { code: string; name: string; score: number } | null {
  let best: { code: string; name: string; score: number } | null = null
  for (const c of erp) {
    const score = tokenSetScore(nameNorm, c.nameNorm)
    if (score < AUTO_THRESHOLD) continue
    if (!best || score > best.score) best = { code: c.code, name: c.name, score }
  }
  return best
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: PASS, 46 tests

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/ingest/visits.ts lib/zonasi/ingest/visits.test.ts
git commit -m "feat(visits): hold back surveyed shops that already have an SAP code"
```

---

### Task 7: Dry-run script — read MySQL, classify, report

Writes nothing to the database. Its purpose is to reproduce the spike's counts before anything is committed to `customers`.

**Files:**
- Create: `scripts/import-visits.ts`
- Modify: `package.json` (add the `import:visits` script)

**Interfaces:**
- Consumes: everything from `lib/zonasi/ingest/visits.ts` (Tasks 1-6); `openDb`, `migrate`, `listCustomers`, `listPlaces`, `listAreas` from `@/lib/zonasi/db/repository`; `locate` from `@/lib/zonasi/geo/locate`; `areaByCode` from `@/lib/zonasi/geo/areas`
- Produces: `data/visit-import-<stamp>.csv` and a console summary

- [ ] **Step 1: Add the npm script**

In `package.json`, inside `"scripts"`, after the `"recheck"` line:

```json
"import:visits": "tsx --env-file-if-exists=.env scripts/import-visits.ts",
```

- [ ] **Step 2: Write the script**

Create `scripts/import-visits.ts`:

```ts
/**
 * Import marketing-visit customers from MySQL into data/zonasi.db.
 *
 *   npm run import:visits -- --dry-run     classify and report, write nothing
 *   npm run import:visits                  apply (backs the database up first)
 *
 * Read-only against MySQL. See
 * docs/superpowers/specs/2026-10-07-marketing-visit-import-design.md
 */
import fs from 'node:fs'
import path from 'node:path'
import mysql from 'mysql2/promise'
import { openDb, migrate, listCustomers, listPlaces, listAreas } from '@/lib/zonasi/db/repository'
import { locate } from '@/lib/zonasi/geo/locate'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import { tokenSetScore } from '@/lib/zonasi/match/link'
import {
  readCoord, buildRegencyIndex, provinceOfRegency, classifyVisit, toRawCustomer,
  nearestPlace, linkStatusFor, findErpDuplicate,
  type VisitRow, type VisitVerdict, type ErpCandidate,
} from '@/lib/zonasi/ingest/visits'

/** Above this share of regency conflicts something changed upstream, and
 *  importing through it is worse than stopping. 11.2% on 2026-10-07. */
const MAX_CONFLICT_RATE = 0.20

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const ignoreTripwire = args.includes('--ignore-tripwire')

const nf = new Intl.NumberFormat('id-ID')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = path.resolve(process.cwd(), 'data')

function env(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set. Add it to .env — see .env.example.`)
  return v
}

const SQL = `
  SELECT emt.ext_id, emt.no_toko, emt.nama_outlet, emt.nama_pemilik,
         emt.alamat, emt.no_tlp, emt.jenis_usaha, emt.lat, emt.\`long\` AS lng,
         ear.name AS kota_name
    FROM \`mionetrans_prod\`.\`ext_marketingsur_toko\` emt
    LEFT JOIN mioneext_prod.ext_addr_regencies ear ON emt.kota = ear.id
   WHERE emt.isDeleted = 0 OR emt.isDeleted IS NULL
   ORDER BY emt.ext_id
`

async function readVisits(): Promise<VisitRow[]> {
  const conn = await mysql.createConnection({
    host: env('MYSQL_HOST'),
    port: Number(process.env.MYSQL_PORT ?? 3306),
    user: env('MYSQL_USER'),
    password: env('MYSQL_PASSWORD'),
    connectTimeout: 15000,
  })
  try {
    const [rows] = await conn.query(SQL)
    return (rows as Record<string, unknown>[]).map((r) => ({
      extId: Number(r.ext_id),
      noToko: String(r.no_toko ?? ''),
      namaOutlet: String(r.nama_outlet ?? ''),
      namaPemilik: r.nama_pemilik === null ? null : String(r.nama_pemilik),
      alamat: r.alamat === null ? null : String(r.alamat),
      noTlp: r.no_tlp === null ? null : String(r.no_tlp),
      jenisUsaha: r.jenis_usaha === null ? null : String(r.jenis_usaha),
      lat: r.lat === null ? null : String(r.lat),
      lng: r.lng === null ? null : String(r.lng),
      kotaName: r.kota_name === null ? null : String(r.kota_name),
    }))
  } finally {
    await conn.end()
  }
}

export interface Decided {
  row: VisitRow
  verdict: VisitVerdict
  /** Only for a clean row that sits near a scraped place. */
  link: { placeId: string; metres: number; status: 'auto' | 'review'; score: number } | null
  erpHit: { code: string; name: string; score: number } | null
}

async function main(): Promise<void> {
  const db = openDb()
  migrate(db)

  const areas = listAreas(db)
  const regencyIndex = buildRegencyIndex(
    areas.map((a) => ({ name: a.name, level: a.level, parentCode: a.parentCode })),
  )

  const places = listPlaces(db)
  const placeCandidates = places.map((p) => ({ placeId: p.placeId, lat: p.lat, lng: p.lng }))
  const placeNameNorm = new Map(places.map((p) => [p.placeId, p.nameNorm]))

  const existing = listCustomers(db)
  // Only SAP-coded rows are duplicate candidates; MT rows are this import's own
  // output and must not match themselves on a re-run.
  const erp: ErpCandidate[] = existing
    .filter((c) => /^[0-9]/.test(c.code))
    .map((c) => ({ code: c.code, name: c.name, nameNorm: c.nameNorm }))

  const visits = await readVisits()
  console.log(`Terbaca ${nf.format(visits.length)} kunjungan dari MySQL.`)

  const decided: Decided[] = []
  for (const row of visits) {
    const statedProvince = provinceOfRegency(regencyIndex, row.kotaName)

    // readCoord, never Number(): "-6.188951," is real production data and
    // Number() turns it into NaN. It also applies the bounding box, so locate()
    // is only ever asked about a plausible point.
    const coord = readCoord(row.lat, row.lng)
    const probe = typeof coord === 'string'
      ? null
      : locate(coord.lng, coord.lat)
    const located = probe && probe.provinceCode !== null ? probe : null
    const geoRegencyName = located?.kabCode
      ? areaByCode(located.kabCode)?.name ?? null
      : null

    const nameNorm = normalizeCompanyName(row.namaOutlet ?? '')
    // No province gate: see findErpDuplicate. A gate catches none of the four
    // real duplicates, which all sit across a provincial boundary.
    const erpHit = findErpDuplicate(nameNorm, erp)

    const verdict = classifyVisit({
      row, located, statedProvince, geoRegencyName, erpDuplicate: erpHit !== null,
    })

    let link: Decided['link'] = null
    if (verdict.kind === 'clean') {
      const hit = nearestPlace(verdict.lat, verdict.lng, placeCandidates)
      const status = hit ? linkStatusFor(hit.metres) : null
      if (hit && status) {
        link = {
          placeId: hit.placeId, metres: hit.metres, status,
          // The column means name similarity, so the real score is stored even
          // when it is low. ReviewQueue shows the distance beside it.
          score: tokenSetScore(nameNorm, placeNameNorm.get(hit.placeId) ?? ''),
        }
      }
    }

    decided.push({ row, verdict, link, erpHit })
  }

  report(decided)
  writeCsv(decided)

  if (dryRun) {
    console.log('\n--dry-run: tidak ada perubahan yang ditulis ke database.')
    return
  }
  throw new Error('penerapan belum diimplementasikan — lihat Task 8')
}

function report(decided: Decided[]): void {
  const clean = decided.filter((d) => d.verdict.kind === 'clean')
  const addressOnly = decided.filter((d) => d.verdict.kind === 'address-only')
  const blocked = decided.filter((d) => d.verdict.kind === 'blocked')

  const issue = (name: string) =>
    decided.filter((d) => d.verdict.kind !== 'clean' && d.verdict.issue === name).length

  console.log('\nPutusan per baris:')
  console.log(`  bersih (GPS terverifikasi)      ${nf.format(clean.length)}`)
  console.log(`  hanya alamat (GPS dibuang)      ${nf.format(addressOnly.length)}`)
  console.log(`  ditahan total                   ${nf.format(blocked.length)}`)
  console.log('\nRincian masalah:')
  for (const name of [
    'bentrok-kota', 'wilayah-tidak-ditemukan', 'luar-kotak-indonesia',
    'koordinat-tidak-terbaca', 'provinsi-tidak-bisa-ditentukan', 'dugaan-duplikat-erp',
  ]) {
    console.log(`  ${name.padEnd(32)}${nf.format(issue(name))}`)
  }

  const auto = decided.filter((d) => d.link?.status === 'auto').length
  const review = decided.filter((d) => d.link?.status === 'review').length
  console.log('\nTautan ke places:')
  console.log(`  <=50m  -> auto                  ${nf.format(auto)}`)
  console.log(`  50-120m -> review               ${nf.format(review)}`)
  console.log(`  berdiri sendiri                 ${nf.format(clean.length - auto - review)}`)

  const verifiable = clean.length + issue('bentrok-kota')
  const rate = verifiable === 0 ? 0 : issue('bentrok-kota') / verifiable
  console.log(`\nTingkat bentrok koordinat: ${(rate * 100).toFixed(1)}% `
    + `(${nf.format(issue('bentrok-kota'))} dari ${nf.format(verifiable)} yang bisa dicek)`)

  if (rate > MAX_CONFLICT_RATE && !ignoreTripwire) {
    console.error(
      `\nBERHENTI: tingkat bentrok ${(rate * 100).toFixed(1)}% melewati batas `
      + `${(MAX_CONFLICT_RATE * 100).toFixed(0)}%.`)
    console.error('Ada yang berubah di hulu. Periksa CSV dulu.')
    console.error('Kalau memang disengaja: npm run import:visits -- --ignore-tripwire')
    process.exit(1)
  }
}

function writeCsv(decided: Decided[]): void {
  const header = [
    'no_toko', 'ext_id', 'nama_outlet', 'jenis_usaha', 'alamat',
    'kota_mysql', 'kota_locate', 'lat_mentah', 'long_mentah',
    'masalah', 'tindakan', 'dugaan_duplikat_erp',
  ]
  const rows = decided
    .filter((d) => d.verdict.kind !== 'clean')
    .map((d) => {
      const v = d.verdict as Exclude<VisitVerdict, { kind: 'clean' }>
      return [
        d.row.noToko, String(d.row.extId), d.row.namaOutlet, d.row.jenisUsaha ?? '',
        d.row.alamat ?? '', d.row.kotaName ?? '', v.geoRegency ?? '',
        d.row.lat ?? '', d.row.lng ?? '', v.issue,
        v.kind === 'address-only' ? 'diimpor tanpa koordinat' : 'tidak diimpor',
        d.erpHit ? `${d.erpHit.code} ${d.erpHit.name} (${d.erpHit.score.toFixed(2)})` : '',
      ]
    })

  fs.mkdirSync(outDir, { recursive: true })
  const csvPath = path.join(outDir, `visit-import-${stamp}.csv`)
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
  // BOM so Excel opens it as UTF-8, same as recheck-places.ts.
  fs.writeFileSync(
    csvPath,
    '﻿' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\n'),
  )
  console.log(`\nLaporan: ${csvPath} (${nf.format(rows.length)} baris)`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
```

- [ ] **Step 3: Run the dry run**

Run: `npm run import:visits -- --dry-run`

Expected console output (2026-10-07 snapshot):

```
Terbaca 616 kunjungan dari MySQL.

Putusan per baris:
  bersih (GPS terverifikasi)      526
  hanya alamat (GPS dibuang)      86
  ditahan total                   4

Rincian masalah:
  bentrok-kota                    66
  wilayah-tidak-ditemukan         19
  luar-kotak-indonesia            1
  koordinat-tidak-terbaca         0
  provinsi-tidak-bisa-ditentukan  0
  dugaan-duplikat-erp             4

Tautan ke places:
  <=50m  -> auto                  145
  50-120m -> review               29
  berdiri sendiri                 352

Tingkat bentrok koordinat: 11.1% (66 dari 592 yang bisa dicek)
```

`526 + 86 + 4 = 616`. The four `ditahan total` rows are the suspected ERP
duplicates: `MT250067` BINTANG MULIA, `MT250097` PT. MULIA INDUSTRINDO,
`MT250149` PT. POPULER KACA UTAMA and `MT250169` MULIA UD. Three of them would
otherwise have been clean; one also had a coordinate problem, which is why
`bentrok-kota` reads 66 rather than 67.

If the counts differ materially, stop and find out why before Task 8 — the expected numbers are the acceptance test for Tasks 1-6 working together.

- [ ] **Step 4: Confirm nothing was written**

Run:

```bash
npx tsx -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/zonasi.db');console.log('customers', db.prepare('SELECT COUNT(*) c FROM customers').get());console.log('MT rows', db.prepare(\"SELECT COUNT(*) c FROM customers WHERE code LIKE 'MT%'\").get())"
```

Expected: `customers 121`, `MT rows 0`

- [ ] **Step 5: Commit**

```bash
git add scripts/import-visits.ts package.json
git commit -m "feat(visits): dry-run import that classifies and reports"
```

---

### Task 8: Apply the import

**Files:**
- Modify: `scripts/import-visits.ts`
- Test: `lib/zonasi/ingest/visits.test.ts` (the match guard)

**Interfaces:**
- Consumes: `Decided` (Task 7); `upsertCustomers`, `setCustomerGeocode`, `setCustomerLocation`, `putMatch`, `listMatches`, `listCustomers` from `@/lib/zonasi/db/repository`
- Produces: `export function shouldWriteMatch(existingStatus: string | undefined): boolean`

- [ ] **Step 1: Write the failing test for the match guard**

Append to `lib/zonasi/ingest/visits.test.ts`:

```ts
import { shouldWriteMatch } from './visits'

describe('shouldWriteMatch', () => {
  // The schema comment above `matches` promises a human decision survives
  // every future machine write. putMatch upserts on place_id, so the guard
  // has to live in the caller.
  it('never overwrites a human decision', () => {
    expect(shouldWriteMatch('confirmed')).toBe(false)
    expect(shouldWriteMatch('rejected')).toBe(false)
  })

  it('overwrites the matcher own guesses', () => {
    expect(shouldWriteMatch('auto')).toBe(true)
    expect(shouldWriteMatch('review')).toBe(true)
  })

  it('writes when there is no existing row', () => {
    expect(shouldWriteMatch(undefined)).toBe(true)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: FAIL — `shouldWriteMatch is not a function`

- [ ] **Step 3: Implement the guard**

Append to `lib/zonasi/ingest/visits.ts`:

```ts
/**
 * `putMatch` upserts on `place_id`, so it would replace whatever is there. The
 * schema comment above `matches` states that a human decision survives every
 * machine write, so the caller must check first. Zero of the 174 links this
 * import writes collide today, but the next run may not be so lucky.
 */
export function shouldWriteMatch(existingStatus: string | undefined): boolean {
  return existingStatus !== 'confirmed' && existingStatus !== 'rejected'
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/ingest/visits.test.ts`
Expected: PASS, 49 tests

- [ ] **Step 5: Implement the write path**

In `scripts/import-visits.ts`, add to the static imports from the repository:

```ts
import {
  openDb, migrate, listCustomers, listPlaces, listAreas,
  upsertCustomers, setCustomerGeocode, setCustomerLocation, putMatch, listMatches,
} from '@/lib/zonasi/db/repository'
```

and add `shouldWriteMatch` to the import from `@/lib/zonasi/ingest/visits`.

Replace the line `throw new Error('penerapan belum diimplementasikan — lihat Task 8')` with:

```ts
  backup(db)
  apply(db, decided)
```

Then add both functions:

```ts
/** VACUUM INTO, the same backup the recheck script takes before writing. */
function backup(db: ReturnType<typeof openDb>): void {
  fs.mkdirSync(outDir, { recursive: true })
  const file = path.join(outDir, `zonasi.backup-visit-import-${stamp}.db`)
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`)
  console.log(`\nBackup: ${file}`)
}

function apply(db: ReturnType<typeof openDb>, decided: Decided[]): void {
  const importable = decided.filter((d) => d.verdict.kind !== 'blocked')

  // One upsert for every row, so a re-run converges rather than duplicating.
  const rows = importable.map((d) => {
    const v = d.verdict as Exclude<VisitVerdict, { kind: 'blocked' }>
    const fallbackCity = v.kind === 'clean' && v.kabCode
      ? areaByCode(v.kabCode)?.name ?? null
      : null
    return toRawCustomer(d.row, v.provinceCode, fallbackCity)
  })
  console.log(`Customer ditulis: ${nf.format(upsertCustomers(db, rows))}`)

  let exact = 0, cleared = 0
  for (const d of importable) {
    const v = d.verdict as Exclude<VisitVerdict, { kind: 'blocked' }>
    if (v.kind === 'clean') {
      setCustomerGeocode(db, d.row.noToko, { lat: v.lat, lng: v.lng, status: 'exact' })
      setCustomerLocation(db, d.row.noToko, {
        provinceCode: v.provinceCode, kabCode: v.kabCode, kecCode: v.kecCode,
        located: v.located,
      })
      exact++
    } else {
      // The GPS is not usable, so the row waits for the geocoder. 'failed' is
      // what geocodeCustomers looks for.
      setCustomerGeocode(db, d.row.noToko, { lat: null, lng: null, status: 'failed' })
      cleared++
    }
  }
  console.log(`  koordinat exact: ${nf.format(exact)}`)
  console.log(`  menunggu geocode: ${nf.format(cleared)}`)

  const idByCode = new Map(listCustomers(db).map((c) => [c.code, c.id]))
  const statusByPlace = new Map(listMatches(db).map((m) => [m.placeId, m.status]))

  let written = 0, skipped = 0
  for (const d of importable) {
    if (!d.link) continue
    const customerId = idByCode.get(d.row.noToko)
    if (customerId === undefined) continue
    if (!shouldWriteMatch(statusByPlace.get(d.link.placeId))) {
      skipped++
      continue
    }
    putMatch(db, {
      placeId: d.link.placeId,
      customerId,
      score: d.link.score,
      status: d.link.status,
    })
    written++
  }
  console.log(`Tautan ditulis: ${nf.format(written)}`)
  if (skipped > 0) {
    console.log(`  dilewati karena sudah ada keputusan manusia: ${nf.format(skipped)}`)
  }
}
```

- [ ] **Step 6: Run the real import**

Run: `npm run import:visits`

Expected: the same counts as the dry run, then

```
Backup: .../data/zonasi.backup-visit-import-<stamp>.db
Customer ditulis: 612
  koordinat exact: 526
  menunggu geocode: 86
Tautan ditulis: 174
```

- [ ] **Step 7: Verify the result in the database**

Run:

```bash
npx tsx -e "
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('data/zonasi.db');
const q=(s)=>db.prepare(s).get();
console.log('customers       ', q('SELECT COUNT(*) c FROM customers').c);
console.log('MT customers    ', q(\"SELECT COUNT(*) c FROM customers WHERE code LIKE 'MT%'\").c);
console.log('exact           ', q(\"SELECT COUNT(*) c FROM customers WHERE geocode_status='exact'\").c);
console.log('menunggu geocode', q(\"SELECT COUNT(*) c FROM customers WHERE geocode_status='failed'\").c);
console.log('matches         ', q('SELECT COUNT(*) c FROM matches').c);
console.log('-- status matches --');
for (const r of db.prepare('SELECT status, COUNT(*) c FROM matches GROUP BY 1').all()) console.log('  ', r.status, r.c);
"
```

Expected: `customers 733`, `MT customers 612`, `exact 526`, `menunggu geocode 86`, `matches 189`.

`121 + 612 = 733`; the four blocked duplicates are absent by design. `matches` goes from 15 to 189, and `exact` goes from 0 to 526 — the first verified coordinates this database has held.

- [ ] **Step 8: Verify idempotency**

Run `npm run import:visits` a second time. Expected: identical counts, `customers` still 733, `matches` still 189. A second run that changes a count means the upsert key is wrong.

- [ ] **Step 9: Commit**

```bash
git add scripts/import-visits.ts lib/zonasi/ingest/visits.ts lib/zonasi/ingest/visits.test.ts
git commit -m "feat(visits): apply the import, guarding human match decisions"
```

---

### Task 9: Geocode the address-only rows

86 rows were imported without a coordinate. The existing geocoder fills them from their address, exactly as it already does for the 121 SAP rows.

**Files:**
- Modify: `scripts/import-visits.ts`

**Interfaces:**
- Consumes: `geocodeCustomers`, `GeocodeConfigError` from `@/lib/zonasi/ingest/geocode`; `relocateAll` from `@/lib/zonasi/geo/relocate`
- Produces: a `--geocode` flag

- [ ] **Step 1: Add the flag and the call**

Add to the imports in `scripts/import-visits.ts`:

```ts
import { geocodeCustomers, GeocodeConfigError } from '@/lib/zonasi/ingest/geocode'
import { relocateAll } from '@/lib/zonasi/geo/relocate'
```

Add beside the other flags:

```ts
const withGeocode = args.includes('--geocode')
```

Append inside `main`, after `apply(db, decided)`:

```ts
  if (!withGeocode) {
    console.log('\nLewati geocode. Jalankan dengan --geocode untuk mengisi '
      + 'koordinat baris yang hanya punya alamat (biaya Google API).')
    return
  }

  const key = process.env.GOOGLE_MAPS_API_KEY
  if (!key) {
    console.error('GOOGLE_MAPS_API_KEY belum diisi; geocode dilewati.')
    process.exit(1)
  }
  try {
    const t = await geocodeCustomers(db, key, { provider: 'geocoding' })
    console.log(`Geocode: ${nf.format(t.exact)} exact, `
      + `${nf.format(t.approximate)} approximate, `
      + `${nf.format(t.cityCentroid)} city centroid, ${nf.format(t.failed)} gagal.`)
  } catch (err) {
    if (!(err instanceof GeocodeConfigError)) throw err
    console.error(`\nGeocode berhenti di permintaan pertama: ${err.message}`)
    process.exit(1)
  }

  // Geometry, not text, decides the province — same ordering as seed.ts.
  const rel = relocateAll(db)
  console.log(`Pemetaan wilayah: ${nf.format(rel.places)} lokasi, `
    + `${nf.format(rel.customers)} customer · ${nf.format(rel.exact)} tepat, `
    + `${nf.format(rel.nearest)} terdekat, ${nf.format(rel.none)} di luar wilayah.`)
```

- [ ] **Step 2: Confirm the geocoder targets only the right rows**

Before spending money, check which rows it will pick up:

```bash
npx tsx -e "
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('data/zonasi.db');
for (const r of db.prepare(\"SELECT code, name, city FROM customers WHERE geocode_status='failed' LIMIT 5\").all()) console.log(r);
console.log('total', db.prepare(\"SELECT COUNT(*) c FROM customers WHERE geocode_status='failed'\").get().c);
"
```

Expected: 86 rows, every `code` starting with `MT`. If any SAP code appears, stop — the import cleared a coordinate it should not have.

- [ ] **Step 3: Run with geocoding**

Run: `npm run import:visits -- --geocode`

Expected: the import counts unchanged (idempotent), then a geocode summary. The 86 rows move from `failed` to `approximate` or `city_centroid`; a few may stay `failed` where the address is too vague.

- [ ] **Step 4: Verify the final state**

```bash
npx tsx -e "
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('data/zonasi.db');
console.log('-- geocode_status, MT rows only --');
for (const r of db.prepare(\"SELECT geocode_status s, COUNT(*) c FROM customers WHERE code LIKE 'MT%' GROUP BY 1\").all()) console.log('  ', r.s, r.c);
console.log('-- customers with no coordinate --', db.prepare('SELECT COUNT(*) c FROM customers WHERE lat IS NULL').get().c);
"
```

Expected: `exact 526` plus the geocoded remainder across `approximate` / `city_centroid` / `failed`, summing to 612.

- [ ] **Step 5: Run the whole suite**

Run: `npm test`
Expected: all tests pass, including the 49 new ones in `visits.test.ts`. No existing test should change — this plan adds files and one script, and touches no shared module.

- [ ] **Step 6: Commit**

```bash
git add scripts/import-visits.ts
git commit -m "feat(visits): geocode the rows imported without coordinates"
```

---

## Follow-up plan, not in scope here

The spec's **Origin tagging** section is a separate deliverable and gets its own plan, because this one produces working software without it: after Task 9 the data is in, verified by the dry-run counts and the database queries above.

That second plan covers:

- `lib/zonasi/origin.ts` — `CustomerOrigin`, `originOf(code)`, `MANUAL_PREFIX` and `isManual` moved here so `summarize.ts` can import them without dragging `node:sqlite` into the browser bundle. `lib/zonasi/manage/records.ts` re-exports them, because `isManual` is imported today by `app/manage/(app)/customers/page.tsx:7`, `app/manage/actions.ts:14` and `lib/zonasi/manage/summary.ts:10`.
- `Marker.origin` and `Marker.matchMetres`, both computed in `lib/zonasi/query/zones.ts`. `ReviewQueue` needs the distance because `matches.score` is a name score and reads misleadingly low on a distance-based link; the component currently receives only `Marker[]` and has no distance available.
- Badges and filters in `components/zonasi/DetailPanel.tsx`, `components/zonasi/FilterRail.tsx` and `components/manage/CustomerTable.tsx`.
- A marker outline for visit-origin pins, since colour already encodes `kind`.
