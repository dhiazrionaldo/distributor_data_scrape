# Sales Area Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the four business areas a navigable step on the zone map, with Jabodetabek navigable inside Area 1, without removing the island grouping.

**Architecture:** A static province→area table (`salesAreas.ts`) modelled on the existing `islands.ts`, plus one generated GeoJSON file holding Area 1's kabupaten so Jabodetabek can be framed from a single fetch. Navigation reuses the existing island mechanism: a sales area frames the province view and dims the rest, exactly as an island does. The one new UI idea is a **grouping toggle** — a way of dividing the open scope, where every grouping divides it exhaustively so the band's totals always equal the sum of its own chips.

**Tech Stack:** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Vitest, d3-geo, Tailwind v4.

**Spec:** `docs/superpowers/specs/2026-11-10-sales-area-design.md`

## Global Constraints

- **Never widen `AreaLevel`.** It is `'province' | 'kabupaten' | 'kecamatan'` and means *administrative* level. A sales area is not an `Area` and must never be stored as one.
- **Naming:** `SalesArea` in code, "Area 1"–"Area 4" in UI copy. Never name a new symbol just `Area`.
- **Client-safe modules.** `lib/zonasi/geo/*` and `lib/zonasi/client/*` are bundled for the browser. Imports from `lib/zonasi/db/*` must be `import type` only, or the build fails pulling in `node:sqlite`.
- **Degrade, never throw.** Any malformed URL combination resolves to a valid view. A shared link carrying a dead code must still open the map.
- **Markers with `located: 'none'` are excluded from every count**, before any grouping is applied.
- **Indonesian UI copy.** Code comments and test names in English, matching the existing files.
- **Commit messages** end with `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`.

### Canonical data (copy verbatim)

Area 1 provinces: `dki-jakarta`, `jawa-barat`, `banten`

Area 2 provinces: `jawa-tengah`, `daerah-istimewa-yogyakarta`, `jawa-timur`, `bali`, `nusa-tenggara-barat`, `nusa-tenggara-timur`

Area 3 provinces: `kalimantan-barat`, `kalimantan-tengah`, `kalimantan-selatan`, `kalimantan-timur`, `kalimantan-utara`, `sulawesi-utara`, `sulawesi-tengah`, `sulawesi-selatan`, `sulawesi-tenggara`, `sulawesi-barat`, `gorontalo`, `maluku`, `maluku-utara`, `papua`, `papua-tengah`, `papua-selatan`, `papua-pegunungan`, `papua-barat`, `papua-barat-daya`

Area 4 provinces: `aceh`, `sumatera-utara`, `sumatera-barat`, `riau`, `jambi`, `sumatera-selatan`, `bengkulu`, `lampung`, `kepulauan-bangka-belitung`, `kepulauan-riau`

Jabodetabek kabupaten codes outside DKI: `32.01` (Bogor), `32.71` (Kota Bogor), `32.76` (Kota Depok), `32.16` (Bekasi), `32.75` (Kota Bekasi), `36.03` (Tangerang), `36.71` (Kota Tangerang), `36.74` (Kota Tangerang Selatan)

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/zonasi/geo/salesAreas.ts` **(new)** | The static table and the two pure resolvers. No React, no DOM, no database. |
| `lib/zonasi/geo/salesAreas.test.ts` **(new)** | The five invariants plus resolver behaviour. |
| `scripts/build-sarea-geo.ts` **(new)** | Merges three committed kabupaten files into one Area 1 collection. |
| `public/geo/sarea/area-1.json` **(generated, committed)** | 41 kabupaten features of DKI + Jabar + Banten. |
| `lib/zonasi/client/zoneSummary.ts` | Gains sales-area and Jabodetabek row builders and the grouping choice. |
| `lib/zonasi/client/useDrillDown.ts` | Gains the `salesArea` crumb, the `grup`/`sarea` params, and the geometry URL case. |
| `components/zonasi/ZoneSummaryCard.tsx` | Renders the grouping toggle in the band header. |
| `components/zonasi/Breadcrumb.tsx` | Renders the new crumb kind. |
| `components/zonasi/ZonaMap.tsx` | Frames and dims by a set of codes rather than by island specifically. |
| `components/zonasi/ZonasiScreen.tsx` | Scopes markers and routes clicks for the new crumb kind. |
| `lib/zonasi/analis/contract.ts` | Carries `salesAreaCode` in the view contract. |

### Deviation from the spec, and why

The spec says to extend `scripts/build-geo.ts`. Do **not**. That script downloads 283 MB of shapefiles and shells out to 7-Zip and mapshaper; its outputs are committed precisely so a normal checkout never runs it. The kabupaten features it produces are already in `public/geo/kab/*.json`, so Task 2 reads those three committed files instead. Same output, no download, runs in under a second. The spec's intent — one file, one request, `useGeometry` untouched — is preserved exactly.

---

## Task 1: Sales area taxonomy

**Files:**
- Create: `lib/zonasi/geo/salesAreas.ts`
- Test: `lib/zonasi/geo/salesAreas.test.ts`

**Interfaces:**
- Consumes: `public/geo/index.json` via `@/lib/zonasi/geo/areas` (`allAreas`), `ProvinceCode` from `@/lib/zonasi/types`.
- Produces:
  - `type SalesAreaCode = 'area-1' | 'area-2' | 'area-3' | 'area-4' | 'jabodetabek' | 'luar-jabodetabek'`
  - `interface SalesArea { code: SalesAreaCode; name: string; provinces: ProvinceCode[]; parent: SalesAreaCode | null; kabupaten: string[] | null }`
  - `allSalesAreas(): SalesArea[]` — the four top-level areas only, in code order.
  - `salesAreaByCode(code: string): SalesArea | null` — resolves all six.
  - `salesAreaOf(provinceCode: ProvinceCode): SalesArea | null` — one of the four.
  - `isJabodetabek(m: { provinceCode: string; kabCode: string | null }): boolean`
  - `JABODETABEK_KAB: ReadonlySet<string>` — the eight non-DKI codes.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/geo/salesAreas.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { allAreas } from './areas'
import {
  allSalesAreas, salesAreaByCode, salesAreaOf, isJabodetabek, JABODETABEK_KAB,
} from './salesAreas'

const provinceCodes = allAreas()
  .filter((a) => a.level === 'province')
  .map((a) => a.code)

describe('the sales area table', () => {
  it('covers all 38 provinces exactly once', () => {
    const seen = new Map<string, string>()
    for (const area of allSalesAreas()) {
      for (const p of area.provinces) {
        expect(seen.has(p), `${p} is in two areas`).toBe(false)
        seen.set(p, area.code)
      }
    }
    expect(seen.size).toBe(provinceCodes.length)
    const missing = provinceCodes.filter((p) => !seen.has(p))
    expect(missing, 'provinces belonging to no area').toEqual([])
  })

  it('names only provinces that exist in index.json', () => {
    const known = new Set(provinceCodes)
    const unknown = allSalesAreas()
      .flatMap((a) => a.provinces)
      .filter((p) => !known.has(p))
    expect(unknown).toEqual([])
  })

  it('offers exactly the four top-level areas for the national view', () => {
    expect(allSalesAreas().map((a) => a.code)).toEqual([
      'area-1', 'area-2', 'area-3', 'area-4',
    ])
  })

  it('keeps the Jabodetabek pair out of the national grouping', () => {
    expect(salesAreaByCode('jabodetabek')?.parent).toBe('area-1')
    expect(salesAreaByCode('luar-jabodetabek')?.parent).toBe('area-1')
    expect(allSalesAreas().some((a) => a.parent !== null)).toBe(false)
  })

  it('resolves a province to its area', () => {
    expect(salesAreaOf('banten')?.code).toBe('area-1')
    expect(salesAreaOf('daerah-istimewa-yogyakarta')?.code).toBe('area-2')
    expect(salesAreaOf('maluku-utara')?.code).toBe('area-3')
    expect(salesAreaOf('riau')?.code).toBe('area-4')
  })
})

describe('the Jabodetabek kabupaten set', () => {
  it('names only kabupaten that exist, under DKI, Jabar or Banten', () => {
    const byCode = new Map(allAreas().map((a) => [a.code, a]))
    for (const code of JABODETABEK_KAB) {
      const kab = byCode.get(code)
      expect(kab, `${code} is not in index.json`).toBeDefined()
      expect(kab!.level).toBe('kabupaten')
      expect(['dki-jakarta', 'jawa-barat', 'banten']).toContain(kab!.parentCode)
    }
  })

  it('stays inside Area 1', () => {
    const byCode = new Map(allAreas().map((a) => [a.code, a]))
    for (const code of JABODETABEK_KAB) {
      expect(salesAreaOf(byCode.get(code)!.parentCode!)?.code).toBe('area-1')
    }
  })
})

describe('isJabodetabek', () => {
  // DKI is wholly inside, so the province alone settles it — which is what
  // makes a DKI marker with no kabupaten classify correctly.
  it('accepts any DKI marker, even with no kabupaten', () => {
    expect(isJabodetabek({ provinceCode: 'dki-jakarta', kabCode: null })).toBe(true)
    expect(isJabodetabek({ provinceCode: 'dki-jakarta', kabCode: '31.74' })).toBe(true)
  })

  it('accepts a Jawa Barat member by its kabupaten', () => {
    expect(isJabodetabek({ provinceCode: 'jawa-barat', kabCode: '32.75' })).toBe(true)
  })

  it('accepts a Banten member by its kabupaten', () => {
    expect(isJabodetabek({ provinceCode: 'banten', kabCode: '36.74' })).toBe(true)
  })

  it('rejects a Jawa Barat kabupaten that is not in the set', () => {
    // Kota Bandung.
    expect(isJabodetabek({ provinceCode: 'jawa-barat', kabCode: '32.73' })).toBe(false)
  })

  // Conservative on purpose: Jabodetabek may understate, never overstate.
  it('rejects a Jawa Barat marker whose kabupaten is unknown', () => {
    expect(isJabodetabek({ provinceCode: 'jawa-barat', kabCode: null })).toBe(false)
  })

  it('rejects a marker from another area outright', () => {
    expect(isJabodetabek({ provinceCode: 'jawa-tengah', kabCode: null })).toBe(false)
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run lib/zonasi/geo/salesAreas.test.ts`

Expected: FAIL — `Cannot find module './salesAreas'`.

- [ ] **Step 3: Write the module**

Create `lib/zonasi/geo/salesAreas.ts`:

```ts
import type { ProvinceCode } from '@/lib/zonasi/types'

/**
 * The four sales areas, and the one grouping that crosses provincial lines.
 *
 * Named `SalesArea`, never `Area`: this codebase already uses `Area` for an
 * administrative unit (`AreaLevel` is province/kabupaten/kecamatan, and
 * `areaByCode` resolves one). A second meaning for the same word in the same
 * modules would be a standing invitation to bugs.
 *
 * Static rather than a database column, for the reason `islands.ts` is static:
 * this is a business grouping, not a geographic fact derivable from the
 * shipped GeoJSON. The risk is drift — a renamed or re-split province would
 * fall out silently — and that is answered by the invariant tests, which fail
 * the moment the 38 provinces are not covered exactly once.
 *
 * Areas and islands are two INDEPENDENT partitions of the same provinces, not
 * two levels of one tree: Area 3 spans four island groups, while Areas 1 and 2
 * split Jawa between them. Neither contains the other.
 */
export type SalesAreaCode =
  | 'area-1' | 'area-2' | 'area-3' | 'area-4'
  | 'jabodetabek' | 'luar-jabodetabek'

export interface SalesArea {
  code: SalesAreaCode
  name: string
  /** Provinces wholly inside. For the Jabodetabek pair this is the set of
   *  provinces they draw kabupaten from, not a claim to all of them. */
  provinces: ProvinceCode[]
  /** null for the four that partition the country. */
  parent: SalesAreaCode | null
  /** Set when membership is decided by kabupaten rather than by province. */
  kabupaten: string[] | null
}

/** The eight Jabodetabek kabupaten/kota outside DKI. DKI is whole, so it needs
 *  no codes here — see `isJabodetabek`. */
export const JABODETABEK_KAB: ReadonlySet<string> = new Set([
  '32.01', // Bogor
  '32.71', // Kota Bogor
  '32.76', // Kota Depok
  '32.16', // Bekasi
  '32.75', // Kota Bekasi
  '36.03', // Tangerang
  '36.71', // Kota Tangerang
  '36.74', // Kota Tangerang Selatan
])

const TOP_LEVEL: SalesArea[] = [
  {
    code: 'area-1',
    name: 'Area 1',
    provinces: ['dki-jakarta', 'jawa-barat', 'banten'],
    parent: null,
    kabupaten: null,
  },
  {
    code: 'area-2',
    name: 'Area 2',
    provinces: [
      'jawa-tengah', 'daerah-istimewa-yogyakarta', 'jawa-timur',
      'bali', 'nusa-tenggara-barat', 'nusa-tenggara-timur',
    ],
    parent: null,
    kabupaten: null,
  },
  {
    code: 'area-3',
    name: 'Area 3',
    provinces: [
      'kalimantan-barat', 'kalimantan-tengah', 'kalimantan-selatan',
      'kalimantan-timur', 'kalimantan-utara',
      'sulawesi-utara', 'sulawesi-tengah', 'sulawesi-selatan',
      'sulawesi-tenggara', 'sulawesi-barat', 'gorontalo',
      'maluku', 'maluku-utara',
      'papua', 'papua-tengah', 'papua-selatan', 'papua-pegunungan',
      'papua-barat', 'papua-barat-daya',
    ],
    parent: null,
    kabupaten: null,
  },
  {
    code: 'area-4',
    name: 'Area 4',
    provinces: [
      'aceh', 'sumatera-utara', 'sumatera-barat', 'riau', 'jambi',
      'sumatera-selatan', 'bengkulu', 'lampung',
      'kepulauan-bangka-belitung', 'kepulauan-riau',
    ],
    parent: null,
    kabupaten: null,
  },
]

/**
 * How Area 1 divides. Both halves are listed because a grouping must divide
 * its scope exhaustively — without "Luar Jabodetabek" the band's header would
 * not equal the sum of its own chips.
 */
const AREA_1_PARTS: SalesArea[] = [
  {
    code: 'jabodetabek',
    name: 'Jabodetabek',
    provinces: ['dki-jakarta', 'jawa-barat', 'banten'],
    parent: 'area-1',
    kabupaten: [...JABODETABEK_KAB],
  },
  {
    code: 'luar-jabodetabek',
    name: 'Luar Jabodetabek',
    provinces: ['jawa-barat', 'banten'],
    parent: 'area-1',
    kabupaten: null,
  },
]

const BY_CODE = new Map<string, SalesArea>(
  [...TOP_LEVEL, ...AREA_1_PARTS].map((a) => [a.code, a]),
)

const BY_PROVINCE = new Map<string, SalesArea>()
for (const area of TOP_LEVEL) {
  for (const p of area.provinces) BY_PROVINCE.set(p, area)
}

/** The four that partition Indonesia. The Jabodetabek pair is deliberately
 *  absent: it divides Area 1, not the country. */
export function allSalesAreas(): SalesArea[] {
  return TOP_LEVEL
}

export function salesAreaByCode(code: string): SalesArea | null {
  return BY_CODE.get(code) ?? null
}

export function salesAreaOf(provinceCode: ProvinceCode): SalesArea | null {
  return BY_PROVINCE.get(provinceCode) ?? null
}

/**
 * Whether a marker sits in Jabodetabek.
 *
 * Province first, because DKI is wholly inside — which is what lets a DKI
 * marker classify correctly even when the kabupaten lookup found nothing. A
 * Jawa Barat or Banten marker with no `kabCode` answers false: it is counted
 * in "Luar Jabodetabek" rather than claimed without evidence, so this can
 * understate Jabodetabek and never overstate it.
 */
export function isJabodetabek(
  m: { provinceCode: string; kabCode: string | null },
): boolean {
  if (m.provinceCode === 'dki-jakarta') return true
  if (m.provinceCode !== 'jawa-barat' && m.provinceCode !== 'banten') return false
  return m.kabCode !== null && JABODETABEK_KAB.has(m.kabCode)
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `npx vitest run lib/zonasi/geo/salesAreas.test.ts`

Expected: PASS, 11 tests.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`

Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/geo/salesAreas.ts lib/zonasi/geo/salesAreas.test.ts
git commit -F - <<'MSG'
feat(geo): name the four sales areas, and Jabodetabek inside Area 1

The map groups Indonesia by island, which is geography, not how sales is
run. Areas cut across islands — Area 3 spans four island groups, Areas 1
and 2 split Jawa — so this is a second, independent partition of the same
38 provinces rather than a level of the existing tree.

The invariant test is what makes the table trustworthy: a province
dropped or claimed twice fails the build rather than quietly skewing
every total derived from it.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
```

---

## Task 2: Area 1 kabupaten geometry

**Files:**
- Create: `scripts/build-sarea-geo.ts`
- Create (generated, committed): `public/geo/sarea/area-1.json`
- Modify: `package.json` — add the `build:sarea-geo` script
- Test: `lib/zonasi/geo/salesAreas.test.ts` (append invariant 5)

**Interfaces:**
- Consumes: `JABODETABEK_KAB` and `salesAreaByCode` from Task 1; the committed `public/geo/kab/{dki-jakarta,jawa-barat,banten}.json`.
- Produces: `public/geo/sarea/area-1.json`, a `FeatureCollection` whose features carry `properties: { code, name, parentCode }` — the same property shape every other kabupaten file uses, so `codeOfFeature` needs no new case.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/geo/salesAreas.test.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'

describe('the generated Area 1 geometry', () => {
  const file = path.resolve(process.cwd(), 'public/geo/sarea/area-1.json')

  it('exists, so the map is never asked to frame an unbuilt polygon', () => {
    expect(fs.existsSync(file), 'run: npm run build:sarea-geo').toBe(true)
  })

  it('holds every kabupaten of Area 1, not just the Jabodetabek ones', () => {
    const fc = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      features: { properties: { code: string; parentCode: string } }[]
    }
    const parents = new Set(fc.features.map((f) => f.properties.parentCode))
    expect([...parents].sort()).toEqual(['banten', 'dki-jakarta', 'jawa-barat'])

    // "Luar Jabodetabek" needs the other 27, which is why the file is the
    // whole of Area 1 rather than the 14 Jabodetabek features.
    const codes = new Set(fc.features.map((f) => f.properties.code))
    for (const code of JABODETABEK_KAB) {
      expect(codes.has(code), `${code} missing from the generated file`).toBe(true)
    }
    expect(codes.size).toBeGreaterThan(JABODETABEK_KAB.size + 6)
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run lib/zonasi/geo/salesAreas.test.ts -t "generated Area 1"`

Expected: FAIL — `expected false to be true`, with the hint `run: npm run build:sarea-geo`.

- [ ] **Step 3: Write the build script**

Create `scripts/build-sarea-geo.ts`:

```ts
/**
 * Merges the committed per-province kabupaten slices into one collection per
 * sales area that needs a kabupaten-level view.
 *
 *   npm run build:sarea-geo
 *
 * Only Area 1 needs one, because Jabodetabek is the only grouping that crosses
 * provincial lines — its 14 members live in three different files, while
 * `geometryUrl` is built on one file per view.
 *
 * It reads `public/geo/kab/*.json` rather than the shapefiles, so unlike
 * `build-geo.ts` it needs no 283MB download and no 7-Zip. Those files are
 * committed precisely so a normal checkout never runs that script.
 *
 * The whole of Area 1 is emitted, not just the Jabodetabek features: the
 * "Luar Jabodetabek" view needs the other 27, and a 14-feature file would have
 * left half the problem with the same multi-file fetch it was meant to avoid.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { salesAreaByCode } from '../lib/zonasi/geo/salesAreas'

type Props = Record<string, string>
type Collection = FeatureCollection<Geometry, Props>

const ROOT = process.cwd()
const KAB = path.join(ROOT, 'public', 'geo', 'kab')
const OUT = path.join(ROOT, 'public', 'geo', 'sarea')

function main(): void {
  const area = salesAreaByCode('area-1')
  if (!area) throw new Error('area-1 is not in the sales area table')

  fs.mkdirSync(OUT, { recursive: true })

  const features: Feature<Geometry, Props>[] = []
  for (const province of area.provinces) {
    const file = path.join(KAB, `${province}.json`)
    if (!fs.existsSync(file)) {
      throw new Error(`missing ${path.relative(ROOT, file)} — run: npm run build:geo`)
    }
    const fc = JSON.parse(fs.readFileSync(file, 'utf-8')) as Collection
    features.push(...fc.features)
  }

  const dest = path.join(OUT, 'area-1.json')
  fs.writeFileSync(dest, JSON.stringify({ type: 'FeatureCollection', features }))
  console.log(
    `${path.relative(ROOT, dest)}: ${features.length} kabupaten ` +
    `from ${area.provinces.join(', ')}`,
  )
}

main()
```

- [ ] **Step 4: Add the npm script**

In `package.json`, inside `"scripts"`, directly after the `"build:geo"` line:

```json
    "build:sarea-geo": "tsx --env-file-if-exists=.env scripts/build-sarea-geo.ts",
```

- [ ] **Step 5: Generate the file**

Run: `npm run build:sarea-geo`

Expected: `public/geo/sarea/area-1.json: 41 kabupaten from dki-jakarta, jawa-barat, banten`

- [ ] **Step 6: Run the test and watch it pass**

Run: `npx vitest run lib/zonasi/geo/salesAreas.test.ts`

Expected: PASS, 13 tests.

- [ ] **Step 7: Commit**

```bash
git add scripts/build-sarea-geo.ts public/geo/sarea/area-1.json package.json lib/zonasi/geo/salesAreas.test.ts
git commit -F - <<'MSG'
feat(geo): build one Area 1 kabupaten collection for Jabodetabek

Jabodetabek's 14 members live in three kabupaten files, while the
geometry loader is built on one file per view. Merging them ahead of time
keeps that loader untouched.

The file holds all 41 kabupaten of Area 1 rather than the 14, because
"Luar Jabodetabek" needs the other 27 — a 14-feature file would have
solved half the problem and left the rest with the multi-file fetch it
was meant to avoid.

Built from the committed slices, not the shapefiles, so regenerating
costs a second instead of a 283MB download.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
```

---

## Task 3: Grouping rows in the zone summary

**Files:**
- Modify: `lib/zonasi/client/zoneSummary.ts`
- Test: `lib/zonasi/client/zoneSummary.test.ts` (exists — append)

**Interfaces:**
- Consumes: `allSalesAreas`, `salesAreaByCode`, `salesAreaOf`, `isJabodetabek` (Task 1); `DrillState` (Task 4 adds `salesAreaCode` and `grouping` — define them in Task 4 first if executing in order, or add the two fields to the local type here and let Task 4 widen them).
- Produces:
  - `ZoneRow.kind` widens to `'island' | 'area' | 'salesArea'`.
  - `ZoneSummary.groupings: { code: 'area' | 'pulau' | 'provinsi' | 'jabodetabek'; label: string }[]` — empty when there is nothing to choose.
  - `ZoneSummary.grouping: string` — which one is active.

> **Note for the executor:** this task depends on `DrillState` gaining two fields. If you are running tasks strictly in order, do Task 4 Step 3 first, then return here. The two tasks are split because they are separately reviewable, not because they are independent.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/client/zoneSummary.test.ts`:

```ts
import { buildZoneSummary } from './zoneSummary'
import type { Marker } from '@/lib/zonasi/query/summarize'
import type { DrillState } from './useDrillDown'

/** A marker carrying only what the groupings read. */
function mk(
  provinceCode: string,
  over: Partial<Marker> = {},
): Marker {
  return {
    id: `m:${provinceCode}:${Math.random()}`,
    kind: 'prospect', name: 'TOKO', lat: 0, lng: 0,
    provinceCode, kabCode: null, kecCode: null, located: 'exact',
    city: null, source: 'place', origin: 'scrape', state: 'prospect-none',
    matchReason: null, matchMetres: null, placeId: 'p', customerId: null,
    customerCode: null, placeKind: 'retail', address: null, phone: null,
    website: null, rating: null, ratingCount: null, rawTypes: [],
    approximate: false, needsReview: false, score: null,
    visitVerdict: null, visitReason: null,
    ...over,
  } as Marker
}

const national = (over: Partial<DrillState> = {}): DrillState => ({
  level: 'province', areaCode: null, islandCode: null,
  salesAreaCode: null, grouping: 'area', trail: [], ...over,
})

describe('the national grouping', () => {
  const markers = [
    mk('dki-jakarta'),
    mk('jawa-tengah'),
    mk('kalimantan-barat'),
    mk('riau'),
    mk('maluku-utara'),
  ]

  it('shows the four areas by default', () => {
    const s = buildZoneSummary({ markers, drill: national() })
    expect(s.levelNoun).toBe('Area')
    expect(s.rows.map((r) => r.code).sort()).toEqual([
      'area-1', 'area-2', 'area-3', 'area-4',
    ])
    expect(s.rows.every((r) => r.kind === 'salesArea')).toBe(true)
  })

  it('still shows the seven islands when that grouping is chosen', () => {
    const s = buildZoneSummary({ markers, drill: national({ grouping: 'pulau' }) })
    expect(s.levelNoun).toBe('Pulau')
    expect(s.rows).toHaveLength(7)
  })

  // The property the whole design rests on: two ways of cutting the same
  // country must report the same country.
  it('reports the same totals whichever grouping is chosen', () => {
    const byArea = buildZoneSummary({ markers, drill: national() })
    const byIsland = buildZoneSummary({ markers, drill: national({ grouping: 'pulau' }) })
    expect(byArea.totals).toEqual(byIsland.totals)
    expect(byArea.totals.prospects).toBe(5)
  })

  it('offers both groupings to choose between', () => {
    const s = buildZoneSummary({ markers, drill: national() })
    expect(s.groupings.map((g) => g.code)).toEqual(['area', 'pulau'])
    expect(s.grouping).toBe('area')
  })
})

describe('an open sales area', () => {
  const markers = [
    mk('dki-jakarta'),
    mk('jawa-barat', { kabCode: '32.75' }),  // Kota Bekasi — Jabodetabek
    mk('jawa-barat', { kabCode: '32.73' }),  // Kota Bandung — outside
    mk('banten', { kabCode: '36.74' }),      // Tangsel — Jabodetabek
    mk('jawa-tengah'),                        // Area 2, must not leak in
  ]

  it('breaks Area 1 into its provinces', () => {
    const s = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'area-1' }),
    })
    expect(s.title).toBe('Area 1')
    expect(s.rows.map((r) => r.code).sort()).toEqual([
      'banten', 'dki-jakarta', 'jawa-barat',
    ])
    expect(s.totals.prospects).toBe(4)
  })

  it('offers the Jabodetabek grouping only inside Area 1', () => {
    const one = buildZoneSummary({ markers, drill: national({ salesAreaCode: 'area-1' }) })
    expect(one.groupings.map((g) => g.code)).toEqual(['provinsi', 'jabodetabek'])

    const two = buildZoneSummary({ markers, drill: national({ salesAreaCode: 'area-2' }) })
    expect(two.groupings).toEqual([])
  })

  it('splits Area 1 into Jabodetabek and the rest', () => {
    const s = buildZoneSummary({
      markers,
      drill: national({ salesAreaCode: 'area-1', grouping: 'jabodetabek' }),
    })
    const by = new Map(s.rows.map((r) => [r.code, r.prospects]))
    expect(by.get('jabodetabek')).toBe(3)       // DKI + Kota Bekasi + Tangsel
    expect(by.get('luar-jabodetabek')).toBe(1)  // Kota Bandung
  })

  // Exhaustive, which is why the header can be trusted.
  it('adds up to the same Area 1 either way', () => {
    const byProvince = buildZoneSummary({ markers, drill: national({ salesAreaCode: 'area-1' }) })
    const bySplit = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'area-1', grouping: 'jabodetabek' }),
    })
    expect(bySplit.totals).toEqual(byProvince.totals)
  })

  it('breaks Jabodetabek into its kabupaten', () => {
    const s = buildZoneSummary({
      markers, drill: national({ salesAreaCode: 'jabodetabek' }),
    })
    expect(s.title).toBe('Jabodetabek')
    expect(s.levelNoun).toBe('Kabupaten/Kota')
    expect(s.rows.some((r) => r.code === '32.75')).toBe(true)
    expect(s.rows.some((r) => r.code === '32.73')).toBe(false)
  })
})

describe('markers no polygon claimed', () => {
  it('leaves them out of every grouping', () => {
    const s = buildZoneSummary({
      markers: [mk('dki-jakarta'), mk('dki-jakarta', { located: 'none' })],
      drill: national(),
    })
    expect(s.totals.prospects).toBe(1)
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run lib/zonasi/client/zoneSummary.test.ts`

Expected: FAIL — `salesAreaCode` is not a property of `DrillState`, and `s.groupings` is undefined.

- [ ] **Step 3: Extend the module**

In `lib/zonasi/client/zoneSummary.ts`:

Add to the imports:

```ts
import {
  allSalesAreas, salesAreaByCode, salesAreaOf, isJabodetabek, JABODETABEK_KAB,
} from '@/lib/zonasi/geo/salesAreas'
import type { SalesArea } from '@/lib/zonasi/geo/salesAreas'
```

Widen `ZoneRow.kind` and extend `ZoneSummary`:

```ts
export interface ZoneRow {
  code: string
  name: string
  kind: 'island' | 'area' | 'salesArea'
  prospects: number
  customers: number
  whitespace: boolean
  share: number
}

/** A way of dividing the open scope. Every one of them divides it
 *  exhaustively, which is what lets the header's totals equal the sum of the
 *  chips below it whichever is selected. */
export interface Grouping {
  code: 'area' | 'pulau' | 'provinsi' | 'jabodetabek'
  label: string
}

export interface ZoneSummary {
  title: string
  levelNoun: string
  totals: { prospects: number; customers: number; coverage: number }
  rows: ZoneRow[]
  /** Empty when there is nothing to choose, so the toggle is not rendered. */
  groupings: Grouping[]
  grouping: Grouping['code'] | null
}
```

Add the row builders, beside `islandRows`:

```ts
/** Count markers into buckets, dropping the ones no polygon claimed. */
function tally(
  markers: Marker[], bucketOf: (m: Marker) => string | null,
): Map<string, { customers: number; prospects: number }> {
  const counts = new Map<string, { customers: number; prospects: number }>()
  for (const m of markers) {
    // A marker no polygon claimed cannot move a territory.
    if (m.located === 'none') continue
    const bucket = bucketOf(m)
    if (!bucket) continue
    const c = counts.get(bucket) ?? { customers: 0, prospects: 0 }
    if (m.kind === 'customer') c.customers += 1
    else c.prospects += 1
    counts.set(bucket, c)
  }
  return counts
}

function rowOf(
  code: string, name: string, kind: ZoneRow['kind'],
  c: { customers: number; prospects: number } | undefined,
): ZoneRow {
  const n = c ?? { customers: 0, prospects: 0 }
  return {
    code, name, kind,
    prospects: n.prospects,
    customers: n.customers,
    whitespace: n.prospects > 0 && n.customers === 0,
    share: 0,
  }
}

/** Roll the whole country up to the four sales areas. */
function salesAreaRows(markers: Marker[]): ZoneRow[] {
  const counts = tally(markers, (m) => salesAreaOf(m.provinceCode)?.code ?? null)
  return allSalesAreas().map((a) => rowOf(a.code, a.name, 'salesArea', counts.get(a.code)))
}

/**
 * Area 1, split the way the business thinks of it.
 *
 * Both halves, always: without "Luar Jabodetabek" this grouping would not be
 * exhaustive and the header would disagree with its own chips. The rejected
 * alternative was a Jabodetabek chip beside DKI, Jabar and Banten — which
 * counts every DKI marker twice.
 */
function jabodetabekRows(markers: Marker[], area: SalesArea): ZoneRow[] {
  const inArea = markers.filter((m) => area.provinces.includes(m.provinceCode))
  const counts = tally(inArea, (m) => (isJabodetabek(m) ? 'jabodetabek' : 'luar-jabodetabek'))
  return [
    rowOf('jabodetabek', 'Jabodetabek', 'salesArea', counts.get('jabodetabek')),
    rowOf('luar-jabodetabek', 'Luar Jabodetabek', 'salesArea', counts.get('luar-jabodetabek')),
  ]
}

/** The kabupaten of one half of Area 1, as its own list. */
function salesAreaKabRows(markers: Marker[], area: SalesArea): ZoneRow[] {
  const wanted = area.code === 'jabodetabek'
  const inHalf = markers.filter(
    (m) => area.provinces.includes(m.provinceCode) && isJabodetabek(m) === wanted,
  )
  const counts = tally(inHalf, (m) => m.kabCode)
  return [...counts.keys()]
    .map((code) => rowOf(code, areaByCode(code)?.name ?? code, 'area', counts.get(code)))
}

/** The member provinces of one sales area. */
function salesAreaProvinceRows(markers: Marker[], area: SalesArea): ZoneRow[] {
  const inArea = new Set(area.provinces)
  return summarize(markers, 'province', null)
    .filter((a) => inArea.has(a.code))
    .map(toRow)
}
```

Replace the branching inside `buildZoneSummary` — everything from `let rows: ZoneRow[]` up to `rows.sort(byOpportunity)` — with:

```ts
  let rows: ZoneRow[]
  let title: string
  let levelNoun: string
  let groupings: Grouping[] = []
  let grouping: Grouping['code'] | null = null

  const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null

  if (drill.areaCode !== null) {
    rows = summarize(markers, drill.level, drill.areaCode).map(toRow)
    title = areaByCode(drill.areaCode)?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN[drill.level]
  } else if (salesArea?.parent) {
    // One half of Area 1: its children are kabupaten, not provinces, because
    // Jabodetabek crosses three of them.
    rows = salesAreaKabRows(markers, salesArea)
    title = salesArea.name
    levelNoun = LEVEL_NOUN.kabupaten
  } else if (salesArea) {
    const split = drill.grouping === 'jabodetabek'
    rows = split
      ? jabodetabekRows(markers, salesArea)
      : salesAreaProvinceRows(markers, salesArea)
    title = salesArea.name
    levelNoun = split ? 'Bagian' : LEVEL_NOUN.province
    // Offered only where a second way of dividing exists.
    if (salesArea.code === 'area-1') {
      groupings = [
        { code: 'provinsi', label: 'Provinsi' },
        { code: 'jabodetabek', label: 'Jabodetabek' },
      ]
      grouping = split ? 'jabodetabek' : 'provinsi'
    }
  } else if (drill.islandCode !== null) {
    const island = islandByCode(drill.islandCode)
    const inIsland = new Set(island?.provinces ?? [])
    rows = summarize(markers, 'province', null)
      .filter((a) => inIsland.has(a.code))
      .map(toRow)
    title = island?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN.province
  } else {
    const byIsland = drill.grouping === 'pulau'
    rows = byIsland ? islandRows(markers) : salesAreaRows(markers)
    title = 'Indonesia'
    levelNoun = byIsland ? 'Pulau' : 'Area'
    groupings = [
      { code: 'area', label: 'Area' },
      { code: 'pulau', label: 'Pulau' },
    ]
    grouping = byIsland ? 'pulau' : 'area'
  }
```

Then extend the returned object with `groupings` and `grouping`:

```ts
  return {
    title,
    levelNoun,
    totals: {
      prospects,
      customers,
      coverage: found === 0 ? 0 : Math.round((customers / found) * 100),
    },
    rows,
    groupings,
    grouping,
  }
```

Finally, remove the now-duplicated body of `islandRows` by rewriting it on `tally`:

```ts
/** Roll the whole country up to the seven islands. */
function islandRows(markers: Marker[]): ZoneRow[] {
  const counts = tally(markers, (m) => islandOf(m.provinceCode)?.code ?? null)
  return allIslands().map((i) => rowOf(i.code, i.name, 'island', counts.get(i.code)))
}
```

- [ ] **Step 4: Run the tests and watch them pass**

Run: `npx vitest run lib/zonasi/client/zoneSummary.test.ts`

Expected: PASS — the pre-existing tests plus 11 new ones. If a pre-existing test fails on the new `groupings` field, that test asserted on the whole summary object; narrow it to the fields it means.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/client/zoneSummary.ts lib/zonasi/client/zoneSummary.test.ts
git commit -F - <<'MSG'
feat(band): divide the open scope by area as well as by island

A grouping is a way of dividing the scope on screen, and every grouping
divides it exhaustively. That is the whole invariant: because no marker
falls outside the chips, the header's totals equal their sum whichever
grouping is selected, and the test that proves it compares the four areas
against the seven islands over the same markers.

"Luar Jabodetabek" exists for that reason alone. The rejected alternative
put a Jabodetabek chip beside DKI, Jabar and Banten, which counts every
DKI marker twice.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
```

---

## Task 4: Drill state and the URL contract

**Files:**
- Modify: `lib/zonasi/client/useDrillDown.ts`
- Test: `lib/zonasi/client/useDrillDown.test.ts` (exists — append)

**Interfaces:**
- Consumes: Task 1's `salesAreaByCode`, `salesAreaOf`, `isJabodetabek`, `SalesAreaCode`.
- Produces:
  - `Crumb` gains `{ kind: 'salesArea'; code: SalesAreaCode; name: string }`.
  - `DrillState` gains `salesAreaCode: SalesAreaCode | null` and `grouping: 'area' | 'pulau' | 'provinsi' | 'jabodetabek'`.
  - `geometryUrl(level, parentCode, salesAreaCode?)` gains a third optional parameter.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/client/useDrillDown.test.ts`:

```ts
import { readDrill, geometryUrl, crumbName } from './useDrillDown'

const read = (q: string) => readDrill(new URLSearchParams(q))

describe('readDrill and sales areas', () => {
  it('defaults the national view to the area grouping', () => {
    const d = read('')
    expect(d.grouping).toBe('area')
    expect(d.salesAreaCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('reads the island grouping when asked for it', () => {
    expect(read('grup=pulau').grouping).toBe('pulau')
  })

  it('opens a sales area with a crumb of its own', () => {
    const d = read('sarea=area-2')
    expect(d.salesAreaCode).toBe('area-2')
    expect(d.islandCode).toBeNull()
    expect(d.trail.map(crumbName)).toEqual(['Area 2'])
  })

  it('opens Jabodetabek below Area 1', () => {
    const d = read('sarea=jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 1', 'Jabodetabek'])
    expect(d.level).toBe('kabupaten')
  })

  it('reads the Jabodetabek grouping inside Area 1', () => {
    expect(read('sarea=area-1&grup=jabodetabek').grouping).toBe('jabodetabek')
  })

  // A shared link carrying a dead code must still open the map.
  it('degrades an unknown sales area to the national view', () => {
    expect(read('sarea=area-9').salesAreaCode).toBeNull()
  })

  it('lets the sales area win when a link carries an island too', () => {
    const d = read('sarea=area-4&island=jawa')
    expect(d.salesAreaCode).toBe('area-4')
    expect(d.islandCode).toBeNull()
  })

  it('still opens a legacy island link', () => {
    const d = read('island=sumatera')
    expect(d.islandCode).toBe('sumatera')
    expect(d.salesAreaCode).toBeNull()
    expect(d.trail.map(crumbName)).toEqual(['Sumatera'])
  })
})

describe('readDrill below a sales area', () => {
  it('heads the trail with the area a drilled province belongs to', () => {
    const d = read('level=kabupaten&area=jawa-timur')
    expect(d.trail.map(crumbName)).toEqual(['Area 2', 'Jawa Timur'])
  })

  it('heads it with the island instead when that grouping is chosen', () => {
    const d = read('level=kabupaten&area=jawa-timur&grup=pulau')
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Timur'])
  })

  // Arrived via Jabodetabek, so the province is not a step the user took.
  it('replaces the province crumb when the route went through Jabodetabek', () => {
    const d = read('level=kecamatan&area=32.75&sarea=jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 1', 'Jabodetabek', 'Kota Bekasi'])
  })

  it('ignores a Jabodetabek claim the drilled area contradicts', () => {
    // Kota Bandung is not in Jabodetabek.
    const d = read('level=kecamatan&area=32.73&sarea=jabodetabek')
    expect(d.trail.map(crumbName)).toEqual(['Area 1', 'Jawa Barat', 'Kota Bandung'])
  })
})

describe('geometryUrl', () => {
  it('is unchanged for administrative levels', () => {
    expect(geometryUrl('province', null)).toBe('/geo/indonesia-provinces.json')
    expect(geometryUrl('kabupaten', 'jawa-barat')).toBe('/geo/kab/jawa-barat.json')
    expect(geometryUrl('kecamatan', '32.75')).toBe('/geo/kec/32.75.json')
  })

  // Both halves read the same file and differ only in which is kept bright.
  it('sends both halves of Area 1 to the generated collection', () => {
    expect(geometryUrl('kabupaten', null, 'jabodetabek')).toBe('/geo/sarea/area-1.json')
    expect(geometryUrl('kabupaten', null, 'luar-jabodetabek')).toBe('/geo/sarea/area-1.json')
  })

  it('keeps a top-level area on the province map, which is what it frames', () => {
    expect(geometryUrl('province', null, 'area-3')).toBe('/geo/indonesia-provinces.json')
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run lib/zonasi/client/useDrillDown.test.ts`

Expected: FAIL — `d.grouping` is undefined.

- [ ] **Step 3: Extend the module**

In `lib/zonasi/client/useDrillDown.ts`:

Add the imports:

```ts
import {
  salesAreaByCode, salesAreaOf, isJabodetabek, type SalesAreaCode,
} from '@/lib/zonasi/geo/salesAreas'
```

Widen `Crumb` and `crumbName`:

```ts
export type Crumb =
  | { kind: 'island'; code: IslandCode; name: string }
  | { kind: 'salesArea'; code: SalesAreaCode; name: string }
  | { kind: 'area'; area: Area }

export function crumbName(c: Crumb): string {
  return c.kind === 'area' ? c.area.name : c.name
}

export function crumbKey(c: Crumb): string {
  return c.kind === 'area' ? `area:${c.area.code}` : `${c.kind}:${c.code}`
}
```

Widen `DrillState` and the national default:

```ts
export type GroupingCode = 'area' | 'pulau' | 'provinsi' | 'jabodetabek'

export interface DrillState {
  level: AreaLevel
  areaCode: string | null
  islandCode: IslandCode | null
  /** The sales area framing the view. Mutually exclusive with islandCode. */
  salesAreaCode: SalesAreaCode | null
  /** Which way the open scope is divided. Carried in the URL because it is a
   *  one-bit display choice, not a fact that can be derived from what is open. */
  grouping: GroupingCode
  trail: Crumb[]
}

const NATIONAL: DrillState = {
  level: 'province', areaCode: null, islandCode: null,
  salesAreaCode: null, grouping: 'area', trail: [],
}

function salesAreaCrumb(code: SalesAreaCode, name: string): Crumb {
  return { kind: 'salesArea', code, name }
}

function readGrouping(params: URLSearchParams): GroupingCode {
  const raw = params.get('grup')
  return raw === 'pulau' || raw === 'provinsi' || raw === 'jabodetabek' ? raw : 'area'
}
```

Replace the body of `readDrill` with:

```ts
export function readDrill(params: URLSearchParams): DrillState {
  const grouping = readGrouping(params)
  const rawLevel = params.get('level')
  const areaCode = params.get('area')
  const drilled = Boolean(rawLevel && rawLevel !== 'province' && areaCode)
  const salesArea = salesAreaByCode(params.get('sarea') ?? '')

  if (!drilled) {
    if (salesArea) {
      // A half of Area 1 lists kabupaten directly; the four top-level areas
      // list provinces, exactly as an island does.
      const half = salesArea.parent !== null
      const parent = half ? salesAreaByCode(salesArea.parent!) : null
      return {
        level: half ? 'kabupaten' : 'province',
        areaCode: null,
        islandCode: null,
        salesAreaCode: salesArea.code,
        grouping,
        trail: [
          ...(parent ? [salesAreaCrumb(parent.code, parent.name)] : []),
          salesAreaCrumb(salesArea.code, salesArea.name),
        ],
      }
    }
    // The island is a real view of its own, one step below the nation.
    const island = islandByCode(params.get('island') ?? '')
    if (!island) return { ...NATIONAL, grouping }
    return {
      level: 'province',
      areaCode: null,
      islandCode: island.code,
      salesAreaCode: null,
      grouping,
      trail: [islandCrumb(island.code, island.name)],
    }
  }

  const parent = areaByCode(areaCode!)
  if (!parent) return { ...NATIONAL, grouping }

  // The level must be exactly what this parent can contain.
  if (childLevel(parent.level) !== rawLevel) return { ...NATIONAL, grouping }

  const areas = [...ancestorsOf(areaCode!), parent]
  // ancestorsOf is root-first, so the province is the first entry — or the
  // parent itself, when a province is what was drilled.
  const province = areas[0]

  // Arriving through Jabodetabek means the province was never a step the user
  // took, so it is replaced rather than added. Verified against the drilled
  // area, so a hand-edited URL cannot claim a route it did not take.
  const viaHalf =
    salesArea?.parent === 'area-1' &&
    isJabodetabek({
      provinceCode: province.code,
      kabCode: parent.level === 'kabupaten' ? parent.code : null,
    }) === (salesArea.code === 'jabodetabek')

  const island = islandOf(province.code)
  const area = salesAreaOf(province.code)

  const head: Crumb[] =
    grouping === 'pulau'
      ? island ? [islandCrumb(island.code, island.name)] : []
      : area ? [salesAreaCrumb(area.code, area.name)] : []

  const body: Crumb[] = viaHalf
    ? [
        salesAreaCrumb(salesArea!.code, salesArea!.name),
        ...areas.slice(1).map((a): Crumb => ({ kind: 'area', area: a })),
      ]
    : areas.map((a): Crumb => ({ kind: 'area', area: a }))

  return {
    level: rawLevel as AreaLevel,
    areaCode,
    islandCode: island?.code ?? null,
    salesAreaCode: viaHalf ? salesArea!.code : area?.code ?? null,
    grouping,
    trail: [...head, ...body],
  }
}
```

Extend `geometryUrl`:

```ts
export function geometryUrl(
  level: AreaLevel,
  parentCode: string | null,
  salesAreaCode?: SalesAreaCode | null,
): string {
  // Both halves of Area 1 read one generated collection and differ only in
  // which half is kept bright, so the two views cannot drift apart.
  const salesArea = salesAreaCode ? salesAreaByCode(salesAreaCode) : null
  if (salesArea?.parent) return `/geo/sarea/${salesArea.parent}.json`

  if (level === 'province') return '/geo/indonesia-provinces.json'
  if (level === 'kabupaten') return `/geo/kab/${parentCode}.json`
  return `/geo/kec/${parentCode}.json`
}
```

Update the `useGeometry` signature to pass it through:

```ts
export function useGeometry(
  level: AreaLevel,
  parentCode: string | null,
  salesAreaCode?: SalesAreaCode | null,
) {
  const url = geometryUrl(level, parentCode, salesAreaCode)
```

- [ ] **Step 4: Run the tests and watch them pass**

Run: `npx vitest run lib/zonasi/client/useDrillDown.test.ts`

Expected: PASS — pre-existing tests plus 15 new ones.

- [ ] **Step 5: Run Task 3's tests too**

Run: `npx vitest run lib/zonasi/client`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/client/useDrillDown.ts lib/zonasi/client/useDrillDown.test.ts
git commit -F - <<'MSG'
feat(drill): carry the sales area and the chosen grouping in the URL

`sarea` and `grup` join `island`, which keeps its meaning so every link
already shared still opens. A sales area and an island cannot both frame
one view, so the sales area wins and the island is dropped rather than
letting two framings disagree.

Below a sales area the trail is derived from the drilled province, the
way the island already is. Jabodetabek is the exception that cannot be
derived — a kabupaten alone does not say which route reached it — so it
is carried, and verified against the drilled area so a hand-edited URL
cannot claim a route it did not take.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
```

---

## Task 5: The grouping toggle and the breadcrumb

**Files:**
- Modify: `components/zonasi/ZoneSummaryCard.tsx`
- Modify: `components/zonasi/Breadcrumb.tsx`
- Test: `components/zonasi/ZoneSummaryCard.test.ts` (create)

**Interfaces:**
- Consumes: `ZoneSummary.groupings` / `.grouping` (Task 3), `crumbKey` (Task 4).
- Produces: `ZoneSummaryCard` gains an `onGrouping: (code: Grouping['code']) => void` prop.

- [ ] **Step 1: Write the failing test**

Create `components/zonasi/ZoneSummaryCard.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { ZoneSummaryCard } from './ZoneSummaryCard'
import type { ZoneSummary } from '@/lib/zonasi/client/zoneSummary'

const summary = (over: Partial<ZoneSummary> = {}): ZoneSummary => ({
  title: 'Indonesia',
  levelNoun: 'Area',
  totals: { prospects: 10, customers: 2, coverage: 17 },
  rows: [{
    code: 'area-1', name: 'Area 1', kind: 'salesArea',
    prospects: 10, customers: 2, whitespace: false, share: 1,
  }],
  groupings: [
    { code: 'area', label: 'Area' },
    { code: 'pulau', label: 'Pulau' },
  ],
  grouping: 'area',
  ...over,
})

const html = (s: ZoneSummary) =>
  renderToStaticMarkup(createElement(ZoneSummaryCard, {
    summary: s, paneOpen: false, onPick: () => {}, onGrouping: () => {},
  }))

describe('the grouping toggle', () => {
  it('offers both ways of dividing the country', () => {
    const out = html(summary())
    expect(out).toContain('Area')
    expect(out).toContain('Pulau')
  })

  it('marks the active grouping for assistive tech, not by colour alone', () => {
    expect(html(summary())).toContain('aria-pressed="true"')
  })

  // Nothing to choose between is not a choice worth rendering.
  it('renders no toggle where only one grouping exists', () => {
    const out = html(summary({ groupings: [], grouping: null }))
    expect(out).not.toContain('aria-pressed')
  })

  it('names the toggle so it is not an unlabelled pair of buttons', () => {
    expect(html(summary())).toContain('Kelompokkan')
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run components/zonasi/ZoneSummaryCard.test.ts`

Expected: FAIL — `onGrouping` is not a prop, and no `aria-pressed` is rendered.

- [ ] **Step 3: Render the toggle**

In `components/zonasi/ZoneSummaryCard.tsx`:

Widen the import and the props:

```ts
import type { Grouping, ZoneRow, ZoneSummary } from '@/lib/zonasi/client/zoneSummary'

export function ZoneSummaryCard({
  summary, paneOpen, onPick, onGrouping,
}: {
  summary: ZoneSummary
  paneOpen: boolean
  onPick: (row: ZoneRow) => void
  onGrouping: (code: Grouping['code']) => void
}) {
```

Inside the 196px header column, directly after the `summary.title` span and before the `aria-live` totals span, add:

```tsx
        {summary.groupings.length > 0 && (
          <div
            role="group"
            aria-label="Kelompokkan menurut"
            className="mt-0.5 flex w-fit rounded border border-border p-px"
          >
            {summary.groupings.map((g) => (
              <button
                key={g.code}
                type="button"
                aria-pressed={summary.grouping === g.code}
                onClick={() => onGrouping(g.code)}
                className={
                  'rounded px-1.5 py-px text-[10px] font-medium leading-tight ' +
                  'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring ' +
                  (summary.grouping === g.code
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground')
                }
              >
                {g.label}
              </button>
            ))}
          </div>
        )}
```

- [ ] **Step 4: Teach the breadcrumb the third crumb kind**

In `components/zonasi/Breadcrumb.tsx`, replace the import and the `key` expression:

```ts
import { crumbKey, crumbName, type Crumb } from '@/lib/zonasi/client/useDrillDown'
```

```tsx
        <span key={crumbKey(c)} className="flex items-center gap-1">
```

The inline comment above `CrumbLink` says the crumb union stays exactly two cases. Update it:

```tsx
      {/* The nation is rendered here rather than carried in the trail, so
          going home is null and the trail holds only real steps. */}
```

- [ ] **Step 5: Run the test and watch it pass**

Run: `npx vitest run components/zonasi/ZoneSummaryCard.test.ts`

Expected: PASS, 4 tests.

- [ ] **Step 6: Commit**

```bash
git add components/zonasi/ZoneSummaryCard.tsx components/zonasi/ZoneSummaryCard.test.ts components/zonasi/Breadcrumb.tsx
git commit -F - <<'MSG'
feat(band): let the operator choose how the open scope is divided

Two chips where a second division exists — Area or Pulau nationally,
Provinsi or Jabodetabek inside Area 1 — and nothing at all where there is
only one, because a choice of one is not a choice.

The active chip is marked with aria-pressed rather than by colour alone,
so the state survives for anyone not reading the fill.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
```

---

## Task 6: Framing and dimming the map

**Files:**
- Modify: `components/zonasi/ZonaMap.tsx`

**Interfaces:**
- Consumes: `drill.salesAreaCode`, `drill.grouping` (Task 4); `salesAreaByCode`, `isJabodetabek`, `JABODETABEK_KAB` (Task 1).
- Produces: no new exports. `ZonaMap` already receives `drill`.

- [ ] **Step 1: Write the failing test**

Append to the existing `components/zonasi/ZonaMap.dash.test.ts`:

```ts
import { framedCodes } from './ZonaMap'

describe('framedCodes', () => {
  const base = {
    level: 'province' as const, areaCode: null, islandCode: null,
    salesAreaCode: null, grouping: 'area' as const, trail: [],
  }

  it('frames nothing at the national view, so nothing is dimmed', () => {
    expect(framedCodes(base)).toBeNull()
  })

  it('frames an island by its provinces', () => {
    const set = framedCodes({ ...base, islandCode: 'bali-nusra' })
    expect(set?.has('bali')).toBe(true)
    expect(set?.has('jawa-timur')).toBe(false)
  })

  it('frames a sales area by its provinces', () => {
    const set = framedCodes({ ...base, salesAreaCode: 'area-1' })
    expect(set?.has('banten')).toBe(true)
    expect(set?.has('jawa-tengah')).toBe(false)
  })

  it('frames Jabodetabek by its kabupaten', () => {
    const set = framedCodes({ ...base, level: 'kabupaten', salesAreaCode: 'jabodetabek' })
    expect(set?.has('32.75')).toBe(true)
    expect(set?.has('32.73')).toBe(false)
  })

  // The same file, the same mechanism, the opposite half kept bright.
  it('frames Luar Jabodetabek as the complement within Area 1', () => {
    const set = framedCodes({ ...base, level: 'kabupaten', salesAreaCode: 'luar-jabodetabek' })
    expect(set?.has('32.73')).toBe(true)
    expect(set?.has('32.75')).toBe(false)
  })

  // Once an administrative area is drilled the geometry already IS its
  // children, so there is nothing left to dim.
  it('frames nothing once a province is drilled', () => {
    expect(framedCodes({ ...base, level: 'kabupaten', areaCode: 'jawa-barat' })).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test and watch it fail**

Run: `npx vitest run components/zonasi/ZonaMap.dash.test.ts`

Expected: FAIL — `framedCodes` is not exported from `./ZonaMap`.

- [ ] **Step 3: Generalise the framing**

In `components/zonasi/ZonaMap.tsx`:

Extend the imports:

```ts
import { islandByCode } from '@/lib/zonasi/geo/islands'
import {
  salesAreaByCode, isJabodetabek, JABODETABEK_KAB,
} from '@/lib/zonasi/geo/salesAreas'
import type { DrillState } from '@/lib/zonasi/client/useDrillDown'
```

Add the exported pure function, above the component:

```ts
/**
 * Which polygon codes stay bright, or null when the whole map is in play.
 *
 * Exported and pure so the rule is tested without a renderer. It generalises
 * what used to be `islandProvinces`: an island and a sales area are both a set
 * of provinces to keep bright, and Jabodetabek is the same idea one level
 * down, as a set of kabupaten.
 *
 * Null once an administrative area is drilled, because the geometry on screen
 * already IS that area's children and there is nothing left to dim.
 */
export function framedCodes(drill: DrillState): Set<string> | null {
  if (drill.areaCode !== null) return null

  const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null
  if (salesArea?.parent) {
    // Both halves read one file; this is where they differ. The complement is
    // computed from the same set, so the two can never disagree about a code.
    const wanted = salesArea.code === 'jabodetabek'
    const all = AREA_1_KAB_CODES
    return new Set([...all].filter((c) => JABODETABEK_KAB.has(c) === wanted))
  }
  if (salesArea) return new Set(salesArea.provinces)

  if (drill.islandCode === null) return null
  const island = islandByCode(drill.islandCode)
  return island ? new Set(island.provinces) : null
}
```

`AREA_1_KAB_CODES` is the codes present in the generated collection. Read them from the loaded geometry rather than hardcoding a second list — replace the placeholder above with a parameterised form:

```ts
export function framedCodes(
  drill: DrillState,
  /** Codes present in the loaded collection; needed only for Area 1's halves. */
  loadedCodes?: Iterable<string>,
): Set<string> | null {
  if (drill.areaCode !== null) return null

  const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null
  if (salesArea?.parent) {
    const wanted = salesArea.code === 'jabodetabek'
    // Without the collection, the Jabodetabek half is still exactly known; the
    // complement is not, and an empty set would dim the whole map — so null
    // (dim nothing) is the safe answer until the geometry arrives.
    if (!loadedCodes) return wanted ? new Set(JABODETABEK_KAB) : null
    return new Set([...loadedCodes].filter((c) => JABODETABEK_KAB.has(c) === wanted))
  }
  if (salesArea) return new Set(salesArea.provinces)

  if (drill.islandCode === null) return null
  const island = islandByCode(drill.islandCode)
  return island ? new Set(island.provinces) : null
}
```

Replace the `islandProvinces` memo with:

```ts
  /** The polygons framed and kept bright, or null when nothing is dimmed. */
  const framed = useMemo(
    () => framedCodes(drill, proj?.features.map(
      (f) => codeOfFeature(f as AreaFeature, drill.level),
    )),
    [drill, proj],
  )
```

Rename the box memo and its dependency:

```ts
  // A sales area and an island both have no geometry file of their own, so the
  // extent is the union of the framed polygons' PROJECTED bounds — fitBox
  // takes viewBox coordinates, not lon/lat.
  const framedBox = useMemo<Box | null>(() => {
    if (!proj || !framed) return null
    const boxes = proj.features
      .filter((f) => framed.has(codeOfFeature(f as AreaFeature, drill.level)))
      .map((f) => proj.bounds(f as AreaFeature))
      .filter((b) => b.every(Number.isFinite))
    return unionBox(boxes)
  }, [proj, framed, drill.level])

  const base = framedBox ? fitBox(framedBox, W, H) : IDENTITY
```

Update the dim check in the polygon loop:

```ts
            const outsideFrame = framed !== null && !framed.has(code)
            const dim = (whitespaceOnly && !isWhitespace) || outsideFrame
```

Add the sales area to the view key, so reframing refits:

```ts
  const viewKey =
    `${drill.level}:${drill.areaCode ?? ''}:${drill.islandCode ?? ''}:` +
    `${drill.salesAreaCode ?? ''}:${W}x${H}`
```

Finally, pass the sales area to the geometry hook wherever `useGeometry` is called in this file:

```ts
  const { collection, loading, error } = useGeometry(
    drill.level, drill.areaCode, drill.salesAreaCode,
  )
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `npx vitest run components/zonasi/ZonaMap.dash.test.ts`

Expected: PASS — pre-existing tests plus 6 new ones.

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`

Expected: errors only in `ZonasiScreen.tsx`, which Task 7 fixes (it does not yet pass `onGrouping`).

- [ ] **Step 6: Commit**

```bash
git add components/zonasi/ZonaMap.tsx components/zonasi/ZonaMap.dash.test.ts
git commit -F - <<'MSG'
feat(map): frame a sales area the way an island is framed

`islandProvinces` becomes `framedCodes`: a set of polygon codes to keep
bright, whatever chose them. An island and a sales area are the same idea
at province level, and Jabodetabek is the same idea one level down.

Both halves of Area 1 read one collection and differ only in which half
is kept bright, computed as complements of the same set so they cannot
disagree about a code. Before that collection arrives, Luar Jabodetabek
dims nothing rather than everything — an empty set would have blanked the
map for a frame.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
```

---

## Task 7: Wire the screen

**Files:**
- Modify: `components/zonasi/ZonasiScreen.tsx`
- Modify: `lib/zonasi/analis/contract.ts`

**Interfaces:**
- Consumes: everything from Tasks 1–6.
- Produces: no new exports.

- [ ] **Step 1: Scope the markers**

In `components/zonasi/ZonasiScreen.tsx`, add the import:

```ts
import { salesAreaByCode, isJabodetabek } from '@/lib/zonasi/geo/salesAreas'
```

Replace the `scopedMarkers` memo with:

```ts
  const scopedMarkers = useMemo(() => {
    if (drill.areaCode === null) {
      const salesArea = drill.salesAreaCode ? salesAreaByCode(drill.salesAreaCode) : null
      if (salesArea) {
        const inArea = new Set(salesArea.provinces)
        const half = salesArea.parent !== null
        const wanted = salesArea.code === 'jabodetabek'
        return visibleMarkers.filter(
          (m) => inArea.has(m.provinceCode) && (!half || isJabodetabek(m) === wanted),
        )
      }
      if (drill.islandCode === null) return visibleMarkers
      const inIsland = new Set(islandByCode(drill.islandCode)?.provinces ?? [])
      return visibleMarkers.filter((m) => inIsland.has(m.provinceCode))
    }
    const key = drill.level === 'kabupaten' ? 'provinceCode' : 'kabCode'
    return visibleMarkers.filter((m) => m[key] === drill.areaCode)
  }, [visibleMarkers, drill])
```

- [ ] **Step 2: Route the new crumb and the toggle**

Replace `onNavigate` with:

```ts
  const onNavigate = useCallback((crumb: Crumb | null) => {
    setReviewOpen(false)
    if (!crumb) {
      patch({ level: null, area: null, island: null, sarea: null, sel: null }, 'push')
      return
    }
    if (crumb.kind === 'island') {
      patch({ level: null, area: null, island: crumb.code, sarea: null, sel: null }, 'push')
      return
    }
    if (crumb.kind === 'salesArea') {
      patch({ level: null, area: null, island: null, sarea: crumb.code, sel: null }, 'push')
      return
    }
    const next = childLevel(crumb.area.level)
    if (!next) return
    patch(
      // The sales area is kept: drilling from Jabodetabek into Kota Bekasi is
      // still a step taken through Jabodetabek, and the trail must say so.
      { level: next, area: crumb.area.code, island: null, sel: null },
      'push',
    )
  }, [patch])
```

Replace `onPickRow` with:

```ts
  /** A band chip: an island or a sales area opens its view, an administrative
   *  area drills into it. */
  const onPickRow = useCallback((row: ZoneRow) => {
    if (row.kind === 'island') {
      // Resolved rather than cast: ZoneRow.code is a plain string because a
      // row may be any of three kinds, and the lookup is what proves which.
      const island = islandByCode(row.code)
      if (island) onNavigate({ kind: 'island', code: island.code, name: island.name })
      return
    }
    if (row.kind === 'salesArea') {
      const sa = salesAreaByCode(row.code)
      if (sa) onNavigate({ kind: 'salesArea', code: sa.code, name: sa.name })
      return
    }
    const area = areaByCode(row.code)
    if (area) onNavigate({ kind: 'area', area })
  }, [onNavigate])

  /** The grouping toggle in the band. A display choice, so it replaces rather
   *  than pushes: the back button should not walk through every toggle. */
  const onGrouping = useCallback((code: string) => {
    patch({ grup: code === 'area' || code === 'provinsi' ? null : code })
  }, [patch])
```

- [ ] **Step 3: Pass the new prop**

Find the `<ZoneSummaryCard` element and add `onGrouping={onGrouping}` beside `onPick={onPickRow}`.

- [ ] **Step 4: Carry the area to the analis panel**

In `lib/zonasi/analis/contract.ts`, extend `AnalisView`:

```ts
/** What the user is looking at when they ask. Travels with every request. */
export interface AnalisView {
  level: AreaLevel
  areaCode: string | null
  islandCode: string | null
  /** The sales area framing the view, when one is open. Teaching the
   *  assistant to REASON across areas is a prompt and tool-schema change that
   *  belongs with the next analis change; this only tells it what is on
   *  screen. */
  salesAreaCode: string | null
  selectedMarkerId: string | null
}
```

In `ZonasiScreen.tsx`, extend the `analisView` object:

```ts
  const analisView: AnalisView = {
    level: drill.level,
    areaCode: drill.areaCode,
    islandCode: drill.islandCode,
    salesAreaCode: drill.salesAreaCode,
    selectedMarkerId: selection?.kind === 'marker' ? selection.id : null,
  }
```

- [ ] **Step 5: Typecheck and run everything**

Run: `npx tsc --noEmit`

Expected: no output. `patch` in `lib/zonasi/client/useZones.ts:93` already takes `Record<string, string | null>`, so `sarea` and `grup` need no change there — verified before this plan was written.

Run: `npm test`

Expected: the three pre-existing environmental failures only — `lib/zonasi/ingest/customers.test.ts` (3), `app/api/analis/route.test.ts` (1), `app/api/score/top-up/route.test.ts` (1). Everything else passes. Confirm with `git stash` that any other failure is yours.

- [ ] **Step 6: Build**

Run: `npx next build`

Expected: success. A failure naming `node:sqlite` means a value import crossed into a client module — make it `import type`.

- [ ] **Step 7: Commit**

```bash
git add components/zonasi/ZonasiScreen.tsx lib/zonasi/analis/contract.ts
git commit -F - <<'MSG'
feat(map): open a sales area from the band, the breadcrumb and the URL

One navigation function serves all three crumb kinds, so a chip, a
breadcrumb and a shared link cannot disagree about what opening Area 2
means.

The grouping toggle replaces rather than pushes: it changes how the same
scope is divided, and the back button should walk zones, not every time
somebody switched between Area and Pulau.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
MSG
```

---

## Task 8: Verify in the browser

**Files:** none — this task changes nothing.

> **Important:** `data/zonasi.db` holds the user's real data. This task is read-only; do not register, delete, or tag anything. If a step would write, stop and ask.

- [ ] **Step 1: Start the app**

Run: `npx next dev`

If a dev server already holds port 3000, use it — Turbopack hot-reloads.

- [ ] **Step 2: Sign in**

Open `http://localhost:3000/manage/login`. The dev fallback account is `ADMIN_USER` / `ADMIN_PASSWORD` from the environment, defaulting to the values in `lib/zonasi/auth/session.ts` when unset.

- [ ] **Step 3: Check the national view**

Open `http://localhost:3000/`. Expect the band to read **Area / Indonesia** with four chips, and a two-chip toggle marked Area · Pulau.

- [ ] **Step 4: Check that the two groupings agree**

Note the header's prospect and customer totals. Click **Pulau**. The totals must be identical; only the chips change. A difference means a province is missing from or doubled in the sales area table — Task 1's invariant should have caught it.

- [ ] **Step 5: Drill Area 1 and Jabodetabek**

Click **Area 1** → the map frames DKI, Jabar and Banten, the rest dimmed, breadcrumb `Indonesia / Area 1`, a Provinsi · Jabodetabek toggle. Click **Jabodetabek** → two chips whose totals still sum to Area 1's. Click the **Jabodetabek** chip → 14 kabupaten, breadcrumb `Indonesia / Area 1 / Jabodetabek`. Click a kabupaten → `… / Jabodetabek / Kota Bekasi`.

- [ ] **Step 6: Check the URL survives a reload**

Copy the address at the Jabodetabek view, open it in a new tab, confirm the same view. Then open `http://localhost:3000/?island=sumatera` and confirm the legacy link still frames Sumatera.

- [ ] **Step 7: Check the console**

No errors, and no React hydration warnings.

- [ ] **Step 8: Report**

Say what was checked and what was seen. Do not claim a step passed without having looked at it.

---

## Self-Review

**Spec coverage.** Naming → Task 1. Taxonomy and the five invariants → Tasks 1 and 2. Jabodetabek membership rule → Task 1. Grouping mechanism and the exhaustiveness property → Task 3. URL contract and crumbs → Task 4. Toggle UI → Task 5. Framing and geometry → Tasks 2 and 6. Counting and scoping → Tasks 3 and 7. `salesAreaCode` on the analis contract → Task 7. The deferred analis reasoning is explicitly out of scope in both documents.

**Placeholder scan.** One was found and fixed: Task 6 Step 3 first referenced an undefined `AREA_1_KAB_CODES`; it is replaced by the `loadedCodes` parameter, with the null case spelled out — the complement cannot be known before the collection loads, and an empty set would dim the whole map.

**Type consistency.** `SalesAreaCode`, `SalesArea`, `salesAreaByCode`, `salesAreaOf`, `isJabodetabek`, `JABODETABEK_KAB`, `framedCodes`, `crumbKey`, `Grouping` and `GroupingCode` are each defined once and used with the same name and signature thereafter. `ZoneRow.kind` is widened in Task 3 before Task 7 switches on `'salesArea'`. `geometryUrl`'s third parameter is added in Task 4 before Task 6 passes it.

**Assumptions verified against the code before writing.** `lib/zonasi/client/zoneSummary.test.ts`, `lib/zonasi/client/useDrillDown.test.ts` and `components/zonasi/ZonaMap.dash.test.ts` all exist, so each test step appends rather than creates. `patch` accepts arbitrary keys. `codeOfFeature(f, 'kabupaten')` returns `f.properties.code`, which is exactly what the generated Area 1 collection carries, so Task 6 needs no new feature-reading case. `ZonaMap.tsx:101` calls `useGeometry(drill.level, drill.areaCode)`, the signature Task 4 widens.

**Known ordering dependency.** Task 3 needs the two `DrillState` fields that Task 4 Step 3 adds. It is called out in Task 3's interfaces block rather than reordered, because the two are separately reviewable and merging them would make one task too large to gate.
