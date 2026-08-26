# Peta Zonasi Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One interactive screen showing every glass distributor and processor in Indonesia on a map, visually separating existing MGF customers from prospects.

**Architecture:** A five-stage pipeline (ingest → scrape → normalize → match → query) writing to a SQLite file, read by a single Next.js screen. The two modules most likely to be wrong — province resolution and name matching — are pure functions with no I/O, so they are testable without fixtures or network. All database access goes through one repository module.

**Tech Stack:** Next.js 16.3.3 (App Router, Turbopack), React 19.2.8, Tailwind v4, shadcn on Base UI, `node:sqlite` (built in to Node 24), exceljs, d3-geo, Leaflet + react-leaflet, Vitest.

**Spec:** `docs/superpowers/specs/2026-08-26-peta-zonasi-design.md`

**Visual contract:** `docs/brand-guidelines.md` and `docs/design-specs.md`

## Global Constraints

- **Node 24.16+ required.** `node:sqlite` is a built-in; do NOT add `better-sqlite3`. Confirmed present: `DatabaseSync`, `StatementSync`.
- **Do not use the `xlsx` npm package.** It is pinned at 0.18.5 with unpatched prototype-pollution and ReDoS advisories. Use `exceljs@^4.4.0`.
- **Read `node_modules/next/dist/docs/` before writing framework code**, per `AGENTS.md`. This Next.js is not the one in your training data.
- **No raw hex in components.** Every colour goes through a token from `app/globals.css`. The map palette was derived numerically and verified; hardcoding a colour silently breaks the contrast and colour-vision guarantees.
- **Province codes come from the shipped GeoJSON**, never a hand-typed table. `KODE_PROV` is the canonical vocabulary. (Its values are not always what you would guess: Papua Tengah is `91`.)
- **All user-facing copy is Indonesian** for domain nouns (pelanggan, prospek, provinsi, zona, kota), English for interface verbs. Numbers use Indonesian locale: `1.247`, `4,3`, `26 Agu 2026`.
- **Every task ends with a passing test run and a commit.**

> **Amendment (2026-08-26, during Task 1).** `province_code` is a **slug of the
> province name** (`jawa-barat`, `dki-jakarta`, `papua-pegunungan`), not
> `KODE_PROV`. The shipped GeoJSON assigns code `91` to all four Papua
> provinces and `92` to both Papua Barat and Papua Barat Daya — 38 features
> carry only 34 distinct codes, so `KODE_PROV` cannot be a join key. Province
> names are all distinct and yield 38 unique slugs. `Province.bpsCode` retains
> the shipped value as informational data. Every test fixture in later tasks
> that uses a numeric code (`'31'`, `'32'`, `'35'`, `'36'`) must use the
> corresponding slug instead: `dki-jakarta`, `jawa-barat`, `jawa-timur`,
> `banten`.


### Shared types

Defined once in Task 1, imported everywhere. Later tasks depend on these exact names.

```ts
export type ProvinceCode = string;              // BPS 2-digit from KODE_PROV
export type GeocodeStatus = 'exact' | 'approximate' | 'city_centroid' | 'failed';
export type PlaceKind = 'distributor' | 'processor' | 'unknown';
export type MatchStatus = 'auto' | 'confirmed' | 'rejected' | 'review';
```

---

### Task 1: Province vocabulary

The single source of truth for geography. Every other task joins on `ProvinceCode`, so this lands first. Vitest setup is folded in here because this is the first task that needs it.

**Files:**
- Create: `lib/zonasi/types.ts`
- Create: `lib/zonasi/provinces.ts`
- Create: `public/geo/indonesia-provinces.json`
- Create: `vitest.config.ts`
- Test: `lib/zonasi/provinces.test.ts`
- Modify: `package.json` (add `test` script + devDeps)

**Interfaces:**
- Consumes: nothing
- Produces:
  - `type ProvinceCode = string`, `GeocodeStatus`, `PlaceKind`, `MatchStatus` (from `types.ts`)
  - `interface Province { code: ProvinceCode; name: string }`
  - `allProvinces(): Province[]`
  - `resolveProvince(raw: string | null | undefined): ProvinceCode | null`
  - `provinceName(code: ProvinceCode): string | null`

- [ ] **Step 1: Install dependencies and the GeoJSON asset**

```bash
npm install --save-dev vitest@^4.1.11
mkdir -p public/geo
curl -L -o "public/geo/indonesia-provinces.json" \
  "https://raw.githubusercontent.com/ardian28/GeoJson-Indonesia-38-Provinsi/main/Provinsi/38%20Provinsi%20Indonesia%20-%20Provinsi.json"
```

Source: `ardian28/GeoJson-Indonesia-38-Provinsi`, MIT licensed, ~866KB, 38 features with properties `KODE_PROV` and `PROVINSI`. Natural Earth was evaluated and rejected — both its 10m and 50m sets carry only 33 Indonesian provinces, missing Kalimantan Utara and the four 2022 Papua provinces.

Verify the download before continuing:

```bash
node -e "const d=require('./public/geo/indonesia-provinces.json');console.log(d.features.length,Object.keys(d.features[0].properties))"
```

Expected: `38 [ 'KODE_PROV', 'PROVINSI' ]`

- [ ] **Step 2: Add the test script and Vitest config**

`package.json` — add to `scripts`:

```json
"test": "vitest run",
"test:watch": "vitest"
```

Create `vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts', 'app/**/*.test.ts'],
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
})
```

- [ ] **Step 3: Write the failing test**

Create `lib/zonasi/provinces.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { allProvinces, resolveProvince, provinceName } from './provinces'

// Every distinct `Region Name` in Data Customer Lokal MGF.xlsx (20 values).
const REGION_NAMES = [
  'DKI Jakarta', 'Jawa Barat', 'Jawa Timur', 'Jawa Tengah', 'Banten',
  'Sumatera Utara', 'Sulawesi Selatan', 'Riau', 'Sulawesi Tengah', 'Bali',
  'Sumatera Barat', 'Lampung', 'Sumatera Selatan', 'Kalimantan Barat',
  'Kalimantan Timur', 'Sulawesi Utara', 'Kalimantan Selatan', 'Jambi',
  'Sulawesi Tenggara', 'Bangka Belitung',
]

describe('allProvinces', () => {
  it('returns all 38 provinces from the shipped GeoJSON', () => {
    expect(allProvinces()).toHaveLength(38)
  })

  it('gives every province a non-empty code and name', () => {
    for (const p of allProvinces()) {
      expect(p.code).toMatch(/^\d{2}$/)
      expect(p.name.length).toBeGreaterThan(0)
    }
  })

  it('has unique codes', () => {
    const codes = allProvinces().map((p) => p.code)
    expect(new Set(codes).size).toBe(codes.length)
  })
})

describe('resolveProvince', () => {
  // This is the highest-value test in the suite. Every one of these values
  // appears in the real customer file; an unresolved value means customers
  // silently vanish from the map.
  it.each(REGION_NAMES)('resolves Region Name %s', (raw) => {
    const code = resolveProvince(raw)
    expect(code, `unresolved: ${raw}`).not.toBeNull()
    expect(provinceName(code!)).not.toBeNull()
  })

  it('resolves the Bangka Belitung alias to Kepulauan Bangka Belitung', () => {
    expect(provinceName(resolveProvince('Bangka Belitung')!)).toBe(
      'Kepulauan Bangka Belitung',
    )
  })

  it('is case and punctuation insensitive', () => {
    const target = resolveProvince('Jawa Barat')
    expect(resolveProvince('JAWA BARAT')).toBe(target)
    expect(resolveProvince('  jawa   barat ')).toBe(target)
  })

  it('resolves messy Kota values that carry a province suffix', () => {
    expect(resolveProvince('MAKASSAR - SULAWESI SELATAN')).toBe(
      resolveProvince('Sulawesi Selatan'),
    )
    expect(resolveProvince('KOTA BANDUNG, JAWA BARAT')).toBe(
      resolveProvince('Jawa Barat'),
    )
  })

  it('resolves DKI Jakarta spelling variants', () => {
    const jkt = resolveProvince('DKI Jakarta')
    expect(resolveProvince('DKI JAKARTA RAYA')).toBe(jkt)
    expect(resolveProvince('Jakarta')).toBe(jkt)
  })

  it('returns null for unknown or empty input', () => {
    expect(resolveProvince('Wakanda')).toBeNull()
    expect(resolveProvince('')).toBeNull()
    expect(resolveProvince(null)).toBeNull()
    expect(resolveProvince(undefined)).toBeNull()
  })
})
```

- [ ] **Step 4: Run the test to verify it fails**

Run: `npm test -- provinces`
Expected: FAIL — `Cannot find module './provinces'`

- [ ] **Step 5: Write the types module**

Create `lib/zonasi/types.ts`:

```ts
export type ProvinceCode = string

export type GeocodeStatus = 'exact' | 'approximate' | 'city_centroid' | 'failed'

export type PlaceKind = 'distributor' | 'processor' | 'unknown'

export type MatchStatus = 'auto' | 'confirmed' | 'rejected' | 'review'

export interface Province {
  code: ProvinceCode
  name: string
}
```

- [ ] **Step 6: Write the implementation**

Create `lib/zonasi/provinces.ts`:

```ts
import geo from '@/public/geo/indonesia-provinces.json'
import type { Province, ProvinceCode } from './types'

interface RawFeature {
  properties: { KODE_PROV: string; PROVINSI: string }
}

const FEATURES = (geo as { features: RawFeature[] }).features

const PROVINCES: Province[] = FEATURES.map((f) => ({
  code: String(f.properties.KODE_PROV),
  name: f.properties.PROVINSI,
}))

/** Uppercase, strip everything that is not a letter or digit. */
function norm(s: string): string {
  return s
    .toUpperCase()
    .normalize('NFKD')
    .replace(/[^A-Z0-9]/g, '')
}

const BY_CODE = new Map(PROVINCES.map((p) => [p.code, p]))

// Built from the canonical names, then extended with the spellings that
// actually occur in the customer file and in Places results.
const BY_NAME = new Map<string, ProvinceCode>()
for (const p of PROVINCES) BY_NAME.set(norm(p.name), p.code)

function alias(from: string, canonical: string): void {
  const code = BY_NAME.get(norm(canonical))
  if (!code) throw new Error(`alias target not in GeoJSON: ${canonical}`)
  BY_NAME.set(norm(from), code)
}

alias('Bangka Belitung', 'Kepulauan Bangka Belitung')
alias('Babel', 'Kepulauan Bangka Belitung')
alias('Kepri', 'Kepulauan Riau')
alias('Jakarta', 'DKI Jakarta')
alias('Jakarta Raya', 'DKI Jakarta')
alias('DKI Jakarta Raya', 'DKI Jakarta')
alias('DI Yogyakarta', 'Daerah Istimewa Yogyakarta')
alias('DIY', 'Daerah Istimewa Yogyakarta')
alias('Yogyakarta', 'Daerah Istimewa Yogyakarta')
alias('NAD', 'Aceh')
alias('Nanggroe Aceh Darussalam', 'Aceh')
alias('NTB', 'Nusa Tenggara Barat')
alias('NTT', 'Nusa Tenggara Timur')

/** Longest canonical names first, so "Sumatera Utara" wins over "Utara". */
const SUFFIX_KEYS = [...BY_NAME.keys()].sort((a, b) => b.length - a.length)

export function allProvinces(): Province[] {
  return PROVINCES
}

export function provinceName(code: ProvinceCode): string | null {
  return BY_CODE.get(code)?.name ?? null
}

/**
 * Resolve any raw region or city string to a province code.
 *
 * Handles three shapes seen in the real data:
 *   "Jawa Barat"                  exact province name
 *   "Bangka Belitung"             known alias
 *   "KOTA BANDUNG, JAWA BARAT"    city string carrying a province suffix
 */
export function resolveProvince(
  raw: string | null | undefined,
): ProvinceCode | null {
  if (!raw) return null
  const key = norm(raw)
  if (!key) return null

  const exact = BY_NAME.get(key)
  if (exact) return exact

  // A city value may embed the province name. Match the longest known name
  // that the string ends with or contains.
  for (const candidate of SUFFIX_KEYS) {
    if (candidate.length >= 4 && key.includes(candidate)) {
      return BY_NAME.get(candidate)!
    }
  }

  return null
}
```

- [ ] **Step 7: Enable JSON module imports**

`tsconfig.json` needs `"resolveJsonModule": true` under `compilerOptions`. Check whether it is already set; add it if not.

- [ ] **Step 8: Run the tests**

Run: `npm test -- provinces`
Expected: PASS, all cases green.

If `Jakarta` resolves to something unexpected, check the substring loop — `DKIJAKARTA` must be tried before shorter keys. The sort by descending length handles this; do not remove it.

- [ ] **Step 9: Commit**

```bash
git add lib/zonasi/types.ts lib/zonasi/provinces.ts lib/zonasi/provinces.test.ts \
        public/geo/indonesia-provinces.json vitest.config.ts package.json package-lock.json tsconfig.json
git commit -m "feat(zonasi): province vocabulary from 38-province GeoJSON"
```

---

### Task 2: Excel customer ingest

**Files:**
- Create: `lib/zonasi/ingest/customers.ts`
- Test: `lib/zonasi/ingest/customers.test.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `resolveProvince` from `lib/zonasi/provinces`, types from `lib/zonasi/types`
- Produces:
  - `interface RawCustomer { code, title, name, addr1, addr2, addr3, city, provinceCode, postal, phone }`
  - `readCustomers(filePath: string): Promise<RawCustomer[]>`
  - `normalizeCompanyName(raw: string): string`

- [ ] **Step 1: Install exceljs**

```bash
npm install exceljs@^4.4.0
```

Do not substitute `xlsx` — see Global Constraints.

- [ ] **Step 2: Write the failing test**

Create `lib/zonasi/ingest/customers.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import path from 'node:path'
import { readCustomers, normalizeCompanyName } from './customers'

const FIXTURE = path.resolve(
  process.cwd(),
  'lib/data_ref/Data Customer Lokal MGF.xlsx',
)

describe('normalizeCompanyName', () => {
  it('strips legal forms, punctuation and case', () => {
    expect(normalizeCompanyName('PT ALAMKACA PRABAWA INDONESIA')).toBe(
      'ALAMKACA PRABAWA INDONESIA',
    )
    expect(normalizeCompanyName('Alamkaca Prabawa Indonesia, PT.')).toBe(
      'ALAMKACA PRABAWA INDONESIA',
    )
    expect(normalizeCompanyName('CV. Kaca Makmur')).toBe('KACA MAKMUR')
    expect(normalizeCompanyName('CATUR SENTOSA ADIPRANA TBK')).toBe(
      'CATUR SENTOSA ADIPRANA',
    )
  })

  it('does not strip a legal form that is part of a word', () => {
    // "PTIK" must not become "IK"
    expect(normalizeCompanyName('PTIK GLASS')).toBe('PTIK GLASS')
  })

  it('collapses repeated whitespace', () => {
    expect(normalizeCompanyName('KACA   INDAH')).toBe('KACA INDAH')
  })
})

describe('readCustomers', () => {
  it('collapses 588 data rows to 121 unique customers', async () => {
    const rows = await readCustomers(FIXTURE)
    expect(rows).toHaveLength(121)
  })

  it('ignores trailing format-only rows', async () => {
    // Rows 590 and 591 of the real file are empty but carry formatting.
    // exceljs reports them with a code of "" (empty string, NOT null), so a
    // naive null check creates a phantom customer with a blank code.
    const rows = await readCustomers(FIXTURE)
    expect(rows.every((r) => r.code.trim().length > 0)).toBe(true)
  })

  it('keeps the customer code as identity, not the name', async () => {
    const rows = await readCustomers(FIXTURE)
    const codes = rows.map((r) => r.code)
    expect(new Set(codes).size).toBe(codes.length)
    // 121 codes but only 115 distinct names — names are not unique.
    expect(new Set(rows.map((r) => r.name)).size).toBeLessThan(codes.length)
  })

  it('resolves a province code for every customer', async () => {
    const rows = await readCustomers(FIXTURE)
    const unresolved = rows.filter((r) => !r.provinceCode)
    expect(unresolved.map((r) => r.name)).toEqual([])
  })

  it('parses a known row completely', async () => {
    const rows = await readCustomers(FIXTURE)
    const c = rows.find((r) => r.code === '1100242')!
    expect(c).toBeDefined()
    expect(c.title).toBe('PT')
    expect(c.name).toBe('ALAMKACA PRABAWA INDONESIA')
    expect(c.city).toBe('TANGERANG')
    expect(c.phone).toBe('021-5585670')
    expect(c.postal).toBe('15112')
  })

  it('represents missing optional fields as null, never empty string', async () => {
    const rows = await readCustomers(FIXTURE)
    // 316 of 588 rows have no phone; at least one survives dedupe.
    const noPhone = rows.filter((r) => r.phone === null)
    expect(noPhone.length).toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.phone).not.toBe('')
      expect(r.postal).not.toBe('')
    }
  })

  it('throws a named error when an expected column is missing', async () => {
    await expect(readCustomers('lib/zonasi/ingest/customers.test.ts')).rejects.toThrow()
  })
})
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npm test -- customers`
Expected: FAIL — `Cannot find module './customers'`

- [ ] **Step 4: Write the implementation**

Create `lib/zonasi/ingest/customers.ts`:

```ts
import ExcelJS from 'exceljs'
import { resolveProvince } from '@/lib/zonasi/provinces'
import type { ProvinceCode } from '@/lib/zonasi/types'

export interface RawCustomer {
  code: string
  title: string | null
  name: string
  nameNorm: string
  addr1: string | null
  addr2: string | null
  addr3: string | null
  city: string
  provinceCode: ProvinceCode
  postal: string | null
  phone: string | null
}

const EXPECTED_COLUMNS = [
  'Customer',
  'Title',
  'Nama Customer',
  'Street/House Number',
  'Street4',
  'Street5',
  'Kota',
  'Region Name',
  'Kode Pos',
  'Telepon',
] as const

/** Legal forms stripped before comparing company names. */
const LEGAL_FORMS = ['PT', 'CV', 'TBK', 'PERSERO', 'UD', 'PD', 'FA']

export function normalizeCompanyName(raw: string): string {
  const upper = String(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // Only whole tokens are stripped, so "PTIK" survives intact.
  const kept = upper.split(' ').filter((tok) => !LEGAL_FORMS.includes(tok))
  return kept.join(' ').trim()
}

/** exceljs yields '', null, undefined and rich-text objects. Flatten them. */
function cell(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'object' && v !== null && 'richText' in v) {
    const rt = (v as { richText: { text: string }[] }).richText
    const joined = rt.map((r) => r.text).join('').trim()
    return joined.length ? joined : null
  }
  const s = String(v).trim()
  return s.length ? s : null
}

export async function readCustomers(filePath: string): Promise<RawCustomer[]> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath)

  const ws = wb.getWorksheet('Data')
  if (!ws) throw new Error(`worksheet "Data" not found in ${filePath}`)

  const header = ws.getRow(1).values as unknown[]
  const headings = header.slice(1).map((v) => String(v ?? '').trim())
  for (const expected of EXPECTED_COLUMNS) {
    if (!headings.includes(expected)) {
      throw new Error(`missing expected column "${expected}" in ${filePath}`)
    }
  }
  const idx = (name: string) => headings.indexOf(name)

  const byCode = new Map<string, RawCustomer>()

  for (let r = 2; r <= ws.rowCount; r++) {
    const values = (ws.getRow(r).values as unknown[]).slice(1)

    const code = cell(values[idx('Customer')])
    const name = cell(values[idx('Nama Customer')])
    const city = cell(values[idx('Kota')])
    const region = cell(values[idx('Region Name')])

    // Trailing rows 590-591 carry formatting but no data; exceljs returns ''
    // for their cells, which `cell()` has already turned into null.
    if (!code || !name || !city || !region) continue
    if (byCode.has(code)) continue

    const provinceCode = resolveProvince(region) ?? resolveProvince(city)
    if (!provinceCode) {
      throw new Error(
        `row ${r}: cannot resolve province from region "${region}" or city "${city}"`,
      )
    }

    byCode.set(code, {
      code,
      title: cell(values[idx('Title')]),
      name,
      nameNorm: normalizeCompanyName(name),
      addr1: cell(values[idx('Street/House Number')]),
      addr2: cell(values[idx('Street4')]),
      addr3: cell(values[idx('Street5')]),
      city,
      provinceCode,
      postal: cell(values[idx('Kode Pos')]),
      phone: cell(values[idx('Telepon')]),
    })
  }

  return [...byCode.values()]
}
```

- [ ] **Step 5: Run the tests**

Run: `npm test -- customers`
Expected: PASS

If the count is 122 rather than 121, the empty-string guard is not working — check that `cell()` returns `null` for `''`.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/ingest/customers.ts lib/zonasi/ingest/customers.test.ts package.json package-lock.json
git commit -m "feat(zonasi): read and dedupe MGF customers from xlsx"
```

---

### Task 3: SQLite repository

The only module permitted to touch the database. Everything else exchanges plain objects.

**Files:**
- Create: `lib/zonasi/db/schema.sql`
- Create: `lib/zonasi/db/repository.ts`
- Test: `lib/zonasi/db/repository.test.ts`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: types from `lib/zonasi/types`, `RawCustomer` from `lib/zonasi/ingest/customers`
- Produces:
  - `openDb(path?: string): DatabaseSync` — `':memory:'` supported for tests
  - `migrate(db: DatabaseSync): void`
  - `upsertCustomers(db, rows: RawCustomer[]): number`
  - `listCustomers(db): CustomerRow[]`
  - `setCustomerGeocode(db, code, { lat, lng, status }): void`
  - `upsertPlaces(db, rows: PlaceInput[]): number`
  - `listPlaces(db): PlaceRow[]`
  - `putMatch(db, m: MatchInput): void`
  - `listMatches(db): MatchRow[]`
  - `startRun(db): number` — throws `ScrapeInProgressError` if one is running
  - `finishRun(db, id, { status, requestsUsed, placesFound, error }): void`
  - `latestRun(db): RunRow | null`
  - `markProvinceScraped(db, code, at)` / `staleProvinces(db, staleAfterDays)`
  - `class ScrapeInProgressError extends Error`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/db/repository.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, listCustomers, setCustomerGeocode,
  upsertPlaces, listPlaces, putMatch, listMatches,
  startRun, finishRun, latestRun,
  markProvinceScraped, staleProvinces, ScrapeInProgressError,
} from './repository'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: 'JL TEST 1', addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: '31', postal: null, phone: null,
    ...over,
  }
}

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

describe('customers', () => {
  it('inserts and reads back', () => {
    expect(upsertCustomers(db, [customer('C1'), customer('C2')])).toBe(2)
    expect(listCustomers(db)).toHaveLength(2)
  })

  it('is idempotent on code', () => {
    upsertCustomers(db, [customer('C1')])
    upsertCustomers(db, [customer('C1', { name: 'RENAMED' })])
    const all = listCustomers(db)
    expect(all).toHaveLength(1)
    expect(all[0].name).toBe('RENAMED')
  })

  it('defaults geocodeStatus to failed until geocoded', () => {
    upsertCustomers(db, [customer('C1')])
    expect(listCustomers(db)[0].geocodeStatus).toBe('failed')
    expect(listCustomers(db)[0].lat).toBeNull()
  })

  it('stores a geocode result', () => {
    upsertCustomers(db, [customer('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.2, lng: 106.8, status: 'exact' })
    const c = listCustomers(db)[0]
    expect(c.lat).toBeCloseTo(-6.2)
    expect(c.geocodeStatus).toBe('exact')
  })
})

describe('places', () => {
  const place = (id: string) => ({
    placeId: id, name: `PLACE ${id}`, nameNorm: `PLACE ${id}`,
    address: 'JL X', city: 'JAKARTA', provinceCode: '31',
    lat: -6.1, lng: 106.7, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: ['store'], kind: 'unknown' as const,
  })

  it('inserts and dedupes on placeId', () => {
    expect(upsertPlaces(db, [place('p1'), place('p2')])).toBe(2)
    upsertPlaces(db, [place('p1')])
    expect(listPlaces(db)).toHaveLength(2)
  })

  it('round-trips rawTypes as an array', () => {
    upsertPlaces(db, [place('p1')])
    expect(listPlaces(db)[0].rawTypes).toEqual(['store'])
  })

  it('preserves firstSeenAt but advances lastSeenAt on re-upsert', () => {
    upsertPlaces(db, [place('p1')])
    const first = listPlaces(db)[0]
    upsertPlaces(db, [place('p1')])
    const again = listPlaces(db)[0]
    expect(again.firstSeenAt).toBe(first.firstSeenAt)
    expect(again.lastSeenAt >= first.lastSeenAt).toBe(true)
  })
})

describe('matches survive re-scrapes', () => {
  it('keeps a confirmed decision when the place is upserted again', () => {
    upsertCustomers(db, [customer('C1')])
    const cid = listCustomers(db)[0].id
    upsertPlaces(db, [{
      placeId: 'p1', name: 'X', nameNorm: 'X', address: null, city: null,
      provinceCode: '31', lat: 0, lng: 0, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }])
    putMatch(db, { placeId: 'p1', customerId: cid, score: 0.95, status: 'confirmed' })

    upsertPlaces(db, [{
      placeId: 'p1', name: 'X UPDATED', nameNorm: 'X UPDATED', address: null,
      city: null, provinceCode: '31', lat: 0, lng: 0, phone: null,
      website: null, rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }])

    const matches = listMatches(db)
    expect(matches).toHaveLength(1)
    expect(matches[0].status).toBe('confirmed')
    expect(matches[0].customerId).toBe(cid)
  })
})

describe('scrape runs', () => {
  it('refuses a second concurrent run', () => {
    startRun(db)
    expect(() => startRun(db)).toThrow(ScrapeInProgressError)
  })

  it('allows a new run once the previous finished', () => {
    const id = startRun(db)
    finishRun(db, id, { status: 'ok', requestsUsed: 10, placesFound: 5 })
    expect(() => startRun(db)).not.toThrow()
  })

  it('reports the latest run', () => {
    const id = startRun(db)
    finishRun(db, id, { status: 'ok', requestsUsed: 3, placesFound: 1 })
    expect(latestRun(db)!.requestsUsed).toBe(3)
  })
})

describe('province staleness', () => {
  it('treats a never-scraped province as stale', () => {
    expect(staleProvinces(db, 7)).toContain('31')
  })

  it('excludes a freshly scraped province', () => {
    markProvinceScraped(db, '31', new Date().toISOString())
    expect(staleProvinces(db, 7)).not.toContain('31')
  })

  it('includes a province scraped longer ago than the window', () => {
    const old = new Date(Date.now() - 30 * 864e5).toISOString()
    markProvinceScraped(db, '31', old)
    expect(staleProvinces(db, 7)).toContain('31')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -- repository`
Expected: FAIL — `Cannot find module './repository'`

- [ ] **Step 3: Write the schema**

Create `lib/zonasi/db/schema.sql`:

```sql
CREATE TABLE IF NOT EXISTS customers (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  title         TEXT,
  name          TEXT NOT NULL,
  name_norm     TEXT NOT NULL,
  addr1         TEXT, addr2 TEXT, addr3 TEXT,
  city          TEXT NOT NULL,
  province_code TEXT NOT NULL,
  postal        TEXT,
  phone         TEXT,
  lat           REAL,
  lng           REAL,
  geocode_status TEXT NOT NULL DEFAULT 'failed'
);
CREATE INDEX IF NOT EXISTS idx_customers_province ON customers(province_code);

CREATE TABLE IF NOT EXISTS places (
  id            INTEGER PRIMARY KEY,
  place_id      TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  name_norm     TEXT NOT NULL,
  address       TEXT,
  city          TEXT,
  province_code TEXT NOT NULL,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  phone         TEXT,
  website       TEXT,
  rating        REAL,
  rating_count  INTEGER,
  raw_types     TEXT NOT NULL DEFAULT '[]',
  kind          TEXT NOT NULL DEFAULT 'unknown',
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_places_province ON places(province_code);

-- Deliberately a separate table. The scraper only ever writes `places`, so a
-- human decision recorded here survives every future re-scrape.
CREATE TABLE IF NOT EXISTS matches (
  place_id    TEXT PRIMARY KEY REFERENCES places(place_id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id),
  score       REAL NOT NULL,
  status      TEXT NOT NULL,
  decided_at  TEXT
);

CREATE TABLE IF NOT EXISTS scrape_runs (
  id            INTEGER PRIMARY KEY,
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  requests_used INTEGER NOT NULL DEFAULT 0,
  places_found  INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL,
  error         TEXT
);

CREATE TABLE IF NOT EXISTS province_state (
  province_code   TEXT PRIMARY KEY,
  last_scraped_at TEXT
);
```

- [ ] **Step 4: Write the repository**

Create `lib/zonasi/db/repository.ts`:

```ts
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { allProvinces } from '@/lib/zonasi/provinces'
import type { GeocodeStatus, MatchStatus, PlaceKind, ProvinceCode } from '@/lib/zonasi/types'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'

export class ScrapeInProgressError extends Error {
  constructor() {
    super('a scrape run is already in progress')
    this.name = 'ScrapeInProgressError'
  }
}

export interface CustomerRow extends RawCustomer {
  id: number
  lat: number | null
  lng: number | null
  geocodeStatus: GeocodeStatus
}

export interface PlaceInput {
  placeId: string
  name: string
  nameNorm: string
  address: string | null
  city: string | null
  provinceCode: ProvinceCode
  lat: number
  lng: number
  phone: string | null
  website: string | null
  rating: number | null
  ratingCount: number | null
  rawTypes: string[]
  kind: PlaceKind
}

export interface PlaceRow extends PlaceInput {
  id: number
  firstSeenAt: string
  lastSeenAt: string
}

export interface MatchInput {
  placeId: string
  customerId: number | null
  score: number
  status: MatchStatus
}

export interface MatchRow extends MatchInput {
  decidedAt: string | null
}

export interface RunRow {
  id: number
  startedAt: string
  finishedAt: string | null
  requestsUsed: number
  placesFound: number
  status: 'running' | 'ok' | 'partial' | 'failed'
  error: string | null
}

export const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data/zonasi.db')

export function openDb(dbPath: string = DEFAULT_DB_PATH): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON')
  return db
}

export function migrate(db: DatabaseSync): void {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'lib/zonasi/db/schema.sql'),
    'utf-8',
  )
  db.exec(sql)
}

export function upsertCustomers(db: DatabaseSync, rows: RawCustomer[]): number {
  const stmt = db.prepare(`
    INSERT INTO customers
      (code, title, name, name_norm, addr1, addr2, addr3, city, province_code, postal, phone)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET
      title=excluded.title, name=excluded.name, name_norm=excluded.name_norm,
      addr1=excluded.addr1, addr2=excluded.addr2, addr3=excluded.addr3,
      city=excluded.city, province_code=excluded.province_code,
      postal=excluded.postal, phone=excluded.phone
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.code, r.title, r.name, r.nameNorm, r.addr1, r.addr2, r.addr3,
             r.city, r.provinceCode, r.postal, r.phone)
    n++
  }
  return n
}

export function listCustomers(db: DatabaseSync): CustomerRow[] {
  const rows = db.prepare('SELECT * FROM customers ORDER BY id').all() as Record<string, unknown>[]
  return rows.map((r) => ({
    id: Number(r.id),
    code: String(r.code),
    title: (r.title as string) ?? null,
    name: String(r.name),
    nameNorm: String(r.name_norm),
    addr1: (r.addr1 as string) ?? null,
    addr2: (r.addr2 as string) ?? null,
    addr3: (r.addr3 as string) ?? null,
    city: String(r.city),
    provinceCode: String(r.province_code),
    postal: (r.postal as string) ?? null,
    phone: (r.phone as string) ?? null,
    lat: r.lat === null ? null : Number(r.lat),
    lng: r.lng === null ? null : Number(r.lng),
    geocodeStatus: String(r.geocode_status) as GeocodeStatus,
  }))
}

export function setCustomerGeocode(
  db: DatabaseSync,
  code: string,
  v: { lat: number | null; lng: number | null; status: GeocodeStatus },
): void {
  db.prepare('UPDATE customers SET lat=?, lng=?, geocode_status=? WHERE code=?')
    .run(v.lat, v.lng, v.status, code)
}

export function upsertPlaces(db: DatabaseSync, rows: PlaceInput[]): number {
  const now = new Date().toISOString()
  const stmt = db.prepare(`
    INSERT INTO places
      (place_id, name, name_norm, address, city, province_code, lat, lng,
       phone, website, rating, rating_count, raw_types, kind,
       first_seen_at, last_seen_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(place_id) DO UPDATE SET
      name=excluded.name, name_norm=excluded.name_norm, address=excluded.address,
      city=excluded.city, province_code=excluded.province_code,
      lat=excluded.lat, lng=excluded.lng, phone=excluded.phone,
      website=excluded.website, rating=excluded.rating,
      rating_count=excluded.rating_count, raw_types=excluded.raw_types,
      kind=excluded.kind, last_seen_at=excluded.last_seen_at
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.placeId, r.name, r.nameNorm, r.address, r.city, r.provinceCode,
             r.lat, r.lng, r.phone, r.website, r.rating, r.ratingCount,
             JSON.stringify(r.rawTypes), r.kind, now, now)
    n++
  }
  return n
}

export function listPlaces(db: DatabaseSync): PlaceRow[] {
  const rows = db.prepare('SELECT * FROM places ORDER BY id').all() as Record<string, unknown>[]
  return rows.map((r) => ({
    id: Number(r.id),
    placeId: String(r.place_id),
    name: String(r.name),
    nameNorm: String(r.name_norm),
    address: (r.address as string) ?? null,
    city: (r.city as string) ?? null,
    provinceCode: String(r.province_code),
    lat: Number(r.lat),
    lng: Number(r.lng),
    phone: (r.phone as string) ?? null,
    website: (r.website as string) ?? null,
    rating: r.rating === null ? null : Number(r.rating),
    ratingCount: r.rating_count === null ? null : Number(r.rating_count),
    rawTypes: JSON.parse(String(r.raw_types)) as string[],
    kind: String(r.kind) as PlaceKind,
    firstSeenAt: String(r.first_seen_at),
    lastSeenAt: String(r.last_seen_at),
  }))
}

export function putMatch(db: DatabaseSync, m: MatchInput): void {
  const decided = m.status === 'confirmed' || m.status === 'rejected'
    ? new Date().toISOString()
    : null
  db.prepare(`
    INSERT INTO matches (place_id, customer_id, score, status, decided_at)
    VALUES (?,?,?,?,?)
    ON CONFLICT(place_id) DO UPDATE SET
      customer_id=excluded.customer_id, score=excluded.score,
      status=excluded.status, decided_at=excluded.decided_at
  `).run(m.placeId, m.customerId, m.score, m.status, decided)
}

export function listMatches(db: DatabaseSync): MatchRow[] {
  const rows = db.prepare('SELECT * FROM matches').all() as Record<string, unknown>[]
  return rows.map((r) => ({
    placeId: String(r.place_id),
    customerId: r.customer_id === null ? null : Number(r.customer_id),
    score: Number(r.score),
    status: String(r.status) as MatchStatus,
    decidedAt: (r.decided_at as string) ?? null,
  }))
}

export function startRun(db: DatabaseSync): number {
  const running = db.prepare(
    "SELECT id FROM scrape_runs WHERE status='running' LIMIT 1",
  ).get()
  if (running) throw new ScrapeInProgressError()

  const info = db.prepare(
    "INSERT INTO scrape_runs (started_at, status) VALUES (?, 'running')",
  ).run(new Date().toISOString())
  return Number(info.lastInsertRowid)
}

export function finishRun(
  db: DatabaseSync,
  id: number,
  v: { status: RunRow['status']; requestsUsed: number; placesFound: number; error?: string },
): void {
  db.prepare(`
    UPDATE scrape_runs
       SET finished_at=?, status=?, requests_used=?, places_found=?, error=?
     WHERE id=?
  `).run(new Date().toISOString(), v.status, v.requestsUsed, v.placesFound,
         v.error ?? null, id)
}

export function latestRun(db: DatabaseSync): RunRow | null {
  const r = db.prepare('SELECT * FROM scrape_runs ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined
  if (!r) return null
  return {
    id: Number(r.id),
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string) ?? null,
    requestsUsed: Number(r.requests_used),
    placesFound: Number(r.places_found),
    status: String(r.status) as RunRow['status'],
    error: (r.error as string) ?? null,
  }
}

export function markProvinceScraped(db: DatabaseSync, code: ProvinceCode, at: string): void {
  db.prepare(`
    INSERT INTO province_state (province_code, last_scraped_at) VALUES (?,?)
    ON CONFLICT(province_code) DO UPDATE SET last_scraped_at=excluded.last_scraped_at
  `).run(code, at)
}

/** Provinces never scraped, or last scraped longer ago than the window. */
export function staleProvinces(db: DatabaseSync, staleAfterDays: number): ProvinceCode[] {
  const cutoff = new Date(Date.now() - staleAfterDays * 864e5).toISOString()
  const fresh = new Set(
    (db.prepare('SELECT province_code FROM province_state WHERE last_scraped_at > ?')
      .all(cutoff) as Record<string, unknown>[]).map((r) => String(r.province_code)),
  )
  return allProvinces().map((p) => p.code).filter((c) => !fresh.has(c))
}
```

- [ ] **Step 5: Ignore the database file**

Append to `.gitignore`:

```
# local data store
/data
```

- [ ] **Step 6: Run the tests**

Run: `npm test -- repository`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/db/ .gitignore
git commit -m "feat(zonasi): sqlite repository on node:sqlite"
```

---

### Task 4: Name matching

Pure functions, no I/O. The logic most likely to be wrong, so it gets the most tests.

**Files:**
- Create: `lib/zonasi/match/link.ts`
- Test: `lib/zonasi/match/link.test.ts`

**Interfaces:**
- Consumes: `MatchStatus` from `lib/zonasi/types`, `normalizeCompanyName` from `lib/zonasi/ingest/customers`
- Produces:
  - `tokenSetScore(a: string, b: string): number` — 0..1
  - `AUTO_THRESHOLD: number`, `REVIEW_THRESHOLD: number`
  - `interface Candidate { id: number; nameNorm: string; provinceCode: string }`
  - `findMatch(place: { nameNorm: string; provinceCode: string }, customers: Candidate[]): { customerId: number; score: number; status: MatchStatus } | null`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/match/link.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { tokenSetScore, findMatch, AUTO_THRESHOLD, REVIEW_THRESHOLD } from './link'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'

const n = normalizeCompanyName

describe('tokenSetScore', () => {
  it('scores identical strings 1', () => {
    expect(tokenSetScore('KACA INDAH', 'KACA INDAH')).toBe(1)
  })

  it('ignores token order', () => {
    expect(tokenSetScore('KACA INDAH', 'INDAH KACA')).toBe(1)
  })

  it('scores disjoint strings 0', () => {
    expect(tokenSetScore('KACA INDAH', 'BAJA RINGAN')).toBe(0)
  })

  it('scores partial overlap between 0 and 1', () => {
    const s = tokenSetScore('KACA INDAH JAYA', 'KACA INDAH')
    expect(s).toBeGreaterThan(0)
    expect(s).toBeLessThan(1)
  })

  it('is symmetric', () => {
    expect(tokenSetScore('A B C', 'B C')).toBe(tokenSetScore('B C', 'A B C'))
  })

  it('handles empty input without dividing by zero', () => {
    expect(tokenSetScore('', '')).toBe(0)
    expect(tokenSetScore('KACA', '')).toBe(0)
  })
})

describe('findMatch', () => {
  const jakarta = { id: 1, nameNorm: n('PT ALAMKACA PRABAWA INDONESIA'), provinceCode: '31' }
  const bandung = { id: 2, nameNorm: n('CV KACA MAKMUR'), provinceCode: '32' }
  const surabaya = { id: 3, nameNorm: n('CV KACA MAKMUR'), provinceCode: '35' }

  it('auto-matches the real-world legal-form variation', () => {
    const r = findMatch(
      { nameNorm: n('Alamkaca Prabawa Indonesia, PT'), provinceCode: '31' },
      [jakarta, bandung],
    )
    expect(r).not.toBeNull()
    expect(r!.customerId).toBe(1)
    expect(r!.status).toBe('auto')
    expect(r!.score).toBeGreaterThanOrEqual(AUTO_THRESHOLD)
  })

  it('refuses to link across provinces even on an identical name', () => {
    // The single most important negative case: two unrelated CV KACA MAKMUR.
    const r = findMatch(
      { nameNorm: n('CV KACA MAKMUR'), provinceCode: '35' },
      [bandung],
    )
    expect(r).toBeNull()
  })

  it('picks the same-province candidate when names tie', () => {
    const r = findMatch(
      { nameNorm: n('CV KACA MAKMUR'), provinceCode: '35' },
      [bandung, surabaya],
    )
    expect(r!.customerId).toBe(3)
  })

  it('sends a middling score to review rather than auto', () => {
    const r = findMatch(
      { nameNorm: n('ALAMKACA PRABAWA'), provinceCode: '31' },
      [jakarta],
    )
    expect(r).not.toBeNull()
    expect(r!.status).toBe('review')
    expect(r!.score).toBeGreaterThanOrEqual(REVIEW_THRESHOLD)
    expect(r!.score).toBeLessThan(AUTO_THRESHOLD)
  })

  it('returns null below the review threshold', () => {
    const r = findMatch(
      { nameNorm: n('TOKO BESI SEJAHTERA'), provinceCode: '31' },
      [jakarta],
    )
    expect(r).toBeNull()
  })

  it('returns null for an empty candidate list', () => {
    expect(findMatch({ nameNorm: 'ANY', provinceCode: '31' }, [])).toBeNull()
  })

  it('returns the best of several same-province candidates', () => {
    const near = { id: 4, nameNorm: n('ALAMKACA PRABAWA INDO'), provinceCode: '31' }
    const r = findMatch(
      { nameNorm: n('PT ALAMKACA PRABAWA INDONESIA'), provinceCode: '31' },
      [near, jakarta],
    )
    expect(r!.customerId).toBe(1)
  })

  it('keeps thresholds ordered', () => {
    expect(REVIEW_THRESHOLD).toBeLessThan(AUTO_THRESHOLD)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -- link`
Expected: FAIL — `Cannot find module './link'`

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/match/link.ts`:

```ts
import type { MatchStatus } from '@/lib/zonasi/types'

/**
 * Calibrated against real pairs from Data Customer Lokal MGF.xlsx.
 * Above AUTO: link without asking. Between the two: send to the review queue.
 * Below REVIEW: no row at all.
 */
export const AUTO_THRESHOLD = 0.85
export const REVIEW_THRESHOLD = 0.55

export interface Candidate {
  id: number
  nameNorm: string
  provinceCode: string
}

/** Jaccard similarity over token sets. Order-independent and symmetric. */
export function tokenSetScore(a: string, b: string): number {
  const ta = new Set(a.split(/\s+/).filter(Boolean))
  const tb = new Set(b.split(/\s+/).filter(Boolean))
  if (ta.size === 0 || tb.size === 0) return 0

  let shared = 0
  for (const t of ta) if (tb.has(t)) shared++

  const union = ta.size + tb.size - shared
  return union === 0 ? 0 : shared / union
}

function classify(score: number): MatchStatus | null {
  if (score >= AUTO_THRESHOLD) return 'auto'
  if (score >= REVIEW_THRESHOLD) return 'review'
  return null
}

/**
 * Link a scraped place to a customer.
 *
 * The province gate is not an optimisation — it is the correctness rule. Two
 * different companies sharing a common name (CV KACA MAKMUR appears in several
 * provinces) must never collapse into one customer.
 */
export function findMatch(
  place: { nameNorm: string; provinceCode: string },
  customers: Candidate[],
): { customerId: number; score: number; status: MatchStatus } | null {
  let best: { customerId: number; score: number } | null = null

  for (const c of customers) {
    if (c.provinceCode !== place.provinceCode) continue
    const score = tokenSetScore(place.nameNorm, c.nameNorm)
    if (!best || score > best.score) best = { customerId: c.id, score }
  }

  if (!best) return null
  const status = classify(best.score)
  if (!status) return null

  return { ...best, status }
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -- link`
Expected: PASS

If the "middling score" test fails, print the actual score for `ALAMKACA PRABAWA` against `ALAMKACA PRABAWA INDONESIA` (Jaccard gives 2/3 ≈ 0.67) and confirm it sits between the thresholds. Adjust the thresholds, not the test's intent.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/match/
git commit -m "feat(zonasi): fuzzy customer matching with province gate"
```

---

### Task 5: Google Places client and query plan

**Files:**
- Create: `lib/zonasi/scrape/queryPlan.ts`
- Create: `lib/zonasi/scrape/placesClient.ts`
- Test: `lib/zonasi/scrape/queryPlan.test.ts`
- Test: `lib/zonasi/scrape/placesClient.test.ts`
- Create: `.env.example`

**Interfaces:**
- Consumes: `allProvinces`, `resolveProvince`, `normalizeCompanyName`
- Produces:
  - `SEARCH_TERMS: readonly string[]`
  - `interface PlannedQuery { provinceCode: string; provinceName: string; term: string }`
  - `buildQueryPlan(provinceCodes: string[]): PlannedQuery[]`
  - `estimateCost(plan: PlannedQuery[], pagesPerQuery?: number): { requests: number; usd: number }`
  - `inferKind(name: string, term: string, types: string[]): PlaceKind`
  - `searchText(query: string, opts): Promise<{ places: PlaceInput[]; requests: number }>`

- [ ] **Step 1: Write the failing test for the query plan**

Create `lib/zonasi/scrape/queryPlan.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { SEARCH_TERMS, buildQueryPlan, estimateCost, inferKind } from './queryPlan'
import { allProvinces } from '@/lib/zonasi/provinces'

describe('SEARCH_TERMS', () => {
  it('covers both distributor and processor language', () => {
    expect(SEARCH_TERMS).toContain('distributor kaca')
    expect(SEARCH_TERMS).toContain('kaca tempered')
    expect(SEARCH_TERMS.length).toBeGreaterThanOrEqual(5)
  })
})

describe('buildQueryPlan', () => {
  it('produces one query per province per term', () => {
    const codes = allProvinces().map((p) => p.code)
    expect(buildQueryPlan(codes)).toHaveLength(codes.length * SEARCH_TERMS.length)
  })

  it('is empty for no provinces', () => {
    expect(buildQueryPlan([])).toEqual([])
  })

  it('includes the province name in the query context', () => {
    const plan = buildQueryPlan(['31'])
    expect(plan[0].provinceName).toBe('DKI Jakarta')
  })

  it('throws on an unknown province code', () => {
    expect(() => buildQueryPlan(['99'])).toThrow(/99/)
  })
})

describe('estimateCost', () => {
  it('multiplies queries by pages', () => {
    const plan = buildQueryPlan(['31'])
    const { requests } = estimateCost(plan, 3)
    expect(requests).toBe(plan.length * 3)
  })

  it('reports a non-negative cost that scales with requests', () => {
    const small = estimateCost(buildQueryPlan(['31']), 1)
    const big = estimateCost(buildQueryPlan(['31', '32']), 3)
    expect(small.usd).toBeGreaterThanOrEqual(0)
    expect(big.usd).toBeGreaterThan(small.usd)
  })

  it('costs nothing for an empty plan', () => {
    expect(estimateCost([], 3)).toEqual({ requests: 0, usd: 0 })
  })
})

describe('inferKind', () => {
  it('reads processor from manufacturing keywords', () => {
    expect(inferKind('PT KACA TEMPERED NUSANTARA', 'kaca tempered', [])).toBe('processor')
    expect(inferKind('PABRIK KACA JAYA', 'pabrik kaca', [])).toBe('processor')
  })

  it('reads distributor from trade keywords', () => {
    expect(inferKind('TOKO KACA SEJAHTERA', 'distributor kaca', [])).toBe('distributor')
  })

  it('falls back to unknown', () => {
    expect(inferKind('SEJAHTERA ABADI', 'kaca patri', [])).toBe('unknown')
  })

  it('lets the name outweigh the search term', () => {
    // Found by a distributor query, but plainly a factory.
    expect(inferKind('PABRIK KACA UTAMA', 'distributor kaca', [])).toBe('processor')
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- queryPlan`
Expected: FAIL — module not found

- [ ] **Step 3: Write the query plan**

Create `lib/zonasi/scrape/queryPlan.ts`:

```ts
import { allProvinces, provinceName } from '@/lib/zonasi/provinces'
import type { PlaceKind, ProvinceCode } from '@/lib/zonasi/types'

export const SEARCH_TERMS = [
  'distributor kaca',
  'kaca tempered',
  'pabrik kaca',
  'glass processor',
  'kaca patri',
  'safety glass',
] as const

/**
 * Places API (New) Text Search billing, USD per 1000 requests.
 * Override with PLACES_USD_PER_1000 — verify against current Google pricing
 * before trusting a cost estimate.
 */
const USD_PER_1000 = Number(process.env.PLACES_USD_PER_1000 ?? 32)

export interface PlannedQuery {
  provinceCode: ProvinceCode
  provinceName: string
  term: string
}

export function buildQueryPlan(provinceCodes: ProvinceCode[]): PlannedQuery[] {
  const plan: PlannedQuery[] = []
  for (const code of provinceCodes) {
    const name = provinceName(code)
    if (!name) throw new Error(`unknown province code: ${code}`)
    for (const term of SEARCH_TERMS) {
      plan.push({ provinceCode: code, provinceName: name, term })
    }
  }
  return plan
}

export function estimateCost(
  plan: PlannedQuery[],
  pagesPerQuery = 3,
): { requests: number; usd: number } {
  const requests = plan.length * pagesPerQuery
  return { requests, usd: (requests / 1000) * USD_PER_1000 }
}

const PROCESSOR_HINTS = ['TEMPERED', 'PABRIK', 'INDUSTRI', 'SAFETY', 'LAMINATED', 'PROCESSOR', 'MANUFACTUR']
const DISTRIBUTOR_HINTS = ['DISTRIBUTOR', 'TOKO', 'SUPPLIER', 'AGEN', 'JUAL', 'TRADING']

/**
 * Heuristic, never presented to the user as fact. The name wins over the
 * search term: a factory found by a distributor query is still a factory.
 */
export function inferKind(name: string, term: string, types: string[]): PlaceKind {
  const hay = `${name} ${types.join(' ')}`.toUpperCase()

  if (PROCESSOR_HINTS.some((h) => hay.includes(h))) return 'processor'
  if (DISTRIBUTOR_HINTS.some((h) => hay.includes(h))) return 'distributor'

  const t = term.toUpperCase()
  if (PROCESSOR_HINTS.some((h) => t.includes(h))) return 'processor'
  if (DISTRIBUTOR_HINTS.some((h) => t.includes(h))) return 'distributor'

  return 'unknown'
}

export function allProvinceCodes(): ProvinceCode[] {
  return allProvinces().map((p) => p.code)
}
```

- [ ] **Step 4: Run the query plan tests**

Run: `npm test -- queryPlan`
Expected: PASS

- [ ] **Step 5: Write the failing test for the Places client**

Create `lib/zonasi/scrape/placesClient.test.ts`. No live network — `fetch` is stubbed.

```ts
import { describe, it, expect, vi, afterEach } from 'vitest'
import { searchText, MissingApiKeyError } from './placesClient'

const RESPONSE = {
  places: [
    {
      id: 'PLACE_1',
      displayName: { text: 'PT Alamkaca Prabawa Indonesia' },
      formattedAddress: 'Jl. Industri No. 1, Tangerang, Banten',
      location: { latitude: -6.17, longitude: 106.63 },
      nationalPhoneNumber: '021-5585670',
      websiteUri: 'https://example.com',
      rating: 4.3,
      userRatingCount: 52,
      types: ['glass_shop', 'store'],
    },
  ],
}

afterEach(() => vi.unstubAllGlobals())

describe('searchText', () => {
  it('maps a Places response to PlaceInput', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify(RESPONSE), { status: 200 })))

    const { places, requests } = await searchText('distributor kaca di Banten', {
      apiKey: 'k', provinceCode: '36', term: 'distributor kaca', maxPages: 1,
    })

    expect(requests).toBe(1)
    expect(places).toHaveLength(1)
    const p = places[0]
    expect(p.placeId).toBe('PLACE_1')
    expect(p.name).toBe('PT Alamkaca Prabawa Indonesia')
    expect(p.nameNorm).toBe('ALAMKACA PRABAWA INDONESIA')
    expect(p.lat).toBeCloseTo(-6.17)
    expect(p.provinceCode).toBe('36')
    expect(p.rawTypes).toEqual(['glass_shop', 'store'])
  })

  it('throws MissingApiKeyError without a key', async () => {
    await expect(
      searchText('q', { apiKey: '', provinceCode: '31', term: 't', maxPages: 1 }),
    ).rejects.toThrow(MissingApiKeyError)
  })

  it('retries on 429 then succeeds', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(RESPONSE), { status: 200 }))
    vi.stubGlobal('fetch', f)

    const { places, requests } = await searchText('q', {
      apiKey: 'k', provinceCode: '31', term: 't', maxPages: 1, retryDelayMs: 0,
    })
    expect(f).toHaveBeenCalledTimes(2)
    expect(requests).toBe(2)
    expect(places).toHaveLength(1)
  })

  it('gives up after 3 retries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 429 })))
    await expect(
      searchText('q', { apiKey: 'k', provinceCode: '31', term: 't', maxPages: 1, retryDelayMs: 0 }),
    ).rejects.toThrow(/429/)
  })

  it('returns an empty list when the province has no results', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({}), { status: 200 })))
    const { places } = await searchText('q', {
      apiKey: 'k', provinceCode: '31', term: 't', maxPages: 1,
    })
    expect(places).toEqual([])
  })

  it('follows nextPageToken up to maxPages', async () => {
    const withToken = { ...RESPONSE, nextPageToken: 'TOKEN' }
    const f = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(withToken), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(RESPONSE), { status: 200 }))
    vi.stubGlobal('fetch', f)

    const { requests } = await searchText('q', {
      apiKey: 'k', provinceCode: '31', term: 't', maxPages: 2, retryDelayMs: 0,
    })
    expect(requests).toBe(2)
  })
})
```

- [ ] **Step 6: Run to verify it fails**

Run: `npm test -- placesClient`
Expected: FAIL — module not found

- [ ] **Step 7: Write the Places client**

Create `lib/zonasi/scrape/placesClient.ts`:

```ts
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import { inferKind } from './queryPlan'
import type { PlaceInput } from '@/lib/zonasi/db/repository'
import type { ProvinceCode } from '@/lib/zonasi/types'

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText'

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.nationalPhoneNumber',
  'places.websiteUri',
  'places.rating',
  'places.userRatingCount',
  'places.types',
  'nextPageToken',
].join(',')

export class MissingApiKeyError extends Error {
  constructor() {
    super('GOOGLE_MAPS_API_KEY is not set')
    this.name = 'MissingApiKeyError'
  }
}

interface RawPlace {
  id: string
  displayName?: { text?: string }
  formattedAddress?: string
  location?: { latitude?: number; longitude?: number }
  nationalPhoneNumber?: string
  websiteUri?: string
  rating?: number
  userRatingCount?: number
  types?: string[]
}

export interface SearchOpts {
  apiKey: string
  provinceCode: ProvinceCode
  term: string
  maxPages?: number
  retryDelayMs?: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function searchText(
  query: string,
  opts: SearchOpts,
): Promise<{ places: PlaceInput[]; requests: number }> {
  if (!opts.apiKey) throw new MissingApiKeyError()

  const maxPages = opts.maxPages ?? 3
  const baseDelay = opts.retryDelayMs ?? 1000

  const out: PlaceInput[] = []
  let requests = 0
  let pageToken: string | undefined

  for (let page = 0; page < maxPages; page++) {
    let res: Response | null = null

    for (let attempt = 0; attempt <= 3; attempt++) {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': opts.apiKey,
          'X-Goog-FieldMask': FIELD_MASK,
        },
        body: JSON.stringify({
          textQuery: query,
          languageCode: 'id',
          regionCode: 'ID',
          ...(pageToken ? { pageToken } : {}),
        }),
      })
      requests++

      if (res.status !== 429 && res.status < 500) break
      if (attempt === 3) {
        throw new Error(`Places API failed with ${res.status} after 4 attempts`)
      }
      await sleep(baseDelay * 2 ** attempt)
    }

    if (!res || !res.ok) {
      throw new Error(`Places API failed with ${res?.status ?? 'no response'}`)
    }

    const body = (await res.json()) as { places?: RawPlace[]; nextPageToken?: string }

    for (const raw of body.places ?? []) {
      const name = raw.displayName?.text
      const lat = raw.location?.latitude
      const lng = raw.location?.longitude
      // Without a name or coordinates there is nothing to put on a map.
      if (!name || lat === undefined || lng === undefined) continue

      const types = raw.types ?? []
      out.push({
        placeId: raw.id,
        name,
        nameNorm: normalizeCompanyName(name),
        address: raw.formattedAddress ?? null,
        city: null,
        provinceCode: opts.provinceCode,
        lat,
        lng,
        phone: raw.nationalPhoneNumber ?? null,
        website: raw.websiteUri ?? null,
        rating: raw.rating ?? null,
        ratingCount: raw.userRatingCount ?? null,
        rawTypes: types,
        kind: inferKind(name, opts.term, types),
      })
    }

    pageToken = body.nextPageToken
    if (!pageToken) break
  }

  return { places: out, requests }
}
```

- [ ] **Step 8: Add the env example**

Create `.env.example`:

```
# Google Cloud key with Places API (New) and Geocoding API enabled.
GOOGLE_MAPS_API_KEY=

# Shared secret for POST /api/scrape. Any external scheduler sends this as
# `Authorization: Bearer <value>`.
CRON_SECRET=

# Optional. USD per 1000 Places Text Search requests, for the dry-run estimate.
# Check current Google pricing before relying on this.
PLACES_USD_PER_1000=32
```

- [ ] **Step 9: Run all tests**

Run: `npm test`
Expected: PASS across provinces, customers, repository, link, queryPlan, placesClient.

- [ ] **Step 10: Commit**

```bash
git add lib/zonasi/scrape/ .env.example
git commit -m "feat(zonasi): places client and cost-estimating query plan"
```

---

### Task 6: Geocoding

**Files:**
- Create: `lib/zonasi/ingest/geocode.ts`
- Test: `lib/zonasi/ingest/geocode.test.ts`

**Interfaces:**
- Consumes: `RawCustomer`, `GeocodeStatus`
- Produces:
  - `buildAddressQuery(c: RawCustomer): string`
  - `geocodeOne(query: string, apiKey: string): Promise<{ lat, lng, status } | null>`
  - `geocodeCustomers(db, apiKey, opts?): Promise<{ exact, approximate, cityCentroid, failed }>`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/ingest/geocode.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest'
import { buildAddressQuery, geocodeOne } from './geocode'
import type { RawCustomer } from './customers'

const base: RawCustomer = {
  code: '1100242', title: 'PT', name: 'ALAMKACA PRABAWA INDONESIA',
  nameNorm: 'ALAMKACA PRABAWA INDONESIA',
  addr1: 'KAWASAN INDUSTRI NAMBO JAYA RT001 RW005',
  addr2: 'NAMBO JAYA KARAWACI', addr3: null,
  city: 'TANGERANG', provinceCode: '36', postal: '15112', phone: null,
}

afterEach(() => vi.unstubAllGlobals())

describe('buildAddressQuery', () => {
  it('joins the populated address parts with the city and country', () => {
    const q = buildAddressQuery(base)
    expect(q).toContain('KAWASAN INDUSTRI NAMBO JAYA')
    expect(q).toContain('TANGERANG')
    expect(q).toContain('Indonesia')
  })

  it('omits null parts without leaving empty separators', () => {
    const q = buildAddressQuery({ ...base, addr1: null, addr2: null, addr3: null })
    expect(q).not.toMatch(/,\s*,/)
    expect(q).toContain('TANGERANG')
  })

  it('still produces a usable query when only the city is known', () => {
    const q = buildAddressQuery({
      ...base, addr1: null, addr2: null, addr3: null, postal: null,
    })
    expect(q.trim().length).toBeGreaterThan(0)
  })
})

describe('geocodeOne', () => {
  const ok = (locationType: string) => JSON.stringify({
    status: 'OK',
    results: [{ geometry: { location: { lat: -6.17, lng: 106.63 }, location_type: locationType } }],
  })

  it('maps ROOFTOP to exact', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ok('ROOFTOP'), { status: 200 })))
    const r = await geocodeOne('q', 'k')
    expect(r).toEqual({ lat: -6.17, lng: 106.63, status: 'exact' })
  })

  it('maps APPROXIMATE to approximate', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(ok('APPROXIMATE'), { status: 200 })))
    expect((await geocodeOne('q', 'k'))!.status).toBe('approximate')
  })

  it('returns null on ZERO_RESULTS', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ status: 'ZERO_RESULTS', results: [] }), { status: 200 })))
    expect(await geocodeOne('q', 'k')).toBeNull()
  })

  it('returns null rather than throwing on a transport error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))
    expect(await geocodeOne('q', 'k')).toBeNull()
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- geocode`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/ingest/geocode.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, setCustomerGeocode } from '@/lib/zonasi/db/repository'
import type { GeocodeStatus } from '@/lib/zonasi/types'
import type { RawCustomer } from './customers'

const ENDPOINT = 'https://maps.googleapis.com/maps/api/geocode/json'

export function buildAddressQuery(c: RawCustomer): string {
  return [c.addr1, c.addr2, c.addr3, c.city, c.postal, 'Indonesia']
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(', ')
}

function mapLocationType(t: string): GeocodeStatus {
  switch (t) {
    case 'ROOFTOP':
      return 'exact'
    case 'RANGE_INTERPOLATED':
    case 'GEOMETRIC_CENTER':
      return 'approximate'
    default:
      return 'approximate'
  }
}

export async function geocodeOne(
  query: string,
  apiKey: string,
): Promise<{ lat: number; lng: number; status: GeocodeStatus } | null> {
  try {
    const url = `${ENDPOINT}?address=${encodeURIComponent(query)}&region=id&key=${apiKey}`
    const res = await fetch(url)
    if (!res.ok) return null

    const body = (await res.json()) as {
      status: string
      results: { geometry: { location: { lat: number; lng: number }; location_type: string } }[]
    }
    if (body.status !== 'OK' || !body.results.length) return null

    const g = body.results[0].geometry
    return {
      lat: g.location.lat,
      lng: g.location.lng,
      status: mapLocationType(g.location_type),
    }
  } catch {
    // A geocode failure must never abort ingest — the customer is recorded
    // as unplaced and surfaced in the UI instead.
    return null
  }
}

export async function geocodeCustomers(
  db: DatabaseSync,
  apiKey: string,
  opts: { onlyMissing?: boolean; delayMs?: number } = {},
): Promise<{ exact: number; approximate: number; cityCentroid: number; failed: number }> {
  const onlyMissing = opts.onlyMissing ?? true
  const delay = opts.delayMs ?? 60

  const tally = { exact: 0, approximate: 0, cityCentroid: 0, failed: 0 }

  for (const c of listCustomers(db)) {
    if (onlyMissing && c.lat !== null && c.geocodeStatus !== 'failed') continue

    let result = await geocodeOne(buildAddressQuery(c), apiKey)
    let status: GeocodeStatus = result?.status ?? 'failed'

    // Fall back to the city alone. A city centroid is honest imprecision;
    // dropping the customer from the map is not.
    if (!result) {
      result = await geocodeOne(`${c.city}, Indonesia`, apiKey)
      if (result) status = 'city_centroid'
    }

    if (result) {
      setCustomerGeocode(db, c.code, { lat: result.lat, lng: result.lng, status })
    } else {
      setCustomerGeocode(db, c.code, { lat: null, lng: null, status: 'failed' })
    }

    if (status === 'exact') tally.exact++
    else if (status === 'approximate') tally.approximate++
    else if (status === 'city_centroid') tally.cityCentroid++
    else tally.failed++

    if (delay) await new Promise((r) => setTimeout(r, delay))
  }

  return tally
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -- geocode`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/ingest/geocode.ts lib/zonasi/ingest/geocode.test.ts
git commit -m "feat(zonasi): geocode customers with city-centroid fallback"
```

---

### Task 7: Scrape orchestrator

Ties the plan, the client, the repository and the matcher into one guarded run.

**Files:**
- Create: `lib/zonasi/scrape/runScrape.ts`
- Test: `lib/zonasi/scrape/runScrape.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 3–6
- Produces:
  - `interface ScrapeOptions { dryRun?: boolean; maxRequests?: number; staleAfterDays?: number; pagesPerQuery?: number; provinceCodes?: string[]; apiKey?: string }`
  - `interface ScrapeResult { dryRun: boolean; provinces: number; queries: number; estimatedRequests: number; estimatedUsd: number; requestsUsed: number; placesFound: number; matched: number; review: number; status: 'ok'|'partial'|'failed'|'estimate' }`
  - `runScrape(db, opts): Promise<ScrapeResult>`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/scrape/runScrape.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb, migrate, upsertCustomers, listPlaces, listMatches, latestRun } from '@/lib/zonasi/db/repository'
import { runScrape } from './runScrape'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})
afterEach(() => vi.unstubAllGlobals())

function stubPlaces(names: string[]) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    places: names.map((n, i) => ({
      id: `P${i}_${n.replace(/\W/g, '')}`,
      displayName: { text: n },
      formattedAddress: 'Jl. Test',
      location: { latitude: -6.2, longitude: 106.8 },
      types: ['store'],
    })),
  }), { status: 200 })))
}

describe('dry run', () => {
  it('spends nothing and reports an estimate', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)

    const r = await runScrape(db, { dryRun: true, provinceCodes: ['31'], apiKey: 'k' })

    expect(f).not.toHaveBeenCalled()
    expect(r.status).toBe('estimate')
    expect(r.estimatedRequests).toBeGreaterThan(0)
    expect(r.requestsUsed).toBe(0)
    expect(listPlaces(db)).toHaveLength(0)
  })

  it('is the default when dryRun is not given', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const r = await runScrape(db, { provinceCodes: ['31'], apiKey: 'k' })
    expect(r.dryRun).toBe(true)
    expect(f).not.toHaveBeenCalled()
  })

  it('estimated requests equal the real plan size', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const dry = await runScrape(db, { dryRun: true, provinceCodes: ['31'], pagesPerQuery: 2, apiKey: 'k' })
    expect(dry.estimatedRequests).toBe(dry.queries * 2)
  })
})

describe('real run', () => {
  it('writes places and records the run', async () => {
    stubPlaces(['Toko Kaca Sejahtera'])
    const r = await runScrape(db, {
      dryRun: false, provinceCodes: ['31'], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(r.status).toBe('ok')
    expect(listPlaces(db).length).toBeGreaterThan(0)
    expect(latestRun(db)!.status).toBe('ok')
  })

  it('matches a scraped place to an existing customer', async () => {
    upsertCustomers(db, [{
      code: 'C1', title: 'PT', name: 'ALAMKACA PRABAWA INDONESIA',
      nameNorm: normalizeCompanyName('PT ALAMKACA PRABAWA INDONESIA'),
      addr1: null, addr2: null, addr3: null,
      city: 'JAKARTA', provinceCode: '31', postal: null, phone: null,
    }])
    stubPlaces(['PT Alamkaca Prabawa Indonesia'])

    const r = await runScrape(db, {
      dryRun: false, provinceCodes: ['31'], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(r.matched).toBeGreaterThan(0)
    expect(listMatches(db)[0].status).toBe('auto')
  })

  it('stops at maxRequests and reports partial', async () => {
    stubPlaces(['Kaca A'])
    const r = await runScrape(db, {
      dryRun: false, provinceCodes: ['31', '32'], pagesPerQuery: 1,
      maxRequests: 2, apiKey: 'k',
    })
    expect(r.requestsUsed).toBeLessThanOrEqual(2)
    expect(r.status).toBe('partial')
  })

  it('does not overwrite a confirmed match', async () => {
    upsertCustomers(db, [{
      code: 'C1', title: null, name: 'KACA JAYA', nameNorm: 'KACA JAYA',
      addr1: null, addr2: null, addr3: null,
      city: 'JAKARTA', provinceCode: '31', postal: null, phone: null,
    }])
    stubPlaces(['Kaca Jaya'])
    await runScrape(db, { dryRun: false, provinceCodes: ['31'], pagesPerQuery: 1, apiKey: 'k' })

    const { putMatch } = await import('@/lib/zonasi/db/repository')
    const pid = listPlaces(db)[0].placeId
    putMatch(db, { placeId: pid, customerId: null, score: 0, status: 'rejected' })

    await runScrape(db, { dryRun: false, provinceCodes: ['31'], pagesPerQuery: 1, apiKey: 'k' })
    expect(listMatches(db).find((m) => m.placeId === pid)!.status).toBe('rejected')
  })

  it('records a failed run when the API errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    const r = await runScrape(db, {
      dryRun: false, provinceCodes: ['31'], pagesPerQuery: 1, apiKey: 'k',
    })
    expect(['failed', 'partial']).toContain(r.status)
    expect(latestRun(db)!.finishedAt).not.toBeNull()
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- runScrape`
Expected: FAIL

- [ ] **Step 3: Write the orchestrator**

Create `lib/zonasi/scrape/runScrape.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite'
import {
  upsertPlaces, listCustomers, listMatches, putMatch,
  startRun, finishRun, markProvinceScraped, staleProvinces,
} from '@/lib/zonasi/db/repository'
import { buildQueryPlan, estimateCost, allProvinceCodes } from './queryPlan'
import { searchText } from './placesClient'
import { findMatch } from '@/lib/zonasi/match/link'
import type { ProvinceCode } from '@/lib/zonasi/types'

export interface ScrapeOptions {
  dryRun?: boolean
  maxRequests?: number
  staleAfterDays?: number
  pagesPerQuery?: number
  provinceCodes?: ProvinceCode[]
  apiKey?: string
}

export interface ScrapeResult {
  dryRun: boolean
  provinces: number
  queries: number
  estimatedRequests: number
  estimatedUsd: number
  requestsUsed: number
  placesFound: number
  matched: number
  review: number
  status: 'ok' | 'partial' | 'failed' | 'estimate'
}

export async function runScrape(
  db: DatabaseSync,
  opts: ScrapeOptions = {},
): Promise<ScrapeResult> {
  // Dry run is the default. Spending money must be an explicit choice.
  const dryRun = opts.dryRun ?? true
  const pagesPerQuery = opts.pagesPerQuery ?? 3
  const maxRequests = opts.maxRequests ?? 1500
  const apiKey = opts.apiKey ?? process.env.GOOGLE_MAPS_API_KEY ?? ''

  const codes =
    opts.provinceCodes ??
    (opts.staleAfterDays !== undefined
      ? staleProvinces(db, opts.staleAfterDays)
      : allProvinceCodes())

  const plan = buildQueryPlan(codes)
  const estimate = estimateCost(plan, pagesPerQuery)

  const base = {
    dryRun,
    provinces: codes.length,
    queries: plan.length,
    estimatedRequests: estimate.requests,
    estimatedUsd: estimate.usd,
  }

  if (dryRun) {
    return { ...base, requestsUsed: 0, placesFound: 0, matched: 0, review: 0, status: 'estimate' }
  }

  const runId = startRun(db)
  let requestsUsed = 0
  let placesFound = 0
  let matched = 0
  let review = 0
  let status: ScrapeResult['status'] = 'ok'
  let errorMessage: string | undefined

  // Decisions already made by a human are never revisited.
  const decided = new Set(
    listMatches(db)
      .filter((m) => m.status === 'confirmed' || m.status === 'rejected')
      .map((m) => m.placeId),
  )

  try {
    const customers = listCustomers(db).map((c) => ({
      id: c.id, nameNorm: c.nameNorm, provinceCode: c.provinceCode,
    }))

    for (const q of plan) {
      if (requestsUsed >= maxRequests) {
        status = 'partial'
        break
      }

      const { places, requests } = await searchText(
        `${q.term} di ${q.provinceName}, Indonesia`,
        { apiKey, provinceCode: q.provinceCode, term: q.term, maxPages: pagesPerQuery },
      )
      requestsUsed += requests

      if (places.length) {
        upsertPlaces(db, places)
        placesFound += places.length

        for (const p of places) {
          if (decided.has(p.placeId)) continue
          const m = findMatch(p, customers)
          if (!m) continue
          putMatch(db, {
            placeId: p.placeId, customerId: m.customerId,
            score: m.score, status: m.status,
          })
          if (m.status === 'auto') matched++
          else review++
        }
      }

      markProvinceScraped(db, q.provinceCode, new Date().toISOString())
    }
  } catch (err) {
    // Partial results already written are kept deliberately — a quota error
    // half way through a national sweep should not discard the first half.
    status = requestsUsed > 0 ? 'partial' : 'failed'
    errorMessage = err instanceof Error ? err.message : String(err)
  }

  finishRun(db, runId, { status, requestsUsed, placesFound, error: errorMessage })

  return { ...base, requestsUsed, placesFound, matched, review, status }
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -- runScrape`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/scrape/runScrape.ts lib/zonasi/scrape/runScrape.test.ts
git commit -m "feat(zonasi): guarded scrape orchestrator with dry-run default"
```

---

### Task 8: Seed script

Makes the whole pipeline runnable from a cold checkout, which every later task needs in order to see real data.

**Files:**
- Create: `scripts/seed.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: Tasks 2, 3, 6
- Produces: `npm run seed` — creates `data/zonasi.db`, ingests 121 customers, optionally geocodes

- [ ] **Step 1: Write the script**

Create `scripts/seed.ts`:

```ts
/**
 * Rebuild data/zonasi.db from the Excel source.
 *
 *   npm run seed              ingest customers only (no API calls, free)
 *   npm run seed -- --geocode also geocode (costs money, needs an API key)
 */
import path from 'node:path'
import { openDb, migrate, upsertCustomers, listCustomers } from '@/lib/zonasi/db/repository'
import { readCustomers } from '@/lib/zonasi/ingest/customers'
import { geocodeCustomers } from '@/lib/zonasi/ingest/geocode'

const XLSX = path.resolve(process.cwd(), 'lib/data_ref/Data Customer Lokal MGF.xlsx')

async function main(): Promise<void> {
  const db = openDb()
  migrate(db)

  const rows = await readCustomers(XLSX)
  upsertCustomers(db, rows)
  console.log(`Ingested ${rows.length} pelanggan.`)

  if (process.argv.includes('--geocode')) {
    const key = process.env.GOOGLE_MAPS_API_KEY
    if (!key) {
      console.error('GOOGLE_MAPS_API_KEY is not set; skipping geocode.')
      process.exit(1)
    }
    const t = await geocodeCustomers(db, key)
    console.log(
      `Geocoded: ${t.exact} exact, ${t.approximate} approximate, ` +
      `${t.cityCentroid} city centroid, ${t.failed} failed.`,
    )
  }

  const unplaced = listCustomers(db).filter((c) => c.lat === null)
  if (unplaced.length) {
    console.log(`${unplaced.length} pelanggan belum punya koordinat.`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
```

- [ ] **Step 2: Add the script entry**

`package.json` scripts:

```json
"seed": "node --experimental-strip-types --env-file-if-exists=.env scripts/seed.ts"
```

Node 24 runs TypeScript directly with `--experimental-strip-types`, so no build step is needed. If the `@/` alias does not resolve under plain Node, change the imports in `scripts/seed.ts` to relative paths (`../lib/zonasi/...`) — the alias is a bundler feature, not a Node one.

- [ ] **Step 3: Run it**

```bash
npm run seed
```

Expected: `Ingested 121 pelanggan.` and `data/zonasi.db` exists.

- [ ] **Step 4: Verify the database**

```bash
node -e "const {openDb,listCustomers}=require('./lib/zonasi/db/repository');console.log(listCustomers(openDb()).length)"
```

Expected: `121`. If this fails because of TypeScript, verify with `npm run seed` output instead.

- [ ] **Step 5: Commit**

```bash
git add scripts/seed.ts package.json
git commit -m "feat(zonasi): seed script to build the local database"
```

---

### Task 9: Zone query layer

Turns the three tables into the single payload the screen renders. Kept out of the route handler so it is testable without HTTP.

**Files:**
- Create: `lib/zonasi/query/zones.ts`
- Test: `lib/zonasi/query/zones.test.ts`

**Interfaces:**
- Consumes: repository readers, `allProvinces`
- Produces:
  - `DENSITY_BINS: readonly number[]`
  - `binFor(customerCount: number): number` — 0..5
  - `interface Marker { id, kind: 'customer'|'prospect', name, lat, lng, provinceCode, city, source: 'place'|'customer', placeId, customerId, approximate, needsReview }`
  - `interface ProvinceSummary { code, name, customers, prospects, bin }`
  - `interface ZonesPayload { provinces, markers, reviewCount, unplacedCustomers, lastRun }`
  - `buildZonesPayload(db): ZonesPayload`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/query/zones.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import {
  openDb, migrate, upsertCustomers, upsertPlaces, putMatch,
  setCustomerGeocode, listCustomers,
} from '@/lib/zonasi/db/repository'
import { buildZonesPayload, binFor } from './zones'

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

const cust = (code: string, province = '31') => ({
  code, title: null, name: `CUST ${code}`, nameNorm: `CUST ${code}`,
  addr1: null, addr2: null, addr3: null,
  city: 'JAKARTA', provinceCode: province, postal: null, phone: null,
})

const place = (id: string, province = '31') => ({
  placeId: id, name: `PLACE ${id}`, nameNorm: `PLACE ${id}`,
  address: null, city: 'JAKARTA', provinceCode: province,
  lat: -6.2, lng: 106.8, phone: null, website: null,
  rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
})

describe('binFor', () => {
  it('maps counts to the six fixed bins', () => {
    expect(binFor(0)).toBe(0)
    expect(binFor(1)).toBe(1)
    expect(binFor(2)).toBe(1)
    expect(binFor(3)).toBe(2)
    expect(binFor(7)).toBe(2)
    expect(binFor(8)).toBe(3)
    expect(binFor(19)).toBe(3)
    expect(binFor(20)).toBe(4)
    expect(binFor(49)).toBe(4)
    expect(binFor(50)).toBe(5)
    expect(binFor(999)).toBe(5)
  })
})

describe('buildZonesPayload', () => {
  it('includes every province, even those with no data', () => {
    const p = buildZonesPayload(db)
    expect(p.provinces).toHaveLength(38)
    expect(p.provinces.every((x) => x.customers === 0)).toBe(true)
  })

  it('marks an unmatched place as a prospect', () => {
    upsertPlaces(db, [place('p1')])
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].kind).toBe('prospect')
  })

  it('marks a matched place as a customer', () => {
    upsertCustomers(db, [cust('C1')])
    upsertPlaces(db, [place('p1')])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers[0].kind).toBe('customer')
    expect(p.provinces.find((x) => x.code === '31')!.customers).toBe(1)
  })

  it('treats a rejected match as a prospect again', () => {
    upsertCustomers(db, [cust('C1')])
    upsertPlaces(db, [place('p1')])
    putMatch(db, { placeId: 'p1', customerId: null, score: 0, status: 'rejected' })
    expect(buildZonesPayload(db).markers[0].kind).toBe('prospect')
  })

  it('flags a review match so the marker can be drawn unconfirmed', () => {
    upsertCustomers(db, [cust('C1')])
    upsertPlaces(db, [place('p1')])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.7, status: 'review',
    })
    const p = buildZonesPayload(db)
    expect(p.markers[0].needsReview).toBe(true)
    expect(p.reviewCount).toBe(1)
  })

  it('emits a marker for a geocoded customer with no scraped place', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    const p = buildZonesPayload(db)
    // A customer we already know about must appear even if Places never
    // returned it — otherwise the map understates our own coverage.
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].source).toBe('customer')
    expect(p.markers[0].kind).toBe('customer')
  })

  it('does not double-count a customer that also has a matched place', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'exact' })
    upsertPlaces(db, [place('p1')])
    putMatch(db, {
      placeId: 'p1', customerId: listCustomers(db)[0].id, score: 0.9, status: 'auto',
    })
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(1)
    expect(p.markers[0].source).toBe('place')
    expect(p.provinces.find((x) => x.code === '31')!.customers).toBe(1)
  })

  it('marks an approximate geocode', () => {
    upsertCustomers(db, [cust('C1')])
    setCustomerGeocode(db, 'C1', { lat: -6.1, lng: 106.7, status: 'city_centroid' })
    expect(buildZonesPayload(db).markers[0].approximate).toBe(true)
  })

  it('lists customers that could not be placed', () => {
    upsertCustomers(db, [cust('C1')])
    const p = buildZonesPayload(db)
    expect(p.markers).toHaveLength(0)
    expect(p.unplacedCustomers).toHaveLength(1)
    expect(p.unplacedCustomers[0].code).toBe('C1')
  })

  it('counts prospects per province', () => {
    upsertPlaces(db, [place('p1', '32'), place('p2', '32'), place('p3', '31')])
    const p = buildZonesPayload(db)
    expect(p.provinces.find((x) => x.code === '32')!.prospects).toBe(2)
    expect(p.provinces.find((x) => x.code === '31')!.prospects).toBe(1)
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- zones`
Expected: FAIL

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/query/zones.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, listPlaces, listMatches, latestRun } from '@/lib/zonasi/db/repository'
import type { RunRow } from '@/lib/zonasi/db/repository'
import { allProvinces } from '@/lib/zonasi/provinces'
import type { PlaceKind, ProvinceCode } from '@/lib/zonasi/types'

/** Fixed lower bounds, so a shade means the same thing across re-scrapes. */
export const DENSITY_BINS = [0, 1, 3, 8, 20, 50] as const

export function binFor(customers: number): number {
  let bin = 0
  for (let i = 1; i < DENSITY_BINS.length; i++) {
    if (customers >= DENSITY_BINS[i]) bin = i
  }
  return bin
}

export interface Marker {
  id: string
  kind: 'customer' | 'prospect'
  name: string
  lat: number
  lng: number
  provinceCode: ProvinceCode
  city: string | null
  source: 'place' | 'customer'
  placeId: string | null
  customerId: number | null
  customerCode: string | null
  placeKind: PlaceKind | null
  address: string | null
  phone: string | null
  website: string | null
  rating: number | null
  ratingCount: number | null
  rawTypes: string[]
  approximate: boolean
  needsReview: boolean
}

export interface ProvinceSummary {
  code: ProvinceCode
  name: string
  customers: number
  prospects: number
  bin: number
}

export interface UnplacedCustomer {
  id: number
  code: string
  name: string
  city: string
  provinceCode: ProvinceCode
}

export interface ZonesPayload {
  provinces: ProvinceSummary[]
  markers: Marker[]
  reviewCount: number
  unplacedCustomers: UnplacedCustomer[]
  lastRun: RunRow | null
}

export function buildZonesPayload(db: DatabaseSync): ZonesPayload {
  const customers = listCustomers(db)
  const places = listPlaces(db)
  const matches = listMatches(db)

  const byPlace = new Map(matches.map((m) => [m.placeId, m]))
  const customerById = new Map(customers.map((c) => [c.id, c]))

  const markers: Marker[] = []
  // Customers already represented by a scraped place, so we do not draw them twice.
  const coveredCustomers = new Set<number>()
  let reviewCount = 0

  for (const p of places) {
    const m = byPlace.get(p.placeId)
    // 'rejected' means a human said this is NOT the customer, so it is a prospect.
    const linked =
      m && m.customerId !== null && (m.status === 'auto' || m.status === 'confirmed' || m.status === 'review')
        ? customerById.get(m.customerId) ?? null
        : null

    if (m?.status === 'review') reviewCount++
    if (linked) coveredCustomers.add(linked.id)

    markers.push({
      id: `place:${p.placeId}`,
      kind: linked ? 'customer' : 'prospect',
      name: linked ? linked.name : p.name,
      lat: p.lat,
      lng: p.lng,
      provinceCode: p.provinceCode,
      city: p.city,
      source: 'place',
      placeId: p.placeId,
      customerId: linked?.id ?? null,
      customerCode: linked?.code ?? null,
      placeKind: p.kind,
      address: p.address,
      phone: p.phone ?? linked?.phone ?? null,
      website: p.website,
      rating: p.rating,
      ratingCount: p.ratingCount,
      rawTypes: p.rawTypes,
      approximate: false,
      needsReview: m?.status === 'review',
    })
  }

  const unplacedCustomers: UnplacedCustomer[] = []

  for (const c of customers) {
    if (coveredCustomers.has(c.id)) continue

    if (c.lat === null || c.lng === null) {
      unplacedCustomers.push({
        id: c.id, code: c.code, name: c.name, city: c.city, provinceCode: c.provinceCode,
      })
      continue
    }

    markers.push({
      id: `customer:${c.code}`,
      kind: 'customer',
      name: c.name,
      lat: c.lat,
      lng: c.lng,
      provinceCode: c.provinceCode,
      city: c.city,
      source: 'customer',
      placeId: null,
      customerId: c.id,
      customerCode: c.code,
      placeKind: null,
      address: [c.addr1, c.addr2, c.addr3].filter(Boolean).join(', ') || null,
      phone: c.phone,
      website: null,
      rating: null,
      ratingCount: null,
      rawTypes: [],
      approximate: c.geocodeStatus !== 'exact',
      needsReview: false,
    })
  }

  const provinces: ProvinceSummary[] = allProvinces().map((p) => {
    const mine = markers.filter((m) => m.provinceCode === p.code)
    const customerCount = mine.filter((m) => m.kind === 'customer').length
    return {
      code: p.code,
      name: p.name,
      customers: customerCount,
      prospects: mine.filter((m) => m.kind === 'prospect').length,
      bin: binFor(customerCount),
    }
  })

  return {
    provinces,
    markers,
    reviewCount,
    unplacedCustomers,
    lastRun: latestRun(db),
  }
}
```

- [ ] **Step 4: Run the tests**

Run: `npm test -- zones`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/query/
git commit -m "feat(zonasi): zone payload builder"
```

---

### Task 10: API routes

**Files:**
- Create: `app/api/zones/route.ts`
- Create: `app/api/scrape/route.ts`
- Create: `app/api/match/route.ts`
- Test: `app/api/zones/route.test.ts`
- Modify: `next.config.ts`

**Interfaces:**
- Consumes: `buildZonesPayload`, `runScrape`, `putMatch`, `openDb`, `migrate`
- Produces:
  - `GET /api/zones` → `ZonesPayload`
  - `POST /api/scrape` → `ScrapeResult` (dry run unless `{"dryRun": false}`)
  - `POST /api/match` → `{ ok: true }`, body `{ placeId, customerId, status }`
  - `lib/zonasi/db/connection.ts` exporting `getDb(): DatabaseSync`

- [ ] **Step 1: Read the docs first**

```bash
cat node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md
```

Confirm: route handlers are uncached by default (which is what these want), and `route.ts` cannot sit at the same segment level as `page.ts`.

- [ ] **Step 2: Write the shared connection module**

Create `lib/zonasi/db/connection.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite'
import { openDb, migrate } from './repository'

let cached: DatabaseSync | null = null

/** One connection per server process. node:sqlite is synchronous and safe here. */
export function getDb(): DatabaseSync {
  if (!cached) {
    cached = openDb()
    migrate(cached)
  }
  return cached
}
```

- [ ] **Step 3: Write the failing test**

Create `app/api/zones/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { openDb, migrate, upsertPlaces } from '@/lib/zonasi/db/repository'

const db = openDb(':memory:')
migrate(db)
vi.mock('@/lib/zonasi/db/connection', () => ({ getDb: () => db }))

beforeEach(() => {
  db.exec('DELETE FROM matches; DELETE FROM places; DELETE FROM customers;')
})

describe('GET /api/zones', () => {
  it('returns all 38 provinces', async () => {
    const { GET } = await import('./route')
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.provinces).toHaveLength(38)
    expect(body.markers).toEqual([])
  })

  it('includes scraped markers', async () => {
    upsertPlaces(db, [{
      placeId: 'p1', name: 'KACA X', nameNorm: 'KACA X', address: null,
      city: null, provinceCode: '31', lat: -6.2, lng: 106.8, phone: null,
      website: null, rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }])
    const { GET } = await import('./route')
    const body = await (await GET()).json()
    expect(body.markers).toHaveLength(1)
    expect(body.markers[0].kind).toBe('prospect')
  })
})
```

- [ ] **Step 4: Run to verify it fails**

Run: `npm test -- route`
Expected: FAIL — `./route` not found

- [ ] **Step 5: Write the zones route**

Create `app/api/zones/route.ts`:

```ts
import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<Response> {
  const payload = buildZonesPayload(getDb())
  return Response.json(payload)
}
```

- [ ] **Step 6: Write the scrape route**

Create `app/api/scrape/route.ts`:

```ts
import { getDb } from '@/lib/zonasi/db/connection'
import { runScrape } from '@/lib/zonasi/scrape/runScrape'
import { ScrapeInProgressError } from '@/lib/zonasi/db/repository'
import { MissingApiKeyError } from '@/lib/zonasi/scrape/placesClient'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

interface Body {
  dryRun?: boolean
  maxRequests?: number
  staleAfterDays?: number
  pagesPerQuery?: number
  provinceCodes?: string[]
}

/**
 * One endpoint for both the in-app refresh button and any external scheduler.
 * A scheduler authenticates with `Authorization: Bearer $CRON_SECRET`.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET
  if (secret) {
    const auth = request.headers.get('authorization')
    if (auth !== `Bearer ${secret}`) {
      return Response.json({ error: 'unauthorized' }, { status: 401 })
    }
  }

  let body: Body = {}
  try {
    body = (await request.json()) as Body
  } catch {
    // An empty body is valid and means "dry run".
  }

  try {
    const result = await runScrape(getDb(), body)
    return Response.json(result)
  } catch (err) {
    if (err instanceof ScrapeInProgressError) {
      return Response.json({ error: 'scrape already running' }, { status: 409 })
    }
    if (err instanceof MissingApiKeyError) {
      return Response.json({ error: 'GOOGLE_MAPS_API_KEY is not set' }, { status: 503 })
    }
    const message = err instanceof Error ? err.message : String(err)
    return Response.json({ error: message }, { status: 500 })
  }
}
```

- [ ] **Step 7: Write the match route**

Create `app/api/match/route.ts`:

```ts
import { getDb } from '@/lib/zonasi/db/connection'
import { putMatch } from '@/lib/zonasi/db/repository'
import type { MatchStatus } from '@/lib/zonasi/types'

export const dynamic = 'force-dynamic'

const ALLOWED: MatchStatus[] = ['confirmed', 'rejected']

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json()) as {
    placeId?: string
    customerId?: number | null
    status?: MatchStatus
  }

  if (!body.placeId || !body.status || !ALLOWED.includes(body.status)) {
    return Response.json(
      { error: 'placeId and status (confirmed|rejected) are required' },
      { status: 400 },
    )
  }

  putMatch(getDb(), {
    placeId: body.placeId,
    customerId: body.status === 'confirmed' ? body.customerId ?? null : null,
    score: 1,
    status: body.status,
  })

  return Response.json({ ok: true })
}
```

- [ ] **Step 8: Keep the SQLite module out of the bundle**

`next.config.ts` — add `serverExternalPackages` so the bundler leaves the native module alone:

```ts
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  serverExternalPackages: ['exceljs'],
}

export default nextConfig
```

`node:sqlite` is a Node builtin and is externalised automatically; `exceljs` is not.

- [ ] **Step 9: Run tests and build**

Run: `npm test`
Expected: PASS

Run: `npm run build`
Expected: compiles; `/api/zones`, `/api/scrape`, `/api/match` listed as dynamic routes.

- [ ] **Step 10: Commit**

```bash
git add app/api lib/zonasi/db/connection.ts next.config.ts
git commit -m "feat(zonasi): zones, scrape and match API routes"
```

---

### Task 11: Screen shell, data loading and URL state

**Files:**
- Create: `lib/zonasi/client/useZones.ts`
- Create: `components/zonasi/ZonasiScreen.tsx`
- Modify: `app/page.tsx`
- Modify: `app/layout.tsx` (metadata only)

**Interfaces:**
- Consumes: `ZonesPayload`, `Marker`, `ProvinceSummary`
- Produces:
  - `useZones(): { data, loading, error, refresh }`
  - `interface Filters { customer: boolean; prospect: boolean; kinds: PlaceKind[]; province: string | null; query: string }`
  - `useZonasiState()` — filters + selection, synced to the URL
  - `<ZonasiScreen />`

- [ ] **Step 1: Write the data hook**

Create `lib/zonasi/client/useZones.ts`:

```ts
'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ZonesPayload } from '@/lib/zonasi/query/zones'

export function useZones() {
  const [data, setData] = useState<ZonesPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/zones', { cache: 'no-store' })
      if (!res.ok) throw new Error(`gagal memuat data (${res.status})`)
      setData((await res.json()) as ZonesPayload)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return { data, loading, error, refresh }
}
```

- [ ] **Step 2: Write the URL-backed state hook**

Append to `lib/zonasi/client/useZones.ts`:

```ts
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useMemo } from 'react'
import type { PlaceKind } from '@/lib/zonasi/types'

export interface Selection {
  kind: 'province' | 'marker'
  id: string
}

export function useZonasiState() {
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()

  const filters = useMemo(() => ({
    customer: params.get('cust') !== '0',
    prospect: params.get('pros') !== '0',
    kinds: (params.get('kind')?.split(',').filter(Boolean) ?? []) as PlaceKind[],
    province: params.get('prov'),
    query: params.get('q') ?? '',
  }), [params])

  const selection = useMemo<Selection | null>(() => {
    const sel = params.get('sel')
    if (!sel) return null
    const [kind, ...rest] = sel.split(':')
    if (kind !== 'province' && kind !== 'marker') return null
    return { kind, id: rest.join(':') }
  }, [params])

  const patch = useCallback((next: Record<string, string | null>) => {
    const sp = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === '') sp.delete(k)
      else sp.set(k, v)
    }
    // replace, not push — filter fiddling should not fill the back stack.
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false })
  }, [params, pathname, router])

  return { filters, selection, patch }
}
```

- [ ] **Step 3: Write the screen shell**

Create `components/zonasi/ZonasiScreen.tsx`. Grid per `docs/design-specs.md`.

```tsx
'use client'

import { Suspense } from 'react'
import { useZones, useZonasiState } from '@/lib/zonasi/client/useZones'

function formatCount(n: number): string {
  return new Intl.NumberFormat('id-ID').format(n)
}

function ZonasiScreenInner() {
  const { data, loading, error, refresh } = useZones()
  const { filters, selection, patch } = useZonasiState()

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <p className="text-sm text-destructive">{error}</p>
      </div>
    )
  }

  return (
    <div className="grid h-full grid-rows-[56px_minmax(0,1fr)]">
      <header className="flex items-center gap-4 border-b border-border px-4">
        <h1 className="text-xl font-semibold tracking-tight">Peta Zonasi</h1>
        <div className="ml-auto flex items-center gap-3">
          <span className="font-mono text-xs text-muted-foreground">
            {loading
              ? 'memuat…'
              : `${formatCount(data?.markers.length ?? 0)} lokasi`}
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Refresh
          </button>
        </div>
      </header>

      <div className="grid min-h-0 grid-cols-[260px_minmax(480px,1fr)_340px]">
        <aside className="min-h-0 overflow-y-auto border-r border-border bg-sidebar p-4">
          {/* Task 13 fills this in */}
        </aside>
        <main className="relative min-h-0 bg-background">
          {/* Task 12 fills this in */}
        </main>
        <aside className="min-h-0 overflow-y-auto border-l border-border bg-card p-5">
          {/* Task 13 fills this in */}
        </aside>
      </div>
    </div>
  )
}

export function ZonasiScreen() {
  // useSearchParams requires a Suspense boundary.
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">memuat…</div>}>
      <ZonasiScreenInner />
    </Suspense>
  )
}
```

- [ ] **Step 4: Replace the starter page**

Replace `app/page.tsx` entirely:

```tsx
import { ZonasiScreen } from '@/components/zonasi/ZonasiScreen'

export default function Home() {
  return <ZonasiScreen />
}
```

Update `app/layout.tsx` metadata:

```ts
export const metadata: Metadata = {
  title: 'Peta Zonasi — Distributor & Prosesor Kaca',
  description:
    'Peta sebaran distributor dan prosesor kaca di Indonesia, dengan pelanggan MGF yang sudah terpetakan.',
}
```

- [ ] **Step 5: Verify it renders**

```bash
npm run dev
```

Open `http://localhost:3000`. Expect the header, three empty regions, and a location count. Check the browser console for errors.

- [ ] **Step 6: Build and commit**

```bash
npm run build
git add app/page.tsx app/layout.tsx components/zonasi lib/zonasi/client
git commit -m "feat(zonasi): screen shell with URL-backed filter and selection state"
```

---

### Task 12: SVG choropleth and markers

**Files:**
- Create: `components/zonasi/ZonaMap.tsx`
- Create: `lib/zonasi/client/projection.ts`
- Test: `lib/zonasi/client/projection.test.ts`
- Modify: `components/zonasi/ZonasiScreen.tsx`

**Interfaces:**
- Consumes: `ProvinceSummary`, `Marker`, `Selection`
- Produces:
  - `buildProjection(width, height): { path, project }`
  - `<ZonaMap provinces markers selection filters onSelect />`

- [ ] **Step 1: Install d3-geo**

```bash
npm install d3-geo
npm install --save-dev @types/d3-geo @types/geojson
```

- [ ] **Step 2: Write the failing projection test**

Create `lib/zonasi/client/projection.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { buildProjection } from './projection'

describe('buildProjection', () => {
  it('places Jakarta inside the viewport', () => {
    const { project } = buildProjection(1000, 500)
    const [x, y] = project(106.8, -6.2)!
    expect(x).toBeGreaterThan(0)
    expect(x).toBeLessThan(1000)
    expect(y).toBeGreaterThan(0)
    expect(y).toBeLessThan(500)
  })

  it('places Papua east of Sumatra', () => {
    const { project } = buildProjection(1000, 500)
    const papua = project(140.7, -2.5)!
    const medan = project(98.7, 3.6)!
    expect(papua[0]).toBeGreaterThan(medan[0])
  })

  it('renders a path for every province', () => {
    const { path, features } = buildProjection(1000, 500)
    expect(features).toHaveLength(38)
    for (const f of features) {
      const d = path(f)
      expect(d, `empty path for ${f.properties.PROVINSI}`).toBeTruthy()
    }
  })
})
```

- [ ] **Step 3: Run to verify it fails**

Run: `npm test -- projection`
Expected: FAIL

- [ ] **Step 4: Write the projection**

Create `lib/zonasi/client/projection.ts`:

```ts
import { geoMercator, geoPath } from 'd3-geo'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import geo from '@/public/geo/indonesia-provinces.json'

export interface ProvinceProps {
  KODE_PROV: string
  PROVINSI: string
}

export type ProvinceFeature = Feature<Geometry, ProvinceProps>

const COLLECTION = geo as unknown as FeatureCollection<Geometry, ProvinceProps>

export function buildProjection(width: number, height: number) {
  const projection = geoMercator().fitExtent(
    [[8, 8], [width - 8, height - 8]],
    COLLECTION,
  )
  const path = geoPath(projection)

  return {
    features: COLLECTION.features,
    path: (f: ProvinceFeature) => path(f) ?? '',
    project: (lng: number, lat: number) => projection([lng, lat]),
    centroid: (f: ProvinceFeature) => path.centroid(f),
  }
}
```

- [ ] **Step 5: Run the projection tests**

Run: `npm test -- projection`
Expected: PASS

- [ ] **Step 6: Write the map component**

Create `components/zonasi/ZonaMap.tsx`. Colours come only from tokens.

```tsx
'use client'

import { useMemo, useRef, useState } from 'react'
import { buildProjection } from '@/lib/zonasi/client/projection'
import type { Marker } from '@/lib/zonasi/query/zones'
import type { ProvinceSummary } from '@/lib/zonasi/query/zones'
import type { Selection } from '@/lib/zonasi/client/useZones'

const W = 1000
const H = 460

const ZONE_FILL = [
  'var(--color-zone-0)', 'var(--color-zone-1)', 'var(--color-zone-2)',
  'var(--color-zone-3)', 'var(--color-zone-4)', 'var(--color-zone-5)',
] as const

interface Props {
  provinces: ProvinceSummary[]
  markers: Marker[]
  selection: Selection | null
  onSelect: (s: Selection | null) => void
}

export function ZonaMap({ provinces, markers, selection, onSelect }: Props) {
  const { features, path, project } = useMemo(() => buildProjection(W, H), [])
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState<[number, number]>([0, 0])
  const svgRef = useRef<SVGSVGElement>(null)

  const binByCode = useMemo(
    () => new Map(provinces.map((p) => [p.code, p.bin])),
    [provinces],
  )

  const selectedProvince =
    selection?.kind === 'province' ? selection.id : null

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      className="h-full w-full"
      role="group"
      aria-label="Peta zona distributor kaca Indonesia"
    >
      <g transform={`translate(${offset[0]},${offset[1]}) scale(${scale})`}>
        {features.map((f) => {
          const code = f.properties.KODE_PROV
          const isSelected = selectedProvince === code
          return (
            <path
              key={code}
              d={path(f)}
              fill={ZONE_FILL[binByCode.get(code) ?? 0]}
              stroke={isSelected ? 'var(--color-primary)' : 'var(--color-province-stroke)'}
              strokeWidth={
                (isSelected
                  ? 'var(--province-stroke-w-selected)'
                  : 'var(--province-stroke-w)') as unknown as number
              }
              vectorEffect="non-scaling-stroke"
              role="button"
              tabIndex={0}
              aria-label={f.properties.PROVINSI}
              className="cursor-pointer outline-none focus-visible:stroke-[var(--color-primary)]"
              onClick={() =>
                onSelect(isSelected ? null : { kind: 'province', id: code })
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelect(isSelected ? null : { kind: 'province', id: code })
                }
              }}
            />
          )
        })}

        {markers.map((m) => {
          const pt = project(m.lng, m.lat)
          if (!pt) return null
          const isCustomer = m.kind === 'customer'
          const r = (isCustomer ? 5.5 : 4) / scale
          const isSelected = selection?.kind === 'marker' && selection.id === m.id

          return (
            <g key={m.id}>
              <circle
                cx={pt[0]}
                cy={pt[1]}
                r={r}
                fill={
                  m.approximate
                    ? 'none'
                    : isCustomer
                      ? 'var(--color-marker-customer)'
                      : 'var(--color-marker-prospect)'
                }
                stroke={
                  m.approximate
                    ? isCustomer
                      ? 'var(--color-marker-customer)'
                      : 'var(--color-marker-prospect)'
                    : 'var(--color-marker-halo)'
                }
                strokeWidth={2 / scale}
                strokeDasharray={m.needsReview ? `${2 / scale} ${2 / scale}` : undefined}
                vectorEffect="non-scaling-stroke"
              />
              {isSelected && (
                <circle
                  cx={pt[0]}
                  cy={pt[1]}
                  r={r + 3 / scale}
                  fill="none"
                  stroke="var(--color-primary)"
                  strokeWidth={2 / scale}
                />
              )}
              {/* 44px minimum hit area, independent of visual radius */}
              <circle
                cx={pt[0]}
                cy={pt[1]}
                r={Math.max(r, 11 / scale)}
                fill="transparent"
                role="button"
                tabIndex={0}
                aria-label={`${m.name}, ${m.city ?? ''} — ${isCustomer ? 'pelanggan' : 'prospek'}`}
                className="cursor-pointer outline-none"
                onClick={() => onSelect({ kind: 'marker', id: m.id })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelect({ kind: 'marker', id: m.id })
                  }
                }}
              />
            </g>
          )
        })}
      </g>

      <g transform={`translate(${W - 96}, ${H - 40})`}>
        <ZoomButton x={0} label="−" onClick={() => setScale((s) => Math.max(1, s / 1.4))} />
        <ZoomButton x={30} label="+" onClick={() => setScale((s) => Math.min(8, s * 1.4))} />
        <ZoomButton x={60} label="⌂" onClick={() => { setScale(1); setOffset([0, 0]) }} />
      </g>
    </svg>
  )
}

function ZoomButton({ x, label, onClick }: { x: number; label: string; onClick: () => void }) {
  return (
    <g transform={`translate(${x},0)`} onClick={onClick} className="cursor-pointer">
      <rect width={26} height={26} rx={6} fill="var(--color-card)" stroke="var(--color-border)" />
      <text x={13} y={18} textAnchor="middle" fontSize={14} fill="var(--color-foreground)">
        {label}
      </text>
    </g>
  )
}
```

- [ ] **Step 7: Wire it into the screen**

In `ZonasiScreen.tsx`, replace the `<main>` placeholder:

```tsx
<main className="relative min-h-0 bg-background">
  {data && (
    <ZonaMap
      provinces={data.provinces}
      markers={visibleMarkers}
      selection={selection}
      onSelect={(s) =>
        patch({ sel: s ? `${s.kind}:${s.id}` : null,
                prov: s?.kind === 'province' ? s.id : filters.province })
      }
    />
  )}
</main>
```

Add the filtered marker list above the return:

```tsx
const visibleMarkers = useMemo(() => {
  if (!data) return []
  const q = filters.query.trim().toLowerCase()
  return data.markers.filter((m) => {
    if (m.kind === 'customer' && !filters.customer) return false
    if (m.kind === 'prospect' && !filters.prospect) return false
    if (filters.province && m.provinceCode !== filters.province) return false
    if (filters.kinds.length && m.placeKind && !filters.kinds.includes(m.placeKind)) return false
    if (q && !m.name.toLowerCase().includes(q)) return false
    return true
  })
}, [data, filters])
```

- [ ] **Step 8: Verify visually**

```bash
npm run dev
```

Check: 38 provinces render, none missing; markers sit on land, not in the sea; clicking a province highlights it and updates the URL; markers stay the same visual size when zooming.

If markers land in the ocean, the projection and the marker `project()` call are out of sync — both must use the same `buildProjection` instance.

- [ ] **Step 9: Build and commit**

```bash
npm test && npm run build
git add components/zonasi/ZonaMap.tsx lib/zonasi/client/projection.ts \
        lib/zonasi/client/projection.test.ts components/zonasi/ZonasiScreen.tsx package.json package-lock.json
git commit -m "feat(zonasi): svg choropleth with token-driven markers"
```

---

### Task 13: Filter rail, detail panel and review queue

**Files:**
- Create: `components/zonasi/FilterRail.tsx`
- Create: `components/zonasi/DetailPanel.tsx`
- Create: `components/zonasi/ReviewQueue.tsx`
- Modify: `components/zonasi/ZonasiScreen.tsx`

**Interfaces:**
- Consumes: `ZonesPayload`, `Marker`, `Filters`, `Selection`
- Produces: three components, all presentational, all driven by props

- [ ] **Step 1: Write the filter rail**

Create `components/zonasi/FilterRail.tsx`:

```tsx
'use client'

import type { ZonesPayload } from '@/lib/zonasi/query/zones'

const nf = new Intl.NumberFormat('id-ID')

interface Props {
  data: ZonesPayload
  filters: {
    customer: boolean
    prospect: boolean
    province: string | null
  }
  reviewOpen: boolean
  onToggle: (key: 'cust' | 'pros', on: boolean) => void
  onProvince: (code: string | null) => void
  onOpenReview: () => void
}

export function FilterRail({ data, filters, reviewOpen, onToggle, onProvince, onOpenReview }: Props) {
  const customers = data.markers.filter((m) => m.kind === 'customer').length
  const prospects = data.markers.filter((m) => m.kind === 'prospect').length

  return (
    <div className="flex flex-col gap-5">
      <section>
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Kategori
        </h2>
        <LegendRow
          label="Pelanggan" count={customers} on={filters.customer}
          color="var(--color-marker-customer)"
          onClick={() => onToggle('cust', !filters.customer)}
        />
        <LegendRow
          label="Prospek" count={prospects} on={filters.prospect}
          color="var(--color-marker-prospect)"
          onClick={() => onToggle('pros', !filters.prospect)}
        />
      </section>

      <section>
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Kepadatan zona
        </h2>
        <div className="flex items-center gap-1">
          {[0, 1, 2, 3, 4, 5].map((b) => (
            <div
              key={b}
              className="h-2.5 w-5 rounded-[2px] border border-border"
              style={{ background: `var(--color-zone-${b})` }}
            />
          ))}
        </div>
        <div className="mt-1 flex justify-between font-mono text-[10px] text-muted-foreground">
          <span>0</span><span>50+</span>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Provinsi
        </h2>
        <select
          value={filters.province ?? ''}
          onChange={(e) => onProvince(e.target.value || null)}
          className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
        >
          <option value="">Semua provinsi</option>
          {data.provinces.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name} ({nf.format(p.customers + p.prospects)})
            </option>
          ))}
        </select>
      </section>

      <button
        type="button"
        onClick={onOpenReview}
        aria-pressed={reviewOpen}
        className={
          data.reviewCount > 0
            ? 'h-9 rounded-md bg-[var(--color-warning)]/10 px-3 text-sm font-medium text-[var(--color-warning)]'
            : 'h-9 rounded-md bg-muted px-3 text-sm text-muted-foreground'
        }
      >
        Perlu ditinjau · {nf.format(data.reviewCount)}
      </button>

      {data.unplacedCustomers.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {nf.format(data.unplacedCustomers.length)} pelanggan belum punya koordinat.
        </p>
      )}
    </div>
  )
}

function LegendRow({
  label, count, on, color, onClick,
}: { label: string; count: number; on: boolean; color: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className="flex w-full items-center gap-2 py-1 text-left"
    >
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full ring-2"
        style={{
          background: color,
          // Halo ring in the page background colour, per the marker spec.
          ['--tw-ring-color' as string]: 'var(--color-marker-halo)',
          opacity: on ? 1 : 0.35,
        }}
      />
      <span className={on ? 'text-sm font-medium' : 'text-sm text-muted-foreground'}>
        {label}
      </span>
      <span
        className={
          on
            ? 'ml-auto font-mono text-sm text-muted-foreground'
            : 'ml-auto font-mono text-sm text-muted-foreground line-through'
        }
      >
        {nf.format(count)}
      </span>
    </button>
  )
}
```

- [ ] **Step 2: Write the detail panel**

Create `components/zonasi/DetailPanel.tsx`:

```tsx
'use client'

import type { Marker, ProvinceSummary } from '@/lib/zonasi/query/zones'

const nf = new Intl.NumberFormat('id-ID')
const rf = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function DetailPanel({
  marker, province, provinceMarkers, onSelectMarker,
}: {
  marker: Marker | null
  province: ProvinceSummary | null
  provinceMarkers: Marker[]
  onSelectMarker: (id: string) => void
}) {
  if (marker) return <MarkerDetail marker={marker} />
  if (province) {
    return (
      <ProvinceDetail
        province={province}
        markers={provinceMarkers}
        onSelectMarker={onSelectMarker}
      />
    )
  }
  return (
    <p className="text-sm text-muted-foreground">
      Pilih provinsi atau lokasi pada peta untuk melihat detail.
    </p>
  )
}

function Field({ label, value }: { label: string; value: string | null }) {
  // Missing fields are omitted entirely. A column of dashes reads as broken.
  if (!value) return null
  return (
    <div className="mb-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="text-[13px]">{value}</div>
    </div>
  )
}

function MarkerDetail({ marker }: { marker: Marker }) {
  const isCustomer = marker.kind === 'customer'
  const color = isCustomer ? 'var(--color-marker-customer)' : 'var(--color-marker-prospect)'

  return (
    <div>
      <h2 className="mb-2 text-base font-semibold leading-snug">{marker.name}</h2>

      <span
        className="mb-4 inline-flex h-5 items-center rounded-full px-2 text-[11px] font-medium"
        style={{ background: `color-mix(in oklch, ${color} 12%, transparent)`, color }}
      >
        {isCustomer ? 'Pelanggan MGF' : 'Prospek'}
      </span>

      {marker.needsReview && (
        <p className="mb-3 text-xs text-[var(--color-warning)]">
          Kecocokan belum dikonfirmasi.
        </p>
      )}

      {marker.approximate && (
        <p className="mb-3 text-xs text-[var(--color-warning)]">
          Lokasi perkiraan (pusat kota).
        </p>
      )}

      <Field label="Alamat" value={marker.address} />
      <Field label="Kota" value={marker.city} />
      {marker.customerCode && (
        <div className="mb-3">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Kode pelanggan
          </div>
          <div className="font-mono text-[13px]">{marker.customerCode}</div>
        </div>
      )}
      {marker.phone && (
        <div className="mb-3">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Telepon
          </div>
          <div className="font-mono text-[13px]">{marker.phone}</div>
        </div>
      )}
      {marker.rating !== null && (
        <Field
          label="Rating"
          value={`${rf.format(marker.rating)} (${nf.format(marker.ratingCount ?? 0)})`}
        />
      )}
      {marker.placeKind && marker.placeKind !== 'unknown' && (
        <Field
          label="Jenis"
          value={`Perkiraan: ${marker.placeKind === 'processor' ? 'prosesor' : 'distributor'}`}
        />
      )}

      <div className="mb-3">
        <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Koordinat
        </div>
        <div className="font-mono text-[13px]">
          {marker.lat.toFixed(5)}, {marker.lng.toFixed(5)}
        </div>
      </div>

      {marker.website && (
        <a
          href={marker.website}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm"
        >
          Buka situs
        </a>
      )}
    </div>
  )
}

function ProvinceDetail({
  province, markers, onSelectMarker,
}: { province: ProvinceSummary; markers: Marker[]; onSelectMarker: (id: string) => void }) {
  const total = province.customers + province.prospects
  const coverage = total === 0 ? 0 : Math.round((province.customers / total) * 100)

  return (
    <div>
      <h2 className="mb-3 text-base font-semibold">{province.name}</h2>
      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        <Stat label="Pelanggan" value={nf.format(province.customers)} />
        <Stat label="Prospek" value={nf.format(province.prospects)} />
        <Stat label="Cakupan" value={`${coverage}%`} />
      </div>

      <ul className="divide-y divide-border">
        {markers.map((m) => (
          <li key={m.id}>
            <button
              type="button"
              onClick={() => onSelectMarker(m.id)}
              className="flex h-11 w-full items-center gap-2 px-1 text-left hover:bg-muted"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  background:
                    m.kind === 'customer'
                      ? 'var(--color-marker-customer)'
                      : 'var(--color-marker-prospect)',
                }}
              />
              <span className="min-w-0">
                <span className="block truncate text-[13px]">{m.name}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {m.city}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-muted p-2">
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  )
}
```

- [ ] **Step 3: Write the review queue**

Create `components/zonasi/ReviewQueue.tsx`:

```tsx
'use client'

import { useState } from 'react'
import type { Marker } from '@/lib/zonasi/query/zones'

export function ReviewQueue({
  items, onDecided,
}: { items: Marker[]; onDecided: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)

  async function decide(m: Marker, status: 'confirmed' | 'rejected') {
    if (!m.placeId) return
    setBusy(m.placeId)
    try {
      await fetch('/api/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placeId: m.placeId, customerId: m.customerId, status }),
      })
      onDecided()
    } finally {
      setBusy(null)
    }
  }

  if (items.length === 0) {
    return <p className="text-sm text-muted-foreground">Tidak ada yang perlu ditinjau.</p>
  }

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">Perlu ditinjau</h2>
      {items.map((m) => (
        <div key={m.id} className="rounded-lg border border-border bg-card p-4">
          <div className="mb-2 text-[13px] font-medium">{m.name}</div>
          <div className="mb-3 font-mono text-[11px] text-muted-foreground">
            {m.customerCode ?? '—'} · {m.city ?? ''}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy === m.placeId}
              onClick={() => void decide(m, 'confirmed')}
              className="h-8 flex-1 rounded-md bg-primary text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              Pelanggan
            </button>
            <button
              type="button"
              disabled={busy === m.placeId}
              onClick={() => void decide(m, 'rejected')}
              className="h-8 flex-1 rounded-md border border-border text-sm text-muted-foreground disabled:opacity-50"
            >
              Bukan
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
```

- [ ] **Step 4: Wire all three into the screen**

In `ZonasiScreen.tsx`: render `<FilterRail>` in the left aside; in the right aside render `<ReviewQueue>` when `reviewOpen`, otherwise `<DetailPanel>`. Add local state `const [reviewOpen, setReviewOpen] = useState(false)`.

Resolve the selected marker and province:

```tsx
const selectedMarker = useMemo(
  () => (selection?.kind === 'marker'
    ? data?.markers.find((m) => m.id === selection.id) ?? null
    : null),
  [data, selection],
)

const selectedProvince = useMemo(
  () => (selection?.kind === 'province'
    ? data?.provinces.find((p) => p.code === selection.id) ?? null
    : null),
  [data, selection],
)

const reviewItems = useMemo(
  () => data?.markers.filter((m) => m.needsReview) ?? [],
  [data],
)
```

Add an Escape handler that clears one level at a time — marker, then province, then nothing:

```tsx
useEffect(() => {
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    if (selection?.kind === 'marker' && filters.province) {
      patch({ sel: `province:${filters.province}` })
    } else if (selection) {
      patch({ sel: null, prov: null })
    }
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}, [selection, filters.province, patch])
```

- [ ] **Step 5: Verify**

```bash
npm run dev
```

Check: legend counts match, toggling a category hides those markers, the province dropdown filters, clicking a marker fills the detail panel, missing phone numbers are omitted rather than shown as dashes, Escape steps back one level.

- [ ] **Step 6: Build and commit**

```bash
npm test && npm run build
git add components/zonasi
git commit -m "feat(zonasi): filter rail, detail panel and review queue"
```

---

### Task 14: Leaflet street-map mode

**Files:**
- Create: `components/zonasi/PetaMap.tsx`
- Create: `components/zonasi/MapModeToggle.tsx`
- Modify: `components/zonasi/ZonasiScreen.tsx`
- Modify: `app/globals.css` (Leaflet stylesheet import)

**Interfaces:**
- Consumes: `Marker`, `Selection`
- Produces: `<PetaMap markers selection onSelect />`, `<MapModeToggle mode onChange />`

- [ ] **Step 1: Install Leaflet**

```bash
npm install leaflet react-leaflet
npm install --save-dev @types/leaflet
```

- [ ] **Step 2: Write the toggle**

Create `components/zonasi/MapModeToggle.tsx`:

```tsx
'use client'

export type MapMode = 'zona' | 'peta'

export function MapModeToggle({
  mode, onChange,
}: { mode: MapMode; onChange: (m: MapMode) => void }) {
  return (
    <div className="absolute bottom-3 left-3 z-[500] flex h-8 items-center rounded-md border border-border bg-card p-0.5 shadow-sm">
      {(['zona', 'peta'] as const).map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => onChange(m)}
          aria-pressed={mode === m}
          className={
            mode === m
              ? 'h-7 rounded px-3 text-xs font-medium capitalize'
              : 'h-7 rounded px-3 text-xs capitalize text-muted-foreground hover:bg-muted'
          }
          style={mode === m ? { background: 'var(--color-background)' } : undefined}
        >
          {m}
        </button>
      ))}
    </div>
  )
}
```

- [ ] **Step 3: Write the Leaflet map**

Create `components/zonasi/PetaMap.tsx`. Same tokens as the SVG view, so a marker means the same thing in both.

```tsx
'use client'

import { MapContainer, TileLayer, CircleMarker, Tooltip } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import type { Marker } from '@/lib/zonasi/query/zones'
import type { Selection } from '@/lib/zonasi/client/useZones'

export default function PetaMap({
  markers, selection, onSelect,
}: { markers: Marker[]; selection: Selection | null; onSelect: (s: Selection) => void }) {
  return (
    <MapContainer
      center={[-2.5, 118]}
      zoom={5}
      className="h-full w-full"
      scrollWheelZoom
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {markers.map((m) => {
        const isCustomer = m.kind === 'customer'
        const color = isCustomer
          ? 'var(--color-marker-customer)'
          : 'var(--color-marker-prospect)'
        const isSelected = selection?.kind === 'marker' && selection.id === m.id
        return (
          <CircleMarker
            key={m.id}
            center={[m.lat, m.lng]}
            radius={isCustomer ? 6 : 4.5}
            pathOptions={{
              color: isSelected ? 'var(--color-primary)' : 'var(--color-marker-halo)',
              weight: 2,
              fillColor: color,
              fillOpacity: m.approximate ? 0 : 1,
              dashArray: m.needsReview ? '2 2' : undefined,
            }}
            eventHandlers={{ click: () => onSelect({ kind: 'marker', id: m.id }) }}
          >
            <Tooltip>{m.name}</Tooltip>
          </CircleMarker>
        )
      })}
    </MapContainer>
  )
}
```

- [ ] **Step 4: Load it lazily**

In `ZonasiScreen.tsx`:

```tsx
import dynamic from 'next/dynamic'

// Leaflet touches `window` at import time, so it must not render on the server.
// Loading it lazily also keeps the tile library out of the Zona view's cost.
const PetaMap = dynamic(() => import('@/components/zonasi/PetaMap'), {
  ssr: false,
  loading: () => <div className="p-4 text-sm text-muted-foreground">memuat peta…</div>,
})
```

Add `const [mode, setMode] = useState<MapMode>('zona')` and render `<ZonaMap>` or `<PetaMap>` accordingly, with `<MapModeToggle>` always present. Both receive the same `visibleMarkers` and the same `selection`, so filters and selection survive the switch.

- [ ] **Step 5: Verify**

```bash
npm run dev
```

Check: `Peta` loads tiles, markers keep the same colours as `Zona`, switching preserves the selected marker and active filters, and the browser console shows no `window is not defined` error.

If tiles do not appear, confirm `leaflet/dist/leaflet.css` is imported and the map container has a non-zero height.

- [ ] **Step 6: Build and commit**

```bash
npm test && npm run build
git add components/zonasi package.json package-lock.json
git commit -m "feat(zonasi): leaflet street-map mode sharing state with zona view"
```

---

### Task 15: End-to-end verification and documentation

**Files:**
- Create: `docs/zonasi-runbook.md`
- Modify: `README.md`

- [ ] **Step 1: Run the whole suite**

```bash
npm test
npm run build
```

Both must pass. Record the actual test count in the commit message.

- [ ] **Step 2: Verify the dry run costs nothing**

```bash
npm run dev
# in another terminal:
curl -s -X POST http://localhost:3000/api/scrape \
  -H 'Content-Type: application/json' -d '{}' | jq
```

Expected: `"status":"estimate"`, `"requestsUsed":0`, and a non-zero `estimatedRequests`. Confirm no Places charge appeared in Google Cloud billing.

- [ ] **Step 3: Verify concurrency protection**

Start a real run in one terminal and immediately POST again from another. The second must return HTTP 409.

- [ ] **Step 4: Verify a real scrape on one province**

```bash
curl -s -X POST http://localhost:3000/api/scrape \
  -H 'Content-Type: application/json' \
  -d '{"dryRun":false,"provinceCodes":["31"],"pagesPerQuery":1,"maxRequests":20}' | jq
```

Confirm `requestsUsed <= 20`, markers appear on the map, and re-running does not duplicate them.

- [ ] **Step 5: Verify a review decision survives a re-scrape**

Confirm one match in the review queue, re-run the same scrape, and check the marker is still a customer. This is the single most important behavioural guarantee in the system.

- [ ] **Step 6: Verify both themes**

Toggle `.dark` on `<html>` in devtools. Confirm markers stay visible on every province shade in both themes, and that no colour was hardcoded:

```bash
grep -rnE "#[0-9a-fA-F]{6}" components/zonasi/ || echo "no raw hex — good"
```

- [ ] **Step 7: Write the runbook**

Create `docs/zonasi-runbook.md` covering: required env vars; `npm run seed` and `npm run seed -- --geocode`; the dry-run-first rule; how to schedule the cron call with `Authorization: Bearer $CRON_SECRET`; how to rebuild the database from scratch; and the known limitation that `kind` is a heuristic.

- [ ] **Step 8: Update the README**

Replace the Create Next App boilerplate with a short description of Peta Zonasi, a link to the runbook, the spec, and the brand guidelines.

- [ ] **Step 9: Commit**

```bash
git add docs/zonasi-runbook.md README.md
git commit -m "docs(zonasi): runbook and README"
```

---

## Self-Review

**Spec coverage:**

| Spec section | Task |
|---|---|
| §3 source data, 588→121, messy Kota | 2 |
| §4 module architecture and seams | 1–7, 9 |
| §5 data model, all six tables | 3 |
| §5 `kind` heuristic + `raw_types` shown | 5, 13 |
| §5 `province_code` from GeoJSON | 1 |
| §6 query plan and six search terms | 5 |
| §6 dry run / cap / incremental | 5, 7 |
| §6 CRON_SECRET, 409 concurrency | 3, 10 |
| §7 normalize, score, province gate, banding | 4 |
| §7 review queue promotes status | 13 |
| §8 one route, three regions | 11 |
| §8 province click, dot click, single selection | 12 |
| §8 Zona/Peta toggle sharing state | 14 |
| §8 URL is the state | 11 |
| §8 low-chroma ground, marker halo | 12, and `app/globals.css` |
| §8 hollow ring for approximate geocode | 9, 12 |
| §9 all six failure modes | 5, 6, 7, 10 |
| §10 all five test groups | 1, 2, 3, 4, 5 |
| §11 typed helpers, uncached routes, Leaflet no-SSR | 10, 11, 14 |

**Deliberate additions beyond the spec.** The spec did not say what happens to a customer that Places never returns. Task 9 emits a marker for them from their own geocode, because otherwise the map would understate MGF's own coverage — the opposite of what the screen is for. `unplacedCustomers` covers the rest.

**Placeholder scan:** none. Every code step carries real code; every threshold has a value; the GeoJSON source is a verified URL, not a description.

**Type consistency:** `Marker`, `ProvinceSummary`, `ZonesPayload`, `PlaceInput`, `RawCustomer`, `Candidate`, `Selection`, `ScrapeResult` are each defined once and imported. `normalizeCompanyName` is defined in Task 2 and reused by Tasks 4, 5. `openDb`/`migrate` are defined in Task 3 and reused by Tasks 6, 9, 10. `findMatch` returns `{ customerId, score, status }` and is consumed with exactly those names in Task 7.

## Pre-flight facts (verified, not assumed)

| Fact | Value |
|---|---|
| Node | v24.16.0 — `node:sqlite` present (`DatabaseSync`, `StatementSync`) |
| npm `xlsx` | 0.18.5 only, unpatched advisories → use `exceljs` 4.4.0 |
| Excel | 588 data rows → **121** customers; rows 590–591 are format-only, code reads `""` not `null` |
| GeoJSON | `ardian28/GeoJson-Indonesia-38-Provinsi`, MIT, 866KB, 38 features, `KODE_PROV` + `PROVINSI` |
| Natural Earth | rejected — 33 provinces at both 10m and 50m |
| Province resolution | 19/20 `Region Name` values match by normalization; `Bangka Belitung` needs the alias |
| Baseline | `npm run build` passes on the current tree |
