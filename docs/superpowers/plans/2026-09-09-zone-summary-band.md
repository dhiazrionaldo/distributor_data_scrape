# Zone Summary Band Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A fixed band above the map that summarises the zone currently open by
breaking it into its children — islands at the national view, provinces inside
an island, kabupaten inside a province, kecamatan inside a kabupaten — ranked by
untapped prospects.

**Architecture:** Two new pure modules (`geo/islands.ts`, `client/zoneSummary.ts`)
carry all the logic and are unit-tested in node. Islands become a real drill
step in the URL (`?island=<code>`), so `DrillState` gains `islandCode` and the
breadcrumb trail widens from `Area[]` to a `Crumb[]` union. The band itself is a
presentational component fed entirely by `buildZoneSummary`.

**Tech Stack:** Next.js 16 (App Router, client components), React 19,
TypeScript, Tailwind v4, vitest 4 (node environment, no React Testing Library),
d3-geo.

**Spec:** `docs/superpowers/specs/2026-09-07-zone-summary-card-design.md`

## Global Constraints

- **Emerald means MGF presence and nothing else.** Prospects are violet
  (`--color-marker-prospect`), customers emerald (`--color-marker-customer`),
  the band's ground stays neutral. See `docs/brand-guidelines.md`.
- **No raw hex anywhere.** Every colour goes through a CSS custom property.
  Colours are applied through `style`, not SVG presentation attributes.
- **Copy is Indonesian for domain nouns**: `prospek`, `pelanggan`, `provinsi`,
  `pulau`, `cakupan`. English only for interface verbs with no settled
  Indonesian equivalent. No congratulation, no exclamation marks.
- **Numbers use `new Intl.NumberFormat('id-ID')`** — `1.247`, not `1,247`.
- **The band's height is fixed at 76px (`h-19`) at every level and in every
  state.** `ZonaMap` keys its pan/zoom on the measured container size, so a
  band whose height changed mid-session would silently reset the user's view.
  Overflow is handled by horizontal scrolling, never by growing.
- **Tests run in a node environment** (`vitest.config.mts`), so no component
  renders in a test. Only pure modules get automated tests.
- **After adding new Tailwind utility classes, touch `app/globals.css`** — a
  long-running `next dev` otherwise serves a stale stylesheet and the new
  classes silently do nothing.
- Run the full suite with `npx vitest run`. Lint with `npm run lint`.

---

### Task 1: Island taxonomy

**Files:**
- Create: `lib/zonasi/geo/islands.ts`
- Test: `lib/zonasi/geo/islands.test.ts`

**Interfaces:**
- Consumes: `childrenOf` from `lib/zonasi/geo/areas.ts` (test only), `ProvinceCode` from `lib/zonasi/types.ts`
- Produces: `IslandCode`, `Island`, `allIslands()`, `islandByCode(code: string): Island | null`, `islandOf(provinceCode: ProvinceCode): Island | null`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/geo/islands.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { allIslands, islandByCode, islandOf } from './islands'
import { childrenOf } from './areas'

// childrenOf(null) is the 38 provinces shipped in public/geo/index.json.
const PROVINCES = childrenOf(null).map((a) => a.code)

describe('island taxonomy', () => {
  it('claims every province exactly once', () => {
    const seen = new Map<string, string[]>()
    for (const island of allIslands()) {
      for (const code of island.provinces) {
        seen.set(code, [...(seen.get(code) ?? []), island.code])
      }
    }
    const duplicated = [...seen].filter(([, islands]) => islands.length > 1)
    expect(duplicated).toEqual([])

    const unclaimed = PROVINCES.filter((code) => !seen.has(code))
    expect(unclaimed).toEqual([])
  })

  it('names no province that does not exist', () => {
    const known = new Set(PROVINCES)
    const invented = allIslands()
      .flatMap((i) => i.provinces)
      .filter((code) => !known.has(code))
    expect(invented).toEqual([])
  })

  it('covers all 38 provinces', () => {
    expect(allIslands().flatMap((i) => i.provinces)).toHaveLength(38)
    expect(PROVINCES).toHaveLength(38)
  })

  it('resolves an island by code', () => {
    expect(islandByCode('jawa')?.name).toBe('Jawa')
    expect(islandByCode('atlantis')).toBeNull()
  })

  it('resolves the island holding a province', () => {
    expect(islandOf('jawa-barat')?.code).toBe('jawa')
    expect(islandOf('papua-pegunungan')?.code).toBe('papua')
    expect(islandOf('atlantis')).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/geo/islands.test.ts`
Expected: FAIL — `Failed to resolve import "./islands"`.

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/geo/islands.ts`:

```ts
import type { ProvinceCode } from '@/lib/zonasi/types'

export type IslandCode =
  | 'sumatera'
  | 'jawa'
  | 'kalimantan'
  | 'sulawesi'
  | 'bali-nusra'
  | 'maluku'
  | 'papua'

export interface Island {
  code: IslandCode
  name: string
  provinces: ProvinceCode[]
}

/**
 * The conventional Indonesian island grouping, keyed by the province slugs in
 * public/geo/index.json.
 *
 * Static rather than computed: islands are not in the shipped GeoJSON and
 * cannot be derived from geometry without a coastline dataset. The risk is
 * drift — a renamed or re-split province would fall out of every island
 * silently — so this table is guarded by an invariant test, not by care.
 */
const ISLANDS: Island[] = [
  {
    code: 'sumatera',
    name: 'Sumatera',
    provinces: [
      'aceh', 'sumatera-utara', 'sumatera-barat', 'riau', 'jambi',
      'sumatera-selatan', 'bengkulu', 'lampung',
      'kepulauan-bangka-belitung', 'kepulauan-riau',
    ],
  },
  {
    code: 'jawa',
    name: 'Jawa',
    provinces: [
      'dki-jakarta', 'jawa-barat', 'jawa-tengah',
      'daerah-istimewa-yogyakarta', 'jawa-timur', 'banten',
    ],
  },
  {
    code: 'kalimantan',
    name: 'Kalimantan',
    provinces: [
      'kalimantan-barat', 'kalimantan-tengah', 'kalimantan-selatan',
      'kalimantan-timur', 'kalimantan-utara',
    ],
  },
  {
    code: 'sulawesi',
    name: 'Sulawesi',
    provinces: [
      'sulawesi-utara', 'sulawesi-tengah', 'sulawesi-selatan',
      'sulawesi-tenggara', 'sulawesi-barat', 'gorontalo',
    ],
  },
  {
    code: 'bali-nusra',
    name: 'Bali & Nusa Tenggara',
    provinces: ['bali', 'nusa-tenggara-barat', 'nusa-tenggara-timur'],
  },
  {
    code: 'maluku',
    name: 'Maluku',
    provinces: ['maluku', 'maluku-utara'],
  },
  {
    code: 'papua',
    name: 'Papua',
    provinces: [
      'papua', 'papua-tengah', 'papua-selatan', 'papua-pegunungan',
      'papua-barat', 'papua-barat-daya',
    ],
  },
]

const BY_CODE = new Map<string, Island>(ISLANDS.map((i) => [i.code, i]))

const BY_PROVINCE = new Map<string, Island>()
for (const island of ISLANDS) {
  for (const code of island.provinces) BY_PROVINCE.set(code, island)
}

export function allIslands(): Island[] {
  return ISLANDS
}

export function islandByCode(code: string): Island | null {
  return BY_CODE.get(code) ?? null
}

export function islandOf(provinceCode: ProvinceCode): Island | null {
  return BY_PROVINCE.get(provinceCode) ?? null
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/geo/islands.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/geo/islands.ts lib/zonasi/geo/islands.test.ts
git commit -m "feat(geo): island taxonomy, guarded by an invariant test"
```

---

### Task 2: Islands as a drill step

`DrillState` gains `islandCode`, the trail widens to a `Crumb` union, and
`readDrill` learns `?island=<code>`.

**Files:**
- Modify: `lib/zonasi/client/useDrillDown.ts` (the `DrillState` interface and `readDrill`)
- Test: `lib/zonasi/client/useDrillDown.test.ts` (existing file — the trail assertions change shape)

**Interfaces:**
- Consumes: `islandByCode`, `islandOf`, `IslandCode` from Task 1
- Produces: `Crumb`, `crumbName(c: Crumb): string`, and a `DrillState` of
  `{ level, areaCode, islandCode, trail: Crumb[] }`

**Rules, from the spec:**
- Island is explicit in the URL *only* at the island view. Once an area is
  drilled, the island is derived from that area's province ancestor, and any
  `?island=` in the URL is ignored — two sources for one fact is a way for them
  to disagree.
- An unknown island code degrades to the national view, like every other
  malformed drill URL.

- [ ] **Step 1: Update the existing trail assertions and add the new tests**

In `lib/zonasi/client/useDrillDown.test.ts`, the trail is now `Crumb[]`. Change
the two existing assertions that read `d.trail.map((a) => a.code)`:

```ts
  it('reads a kabupaten view', () => {
    const d = readDrill(sp('level=kabupaten&area=jawa-barat'))
    expect(d.level).toBe('kabupaten')
    expect(d.areaCode).toBe('jawa-barat')
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Barat'])
  })

  it('builds a root-first trail for a kecamatan view', () => {
    const d = readDrill(sp('level=kecamatan&area=32.16'))
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Barat', 'Bandung'])
  })
```

Note: the third crumb's name is whatever `public/geo/index.json` calls area
`32.16`. If the assertion fails on that name, correct the expectation to the
shipped name — do not change the code.

Add `crumbName` to the import at the top of the file:

```ts
import { readDrill, geometryUrl, crumbName } from './useDrillDown'
```

Then append this block:

```ts
describe('readDrill — islands', () => {
  it('has no island at the national view', () => {
    const d = readDrill(sp(''))
    expect(d.islandCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('opens an island view from ?island=', () => {
    const d = readDrill(sp('island=jawa'))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
    expect(d.islandCode).toBe('jawa')
    expect(d.trail.map(crumbName)).toEqual(['Jawa'])
  })

  it('degrades an unknown island to the national view', () => {
    const d = readDrill(sp('island=atlantis'))
    expect(d.islandCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('derives the island from a drilled area, ignoring the param', () => {
    const d = readDrill(sp('island=papua&level=kabupaten&area=jawa-barat'))
    expect(d.islandCode).toBe('jawa')
    expect(d.trail.map(crumbName)).toEqual(['Jawa', 'Jawa Barat'])
  })

  it('marks the first crumb of a drilled trail as an island', () => {
    const [first] = readDrill(sp('level=kabupaten&area=jawa-barat')).trail
    expect(first.kind).toBe('island')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/client/useDrillDown.test.ts`
Expected: FAIL — `crumbName` is not exported, and `islandCode` is undefined.

- [ ] **Step 3: Write the implementation**

In `lib/zonasi/client/useDrillDown.ts`, replace the `areas` import, the
`DrillState` interface, the `NATIONAL` constant and the whole `readDrill`
function with:

```ts
import { areaByCode, ancestorsOf, childLevel } from '@/lib/zonasi/geo/areas'
import { islandByCode, islandOf, type IslandCode } from '@/lib/zonasi/geo/islands'
import type { Area, AreaLevel } from '@/lib/zonasi/types'

/**
 * One step in the trail.
 *
 * An island is not an `Area` and must not be forced into one: it has no
 * parentCode, no level in LEVEL_ORDER and no geometry file. A union keeps both
 * honest and lets one navigation function serve both.
 */
export type Crumb =
  | { kind: 'island'; code: IslandCode; name: string }
  | { kind: 'area'; area: Area }

export function crumbName(c: Crumb): string {
  return c.kind === 'island' ? c.name : c.area.name
}

export interface DrillState {
  level: AreaLevel
  /** The PARENT whose children are on screen. null = national or island. */
  areaCode: string | null
  /**
   * The island framing the view. Explicit in the URL only when no area is
   * drilled; otherwise derived from the drilled area's province ancestor.
   */
  islandCode: IslandCode | null
  /** Root-first, island included; [] nationally. */
  trail: Crumb[]
}

const NATIONAL: DrillState = {
  level: 'province', areaCode: null, islandCode: null, trail: [],
}

function islandCrumb(code: IslandCode, name: string): Crumb {
  return { kind: 'island', code, name }
}

/**
 * The URL is the single source of truth for the drill-down, so a view is
 * linkable and the back button climbs levels.
 *
 * Every malformed combination degrades to the national view rather than
 * throwing: a shared link carrying a code that no longer exists must still
 * open the map.
 */
export function readDrill(params: URLSearchParams): DrillState {
  const rawLevel = params.get('level')
  const areaCode = params.get('area')
  const drilled = Boolean(rawLevel && rawLevel !== 'province' && areaCode)

  if (!drilled) {
    // The island is a real view of its own, one step below the nation.
    const island = islandByCode(params.get('island') ?? '')
    if (!island) return NATIONAL
    return {
      level: 'province',
      areaCode: null,
      islandCode: island.code,
      trail: [islandCrumb(island.code, island.name)],
    }
  }

  const parent = areaByCode(areaCode!)
  if (!parent) return NATIONAL

  // The level must be exactly what this parent can contain.
  if (childLevel(parent.level) !== rawLevel) return NATIONAL

  const areas = [...ancestorsOf(areaCode!), parent]
  // ancestorsOf is root-first, so the province is the first entry — or the
  // parent itself when a province is what was drilled.
  const island = islandOf(areas[0].code)

  return {
    level: rawLevel as AreaLevel,
    areaCode,
    islandCode: island?.code ?? null,
    trail: [
      ...(island ? [islandCrumb(island.code, island.name)] : []),
      ...areas.map((area): Crumb => ({ kind: 'area', area })),
    ],
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/client/useDrillDown.test.ts`
Expected: PASS. Other files still fail to typecheck at this point — that is
expected, and Tasks 6 and 7 fix them.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/client/useDrillDown.ts lib/zonasi/client/useDrillDown.test.ts
git commit -m "feat(drill): islands as a drill step, and a crumb union"
```

---

### Task 3: The summary model

**Files:**
- Create: `lib/zonasi/client/zoneSummary.ts`
- Test: `lib/zonasi/client/zoneSummary.test.ts`

**Interfaces:**
- Consumes: `allIslands`, `islandByCode`, `islandOf` (Task 1); `DrillState` (Task 2, type-only); `summarize`, `Marker`, `AreaSummary` from `lib/zonasi/query/summarize.ts`; `areaByCode` from `lib/zonasi/geo/areas.ts`
- Produces: `ZoneRow`, `ZoneSummary`, `buildZoneSummary({ markers, drill }): ZoneSummary`

`DrillState` MUST be imported with `import type` — `useDrillDown.ts` is a
`'use client'` module that imports React, and a value import would drag React
into a node test.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/client/zoneSummary.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { buildZoneSummary } from './zoneSummary'
import type { DrillState } from './useDrillDown'
import type { Marker } from '@/lib/zonasi/query/summarize'

let seq = 0

function marker(over: Partial<Marker> = {}): Marker {
  seq += 1
  return {
    id: `m${seq}`,
    kind: 'prospect',
    name: `Toko ${seq}`,
    lat: 0,
    lng: 0,
    provinceCode: 'jawa-barat',
    kabCode: '32.16',
    kecCode: null,
    located: 'exact',
    city: null,
    source: 'place',
    placeId: null,
    customerId: null,
    customerCode: null,
    placeKind: null,
    address: null,
    phone: null,
    website: null,
    rating: null,
    ratingCount: null,
    rawTypes: [],
    approximate: false,
    needsReview: false,
    ...over,
  }
}

const NATIONAL: DrillState = {
  level: 'province', areaCode: null, islandCode: null, trail: [],
}

const rowFor = (rows: { code: string }[], code: string) =>
  rows.find((r) => r.code === code)

describe('buildZoneSummary — national', () => {
  it('breaks the country into islands', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-timur' }),
        marker({ provinceCode: 'riau', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })

    expect(s.title).toBe('Indonesia')
    expect(s.levelNoun).toBe('Pulau')
    expect(s.rows).toHaveLength(7)
    expect(s.rows.every((r) => r.kind === 'island')).toBe(true)
    expect(rowFor(s.rows, 'jawa')!.prospects).toBe(2)
    expect(rowFor(s.rows, 'sumatera')!.customers).toBe(1)
  })

  it('ranks untapped opportunity first and keeps empty islands', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'bali' }),
        marker({ provinceCode: 'bali' }),
        marker({ provinceCode: 'jawa-barat' }),
      ],
      drill: NATIONAL,
    })

    expect(s.rows[0].code).toBe('bali-nusra')
    expect(s.rows[1].code).toBe('jawa')
    expect(s.rows).toHaveLength(7)
    expect(s.rows.at(-1)!.prospects).toBe(0)
  })

  it('breaks a tie on customers, then on name', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'bali' }),
        marker({ provinceCode: 'bali', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })

    // Both have one prospect; Bali & Nusa Tenggara also has a customer.
    expect(s.rows[0].code).toBe('bali-nusra')
    expect(s.rows[1].code).toBe('jawa')
    // The five empty islands then sort by name.
    expect(s.rows.slice(2).map((r) => r.name)).toEqual([
      'Kalimantan', 'Maluku', 'Papua', 'Sulawesi', 'Sumatera',
    ])
  })

  it('excludes markers no polygon claimed', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-barat', located: 'none' }),
      ],
      drill: NATIONAL,
    })
    expect(rowFor(s.rows, 'jawa')!.prospects).toBe(1)
    expect(s.totals.prospects).toBe(1)
  })

  it('reconciles the totals with the rows', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'riau' }),
        marker({ provinceCode: 'riau', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })

    expect(s.totals.prospects).toBe(s.rows.reduce((n, r) => n + r.prospects, 0))
    expect(s.totals.customers).toBe(s.rows.reduce((n, r) => n + r.customers, 0))
    // 1 customer of 3 located markers.
    expect(s.totals.coverage).toBe(33)
  })

  it('scales share against the largest row', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'riau' }),
      ],
      drill: NATIONAL,
    })

    expect(rowFor(s.rows, 'jawa')!.share).toBe(1)
    expect(rowFor(s.rows, 'sumatera')!.share).toBeCloseTo(1 / 3)
    expect(rowFor(s.rows, 'papua')!.share).toBe(0)
  })

  it('flags an island with prospects and no customers as whitespace', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'riau' }),
        marker({ provinceCode: 'jawa-barat', kind: 'customer' }),
      ],
      drill: NATIONAL,
    })
    expect(rowFor(s.rows, 'sumatera')!.whitespace).toBe(true)
    expect(rowFor(s.rows, 'jawa')!.whitespace).toBe(false)
  })

  it('survives an empty country', () => {
    const s = buildZoneSummary({ markers: [], drill: NATIONAL })
    expect(s.totals).toEqual({ prospects: 0, customers: 0, coverage: 0 })
    expect(s.rows.every((r) => r.share === 0)).toBe(true)
  })
})

describe('buildZoneSummary — deeper levels', () => {
  it('breaks an island into its provinces only', () => {
    const s = buildZoneSummary({
      markers: [
        marker({ provinceCode: 'jawa-barat' }),
        marker({ provinceCode: 'riau' }),
      ],
      drill: {
        level: 'province', areaCode: null, islandCode: 'jawa',
        trail: [{ kind: 'island', code: 'jawa', name: 'Jawa' }],
      },
    })

    expect(s.title).toBe('Jawa')
    expect(s.levelNoun).toBe('Provinsi')
    expect(s.rows).toHaveLength(6)
    expect(s.rows.every((r) => r.kind === 'area')).toBe(true)
    expect(rowFor(s.rows, 'jawa-barat')!.prospects).toBe(1)
    expect(rowFor(s.rows, 'riau')).toBeUndefined()
    // A prospect outside the island must not reach the totals.
    expect(s.totals.prospects).toBe(1)
  })

  it('breaks a province into its kabupaten', () => {
    const s = buildZoneSummary({
      markers: [marker({ provinceCode: 'jawa-barat', kabCode: '32.16' })],
      drill: {
        level: 'kabupaten',
        areaCode: 'jawa-barat',
        islandCode: 'jawa',
        trail: [],
      },
    })

    expect(s.title).toBe('Jawa Barat')
    expect(s.levelNoun).toBe('Kabupaten/Kota')
    expect(rowFor(s.rows, '32.16')!.prospects).toBe(1)
  })

  it('breaks a kabupaten into its kecamatan', () => {
    const s = buildZoneSummary({
      markers: [],
      drill: {
        level: 'kecamatan', areaCode: '32.16', islandCode: 'jawa', trail: [],
      },
    })

    expect(s.title).toBe('Bandung')
    expect(s.levelNoun).toBe('Kecamatan')
    expect(s.rows.length).toBeGreaterThan(0)
    expect(s.totals.prospects).toBe(0)
  })
})
```

Note: the last two tests assert names from `public/geo/index.json` (`Jawa Barat`,
and whatever `32.16` is called). If a name assertion fails, correct the
expectation to the shipped name — do not change the code.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/client/zoneSummary.test.ts`
Expected: FAIL — `Failed to resolve import "./zoneSummary"`.

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/client/zoneSummary.ts`:

```ts
/**
 * What the zone summary band shows: the open zone broken into its children,
 * ranked by untapped opportunity.
 *
 * Pure — no DOM, no database, no React — so it is unit-tested directly and
 * safe to bundle for the browser. It does its own scoping from `drill`, so the
 * band and the map cannot disagree about which zone is open.
 */
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { allIslands, islandByCode, islandOf } from '@/lib/zonasi/geo/islands'
import { summarize } from '@/lib/zonasi/query/summarize'
import type { AreaSummary, Marker } from '@/lib/zonasi/query/summarize'
import type { AreaLevel } from '@/lib/zonasi/types'
// Type-only: useDrillDown is a client module and would drag React into tests.
import type { DrillState } from './useDrillDown'

export interface ZoneRow {
  code: string
  name: string
  kind: 'island' | 'area'
  prospects: number
  customers: number
  /** Prospects but no customers: proven demand, no MGF presence. */
  whitespace: boolean
  /** prospects / max prospects across the rows; 0 when every row is 0. */
  share: number
}

export interface ZoneSummary {
  title: string
  levelNoun: string
  totals: { prospects: number; customers: number; coverage: number }
  rows: ZoneRow[]
}

const LEVEL_NOUN: Record<AreaLevel, string> = {
  province: 'Provinsi',
  kabupaten: 'Kabupaten/Kota',
  kecamatan: 'Kecamatan',
}

/**
 * Untapped opportunity first — the same ranking the zone shading encodes.
 * Empty areas are kept, at the bottom: an area with no prospects is
 * information, not absence of data.
 */
function byOpportunity(a: ZoneRow, b: ZoneRow): number {
  if (b.prospects !== a.prospects) return b.prospects - a.prospects
  if (b.customers !== a.customers) return b.customers - a.customers
  return a.name.localeCompare(b.name, 'id')
}

function toRow(a: AreaSummary): ZoneRow {
  return {
    code: a.code,
    name: a.name,
    kind: 'area',
    prospects: a.prospects,
    customers: a.customers,
    whitespace: a.whitespace,
    share: 0,
  }
}

/** Roll the whole country up to the seven islands. */
function islandRows(markers: Marker[]): ZoneRow[] {
  const counts = new Map<string, { customers: number; prospects: number }>()

  for (const m of markers) {
    // A marker no polygon claimed cannot move a territory.
    if (m.located === 'none') continue
    const island = islandOf(m.provinceCode)
    if (!island) continue
    const c = counts.get(island.code) ?? { customers: 0, prospects: 0 }
    if (m.kind === 'customer') c.customers += 1
    else c.prospects += 1
    counts.set(island.code, c)
  }

  return allIslands().map((island) => {
    const c = counts.get(island.code) ?? { customers: 0, prospects: 0 }
    return {
      code: island.code,
      name: island.name,
      kind: 'island',
      prospects: c.prospects,
      customers: c.customers,
      whitespace: c.prospects > 0 && c.customers === 0,
      share: 0,
    }
  })
}

export function buildZoneSummary({
  markers, drill,
}: {
  markers: Marker[]
  drill: DrillState
}): ZoneSummary {
  let rows: ZoneRow[]
  let title: string
  let levelNoun: string

  if (drill.areaCode !== null) {
    rows = summarize(markers, drill.level, drill.areaCode).map(toRow)
    title = areaByCode(drill.areaCode)?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN[drill.level]
  } else if (drill.islandCode !== null) {
    const island = islandByCode(drill.islandCode)
    const inIsland = new Set(island?.provinces ?? [])
    rows = summarize(markers, 'province', null)
      .filter((a) => inIsland.has(a.code))
      .map(toRow)
    title = island?.name ?? 'Indonesia'
    levelNoun = LEVEL_NOUN.province
  } else {
    rows = islandRows(markers)
    title = 'Indonesia'
    levelNoun = 'Pulau'
  }

  rows.sort(byOpportunity)

  // Relative to the largest row on screen, not to bins.ts: bins are defined
  // per AreaLevel and no island level exists, and a fixed scale would flatten
  // every row to the same width at kecamatan level, where the band is most
  // needed.
  const peak = rows.reduce((n, r) => Math.max(n, r.prospects), 0)
  for (const r of rows) r.share = peak === 0 ? 0 : r.prospects / peak

  // Summed from the rows, never from a separate query, so the header always
  // reconciles with the strip beside it.
  const prospects = rows.reduce((n, r) => n + r.prospects, 0)
  const customers = rows.reduce((n, r) => n + r.customers, 0)
  const found = prospects + customers

  return {
    title,
    levelNoun,
    totals: {
      prospects,
      customers,
      coverage: found === 0 ? 0 : Math.round((customers / found) * 100),
    },
    rows,
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/client/zoneSummary.test.ts`
Expected: PASS, 11 tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/client/zoneSummary.ts lib/zonasi/client/zoneSummary.test.ts
git commit -m "feat(zonasi): summary model for the open zone's children"
```

---

### Task 4: `unionBox`

Framing an island means unioning the *projected* bounds of its member province
features — `fitBox` takes viewBox coordinates, not lon/lat.

**Files:**
- Modify: `lib/zonasi/client/viewport.ts` (append)
- Test: `lib/zonasi/client/viewport.test.ts` (append)

**Interfaces:**
- Produces: `type Box = [number, number, number, number]`, `unionBox(boxes: Box[]): Box | null`

- [ ] **Step 1: Write the failing test**

Add `unionBox` to the import list at the top of
`lib/zonasi/client/viewport.test.ts`, then append:

```ts
describe('unionBox', () => {
  it('is null for no boxes', () => {
    expect(unionBox([])).toBeNull()
  })

  it('is the box itself for one box', () => {
    expect(unionBox([[10, 20, 30, 40]])).toEqual([10, 20, 30, 40])
  })

  it('spans every box given', () => {
    expect(unionBox([
      [10, 20, 30, 40],
      [-5, 25, 12, 90],
      [0, 0, 1, 1],
    ])).toEqual([-5, 0, 30, 90])
  })

  it('is unchanged by a box already inside the union', () => {
    const outer: [number, number, number, number] = [0, 0, 100, 100]
    expect(unionBox([outer, [10, 10, 20, 20]])).toEqual(outer)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/client/viewport.test.ts`
Expected: FAIL — `unionBox is not a function`.

- [ ] **Step 3: Write the implementation**

Append to `lib/zonasi/client/viewport.ts`:

```ts
/** A bounding box in viewBox coordinates, as [x0, y0, x1, y1]. */
export type Box = [number, number, number, number]

/**
 * The smallest box containing all of them, or null for none.
 *
 * Framing an island goes through here: an island has no geometry file of its
 * own, so its extent is the union of its member provinces' projected bounds.
 */
export function unionBox(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null
  let [x0, y0, x1, y1] = boxes[0]
  for (let i = 1; i < boxes.length; i++) {
    const b = boxes[i]
    x0 = Math.min(x0, b[0])
    y0 = Math.min(y0, b[1])
    x1 = Math.max(x1, b[2])
    y1 = Math.max(y1, b[3])
  }
  return [x0, y0, x1, y1]
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/client/viewport.test.ts`
Expected: PASS, including the four new tests.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/client/viewport.ts lib/zonasi/client/viewport.test.ts
git commit -m "feat(map): unionBox, for framing a zone with no geometry of its own"
```

---

### Task 5: The band component

**Files:**
- Create: `components/zonasi/ZoneSummaryCard.tsx`
- Modify: `app/globals.css`

**Interfaces:**
- Consumes: `ZoneRow`, `ZoneSummary` (Task 3)
- Produces: `<ZoneSummaryCard summary={ZoneSummary} paneOpen={boolean} onPick={(row: ZoneRow) => void} />`

No automated test: vitest runs in a node environment with no React Testing
Library. This component is verified in the browser in Task 8.

- [ ] **Step 1: Add the scroller style to `app/globals.css`**

Append at the end of the file:

```css
/* The zone summary band's strip of children.
   The last chip fades out at the right edge, so a scrollable strip reads as
   continuing rather than as ending. When nothing overflows, the masked strip
   is empty background and the fade is invisible — no measurement needed.
   The native scrollbar is hidden because it would eat a sixth of a 76px band;
   the fade and the partially-visible chip are the affordance. */
.zone-band-scroll {
  scrollbar-width: none;
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
  mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
}

.zone-band-scroll::-webkit-scrollbar {
  display: none;
}
```

- [ ] **Step 2: Write the component**

Create `components/zonasi/ZoneSummaryCard.tsx`:

```tsx
'use client'

import type { ZoneRow, ZoneSummary } from '@/lib/zonasi/client/zoneSummary'

const nf = new Intl.NumberFormat('id-ID')

/**
 * A fixed band above the map: the open zone, and its children ranked by
 * untapped prospects.
 *
 * Its height never changes. ZonaMap keys its pan/zoom on the measured
 * container size, so a band that grew or collapsed would silently reset the
 * view the user had just set — which is why the children scroll sideways
 * instead of expanding downwards.
 */
export function ZoneSummaryCard({
  summary, paneOpen, onPick,
}: {
  summary: ZoneSummary
  paneOpen: boolean
  onPick: (row: ZoneRow) => void
}) {
  const empty = summary.rows.length === 0

  return (
    <div
      className={
        'flex h-19 items-stretch border-b border-border bg-card ' +
        // The detail pane is an overlay spanning the whole row, so it would
        // cover the right end of the strip. Padding reflows the CONTENT, never
        // the height, so the map below is untouched.
        (paneOpen ? 'pr-[min(340px,80vw)]' : '')
      }
    >
      <div className="flex w-[196px] shrink-0 flex-col justify-center gap-0.5 border-r border-border px-4">
        <span className="text-[11px] font-medium uppercase leading-none tracking-[0.02em] text-muted-foreground">
          {summary.levelNoun}
        </span>
        <span
          title={summary.title}
          className="truncate text-[15px] font-semibold leading-tight"
        >
          {summary.title}
        </span>
        {/* Switching a filter changes these numbers with no other signal, so
            the change is announced rather than silent. */}
        <span aria-live="polite" className="text-[11px] leading-tight">
          <span
            className="font-mono"
            style={{ color: 'var(--color-marker-prospect)' }}
          >
            {nf.format(summary.totals.prospects)}
          </span>
          <span className="text-muted-foreground"> prospek · </span>
          <span
            className="font-mono"
            style={{ color: 'var(--color-marker-customer)' }}
          >
            {nf.format(summary.totals.customers)}
          </span>
          <span className="text-muted-foreground">
            {' '}pelanggan · {summary.totals.coverage}% cakupan
          </span>
        </span>
      </div>

      {empty ? (
        <p className="flex items-center px-4 text-[12px] text-muted-foreground">
          Belum ada wilayah untuk diringkas.
        </p>
      ) : (
        <div className="zone-band-scroll flex min-w-0 flex-1 items-stretch overflow-x-auto">
          {summary.rows.map((row) => (
            <ZoneChip key={row.code} row={row} onPick={onPick} />
          ))}
        </div>
      )}
    </div>
  )
}

function ZoneChip({
  row, onPick,
}: { row: ZoneRow; onPick: (row: ZoneRow) => void }) {
  return (
    <button
      type="button"
      onClick={() => onPick(row)}
      aria-label={
        `${row.name}: ${nf.format(row.prospects)} prospek belum digarap, ` +
        `${nf.format(row.customers)} pelanggan`
      }
      className={
        'flex w-[132px] shrink-0 flex-col justify-center gap-1.5 border-r ' +
        'border-border px-3 text-left hover:bg-muted focus-visible:outline-2 ' +
        'focus-visible:-outline-offset-2 focus-visible:outline-ring'
      }
      // Whitespace — demand with no MGF presence — carries a violet edge, the
      // same fact the map's violet fill encodes.
      style={
        row.whitespace
          ? { boxShadow: 'inset 2px 0 0 0 var(--color-marker-prospect)' }
          : undefined
      }
    >
      <span className="truncate text-[12px] leading-none text-muted-foreground">
        {row.name}
      </span>

      <span className="flex items-baseline gap-1.5">
        <span
          className="font-mono text-[18px] font-semibold leading-none"
          style={{ color: 'var(--color-marker-prospect)' }}
        >
          {nf.format(row.prospects)}
        </span>
        <span
          className="font-mono text-[12px] leading-none"
          style={{ color: 'var(--color-marker-customer)' }}
        >
          {nf.format(row.customers)}
        </span>
      </span>

      {/* Relative to the biggest row on screen, so the strip is readable at
          every level rather than flat at the deepest one. */}
      <span
        aria-hidden
        className="block h-[3px] w-full overflow-hidden rounded-full"
        style={{ background: 'var(--color-zone-1)' }}
      >
        <span
          className="block h-full rounded-full"
          style={{
            width: `${Math.round(row.share * 100)}%`,
            background:
              'color-mix(in oklch, var(--color-zone-prospect) 30%, transparent)',
          }}
        />
      </span>
    </button>
  )
}
```

- [ ] **Step 3: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: no errors from `ZoneSummaryCard.tsx`. Errors from `ZonasiScreen.tsx`,
`ZonaMap.tsx` and `Breadcrumb.tsx` are expected until Tasks 6 and 7.

- [ ] **Step 4: Commit**

```bash
git add components/zonasi/ZoneSummaryCard.tsx app/globals.css
git commit -m "feat(ui): zone summary band above the map"
```

---

### Task 6: One navigation function, and the band wired in

The breadcrumb, the filter rail, the detail panel, the Escape ladder and the
band all navigate through a single `onNavigate(crumb | null)`, so an island and
an area take the same code path.

**Files:**
- Modify: `components/zonasi/Breadcrumb.tsx`
- Modify: `components/zonasi/ZonasiScreen.tsx`

**Interfaces:**
- Consumes: `Crumb`, `crumbName` (Task 2); `buildZoneSummary`, `ZoneRow` (Task 3); `ZoneSummaryCard` (Task 5); `islandByCode` (Task 1)
- Produces: `ZonaMap` is passed `onNavigate: (crumb: Crumb | null) => void` instead of `onDrill` (Task 7 changes `ZonaMap` to match)

- [ ] **Step 1: Rewrite `Breadcrumb.tsx` to take crumbs**

Replace the whole file with:

```tsx
'use client'

import { crumbName, type Crumb } from '@/lib/zonasi/client/useDrillDown'

export function Breadcrumb({
  trail, onNavigate,
}: {
  trail: Crumb[]
  onNavigate: (crumb: Crumb | null) => void
}) {
  return (
    <nav
      aria-label="Navigasi wilayah"
      className="absolute left-3 top-3 z-10 flex items-center gap-1 rounded-md border border-border bg-card/90 px-2 py-1 text-[12px] backdrop-blur"
    >
      {/* The nation is rendered here rather than carried in the trail, so the
          crumb union stays exactly two cases and going home is null. */}
      <CrumbLink
        label="Indonesia"
        onClick={() => onNavigate(null)}
        last={trail.length === 0}
      />
      {trail.map((c, i) => (
        <span
          key={c.kind === 'island' ? `island:${c.code}` : `area:${c.area.code}`}
          className="flex items-center gap-1"
        >
          <span aria-hidden className="text-muted-foreground">
            /
          </span>
          <CrumbLink
            label={crumbName(c)}
            onClick={() => onNavigate(c)}
            last={i === trail.length - 1}
          />
        </span>
      ))}
    </nav>
  )
}

function CrumbLink({
  label, onClick, last,
}: { label: string; onClick: () => void; last: boolean }) {
  // The last crumb is text, not a button: clicking where you already are does
  // nothing, and rendering it as a control implies otherwise.
  if (last) {
    return (
      <span aria-current="page" className="font-medium">
        {label}
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="h-6 rounded px-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
    >
      {label}
    </button>
  )
}
```

- [ ] **Step 2: Update the imports in `ZonasiScreen.tsx`**

Replace the `readDrill` and `areas` import lines with:

```ts
import { readDrill, type Crumb } from '@/lib/zonasi/client/useDrillDown'
import { areaByCode, childLevel } from '@/lib/zonasi/geo/areas'
import { islandByCode } from '@/lib/zonasi/geo/islands'
import { buildZoneSummary } from '@/lib/zonasi/client/zoneSummary'
import type { ZoneRow } from '@/lib/zonasi/client/zoneSummary'
```

Add, beside the other component imports:

```ts
import { ZoneSummaryCard } from './ZoneSummaryCard'
```

The `import type { Area } from '@/lib/zonasi/types'` line becomes unused —
remove it.

- [ ] **Step 3: Scope the markers to an island**

Replace the `scopedMarkers` memo with:

```ts
  // Markers inside the zone currently on screen. Deeper levels are summarised
  // from the same array the payload already shipped — no round trip.
  const scopedMarkers = useMemo(() => {
    if (drill.areaCode === null) {
      if (drill.islandCode === null) return visibleMarkers
      const inIsland = new Set(islandByCode(drill.islandCode)?.provinces ?? [])
      return visibleMarkers.filter((m) => inIsland.has(m.provinceCode))
    }
    const key = drill.level === 'kabupaten' ? 'provinceCode' : 'kabCode'
    return visibleMarkers.filter((m) => m[key] === drill.areaCode)
  }, [visibleMarkers, drill])
```

- [ ] **Step 4: Build the summary, and replace `onDrill` with `onNavigate`**

Add, after the `areas` memo:

```ts
  // Fed the FILTER-VISIBLE, UN-SCOPED array on purpose: buildZoneSummary does
  // its own scoping from `drill`, so the band and the map cannot disagree
  // about which zone is open.
  const summary = useMemo(
    () => buildZoneSummary({ markers: visibleMarkers, drill }),
    [visibleMarkers, drill],
  )
```

Replace the whole `onDrill` callback with:

```ts
  // One function for every way of moving: a breadcrumb, a polygon, a filter
  // rail entry, a band chip, and Escape. `island` is only ever set at the
  // island view — below it the island is derived, and carrying it in the URL
  // as well would be a second source for one fact.
  const onNavigate = useCallback((crumb: Crumb | null) => {
    setReviewOpen(false)
    if (!crumb) {
      patch({ level: null, area: null, island: null, sel: null }, 'push')
      return
    }
    if (crumb.kind === 'island') {
      patch({ level: null, area: null, island: crumb.code, sel: null }, 'push')
      return
    }
    const next = childLevel(crumb.area.level)
    if (!next) return
    patch(
      { level: next, area: crumb.area.code, island: null, sel: null },
      'push',
    )
  }, [patch])

  /** A band chip: an island opens the island view, an area drills into it. */
  const onPickRow = useCallback((row: ZoneRow) => {
    if (row.kind === 'island') {
      const island = islandByCode(row.code)
      if (island) {
        onNavigate({ kind: 'island', code: island.code, name: island.name })
      }
      return
    }
    const area = areaByCode(row.code)
    if (area) onNavigate({ kind: 'area', area })
  }, [onNavigate])
```

Resolving the island through `islandByCode` rather than casting `row.code` is
deliberate: `ZoneRow.code` is a plain `string` because a row may be an island or
an area, and the lookup is what proves which.

- [ ] **Step 5: Update the Escape ladder and the remaining call sites**

In the Escape effect, replace the `onDrill` call:

```ts
      } else if (drill.trail.length > 0) {
        onNavigate(drill.trail[drill.trail.length - 2] ?? null)
      } else if (selection) {
```

and change that effect's dependency array to
`[selection, patch, reviewOpen, drill, onNavigate]`.

In `<FilterRail>`, replace the `onArea` prop with:

```tsx
            onArea={(code) => {
              const area = code ? areaByCode(code) : null
              onNavigate(area ? { kind: 'area', area } : null)
            }}
```

In `<DetailPanel>`, replace `onDrill={onDrill}` with:

```tsx
                  onDrill={(area) =>
                    onNavigate(area ? { kind: 'area', area } : null)
                  }
```

`DetailPanel` keeps its `onDrill: (area: Area | null) => void` prop. That is
deliberate — it deals only in areas, so it is adapted at the call site rather
than widened for no reason.

- [ ] **Step 6: Put the band above the map**

Replace the whole `<main>` element with:

```tsx
        <main className="relative grid min-h-0 grid-rows-[auto_minmax(0,1fr)] bg-background">
          <ZoneSummaryCard
            summary={summary}
            paneOpen={pane.open}
            onPick={onPickRow}
          />

          {/* The map owns its own positioning context: the mode toggle and the
              breadcrumb are absolute against the MAP, not against the band. */}
          <div className="relative min-h-0">
            {mode === 'zona' ? (
              <ZonaMap
                areas={areas}
                markers={scopedMarkers}
                drill={drill}
                selection={selection}
                whitespaceOnly={filters.whitespaceOnly}
                hasAnyData={data.markers.length > 0}
                onSelect={(s) => {
                  setReviewOpen(false)
                  patch({ sel: s ? `${s.kind}:${s.id}` : null })
                }}
                onNavigate={onNavigate}
              />
            ) : (
              <PetaMap
                markers={scopedMarkers}
                selection={selection}
                onSelect={(s) => {
                  setReviewOpen(false)
                  patch({ sel: `${s.kind}:${s.id}` })
                }}
              />
            )}
            <MapModeToggle mode={mode} onChange={setMode} />
          </div>
        </main>
```

- [ ] **Step 7: Verify**

Run: `npx vitest run` — expected PASS.
Run: `npx tsc --noEmit` — expected: only errors inside `ZonaMap.tsx`, fixed next.

- [ ] **Step 8: Commit**

```bash
git add components/zonasi/Breadcrumb.tsx components/zonasi/ZonasiScreen.tsx
git commit -m "feat(zonasi): one navigation function, and the band above the map"
```

---

### Task 7: The map while an island is open

**Files:**
- Modify: `components/zonasi/ZonaMap.tsx`

**Interfaces:**
- Consumes: `Crumb`, `crumbName` (Task 2); `islandByCode` (Task 1); `unionBox`, `Box` (Task 4)
- Produces: `ZonaMap` with an `onNavigate: (crumb: Crumb | null) => void` prop

**Rules, from the spec:**
- Geometry is unchanged — the island view *is* the province level, same file.
- Provinces outside the island dim to `fillOpacity 0.3`, the treatment
  `whitespaceOnly` already uses. Dimmed, never removed: hiding polygons leaves
  holes in the coastline.
- The view fits the union of the member provinces' projected bounds, **derived
  from the view key, not set in an effect**, so it does not trip
  `react-hooks/set-state-in-effect` and a manual pan is preserved while the
  island stays open.
- Province summaries are **not** rescoped. A dimmed province keeps its true
  national numbers, so clicking one still tells the truth, and drills normally.

- [ ] **Step 1: Update the imports and the props**

Replace the `areas`, `useDrillDown` and `viewport` imports with:

```ts
import { areaByCode, childLevel } from '@/lib/zonasi/geo/areas'
import { islandByCode } from '@/lib/zonasi/geo/islands'
import {
  useGeometry, crumbName, type DrillState, type Crumb,
} from '@/lib/zonasi/client/useDrillDown'
import {
  IDENTITY, MIN_K, clampView, zoomAt, panBy, fitBox, unionBox, transformOf,
} from '@/lib/zonasi/client/viewport'
import type { Box, View } from '@/lib/zonasi/client/viewport'
```

Remove the now-unused `import type { Area } from '@/lib/zonasi/types'`.

In `interface Props`, replace `onDrill: (area: Area | null) => void` with:

```ts
  onNavigate: (crumb: Crumb | null) => void
```

and update the destructured parameter list to match:

```ts
export function ZonaMap({
  areas, markers, drill, selection, whitespaceOnly, hasAnyData, onSelect, onNavigate,
}: Props) {
```

- [ ] **Step 2: Key the view on the island, and frame it**

Replace the `viewKey` line with:

```ts
  // The view is keyed by the zone on screen and derived, not reset in an
  // effect: drilling refits the projection, so the old pan/zoom is meaningless
  // and must not be carried across. The island belongs in the key because it
  // reframes the same geometry.
  const viewKey = `${drill.level}:${drill.areaCode ?? ''}:${drill.islandCode ?? ''}:${W}x${H}`
```

Delete the line `const view: View = stored.key === viewKey ? stored : IDENTITY`
and, after the `proj` memo, add:

```ts
  /** The provinces framed and kept bright, or null when no island is open. */
  const islandProvinces = useMemo(() => {
    // Only the island VIEW itself: once an area is drilled the geometry is
    // already that area's children and there is nothing to dim.
    if (drill.areaCode !== null || drill.islandCode === null) return null
    const island = islandByCode(drill.islandCode)
    return island ? new Set(island.provinces) : null
  }, [drill.areaCode, drill.islandCode])

  // An island has no geometry file, so its extent is the union of its member
  // provinces' PROJECTED bounds — fitBox takes viewBox coordinates, not lon/lat.
  const islandBox = useMemo<Box | null>(() => {
    if (!proj || !islandProvinces) return null
    const boxes = proj.features
      .filter((f) => islandProvinces.has(codeOfFeature(f as AreaFeature, 'province')))
      .map((f) => proj.bounds(f as AreaFeature))
      .filter((b) => b.every(Number.isFinite))
    return unionBox(boxes)
  }, [proj, islandProvinces])

  // Derived, never assigned in an effect: the fitted island is simply where
  // this view key starts, so a manual pan afterwards still survives.
  const base = islandBox ? fitBox(islandBox, W, H) : IDENTITY
  const view: View = stored.key === viewKey ? stored : base
```

In the wheel listener, replace `v.key === viewKey ? v : IDENTITY` with
`v.key === viewKey ? v : base`, and add `base` to that effect's dependency array.
(`base` is rebuilt each render, so the effect re-subscribes; that is harmless —
it only ever holds one `wheel` listener, and it is removed on cleanup.)

- [ ] **Step 3: Dim the provinces outside the island**

Inside the polygon `map`, replace the `dim` line with:

```ts
            // Dimmed, never removed: hiding polygons leaves holes in the
            // coastline and the country stops being readable. A dimmed
            // province keeps its true national numbers, so clicking one still
            // tells the truth — and drills normally.
            const outsideIsland = islandProvinces !== null && !islandProvinces.has(code)
            const dim = (whitespaceOnly && !isWhitespace) || outsideIsland
```

- [ ] **Step 4: Route every navigation through `onNavigate`**

Replace the `activate` closure with:

```ts
            const activate = () => {
              onSelect({ kind: 'area', id: code })
              const area = areaByCode(code)
              if (canDrill && area) onNavigate({ kind: 'area', area })
            }
```

Replace the `<Breadcrumb …>` line with:

```tsx
      <Breadcrumb trail={drill.trail} onNavigate={onNavigate} />
```

Replace the `aria-label` on the `<svg>` with:

```tsx
        aria-label={
          drill.trail.length === 0
            ? 'Peta zona distributor dan prosesor kaca Indonesia'
            : `Peta wilayah ${crumbName(drill.trail[drill.trail.length - 1])}`
        }
```

- [ ] **Step 5: Verify**

Run: `npx vitest run` — expected PASS.
Run: `npx tsc --noEmit` — expected: no errors.
Run: `npm run lint` — expected: no errors, and in particular no
`react-hooks/set-state-in-effect`.

- [ ] **Step 6: Commit**

```bash
git add components/zonasi/ZonaMap.tsx
git commit -m "feat(map): frame and highlight the open island"
```

---

### Task 8: Browser verification

The band and the map changes have no automated test — vitest runs in node with
no React Testing Library — so screenshots against the seeded database are the
evidence.

**Files:** none changed unless a defect is found.

- [ ] **Step 1: Start the app**

Run: `npm run dev`

If a dev server was already running before Task 5, restart it. A long-running
`next dev` serves a stale stylesheet, and the new `.zone-band-scroll` class and
`h-19` utility would silently do nothing.

- [ ] **Step 2: Walk the four levels, capturing a screenshot at each**

Open `http://localhost:3000` and confirm:

1. **Indonesia.** Band reads `PULAU / Indonesia`, seven island chips, most
   prospects first. The totals reconcile with the chips.
2. **Click the `Jawa` chip.** URL becomes `?island=jawa`. Breadcrumb reads
   `Indonesia / Jawa`. The map frames Java; every province outside it is dimmed
   but still drawn. Band reads `PROVINSI / Jawa` with six province chips.
3. **Click a province chip.** URL becomes `?level=kabupaten&area=…` with no
   `island` param; the breadcrumb still reads `Indonesia / Jawa / <province>`.
   Band reads `KABUPATEN/KOTA`.
4. **Click a kabupaten chip.** Band reads `KECAMATAN`, and the strip scrolls
   sideways with the right edge faded.

- [ ] **Step 3: Check the states that are easy to get wrong**

- **Detail pane.** Click a marker. The pane opens, the band's chips reflow clear
  of it, and **the map does not jump or reset its zoom**. Close it again.
- **Filter.** Untick `Prospek`. The band's numbers change in step with the map.
- **Whitespace.** Chips with prospects and no customers keep their violet left
  edge.
- **Escape.** From a kabupaten view, Escape climbs one step at a time back
  through the island to Indonesia.
- **Back button.** The same path in reverse.
- **Empty.** Type nonsense into the search box: the band shows
  `0 prospek · 0 pelanggan · 0% cakupan`, chips all at zero, no bars drawn.
- **Keyboard.** Tab into the strip; each chip takes focus with a visible ring
  and scrolls into view.
- **Dark theme.** All of the above still legible; no raw colour, and nothing
  emerald that is not MGF presence.

- [ ] **Step 4: Commit any fixes, then mark the spec implemented**

If Step 2 or 3 turned up defects, fix them, re-run `npx vitest run` and
`npm run lint`, and commit.

Then:

```bash
sed -i 's/^Status: approved$/Status: implemented/' docs/superpowers/specs/2026-09-07-zone-summary-card-design.md
git add docs/superpowers/specs/2026-09-07-zone-summary-card-design.md
git commit -m "docs(spec): zone summary band implemented"
```

---

## Notes for the executor

- The working tree already carries unrelated in-flight work (`ScanControl`,
  `detailPane`, `scanState`, `useScan`, the `app/api/scrape/*` routes). Do not
  commit those files with this work — stage only the files each task names.
- Tasks 2 through 7 leave the tree temporarily un-typecheckable: Task 2 changes
  `DrillState`, and its consumers are not repaired until Tasks 6 and 7. Each
  task's own test suite still passes throughout, and `npx tsc --noEmit` is clean
  again at the end of Task 7.
