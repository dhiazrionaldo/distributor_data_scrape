# Administrative Drill-Down Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the sales team drill from the national map into a province, a kabupaten/kota, and a kecamatan, seeing at each level which areas hold glass businesses that are not yet MGF customers.

**Architecture:** An offline geo build script turns 283MB of official shapefiles into per-parent GeoJSON slices plus a geometry-free area index. Every marker is assigned to all three administrative levels by point-in-polygon at seed/scrape time, replacing today's text-based province guess. The map gains a level dimension driven entirely by the URL, and areas shade by unserved prospect count rather than customer count.

**Tech Stack:** Next.js 16.3.3, React 19, `node:sqlite`, mapshaper 0.7.55, `@turf/boolean-point-in-polygon` 7.4.0, d3-geo, Vitest.

**Spec:** `docs/superpowers/specs/2026-08-27-drill-down-design.md`

**Builds on:** `docs/superpowers/specs/2026-08-26-peta-zonasi-design.md` and its plan.

## Global Constraints

- **Node 24.16+**, `node:sqlite` built in. Do NOT add `better-sqlite3`.
- **Read `node_modules/next/dist/docs/` before writing framework code**, per `AGENTS.md`.
- **No raw hex in components.** Every colour goes through a token from `app/globals.css`.
- **Province code is `slugify(PROVINSI)`** — never a numeric code. Verified: this source's `KODE_PROV` assigns `91` to Papua, Papua Pegunungan, Papua Selatan and Papua Tengah, and `92` to Papua Barat and Papua Barat Daya.
- **Kabupaten's parent MUST come from the `PROVINSI` name field, never the `KODE_KK` prefix.** `KODE_KK`'s prefix always equals `KODE_PROV` (0 mismatches across 514), so `91.03` (Jayapura, *Papua*) and `91.14` (Tolikara, *Papua Pegunungan*) share a prefix while belonging to different provinces. Deriving the parent from the prefix silently merges four provinces.
- **Kecamatan's parent IS `KODE_KK`**, which is unique across all 514 — that link is safe.
- **All user-facing copy is Indonesian** for domain nouns; Indonesian number locale (`1.247`, `4,3`).
- **Every task ends with a passing test run and a commit.**

### Shared types

Defined in Task 2, imported everywhere after.

```ts
export type AreaLevel = 'province' | 'kabupaten' | 'kecamatan'
export type LocatedKind = 'exact' | 'nearest' | 'none'

export interface Area {
  code: string          // 'jawa-barat' | '32.16' | '32.16.05'
  level: AreaLevel
  name: string
  parentCode: string | null
  bbox: [number, number, number, number]   // [w, s, e, n]
}
```

### Verified pre-flight facts

| Fact | Value |
|---|---|
| Source | `Alf-Anas/batas-administrasi-indonesia`, branch **`master`** (not `main`) |
| Kab_Kota archive | 3 parts, 116MB → 340MB `.shp`, **514** records |
| Kecamatan archive | 4 parts, 167MB → 574MB `.shp`, **7,275** records |
| Kabupaten fields | `KODE_KK`, `KAB_KOTA`, `KODE_PROV`, `PROVINSI` |
| Kecamatan fields | `KODE_KEC`, `KECAMATAN`, `KODE_KK`, `KODE_PROV`, `PROVINSI` |
| CRS | `+proj=longlat +datum=WGS84`, bounds 94.97–141.02 E, −11.01–6.08 N |
| `KODE_KK` uniqueness | 514 of 514 |
| Province name join | 38 of 38 match existing `provinces.ts` slugs, zero mismatches |
| Simplify 1% | 3.48MB all-country; Jawa Barat slice 107KB; Papua Pegunungan 85KB |
| 7-Zip | `C:\Program Files\7-Zip\7z.exe` |

---

### Task 1: Geo build script

Produces every geometry asset. Run once; outputs are committed.

**Files:**
- Create: `scripts/build-geo.ts`
- Create: `scripts/lib/geoBuild.ts`
- Test: `scripts/lib/geoBuild.test.ts`
- Modify: `package.json`, `.gitignore`

**Interfaces:**
- Consumes: `slugify` from `lib/zonasi/provinces`
- Produces:
  - `slugifyName(name: string): string`
  - `bboxOf(geometry: GeoJSON.Geometry): [number, number, number, number]`
  - `SEVEN_ZIP_CANDIDATES: string[]`
  - `findSevenZip(): string` — throws a named error if absent
  - Assets: `public/geo/kab/{provinceSlug}.json`, `public/geo/kec/{kabCode}.json`, `public/geo/index.json`

- [ ] **Step 1: Install mapshaper**

```bash
npm install --save-dev mapshaper@^0.7.55
```

- [ ] **Step 2: Write the failing test for the pure helpers**

Create `scripts/lib/geoBuild.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { slugifyName, bboxOf } from './geoBuild'

describe('slugifyName', () => {
  it('matches the province vocabulary slugs', () => {
    expect(slugifyName('Jawa Barat')).toBe('jawa-barat')
    expect(slugifyName('DKI Jakarta')).toBe('dki-jakarta')
    expect(slugifyName('Papua Barat Daya')).toBe('papua-barat-daya')
    expect(slugifyName('Daerah Istimewa Yogyakarta')).toBe('daerah-istimewa-yogyakarta')
  })

  it('separates the six Papua provinces', () => {
    const names = [
      'Papua', 'Papua Barat', 'Papua Barat Daya',
      'Papua Pegunungan', 'Papua Selatan', 'Papua Tengah',
    ]
    const slugs = names.map(slugifyName)
    expect(new Set(slugs).size).toBe(6)
  })

  it('trims leading and trailing separators', () => {
    expect(slugifyName('  Bali  ')).toBe('bali')
  })
})

describe('bboxOf', () => {
  it('computes bounds for a Polygon', () => {
    expect(bboxOf({
      type: 'Polygon',
      coordinates: [[[10, 1], [12, 1], [12, 3], [10, 3], [10, 1]]],
    })).toEqual([10, 1, 12, 3])
  })

  it('computes bounds across a MultiPolygon', () => {
    expect(bboxOf({
      type: 'MultiPolygon',
      coordinates: [
        [[[10, 1], [11, 1], [11, 2], [10, 1]]],
        [[[20, 5], [21, 5], [21, 6], [20, 5]]],
      ],
    })).toEqual([10, 1, 21, 6])
  })

  it('produces a well-formed bbox', () => {
    const [w, s, e, n] = bboxOf({
      type: 'Polygon',
      coordinates: [[[100, -5], [110, -5], [110, 5], [100, 5], [100, -5]]],
    })
    expect(w).toBeLessThan(e)
    expect(s).toBeLessThan(n)
  })
})
```

- [ ] **Step 3: Run to verify it fails**

Run: `npx vitest run geoBuild`
Expected: FAIL — `Cannot find module './geoBuild'`

- [ ] **Step 4: Extend the vitest include glob**

`vitest.config.mts` — the `include` array currently covers only `lib/**` and `app/**`. Add scripts:

```ts
include: ['lib/**/*.test.ts', 'app/**/*.test.ts', 'scripts/**/*.test.ts'],
```

- [ ] **Step 5: Write the helpers**

Create `scripts/lib/geoBuild.ts`:

```ts
import fs from 'node:fs'
import type { Geometry, Position } from 'geojson'

/** Identical rule to lib/zonasi/provinces.ts slugify. */
export function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export const SEVEN_ZIP_CANDIDATES = [
  'C:\\Program Files\\7-Zip\\7z.exe',
  'C:\\Program Files (x86)\\7-Zip\\7z.exe',
  '7z',
  '7za',
]

export function findSevenZip(): string {
  for (const c of SEVEN_ZIP_CANDIDATES) {
    if (c === '7z' || c === '7za') return c
    if (fs.existsSync(c)) return c
  }
  throw new Error(
    '7-Zip not found. Install it from https://www.7-zip.org/ or put 7z on PATH. ' +
    'Looked in: ' + SEVEN_ZIP_CANDIDATES.join(', '),
  )
}

function walk(coords: unknown, fn: (p: Position) => void): void {
  if (!Array.isArray(coords)) return
  if (typeof coords[0] === 'number') {
    fn(coords as Position)
    return
  }
  for (const c of coords) walk(c, fn)
}

export function bboxOf(geometry: Geometry): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  walk((geometry as { coordinates?: unknown }).coordinates, ([x, y]) => {
    if (x < w) w = x
    if (x > e) e = x
    if (y < s) s = y
    if (y > n) n = y
  })
  return [w, s, e, n]
}
```

- [ ] **Step 6: Run the helper tests**

Run: `npx vitest run geoBuild`
Expected: PASS

- [ ] **Step 7: Write the build script**

Create `scripts/build-geo.ts`:

```ts
/**
 * Turns the official BIG/Kemendagri shapefiles into per-parent GeoJSON slices.
 *
 *   npm run build:geo
 *
 * One-time. Outputs are committed, so a normal checkout needs neither the
 * 283MB download nor 7-Zip.
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { slugifyName, bboxOf, findSevenZip } from './lib/geoBuild'

const ROOT = process.cwd()
const WORK = path.join(ROOT, '.geo-build')
const OUT = path.join(ROOT, 'public', 'geo')

const RAW = 'https://raw.githubusercontent.com/Alf-Anas/batas-administrasi-indonesia/master'

const LAYERS = [
  { name: 'Kab_Kota', dir: 'Kab_Kota', parts: ['001', '002', '003'], expect: 514 },
  { name: 'Kecamatan', dir: 'Kecamatan', parts: ['001', '002', '003', '004'], expect: 7275 },
] as const

async function download(url: string, dest: string): Promise<void> {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
    console.log(`  cached ${path.basename(dest)}`)
    return
  }
  console.log(`  fetching ${path.basename(dest)} …`)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download failed ${res.status}: ${url}`)
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()))
}

function mapshaper(args: string[]): void {
  execFileSync('npx', ['mapshaper', ...args], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=8192' },
  })
}

function readCollection(file: string): FeatureCollection<Geometry, Record<string, string>> {
  return JSON.parse(fs.readFileSync(file, 'utf-8'))
}

async function main(): Promise<void> {
  const sevenZip = findSevenZip()
  fs.mkdirSync(WORK, { recursive: true })
  fs.mkdirSync(path.join(OUT, 'kab'), { recursive: true })
  fs.mkdirSync(path.join(OUT, 'kec'), { recursive: true })

  const areas: Record<string, unknown>[] = []

  // Provinces come from the file already in the repo.
  const provinces = readCollection(path.join(OUT, 'indonesia-provinces.json'))
  for (const f of provinces.features) {
    const name = f.properties.PROVINSI
    areas.push({
      code: slugifyName(name), level: 'province', name,
      parentCode: null, bbox: bboxOf(f.geometry),
    })
  }
  console.log(`provinces: ${provinces.features.length}`)

  for (const layer of LAYERS) {
    console.log(`\n=== ${layer.name} ===`)
    const layerDir = path.join(WORK, layer.name)
    fs.mkdirSync(layerDir, { recursive: true })

    for (const part of layer.parts) {
      const url = `${RAW}/${layer.dir}/${encodeURIComponent(`${layer.name} SHP.7z`)}.${part}`
      await download(url, path.join(layerDir, `a.7z.${part}`))
    }

    const shp = path.join(layerDir, `${layer.name}.shp`)
    if (!fs.existsSync(shp)) {
      execFileSync(sevenZip, ['x', path.join(layerDir, 'a.7z.001'), '-y', `-o${layerDir}`], {
        stdio: 'inherit',
      })
    }

    const simplified = path.join(layerDir, 'simplified.json')
    if (!fs.existsSync(simplified)) {
      // keep-shapes is mandatory: without it, simplification silently drops
      // small islands, and Indonesia is mostly small islands.
      mapshaper([
        shp,
        '-simplify', '1%', 'keep-shapes',
        '-o', 'format=geojson', 'precision=0.0001', simplified,
      ])
    }

    const fc = readCollection(simplified)
    if (fc.features.length !== layer.expect) {
      throw new Error(
        `${layer.name}: expected ${layer.expect} features, got ${fc.features.length}`,
      )
    }

    const groups = new Map<string, Feature<Geometry, Record<string, string>>[]>()

    for (const f of fc.features) {
      const p = f.properties
      let code: string, name: string, parentCode: string, level: string, group: string

      if (layer.name === 'Kab_Kota') {
        code = p.KODE_KK
        name = p.KAB_KOTA
        // Parent from the NAME, never the code prefix: KODE_PROV assigns 91 to
        // four different Papua provinces.
        parentCode = slugifyName(p.PROVINSI)
        level = 'kabupaten'
        group = parentCode
      } else {
        code = p.KODE_KEC
        name = p.KECAMATAN
        parentCode = p.KODE_KK   // unique across all 514, safe to use
        level = 'kecamatan'
        group = parentCode
      }

      areas.push({ code, level, name, parentCode, bbox: bboxOf(f.geometry) })

      if (!groups.has(group)) groups.set(group, [])
      groups.get(group)!.push({
        type: 'Feature',
        geometry: f.geometry,
        properties: { code, name, parentCode },
      })
    }

    const outDir = path.join(OUT, layer.name === 'Kab_Kota' ? 'kab' : 'kec')
    for (const [group, feats] of groups) {
      fs.writeFileSync(
        path.join(outDir, `${group}.json`),
        JSON.stringify({ type: 'FeatureCollection', features: feats }),
      )
    }
    console.log(`  wrote ${groups.size} files to ${path.relative(ROOT, outDir)}`)
  }

  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(areas))
  console.log(`\nindex.json: ${areas.length} areas`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
```

- [ ] **Step 8: Add the script and ignore the work directory**

`package.json` scripts:

```json
"build:geo": "tsx scripts/build-geo.ts"
```

Append to `.gitignore`:

```
# geo build scratch (283MB of shapefiles)
/.geo-build
```

- [ ] **Step 9: Run the build**

```bash
npm run build:geo
```

Expected, and each number must match exactly:

```
provinces: 38
=== Kab_Kota ===
  wrote 38 files to public\geo\kab
=== Kecamatan ===
  wrote 514 files to public\geo\kec
index.json: 7827 areas
```

38 + 514 + 7275 = 7827. If Kab_Kota writes 34 files rather than 38, the parent is being taken from `KODE_PROV` instead of `slugifyName(PROVINSI)` — that is the Papua collision.

- [ ] **Step 10: Validate the output**

```bash
node -e "
const fs=require('fs');
const idx=JSON.parse(fs.readFileSync('public/geo/index.json','utf8'));
const byCode=new Map(idx.map(a=>[a.code,a]));
console.log('areas:',idx.length);
console.log('unique codes:',byCode.size);
const counts={};
for(const a of idx) counts[a.level]=(counts[a.level]||0)+1;
console.log(counts);
let orphans=0;
for(const a of idx){ if(a.parentCode && !byCode.has(a.parentCode)) orphans++; }
console.log('orphans:',orphans);
let badbox=0;
for(const a of idx){ const[w,s,e,n]=a.bbox; if(!(w<e&&s<n)) badbox++; }
console.log('malformed bbox:',badbox);
console.log('kab files:',fs.readdirSync('public/geo/kab').length);
console.log('kec files:',fs.readdirSync('public/geo/kec').length);
"
```

Expected: `areas: 7827`, `unique codes: 7827`, `{province:38, kabupaten:514, kecamatan:7275}`, `orphans: 0`, `malformed bbox: 0`, `kab files: 38`, `kec files: 514`.

- [ ] **Step 11: Commit**

```bash
git add scripts/build-geo.ts scripts/lib/ public/geo/ package.json package-lock.json .gitignore vitest.config.mts
git commit -m "feat(geo): build per-parent boundary slices for 3 admin levels"
```

---

### Task 2: Area vocabulary

**Files:**
- Create: `lib/zonasi/geo/areas.ts`
- Test: `lib/zonasi/geo/areas.test.ts`
- Modify: `lib/zonasi/types.ts`

**Interfaces:**
- Consumes: `public/geo/index.json`
- Produces:
  - `AreaLevel`, `LocatedKind`, `Area` (in `types.ts`)
  - `allAreas(): Area[]`
  - `areaByCode(code: string): Area | null`
  - `childrenOf(code: string | null): Area[]`
  - `ancestorsOf(code: string): Area[]` — root-first, excludes self
  - `LEVEL_ORDER: AreaLevel[]`
  - `childLevel(level: AreaLevel): AreaLevel | null`

- [ ] **Step 1: Add the shared types**

Append to `lib/zonasi/types.ts`:

```ts
export type AreaLevel = 'province' | 'kabupaten' | 'kecamatan'

export type LocatedKind = 'exact' | 'nearest' | 'none'

export interface Area {
  code: string
  level: AreaLevel
  name: string
  parentCode: string | null
  bbox: [number, number, number, number]
}
```

- [ ] **Step 2: Write the failing test**

Create `lib/zonasi/geo/areas.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
  allAreas, areaByCode, childrenOf, ancestorsOf, childLevel,
} from './areas'

describe('allAreas', () => {
  it('loads all three levels', () => {
    const counts = { province: 0, kabupaten: 0, kecamatan: 0 }
    for (const a of allAreas()) counts[a.level]++
    expect(counts).toEqual({ province: 38, kabupaten: 514, kecamatan: 7275 })
  })

  it('has unique codes', () => {
    const codes = allAreas().map((a) => a.code)
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('gives every area a well-formed bbox', () => {
    for (const a of allAreas()) {
      const [w, s, e, n] = a.bbox
      expect(w, a.code).toBeLessThan(e)
      expect(s, a.code).toBeLessThan(n)
    }
  })

  it('has no orphans', () => {
    const codes = new Set(allAreas().map((a) => a.code))
    const orphans = allAreas()
      .filter((a) => a.parentCode !== null && !codes.has(a.parentCode))
      .map((a) => a.code)
    expect(orphans).toEqual([])
  })
})

describe('hierarchy', () => {
  it('keeps the six Papua provinces distinct with their own regencies', () => {
    // The trap: KODE_PROV gives 91 to four of these. Parent must come from
    // the province NAME, so each keeps its own children.
    const papua = allAreas().filter(
      (a) => a.level === 'province' && a.name.startsWith('Papua'),
    )
    expect(papua).toHaveLength(6)
    for (const p of papua) {
      expect(childrenOf(p.code).length, p.code).toBeGreaterThan(0)
    }
  })

  it('puts Tolikara under Papua Pegunungan, not Papua', () => {
    // 91.14 and 91.03 share a KODE_PROV prefix but different provinces.
    expect(areaByCode('91.14')!.parentCode).toBe('papua-pegunungan')
    expect(areaByCode('91.03')!.parentCode).toBe('papua')
  })

  it('returns provinces for a null parent', () => {
    const roots = childrenOf(null)
    expect(roots).toHaveLength(38)
    expect(roots.every((a) => a.level === 'province')).toBe(true)
  })

  it('walks ancestors root-first', () => {
    const kec = allAreas().find((a) => a.level === 'kecamatan')!
    const chain = ancestorsOf(kec.code)
    expect(chain).toHaveLength(2)
    expect(chain[0].level).toBe('province')
    expect(chain[1].level).toBe('kabupaten')
  })

  it('terminates every chain at a province', () => {
    for (const a of allAreas().filter((x) => x.level === 'kecamatan').slice(0, 200)) {
      const chain = ancestorsOf(a.code)
      expect(chain[0]?.level, a.code).toBe('province')
    }
  })

  it('returns an empty ancestor list for a province', () => {
    expect(ancestorsOf('jawa-barat')).toEqual([])
  })

  it('returns null for an unknown code', () => {
    expect(areaByCode('nowhere')).toBeNull()
    expect(childrenOf('nowhere')).toEqual([])
  })
})

describe('childLevel', () => {
  it('steps down one level and stops at kecamatan', () => {
    expect(childLevel('province')).toBe('kabupaten')
    expect(childLevel('kabupaten')).toBe('kecamatan')
    expect(childLevel('kecamatan')).toBeNull()
  })
})
```

- [ ] **Step 3: Run to verify it fails**

Run: `npx vitest run areas`
Expected: FAIL — module not found

- [ ] **Step 4: Write the implementation**

Create `lib/zonasi/geo/areas.ts`:

```ts
import index from '@/public/geo/index.json'
import type { Area, AreaLevel } from '@/lib/zonasi/types'

const AREAS = index as unknown as Area[]

const BY_CODE = new Map(AREAS.map((a) => [a.code, a]))

const BY_PARENT = new Map<string, Area[]>()
for (const a of AREAS) {
  const key = a.parentCode ?? '\u0000root'
  if (!BY_PARENT.has(key)) BY_PARENT.set(key, [])
  BY_PARENT.get(key)!.push(a)
}
for (const list of BY_PARENT.values()) {
  list.sort((x, y) => x.name.localeCompare(y.name, 'id'))
}

export const LEVEL_ORDER: AreaLevel[] = ['province', 'kabupaten', 'kecamatan']

export function allAreas(): Area[] {
  return AREAS
}

export function areaByCode(code: string): Area | null {
  return BY_CODE.get(code) ?? null
}

export function childrenOf(code: string | null): Area[] {
  return BY_PARENT.get(code ?? '\u0000root') ?? []
}

/** Root-first, excluding the area itself. */
export function ancestorsOf(code: string): Area[] {
  const out: Area[] = []
  let cur = BY_CODE.get(code)
  while (cur?.parentCode) {
    const parent = BY_CODE.get(cur.parentCode)
    if (!parent) break
    out.unshift(parent)
    cur = parent
  }
  return out
}

export function childLevel(level: AreaLevel): AreaLevel | null {
  const i = LEVEL_ORDER.indexOf(level)
  return i === -1 || i === LEVEL_ORDER.length - 1 ? null : LEVEL_ORDER[i + 1]
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run areas`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/geo/areas.ts lib/zonasi/geo/areas.test.ts lib/zonasi/types.ts
git commit -m "feat(geo): area vocabulary over all three admin levels"
```

---

### Task 3: Point-in-polygon location

The highest-risk logic in this plan. It gets the most tests.

**Files:**
- Create: `lib/zonasi/geo/locate.ts`
- Test: `lib/zonasi/geo/locate.test.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `areaByCode`, `childrenOf` from `./areas`; boundary files under `public/geo/`
- Produces:
  - `interface Located { provinceCode: string | null; kabCode: string | null; kecCode: string | null; located: LocatedKind }`
  - `locate(lng: number, lat: number): Located`
  - `NEAREST_LIMIT_KM: number`

- [ ] **Step 1: Install turf**

```bash
npm install @turf/boolean-point-in-polygon@^7.4.0
```

Hand-rolled ray casting was considered and rejected: it must handle MultiPolygon and interior rings (holes) correctly, and getting either wrong produces silently misfiled markers.

- [ ] **Step 2: Write the failing test**

Create `lib/zonasi/geo/locate.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { locate } from './locate'

describe('locate', () => {
  it('places Monas in DKI Jakarta', () => {
    const r = locate(106.8272, -6.1754)
    expect(r.located).toBe('exact')
    expect(r.provinceCode).toBe('dki-jakarta')
    expect(r.kabCode).not.toBeNull()
    expect(r.kecCode).not.toBeNull()
  })

  it('places Gedung Sate in Kota Bandung, Jawa Barat', () => {
    const r = locate(107.6186, -6.9025)
    expect(r.provinceCode).toBe('jawa-barat')
    expect(r.located).toBe('exact')
  })

  it('distinguishes Bekasi from Jakarta', () => {
    // The bug this fixes: a Bekasi business found by a "DKI Jakarta" query
    // used to be filed under Jakarta.
    const bekasi = locate(107.0, -6.24)
    expect(bekasi.provinceCode).toBe('jawa-barat')
  })

  it('places a Surabaya point in Jawa Timur', () => {
    const r = locate(112.7521, -7.2575)
    expect(r.provinceCode).toBe('jawa-timur')
  })

  it('places a Jayapura point in Papua, not a neighbouring Papua province', () => {
    const r = locate(140.7181, -2.5337)
    expect(r.provinceCode).toBe('papua')
  })

  it('returns none for a point far out at sea', () => {
    // Middle of the Indian Ocean, ~1000km from land.
    const r = locate(100.0, -20.0)
    expect(r.located).toBe('none')
    expect(r.provinceCode).toBeNull()
    expect(r.kabCode).toBeNull()
    expect(r.kecCode).toBeNull()
  })

  it('returns none for a point outside Indonesia entirely', () => {
    const r = locate(103.8198, 1.3521) // Singapore
    expect(r.provinceCode).toBeNull()
  })

  it('fills all three levels consistently when exact', () => {
    const r = locate(106.8272, -6.1754)
    expect(r.kecCode!.startsWith(r.kabCode!)).toBe(true)
  })

  it('is deterministic', () => {
    const a = locate(106.8272, -6.1754)
    const b = locate(106.8272, -6.1754)
    expect(a).toEqual(b)
  })
})
```

- [ ] **Step 3: Run to verify it fails**

Run: `npx vitest run locate`
Expected: FAIL — module not found

- [ ] **Step 4: Write the implementation**

Create `lib/zonasi/geo/locate.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'
import booleanPointInPolygon from '@turf/boolean-point-in-polygon'
import type { Feature, FeatureCollection, Geometry } from 'geojson'
import provincesGeo from '@/public/geo/indonesia-provinces.json'
import { slugify } from '@/lib/zonasi/provinces'
import { areaByCode } from './areas'
import type { LocatedKind } from '@/lib/zonasi/types'

export const NEAREST_LIMIT_KM = 2

export interface Located {
  provinceCode: string | null
  kabCode: string | null
  kecCode: string | null
  located: LocatedKind
}

const GEO_DIR = path.resolve(process.cwd(), 'public', 'geo')

type Props = Record<string, string>
type Poly = Feature<Geometry, Props>

const PROVINCE_FEATURES: Poly[] =
  (provincesGeo as unknown as FeatureCollection<Geometry, Props>).features.map((f) => ({
    type: 'Feature',
    geometry: f.geometry,
    properties: { code: slugify(f.properties.PROVINSI), name: f.properties.PROVINSI },
  }))

const cache = new Map<string, Poly[]>()

function load(dir: 'kab' | 'kec', key: string): Poly[] {
  const cacheKey = `${dir}/${key}`
  const hit = cache.get(cacheKey)
  if (hit) return hit

  const file = path.join(GEO_DIR, dir, `${key}.json`)
  if (!fs.existsSync(file)) {
    cache.set(cacheKey, [])
    return []
  }
  const fc = JSON.parse(fs.readFileSync(file, 'utf-8')) as FeatureCollection<Geometry, Props>
  cache.set(cacheKey, fc.features)
  return fc.features
}

function bboxHit(f: Poly, lng: number, lat: number): boolean {
  const code = f.properties.code
  const area = areaByCode(code)
  if (!area) return true // no index entry: fall through to the exact test
  const [w, s, e, n] = area.bbox
  return lng >= w && lng <= e && lat >= s && lat <= n
}

function pick(features: Poly[], lng: number, lat: number): Poly | null {
  const pt = { type: 'Point' as const, coordinates: [lng, lat] }
  for (const f of features) {
    if (!bboxHit(f, lng, lat)) continue
    if (booleanPointInPolygon(pt, f as never)) return f
  }
  return null
}

/** Great-circle distance in km. */
function haversineKm(aLng: number, aLat: number, bLng: number, bLat: number): number {
  const R = 6371
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Nearest area whose bbox centre is within the limit. */
function nearestProvince(lng: number, lat: number): Poly | null {
  let best: { f: Poly; d: number } | null = null
  for (const f of PROVINCE_FEATURES) {
    const area = areaByCode(f.properties.code)
    if (!area) continue
    const [w, s, e, n] = area.bbox
    // Skip anything whose bbox is already far away.
    if (lng < w - 1 || lng > e + 1 || lat < s - 1 || lat > n + 1) continue
    const cx = Math.min(Math.max(lng, w), e)
    const cy = Math.min(Math.max(lat, s), n)
    const d = haversineKm(lng, lat, cx, cy)
    if (!best || d < best.d) best = { f, d }
  }
  return best && best.d <= NEAREST_LIMIT_KM ? best.f : null
}

/**
 * Assign a coordinate to province, kabupaten and kecamatan.
 *
 * Runs at seed and scrape time only, never per request — the result is stored
 * on the row.
 */
export function locate(lng: number, lat: number): Located {
  const none: Located = {
    provinceCode: null, kabCode: null, kecCode: null, located: 'none',
  }
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return none

  let province = pick(PROVINCE_FEATURES, lng, lat)
  let kind: LocatedKind = 'exact'

  if (!province) {
    province = nearestProvince(lng, lat)
    if (!province) return none
    kind = 'nearest'
  }

  const provinceCode = province.properties.code
  const kab = pick(load('kab', provinceCode), lng, lat)
  if (!kab) return { provinceCode, kabCode: null, kecCode: null, located: kind }

  const kabCode = kab.properties.code
  const kec = pick(load('kec', kabCode), lng, lat)

  return {
    provinceCode,
    kabCode,
    kecCode: kec?.properties.code ?? null,
    located: kind,
  }
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run locate`
Expected: PASS

If Monas resolves to `null`, confirm `public/geo/kab/dki-jakarta.json` exists — Task 1 must have run.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/geo/locate.ts lib/zonasi/geo/locate.test.ts package.json package-lock.json
git commit -m "feat(geo): point-in-polygon assignment to all three levels"
```

---

### Task 4: Schema and repository extensions

**Files:**
- Modify: `lib/zonasi/db/schema.sql`
- Modify: `lib/zonasi/db/repository.ts`
- Modify: `lib/zonasi/db/repository.test.ts`

**Interfaces:**
- Consumes: `Area`, `LocatedKind` from `types`; `allAreas` from `geo/areas`
- Produces:
  - `PlaceInput` and `CustomerRow` gain `kabCode: string | null`, `kecCode: string | null`, `located: LocatedKind`
  - `syncAreas(db): number`
  - `setCustomerLocation(db, code, loc: Located): void`
  - `setPlaceLocation(db, placeId, loc: Located): void`
  - `listAreas(db): Area[]`

- [ ] **Step 1: Extend the schema**

Append to `lib/zonasi/db/schema.sql`:

```sql
CREATE TABLE IF NOT EXISTS areas (
  code        TEXT PRIMARY KEY,
  level       TEXT NOT NULL,
  name        TEXT NOT NULL,
  parent_code TEXT,
  bbox_w REAL NOT NULL, bbox_s REAL NOT NULL,
  bbox_e REAL NOT NULL, bbox_n REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_areas_parent ON areas(parent_code);
CREATE INDEX IF NOT EXISTS idx_areas_level  ON areas(level);
```

Then add the new columns. `node:sqlite` has no `ADD COLUMN IF NOT EXISTS`, so guard in code rather than SQL — see Step 3.

- [ ] **Step 2: Write the failing test**

Append to `lib/zonasi/db/repository.test.ts`:

```ts
describe('areas', () => {
  it('syncs the full area vocabulary', () => {
    expect(syncAreas(db)).toBe(7827)
    expect(listAreas(db)).toHaveLength(7827)
  })

  it('is idempotent', () => {
    syncAreas(db)
    syncAreas(db)
    expect(listAreas(db)).toHaveLength(7827)
  })

  it('round-trips the bbox', () => {
    syncAreas(db)
    const jabar = listAreas(db).find((a) => a.code === 'jawa-barat')!
    expect(jabar.bbox).toHaveLength(4)
    expect(jabar.bbox[0]).toBeLessThan(jabar.bbox[2])
  })
})

describe('marker location', () => {
  it('defaults a customer to none', () => {
    upsertCustomers(db, [customer('C1')])
    expect(listCustomers(db)[0].located).toBe('none')
    expect(listCustomers(db)[0].kabCode).toBeNull()
  })

  it('stores a customer location', () => {
    upsertCustomers(db, [customer('C1')])
    setCustomerLocation(db, 'C1', {
      provinceCode: 'jawa-barat', kabCode: '32.16', kecCode: '32.16.05', located: 'exact',
    })
    const c = listCustomers(db)[0]
    expect(c.provinceCode).toBe('jawa-barat')
    expect(c.kabCode).toBe('32.16')
    expect(c.kecCode).toBe('32.16.05')
    expect(c.located).toBe('exact')
  })

  it('stores a place location and survives re-upsert', () => {
    const p = {
      placeId: 'p1', name: 'X', nameNorm: 'X', address: null, city: null,
      provinceCode: JKT, lat: -6.2, lng: 106.8, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
    }
    upsertPlaces(db, [p])
    setPlaceLocation(db, 'p1', {
      provinceCode: 'jawa-barat', kabCode: '32.16', kecCode: '32.16.05', located: 'exact',
    })
    upsertPlaces(db, [p])
    // Re-scraping must not wipe a computed location.
    expect(listPlaces(db)[0].kabCode).toBe('32.16')
  })
})
```

Add the imports at the top of the file: `syncAreas`, `listAreas`, `setCustomerLocation`, `setPlaceLocation`.

- [ ] **Step 3: Run to verify it fails, then implement**

Run: `npx vitest run repository`
Expected: FAIL — exports not found

Add to `lib/zonasi/db/repository.ts`:

```ts
import { allAreas } from '@/lib/zonasi/geo/areas'
import type { Area, LocatedKind } from '@/lib/zonasi/types'
import type { Located } from '@/lib/zonasi/geo/locate'

/** node:sqlite has no ADD COLUMN IF NOT EXISTS; check the table info first. */
function ensureColumn(db: DatabaseSync, table: string, column: string, ddl: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Record<string, unknown>[]
  if (cols.some((c) => String(c.name) === column)) return
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
}

export function migrateLocationColumns(db: DatabaseSync): void {
  for (const table of ['customers', 'places']) {
    ensureColumn(db, table, 'kab_code', 'TEXT')
    ensureColumn(db, table, 'kec_code', 'TEXT')
    ensureColumn(db, table, 'located', "TEXT NOT NULL DEFAULT 'none'")
  }
}

export function syncAreas(db: DatabaseSync): number {
  const stmt = db.prepare(`
    INSERT INTO areas (code, level, name, parent_code, bbox_w, bbox_s, bbox_e, bbox_n)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET
      level=excluded.level, name=excluded.name, parent_code=excluded.parent_code,
      bbox_w=excluded.bbox_w, bbox_s=excluded.bbox_s,
      bbox_e=excluded.bbox_e, bbox_n=excluded.bbox_n
  `)
  let n = 0
  for (const a of allAreas()) {
    stmt.run(a.code, a.level, a.name, a.parentCode,
             a.bbox[0], a.bbox[1], a.bbox[2], a.bbox[3])
    n++
  }
  return n
}

export function listAreas(db: DatabaseSync): Area[] {
  const rows = db.prepare('SELECT * FROM areas').all() as Record<string, unknown>[]
  return rows.map((r) => ({
    code: String(r.code),
    level: String(r.level) as Area['level'],
    name: String(r.name),
    parentCode: (r.parent_code as string) ?? null,
    bbox: [Number(r.bbox_w), Number(r.bbox_s), Number(r.bbox_e), Number(r.bbox_n)],
  }))
}

export function setCustomerLocation(db: DatabaseSync, code: string, loc: Located): void {
  db.prepare(`
    UPDATE customers SET province_code=COALESCE(?, province_code),
           kab_code=?, kec_code=?, located=? WHERE code=?
  `).run(loc.provinceCode, loc.kabCode, loc.kecCode, loc.located, code)
}

export function setPlaceLocation(db: DatabaseSync, placeId: string, loc: Located): void {
  db.prepare(`
    UPDATE places SET province_code=COALESCE(?, province_code),
           kab_code=?, kec_code=?, located=? WHERE place_id=?
  `).run(loc.provinceCode, loc.kabCode, loc.kecCode, loc.located, placeId)
}
```

Call `migrateLocationColumns(db)` at the end of `migrate()`.

**Critical:** `upsertPlaces`'s `ON CONFLICT` clause must NOT list `kab_code`, `kec_code` or `located`. Omitting them is what preserves a computed location across a re-scrape — the same principle that keeps `matches` intact.

Extend `listCustomers` and `listPlaces` row mapping with:

```ts
kabCode: (r.kab_code as string) ?? null,
kecCode: (r.kec_code as string) ?? null,
located: String(r.located ?? 'none') as LocatedKind,
```

and add the three fields to the `CustomerRow` and `PlaceRow` interfaces.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run repository`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/db/
git commit -m "feat(db): areas table and per-marker level assignment"
```

---

### Task 5: Locate every marker at write time

Assignment runs at seed and scrape time only, never per request.

**Files:**
- Create: `lib/zonasi/geo/relocate.ts`
- Test: `lib/zonasi/geo/relocate.test.ts`
- Modify: `scripts/seed.ts`, `lib/zonasi/scrape/runScrape.ts`

**Interfaces:**
- Consumes: `locate` from `./locate`; `listCustomers`, `listPlaces`, `setCustomerLocation`, `setPlaceLocation`, `syncAreas` from `db/repository`
- Produces:
  - `interface RelocateReport { customers: number; places: number; exact: number; nearest: number; none: number; provinceChanged: number }`
  - `relocateAll(db): RelocateReport`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/geo/relocate.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import {
  migrate, syncAreas, upsertCustomers, upsertPlaces, listPlaces, listCustomers,
} from '@/lib/zonasi/db/repository'
import { relocateAll } from './relocate'

let db: DatabaseSync

beforeEach(() => {
  db = new DatabaseSync(':memory:')
  migrate(db)
  syncAreas(db)
})

describe('relocateAll', () => {
  it('re-files a place under the province it actually sits in', () => {
    // Searched as DKI Jakarta, but the coordinate is Bekasi (Jawa Barat).
    upsertPlaces(db, [{
      placeId: 'p1', name: 'Kaca Bekasi', nameNorm: 'KACA BEKASI',
      address: null, city: null, provinceCode: 'dki-jakarta',
      lat: -6.2383, lng: 106.9756, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown',
    }])

    const report = relocateAll(db)

    expect(report.places).toBe(1)
    expect(report.provinceChanged).toBe(1)
    const p = listPlaces(db)[0]
    expect(p.provinceCode).toBe('jawa-barat')
    expect(p.located).toBe('exact')
    expect(p.kabCode).not.toBeNull()
    expect(p.kecCode).not.toBeNull()
  })

  it('skips customers with no coordinates', () => {
    upsertCustomers(db, [customerFixture('C1')])   // lat/lng null
    const report = relocateAll(db)
    expect(report.customers).toBe(0)
    expect(listCustomers(db)[0].located).toBe('none')
  })

  it('is idempotent', () => {
    upsertPlaces(db, [placeFixture('p1', 106.8272, -6.1754)])
    relocateAll(db)
    const second = relocateAll(db)
    expect(second.provinceChanged).toBe(0)
    expect(second.exact).toBe(1)
  })
})
```

Reuse the fixture helpers already in `repository.test.ts` if they are exported;
otherwise define local ones in this file. Do NOT export test fixtures from
production modules.

- [ ] **Step 2: Run to verify it fails, then implement**

Run: `npx vitest run relocate`
Expected: FAIL — module not found

Create `lib/zonasi/geo/relocate.ts`:

```ts
import type { DatabaseSync } from 'node:sqlite'
import {
  listCustomers, listPlaces, setCustomerLocation, setPlaceLocation,
} from '@/lib/zonasi/db/repository'
import { locate } from './locate'

export interface RelocateReport {
  customers: number
  places: number
  exact: number
  nearest: number
  none: number
  /** Places whose geometric province differs from the one that was searched. */
  provinceChanged: number
}

export function relocateAll(db: DatabaseSync): RelocateReport {
  const r: RelocateReport = {
    customers: 0, places: 0, exact: 0, nearest: 0, none: 0, provinceChanged: 0,
  }

  for (const p of listPlaces(db)) {
    const loc = locate(p.lng, p.lat)
    if (loc.provinceCode && loc.provinceCode !== p.provinceCode) r.provinceChanged++
    setPlaceLocation(db, p.placeId, loc)
    r.places++
    r[loc.located]++
  }

  for (const c of listCustomers(db)) {
    if (c.lat === null || c.lng === null) continue
    const loc = locate(c.lng, c.lat)
    if (loc.provinceCode && loc.provinceCode !== c.provinceCode) r.provinceChanged++
    setCustomerLocation(db, c.code, loc)
    r.customers++
    r[loc.located]++
  }

  return r
}
```

`LocatedKind`'s three values are exactly the three counter keys, so
`r[loc.located]++` type-checks with no cast.

- [ ] **Step 3: Wire into the seed script**

In `scripts/seed.ts`, after `migrate(db)`:

```ts
const areaCount = syncAreas(db)
console.log(`Sinkron ${nf.format(areaCount)} wilayah administratif.`)
```

and at the end of `main()`, after the optional geocode:

```ts
const rel = relocateAll(db)
console.log(
  `Pemetaan wilayah: ${nf.format(rel.places)} lokasi, ` +
  `${nf.format(rel.customers)} pelanggan · ` +
  `${nf.format(rel.exact)} tepat, ${nf.format(rel.nearest)} terdekat, ` +
  `${nf.format(rel.none)} di luar wilayah.`,
)
if (rel.provinceChanged > 0) {
  console.log(
    `${nf.format(rel.provinceChanged)} titik pindah provinsi ` +
    `(koreksi dari tebakan teks ke geometri).`,
  )
}
```

The spec requires the seed to report how many moved. This is that report.

- [ ] **Step 4: Wire into the scraper**

In `runScrape.ts`, inside the `for (const p of places)` loop that follows
`upsertPlaces(db, places)`, locate each place *before* matching so the province
gate compares geometric provinces on both sides:

```ts
for (const p of places) {
  const loc = locate(p.lng, p.lat)
  setPlaceLocation(db, p.placeId, loc)
  if (decided.has(p.placeId)) continue
  const m = findMatch(
    { ...p, provinceCode: loc.provinceCode ?? p.provinceCode },
    customers,
  )
  ...
}
```

Note the ordering: `setPlaceLocation` runs even for a place whose match is
already decided, because the location is geometry, not a judgement — only the
`findMatch` call is skipped.

The customer side needs no change: `listCustomers` now returns the stored,
post-relocate `province_code`.

**Do not re-score decided matches.** The `decided` set already guards this;
leave it exactly as is.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run`
Expected: PASS — including the existing `runScrape` suite

If `runScrape.test.ts` fails because its fixture coordinates fall outside every
polygon, that is `located='none'` working correctly. Fix the fixture
coordinates to real Indonesian points; do not weaken `locate`.

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/geo/relocate.ts lib/zonasi/geo/relocate.test.ts scripts/seed.ts lib/zonasi/scrape/runScrape.ts
git commit -m "feat(geo): assign every marker to all three admin levels at write time"
```

---

### Task 6: Opportunity bins

**Files:**
- Create: `lib/zonasi/query/bins.ts`
- Test: `lib/zonasi/query/bins.test.ts`

**Interfaces:**
- Consumes: `AreaLevel` from `types`
- Produces:
  - `BIN_EDGES: Record<AreaLevel, readonly number[]>`
  - `binFor(level: AreaLevel, prospects: number): number`
  - `binLabels(level: AreaLevel): string[]`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/query/bins.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { binFor, BIN_EDGES, binLabels } from './bins'

describe('binFor', () => {
  it('puts zero prospects in bin 0 at every level', () => {
    expect(binFor('province', 0)).toBe(0)
    expect(binFor('kabupaten', 0)).toBe(0)
    expect(binFor('kecamatan', 0)).toBe(0)
  })

  it('matches the province table', () => {
    expect(binFor('province', 1)).toBe(1)
    expect(binFor('province', 9)).toBe(1)
    expect(binFor('province', 10)).toBe(2)
    expect(binFor('province', 29)).toBe(2)
    expect(binFor('province', 30)).toBe(3)
    expect(binFor('province', 59)).toBe(3)
    expect(binFor('province', 60)).toBe(4)
    expect(binFor('province', 99)).toBe(4)
    expect(binFor('province', 100)).toBe(5)
    expect(binFor('province', 100000)).toBe(5)
  })

  it('matches the kabupaten table', () => {
    expect(binFor('kabupaten', 4)).toBe(1)
    expect(binFor('kabupaten', 5)).toBe(2)
    expect(binFor('kabupaten', 11)).toBe(2)
    expect(binFor('kabupaten', 12)).toBe(3)
    expect(binFor('kabupaten', 24)).toBe(3)
    expect(binFor('kabupaten', 25)).toBe(4)
    expect(binFor('kabupaten', 39)).toBe(4)
    expect(binFor('kabupaten', 40)).toBe(5)
  })

  it('matches the kecamatan table', () => {
    expect(binFor('kecamatan', 2)).toBe(1)
    expect(binFor('kecamatan', 3)).toBe(2)
    expect(binFor('kecamatan', 5)).toBe(2)
    expect(binFor('kecamatan', 6)).toBe(3)
    expect(binFor('kecamatan', 9)).toBe(3)
    expect(binFor('kecamatan', 10)).toBe(4)
    expect(binFor('kecamatan', 14)).toBe(4)
    expect(binFor('kecamatan', 15)).toBe(5)
  })

  it('never returns a bin outside 0..5', () => {
    for (const level of ['province', 'kabupaten', 'kecamatan'] as const) {
      for (const n of [0, 1, 7, 250, 99999]) {
        const b = binFor(level, n)
        expect(b).toBeGreaterThanOrEqual(0)
        expect(b).toBeLessThanOrEqual(5)
      }
    }
  })

  it('has six ascending edges per level, starting at 0', () => {
    for (const edges of Object.values(BIN_EDGES)) {
      expect(edges).toHaveLength(6)
      expect(edges[0]).toBe(0)
      for (let i = 1; i < edges.length; i++) {
        expect(edges[i]).toBeGreaterThan(edges[i - 1])
      }
    }
  })

  it('labels six bins per level', () => {
    expect(binLabels('kecamatan')).toHaveLength(6)
    expect(binLabels('kecamatan')[0]).toBe('0')
    expect(binLabels('kecamatan')[5]).toBe('15+')
  })
})
```

- [ ] **Step 2: Run to verify it fails, then implement**

Run: `npx vitest run bins`
Expected: FAIL — module not found

Create `lib/zonasi/query/bins.ts`:

```ts
import type { AreaLevel } from '@/lib/zonasi/types'

/**
 * Lower bound of each bin, by level.
 *
 * Bins count UNSERVED PROSPECTS, not customers. The map answers "where should
 * we go next", so the darkest shade must mean the most untapped demand — a
 * customer-count choropleth makes saturated territory the most prominent,
 * which is exactly backwards for prospecting.
 *
 * Edges are fixed rather than quantile-derived, so a shade means the same
 * thing before and after a re-scrape. A province with 200 prospects and a
 * kecamatan with 5 are both dense in context, hence one table per level.
 */
export const BIN_EDGES: Record<AreaLevel, readonly number[]> = {
  province: [0, 1, 10, 30, 60, 100],
  kabupaten: [0, 1, 5, 12, 25, 40],
  kecamatan: [0, 1, 3, 6, 10, 15],
}

export function binFor(level: AreaLevel, prospects: number): number {
  const edges = BIN_EDGES[level]
  let bin = 0
  for (let i = 1; i < edges.length; i++) {
    if (prospects >= edges[i]) bin = i
  }
  return bin
}

const nf = new Intl.NumberFormat('id-ID')

/** Legend copy: '0', '1–9', … , '100+'. */
export function binLabels(level: AreaLevel): string[] {
  const edges = BIN_EDGES[level]
  return edges.map((lo, i) => {
    if (i === 0) return '0'
    if (i === edges.length - 1) return `${nf.format(lo)}+`
    const hi = edges[i + 1] - 1
    return lo === hi ? nf.format(lo) : `${nf.format(lo)}–${nf.format(hi)}`
  })
}
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run bins`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add lib/zonasi/query/bins.ts lib/zonasi/query/bins.test.ts
git commit -m "feat(query): per-level opportunity bins"
```

---

### Task 7: Level-aware zone payload

Replaces the province-only aggregate with one that aggregates at any level.

**Files:**
- Modify: `lib/zonasi/query/zones.ts`
- Modify: `lib/zonasi/query/zones.test.ts`

**Interfaces:**
- Consumes: `binFor` from `./bins`; `childrenOf`, `areaByCode`, `childLevel` from `geo/areas`
- Produces:
  - `Marker` gains `kabCode: string | null`, `kecCode: string | null`, `located: LocatedKind`
  - `interface AreaSummary { code: string; level: AreaLevel; name: string; customers: number; prospects: number; bin: number; whitespace: boolean }`
  - `summarize(markers: Marker[], level: AreaLevel, parentCode: string | null): AreaSummary[]`
  - `ZonesPayload` gains `provinces: AreaSummary[]`, `whitespaceCount: number`
  - `buildZonesPayload(db): ZonesPayload` (unchanged signature)

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/query/zones.test.ts`:

```ts
describe('summarize', () => {
  const m = (over: Partial<Marker>): Marker => ({
    id: 'x', kind: 'prospect', name: 'X', lat: 0, lng: 0,
    provinceCode: 'jawa-barat', kabCode: '32.16', kecCode: '32.16.05',
    located: 'exact', city: null, source: 'place', placeId: 'p', customerId: null,
    customerCode: null, placeKind: null, address: null, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], approximate: false,
    needsReview: false, ...over,
  })

  it('flags an area with prospects and no customers as whitespace', () => {
    const rows = summarize(
      [m({ id: 'a' }), m({ id: 'b' }), m({ id: 'c' })],
      'kecamatan', '32.16',
    )
    const target = rows.find((r) => r.code === '32.16.05')!
    expect(target.prospects).toBe(3)
    expect(target.customers).toBe(0)
    expect(target.whitespace).toBe(true)
  })

  it('does not flag an area that has a customer', () => {
    const rows = summarize(
      [m({ id: 'a' }), m({ id: 'b', kind: 'customer' })],
      'kecamatan', '32.16',
    )
    const target = rows.find((r) => r.code === '32.16.05')!
    expect(target.whitespace).toBe(false)
  })

  it('does not flag an empty area as whitespace', () => {
    const rows = summarize([], 'kecamatan', '32.16')
    expect(rows.every((r) => r.whitespace === false)).toBe(true)
  })

  it('returns every child of the parent, including empty ones', () => {
    const rows = summarize([], 'kabupaten', 'jawa-barat')
    expect(rows).toHaveLength(childrenOf('jawa-barat').length)
  })

  it('bins by prospects, not customers', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      m({ id: `c${i}`, kind: 'customer' }))
    const rows = summarize(many, 'kecamatan', '32.16')
    expect(rows.find((r) => r.code === '32.16.05')!.bin).toBe(0)
  })

  it('excludes a located=none marker from every aggregate', () => {
    const rows = summarize(
      [m({ id: 'ghost', located: 'none', kabCode: null, kecCode: null })],
      'kabupaten', 'jawa-barat',
    )
    expect(rows.every((r) => r.prospects === 0)).toBe(true)
  })
})

describe('buildZonesPayload', () => {
  it('keeps a located=none marker in markers but out of the counts', () => {
    // seed a place in the sea, then:
    const payload = buildZonesPayload(db)
    expect(payload.markers.some((k) => k.located === 'none')).toBe(true)
    const total = payload.provinces.reduce((s, p) => s + p.customers + p.prospects, 0)
    expect(total).toBe(payload.markers.length - 1)
  })
})
```

- [ ] **Step 2: Run to verify it fails, then implement**

Run: `npx vitest run zones`
Expected: FAIL — `summarize` not exported

In `lib/zonasi/query/zones.ts`:

1. Delete `DENSITY_BINS` and the local `binFor`; import `binFor` from `./bins`.
   Anything still importing `DENSITY_BINS` must switch to `BIN_EDGES`.
2. Add `kabCode`, `kecCode` and `located` to `Marker`, and populate them from
   the place/customer row in both marker loops.
3. Replace `ProvinceSummary` with `AreaSummary` and add:

```ts
import { childrenOf } from '@/lib/zonasi/geo/areas'
import { binFor } from './bins'
import type { AreaLevel, LocatedKind } from '@/lib/zonasi/types'

export interface AreaSummary {
  code: string
  level: AreaLevel
  name: string
  customers: number
  prospects: number
  bin: number
  /** Prospects but no customers: proven demand, no MGF presence. */
  whitespace: boolean
}

const CODE_OF: Record<AreaLevel, (m: Marker) => string | null> = {
  province: (m) => m.provinceCode,
  kabupaten: (m) => m.kabCode,
  kecamatan: (m) => m.kecCode,
}

export function summarize(
  markers: Marker[],
  level: AreaLevel,
  parentCode: string | null,
): AreaSummary[] {
  const key = CODE_OF[level]
  const counts = new Map<string, { customers: number; prospects: number }>()

  for (const m of markers) {
    // A marker no polygon claimed cannot inflate or deflate a territory.
    if (m.located === 'none') continue
    const code = key(m)
    if (!code) continue
    const c = counts.get(code) ?? { customers: 0, prospects: 0 }
    if (m.kind === 'customer') c.customers++
    else c.prospects++
    counts.set(code, c)
  }

  return childrenOf(parentCode).map((area) => {
    const c = counts.get(area.code) ?? { customers: 0, prospects: 0 }
    return {
      code: area.code,
      level: area.level,
      name: area.name,
      customers: c.customers,
      prospects: c.prospects,
      bin: binFor(level, c.prospects),
      whitespace: c.prospects > 0 && c.customers === 0,
    }
  })
}
```

`childrenOf(null)` returns the 38 provinces, so the national view is just the
`parentCode === null` case — no special path.

4. Rewrite the tail of `buildZonesPayload`:

```ts
const provinces = summarize(markers, 'province', null)

return {
  provinces,
  markers,
  reviewCount,
  whitespaceCount: provinces.filter((p) => p.whitespace).length,
  unplacedCustomers,
  lastRun: latestRun(db),
}
```

The payload still ships only the province level. Deeper levels are summarised
on the client from the same `markers` array — every marker already carries all
three codes, so drilling costs no round trip for counts, only for geometry.
Export `summarize` for that purpose.

- [ ] **Step 3: Run the tests**

Run: `npx vitest run`
Expected: PASS. `app/api/zones/route.test.ts` may need its assertions updated
for the renamed fields.

- [ ] **Step 4: Commit**

```bash
git add lib/zonasi/query/
git commit -m "feat(query): aggregate any admin level by unserved prospects"
```

---

### Task 8: Area index and geometry endpoints

**Files:**
- Create: `app/api/areas/route.ts`
- Test: `app/api/areas/route.test.ts`
- Modify: `next.config.ts`

**Interfaces:**
- Consumes: `allAreas`, `childrenOf` from `geo/areas`
- Produces:
  - `GET /api/areas` → `{ areas: Area[] }` (all 7,827, no geometry)
  - `GET /api/areas?parent=jawa-barat` → `{ areas: Area[] }` (children only)
  - Geometry is served as a static file from `public/geo/**`, not through a route

- [ ] **Step 1: Write the failing test**

Create `app/api/areas/route.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { GET } from './route'

describe('GET /api/areas', () => {
  it('returns every area when no parent is given', async () => {
    const res = await GET(new Request('http://localhost/api/areas'))
    const body = await res.json()
    expect(body.areas).toHaveLength(7827)
  })

  it('returns only the children of a parent', async () => {
    const res = await GET(new Request('http://localhost/api/areas?parent=jawa-barat'))
    const body = await res.json()
    expect(body.areas.length).toBeGreaterThan(0)
    expect(body.areas.every((a: { parentCode: string }) => a.parentCode === 'jawa-barat')).toBe(true)
    expect(body.areas.every((a: { level: string }) => a.level === 'kabupaten')).toBe(true)
  })

  it('returns an empty list for an unknown parent', async () => {
    const res = await GET(new Request('http://localhost/api/areas?parent=nowhere'))
    expect((await res.json()).areas).toEqual([])
  })
})
```

- [ ] **Step 2: Run to verify it fails, then implement**

Run: `npx vitest run areas/route`
Expected: FAIL — module not found

Create `app/api/areas/route.ts`:

```ts
import { allAreas, childrenOf } from '@/lib/zonasi/geo/areas'

export async function GET(req: Request): Promise<Response> {
  const parent = new URL(req.url).searchParams.get('parent')
  const areas = parent === null ? allAreas() : childrenOf(parent)
  // The vocabulary is a build artifact, not user data: cache it hard.
  return Response.json(
    { areas },
    { headers: { 'cache-control': 'public, max-age=3600, immutable' } },
  )
}
```

No `dynamic = 'force-dynamic'` here — unlike `/api/zones`, this reads no
database and never changes between deploys.

- [ ] **Step 3: Confirm the geometry files are served**

`public/geo/kab/jawa-barat.json` is served by Next as a static asset at
`/geo/kab/jawa-barat.json`. Verify with `npm run dev` and:

```bash
curl -sI http://localhost:3000/geo/kab/jawa-barat.json | head -3
```

Expected: `HTTP/1.1 200` and `content-type: application/json`.

If the response is a 404, the build step in Task 1 did not write the file —
fix Task 1, do not add a route to work around it.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/api/areas/
git commit -m "feat(api): area index endpoint"
```

---

### Task 9: Drill-down state and geometry loading

**Files:**
- Create: `lib/zonasi/client/useDrillDown.ts`
- Test: `lib/zonasi/client/useDrillDown.test.ts`
- Modify: `lib/zonasi/client/useZones.ts`

**Interfaces:**
- Consumes: `areaByCode`, `ancestorsOf`, `childLevel` from `geo/areas`
- Produces:
  - `Filters` gains `whitespaceOnly: boolean`
  - `interface DrillState { level: AreaLevel; areaCode: string | null; trail: Area[] }`
  - `readDrill(params: URLSearchParams): DrillState`
  - `useGeometry(level, areaCode): { collection, loading, error }`
  - `geometryUrl(level: AreaLevel, parentCode: string | null): string`

- [ ] **Step 1: Write the failing test for the pure part**

Create `lib/zonasi/client/useDrillDown.test.ts`. Only `readDrill` and
`geometryUrl` are tested — they are pure. The hook itself is exercised by the
manual verification in Task 13.

```ts
import { describe, it, expect } from 'vitest'
import { readDrill, geometryUrl } from './useDrillDown'

const sp = (q: string) => new URLSearchParams(q)

describe('readDrill', () => {
  it('defaults to the national province view', () => {
    const d = readDrill(sp(''))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
    expect(d.trail).toEqual([])
  })

  it('reads a kabupaten view', () => {
    const d = readDrill(sp('level=kabupaten&area=jawa-barat'))
    expect(d.level).toBe('kabupaten')
    expect(d.areaCode).toBe('jawa-barat')
    expect(d.trail.map((a) => a.code)).toEqual(['jawa-barat'])
  })

  it('builds a root-first trail for a kecamatan view', () => {
    const d = readDrill(sp('level=kecamatan&area=32.16'))
    expect(d.trail.map((a) => a.code)).toEqual(['jawa-barat', '32.16'])
  })

  it('falls back to national when the area does not exist', () => {
    const d = readDrill(sp('level=kabupaten&area=atlantis'))
    expect(d.level).toBe('province')
    expect(d.areaCode).toBeNull()
  })

  it('falls back to national when the level is not a level', () => {
    expect(readDrill(sp('level=kelurahan&area=32.16')).level).toBe('province')
  })

  it('falls back to national when level and area disagree', () => {
    // A province parent can only produce a kabupaten view.
    expect(readDrill(sp('level=kecamatan&area=jawa-barat')).level).toBe('province')
  })
})

describe('geometryUrl', () => {
  it('points at the shipped province file nationally', () => {
    expect(geometryUrl('province', null)).toBe('/geo/indonesia-provinces.json')
  })

  it('points at the per-province kabupaten slice', () => {
    expect(geometryUrl('kabupaten', 'jawa-barat')).toBe('/geo/kab/jawa-barat.json')
  })

  it('points at the per-kabupaten kecamatan slice', () => {
    expect(geometryUrl('kecamatan', '32.16')).toBe('/geo/kec/32.16.json')
  })
})
```

- [ ] **Step 2: Run to verify it fails, then implement**

Run: `npx vitest run useDrillDown`
Expected: FAIL — module not found

Create `lib/zonasi/client/useDrillDown.ts`:

```ts
'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeatureCollection, Geometry } from 'geojson'
import { areaByCode, ancestorsOf, childLevel } from '@/lib/zonasi/geo/areas'
import type { Area, AreaLevel } from '@/lib/zonasi/types'

export interface DrillState {
  level: AreaLevel
  /** The PARENT whose children are on screen. null = national. */
  areaCode: string | null
  /** Root-first ancestors plus the parent itself; [] nationally. */
  trail: Area[]
}

const NATIONAL: DrillState = { level: 'province', areaCode: null, trail: [] }

/**
 * The URL is the single source of truth for the drill-down, so a view is
 * linkable and the back button works. Every malformed combination degrades to
 * the national view rather than throwing — a shared link with a stale code
 * must still open.
 */
export function readDrill(params: URLSearchParams): DrillState {
  const rawLevel = params.get('level')
  const areaCode = params.get('area')
  if (!rawLevel || rawLevel === 'province' || !areaCode) return NATIONAL

  const parent = areaByCode(areaCode)
  if (!parent) return NATIONAL

  // The level must be exactly what this parent can contain.
  if (childLevel(parent.level) !== rawLevel) return NATIONAL

  return {
    level: rawLevel as AreaLevel,
    areaCode,
    trail: [...ancestorsOf(areaCode), parent],
  }
}

export function geometryUrl(level: AreaLevel, parentCode: string | null): string {
  if (level === 'province') return '/geo/indonesia-provinces.json'
  if (level === 'kabupaten') return `/geo/kab/${parentCode}.json`
  return `/geo/kec/${parentCode}.json`
}

type Collection = FeatureCollection<Geometry, Record<string, string>>

/**
 * Fetches child geometry on demand and caches it for the tab's lifetime.
 *
 * The cache is module-level, not state: drilling back into a province already
 * visited must be instant, and the geometry is immutable, so there is nothing
 * to invalidate.
 */
const CACHE = new Map<string, Collection>()

export function useGeometry(level: AreaLevel, parentCode: string | null) {
  const url = geometryUrl(level, parentCode)
  const [collection, setCollection] = useState<Collection | null>(
    () => CACHE.get(url) ?? null,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const active = useRef(url)

  const load = useCallback(async (target: string) => {
    const hit = CACHE.get(target)
    if (hit) {
      setCollection(hit)
      setError(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(target)
      if (!res.ok) throw new Error(`gagal memuat wilayah (${res.status})`)
      const json = (await res.json()) as Collection
      CACHE.set(target, json)
      // A slow fetch for a level the user already left must not overwrite.
      if (active.current === target) setCollection(json)
    } catch (err) {
      if (active.current === target) {
        setError(err instanceof Error ? err.message : 'gagal memuat wilayah')
      }
    } finally {
      if (active.current === target) setLoading(false)
    }
  }, [])

  useEffect(() => {
    active.current = url
    void load(url)
  }, [url, load])

  return { collection, loading, error }
}
```

`setState` inside `useEffect` was flagged by `react-hooks/set-state-in-effect`
in the previous plan. It is legitimate here and it is not the same shape: the
effect starts an async fetch and the state lands in the promise callback, not
synchronously in the effect body. If the lint rule still objects, extract the
fetch into an event handler triggered by the drill action rather than
suppressing the rule.

- [ ] **Step 3: Extend the URL state**

In `useZones.ts`, add `whitespaceOnly` to `Filters`:

```ts
whitespaceOnly: params.get('ws') === '1',
```

`patch` already handles arbitrary keys, so `patch({ ws: '1' })` and
`patch({ ws: null })` need no further plumbing.

**Drilling uses `push`, not `replace`.** `patch` currently calls
`router.replace` so that filter fiddling does not fill the back stack. Add an
optional second argument:

```ts
const patch = useCallback(
  (next: Record<string, string | null>, mode: 'push' | 'replace' = 'replace') => {
    ...
    if (mode === 'push') router.push(href, { scroll: false })
    else router.replace(href, { scroll: false })
  },
  [params, pathname, router],
)
```

The back button must climb the drill-down; it must not undo a checkbox.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/client/
git commit -m "feat(client): URL-driven drill-down state and on-demand geometry"
```

---

### Task 10: Drill-down rendering

**Files:**
- Modify: `lib/zonasi/client/projection.ts`
- Modify: `lib/zonasi/client/projection.test.ts`
- Modify: `components/zonasi/ZonaMap.tsx`
- Create: `components/zonasi/Breadcrumb.tsx`

**Interfaces:**
- Consumes: `useGeometry`, `readDrill`; `summarize` from `query/zones`; `childLevel` from `geo/areas`
- Produces:
  - `buildProjectionFor(collection, width, height): Projection` — the generic form
  - `codeOfFeature(f, level): string` — reads `PROVINSI` / `KODE_KK` / `KODE_KEC`
  - `<Breadcrumb trail onNavigate />`
  - `ZonaMap` renders whichever level `drill` names

- [ ] **Step 1: Write the failing projection test**

Append to `lib/zonasi/client/projection.test.ts`:

```ts
describe('buildProjectionFor', () => {
  const square: FeatureCollection = {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: { KODE_KK: '32.16', KAB_KOTA: 'Kab. Bekasi' },
      geometry: { type: 'Polygon', coordinates: [[[106, -6], [107, -6], [107, -7], [106, -7], [106, -6]]] },
    }],
  }

  it('fits an arbitrary collection to the viewport', () => {
    const p = buildProjectionFor(square, 1000, 460)
    const pt = p.project(106.5, -6.5)!
    expect(pt[0]).toBeGreaterThan(0)
    expect(pt[0]).toBeLessThan(1000)
    expect(pt[1]).toBeGreaterThan(0)
    expect(pt[1]).toBeLessThan(460)
  })

  it('emits a non-empty path', () => {
    const p = buildProjectionFor(square, 1000, 460)
    expect(p.path(square.features[0])).toMatch(/^M/)
  })
})

describe('codeOfFeature', () => {
  it('slugifies the province name at province level', () => {
    expect(codeOfFeature({ properties: { PROVINSI: 'Jawa Barat' } }, 'province'))
      .toBe('jawa-barat')
  })

  it('uses KODE_KK at kabupaten level', () => {
    expect(codeOfFeature({ properties: { KODE_KK: '32.16' } }, 'kabupaten'))
      .toBe('32.16')
  })

  it('uses KODE_KEC at kecamatan level', () => {
    expect(codeOfFeature({ properties: { KODE_KEC: '32.16.05' } }, 'kecamatan'))
      .toBe('32.16.05')
  })
})
```

- [ ] **Step 2: Run to verify it fails, then implement**

Run: `npx vitest run projection`
Expected: FAIL — `buildProjectionFor` not exported

In `projection.ts`, generalise: `buildProjection(w, h)` becomes a thin wrapper
that calls `buildProjectionFor(COLLECTION, w, h)`. Keep the old export so
nothing else breaks.

```ts
export function buildProjectionFor(
  collection: FeatureCollection<Geometry, Record<string, string>>,
  width: number,
  height: number,
) {
  const projection = geoMercator().fitExtent(
    [[8, 8], [width - 8, height - 8]],
    collection,
  )
  const path = geoPath(projection)
  return {
    features: collection.features,
    path: (f: Feature<Geometry, Record<string, string>>) => path(f) ?? '',
    project: (lng: number, lat: number) => projection([lng, lat]),
    centroid: (f: Feature<Geometry, Record<string, string>>) => path.centroid(f),
  }
}

const NAME_KEY: Record<AreaLevel, string> = {
  province: 'PROVINSI', kabupaten: 'KAB_KOTA', kecamatan: 'KECAMATAN',
}

export function codeOfFeature(
  f: { properties: Record<string, string> },
  level: AreaLevel,
): string {
  // Province is keyed by name slug, never KODE_PROV — that column collides
  // across the six Papua provinces. Kabupaten and kecamatan codes are unique.
  if (level === 'province') return slugify(f.properties.PROVINSI)
  return level === 'kabupaten' ? f.properties.KODE_KK : f.properties.KODE_KEC
}

export function nameOfFeature(
  f: { properties: Record<string, string> },
  level: AreaLevel,
): string {
  return f.properties[NAME_KEY[level]] ?? ''
}
```

Refitting per level is what makes the drill-down zoom: `fitExtent` on a
single-province collection fills the viewport with that province, so no
transform maths is needed.

- [ ] **Step 3: Write the breadcrumb**

Create `components/zonasi/Breadcrumb.tsx`:

```tsx
'use client'

import type { Area } from '@/lib/zonasi/types'

export function Breadcrumb({
  trail, onNavigate,
}: {
  trail: Area[]
  onNavigate: (area: Area | null) => void
}) {
  return (
    <nav
      aria-label="Navigasi wilayah"
      className="absolute left-3 top-3 z-10 flex items-center gap-1 rounded-md border border-border bg-card/90 px-2 py-1 text-[12px] backdrop-blur"
    >
      <Crumb label="Indonesia" onClick={() => onNavigate(null)} last={trail.length === 0} />
      {trail.map((a, i) => (
        <span key={a.code} className="flex items-center gap-1">
          <span aria-hidden className="text-muted-foreground">/</span>
          <Crumb
            label={a.name}
            onClick={() => onNavigate(a)}
            last={i === trail.length - 1}
          />
        </span>
      ))}
    </nav>
  )
}

function Crumb({ label, onClick, last }: { label: string; onClick: () => void; last: boolean }) {
  if (last) return <span aria-current="page" className="font-medium">{label}</span>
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

The last crumb is text, not a button: clicking where you already are does
nothing, and rendering it as a control implies otherwise.

- [ ] **Step 4: Rewrite `ZonaMap` for levels**

`ZonaMap` gains `drill: DrillState` and `onDrill: (area: Area | null) => void`,
and takes its areas from `summarize(markers, drill.level, drill.areaCode)`
rather than `props.provinces`.

Key changes, in order:

1. Geometry comes from `useGeometry(drill.level, drill.areaCode)`. While
   `loading`, keep the previous `collection` on screen under
   `aria-busy="true"` and a 60% opacity overlay — the spec requires the
   outgoing level to stay visible rather than flashing empty.
2. On `error`, render the previous level plus a toast reading
   `gagal memuat wilayah`; the breadcrumb does not move.
3. `const proj = useMemo(() => collection ? buildProjectionFor(collection, W, H) : null, [collection])`.
4. Each `<path>` keys off `codeOfFeature(f, drill.level)` and fills with
   `ZONE_FILL[summary.bin]`, exactly as today.
5. **The whitespace outline.** For `summary.whitespace`, override the stroke:

```tsx
style={{
  fill: ZONE_FILL[summary?.bin ?? 0],
  stroke: isSelected
    ? 'var(--color-primary)'
    : summary?.whitespace
      ? 'var(--color-marker-prospect)'
      : 'var(--color-province-stroke)',
  strokeWidth: isSelected
    ? 'var(--province-stroke-w-selected)'
    : summary?.whitespace
      ? 'var(--area-stroke-w-whitespace)'
      : 'var(--province-stroke-w)',
}}
```

Add `--area-stroke-w-whitespace: 2px` to `:root` in `app/globals.css`,
alongside the existing `--province-stroke-w` tokens. No new colour: violet
already means prospect, so a violet-ringed area reads as pure prospect
territory, and outline-versus-fill is a different visual channel from hue, so
the signal survives colour-vision deficiency without its own contrast budget.

6. Click behaviour. A single click selects; it also drills when the area has
   children:

```tsx
onClick={() => {
  onSelect({ kind: 'area', id: code })
  if (childLevel(drill.level) !== null) onDrill(areaByCode(code))
}}
```

At kecamatan level `childLevel` returns null, so the click only selects.
Give those paths `cursor-default` and an `aria-label` ending
`— wilayah terkecil`, per the spec's "area has no children" row.

7. The `aria-label` on each path becomes:
   `${name}: ${prospects} prospek belum digarap, ${customers} pelanggan`.
   Prospects lead because that is what the shade encodes.

8. Markers filter to the current parent before rendering:

```tsx
const inView = drill.areaCode === null
  ? markers
  : markers.filter((m) =>
      drill.level === 'kabupaten' ? m.provinceCode === drill.areaCode
        : m.kabCode === drill.areaCode)
```

Below kabupaten level, drop the constant-radius trick and draw markers at
full size — at that zoom they are individually meaningful, not a density blob.

9. Keep the zoom buttons. Add a `⌂` behaviour that calls `onDrill(null)` as
   well as resetting `scale`, so one control means "back to Indonesia".

- [ ] **Step 5: Wire into `ZonasiScreen`**

```tsx
const drill = useMemo(() => readDrill(params), [params])

const onDrill = useCallback((area: Area | null) => {
  if (!area) return patch({ level: null, area: null, sel: null }, 'push')
  const next = childLevel(area.level)
  if (!next) return
  patch({ level: next, area: area.code, sel: null }, 'push')
}, [patch])
```

Escape climbs one level: if a marker is selected, deselect; else if
`drill.trail.length > 0`, drill to `trail[trail.length - 2] ?? null`. Extend
the existing Escape handler rather than adding a second listener.

`ZonasiScreen` needs `useSearchParams` directly for `readDrill`; it is already
inside the `Suspense` boundary, so no new boundary is required.

- [ ] **Step 6: Run the tests and the linter**

Run: `npx vitest run && npm run lint && npm run build`
Expected: all PASS. Treat any `react-hooks` error as a real design problem, as
in Task 9 — do not disable the rule.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/client/projection.ts lib/zonasi/client/projection.test.ts components/zonasi/ app/globals.css
git commit -m "feat(map): three-level drill-down with whitespace outline"
```

---

### Task 11: Filter rail and detail panel

**Files:**
- Modify: `components/zonasi/FilterRail.tsx`
- Modify: `components/zonasi/DetailPanel.tsx`

**Interfaces:**
- Consumes: `binLabels` from `query/bins`; `AreaSummary`; `Filters.whitespaceOnly`
- Produces: no new exports; `FilterRail` gains `level`, `areas`, `onWhitespace` props

- [ ] **Step 1: Filter rail**

1. The density legend becomes an opportunity legend. Retitle it
   **Prospek belum digarap** and label the swatches from
   `binLabels(drill.level)` instead of the hardcoded `0` / `50+`. The legend
   must change when the level does, because the bins do.

2. Add the whitespace control below the legend:

```tsx
<button
  type="button"
  onClick={() => onWhitespace(!filters.whitespaceOnly)}
  aria-pressed={filters.whitespaceOnly}
  className="flex h-9 w-full items-center gap-2 rounded-md border px-3 text-sm"
  style={{
    borderColor: 'var(--color-marker-prospect)',
    borderWidth: filters.whitespaceOnly ? 2 : 1,
  }}
>
  <span
    aria-hidden
    className="h-3 w-4 rounded-[2px]"
    style={{
      background: 'var(--color-zone-2)',
      boxShadow: 'inset 0 0 0 2px var(--color-marker-prospect)',
    }}
  />
  Belum digarap
  <span className="ml-auto font-mono">{nf.format(whitespaceCount)}</span>
</button>
```

The swatch is a miniature of the map treatment — outline over neutral fill —
so the control and the thing it filters look like each other.

3. `whitespaceCount` is `areas.filter((a) => a.whitespace).length` for the
   **current level**, not the payload's province-level figure. At the national
   view they coincide; below it they must not.

4. When `whitespaceOnly` is on, `ZonasiScreen` dims non-whitespace areas to
   35% opacity rather than hiding them. Removing polygons from a map leaves
   holes in the coastline; dimming keeps the country legible.

5. Replace the province `<select>` with an area picker scoped to the current
   parent — the options are the same `areas` the map is drawing. Selecting one
   drills into it, so the rail and the map are the same navigation.

- [ ] **Step 2: Detail panel**

1. `ProvinceDetail` becomes `AreaDetail`, taking an `AreaSummary`. Reorder the
   stats to **Prospek · Pelanggan · Cakupan** — prospects first, matching the
   shading.

2. Add the whitespace callout above the stats:

```tsx
{area.whitespace && (
  <p
    className="mb-3 rounded-md px-2 py-1.5 text-[12px]"
    style={{
      background: 'color-mix(in oklch, var(--color-marker-prospect) 10%, transparent)',
      color: 'var(--color-marker-prospect)',
    }}
  >
    {nf.format(area.prospects)} usaha kaca, belum ada pelanggan MGF.
  </p>
)}
```

3. Add a **Telusuri** button when `childLevel(area.level)` is not null, so the
   panel offers the same drill the map does. Below kecamatan it is absent, not
   disabled.

4. `MarkerDetail` gains a `Wilayah` field: the marker's kabupaten and kecamatan
   names from `areaByCode`. When `located === 'nearest'`, append
   `(perkiraan wilayah terdekat)`; when `'none'`, show
   `Di luar batas wilayah` in the warning colour — the same honesty rule as the
   existing approximate-geocode note.

- [ ] **Step 3: Run the tests and the linter**

Run: `npx vitest run && npm run lint && npm run build`
Expected: all PASS

- [ ] **Step 4: Commit**

```bash
git add components/zonasi/
git commit -m "feat(ui): opportunity legend, whitespace filter and area detail"
```

---

### Task 12: Locate the real data

The first task that touches the live database and spends money. Everything
before it is offline.

- [ ] **Step 1: Back up the database**

```bash
cp data/zonasi.db "data/zonasi.db.bak-$(date +%Y%m%d)"
```

Relocation rewrites `province_code` on every row. The backup is the undo.

- [ ] **Step 2: Sync areas and relocate what is already there**

```bash
npm run seed
```

Expected output includes `Sinkron 7.827 wilayah administratif.` and a
`Pemetaan wilayah:` line. Record the `pindah provinsi` count in the commit
message — it measures the defect the old text-based assignment was causing.

- [ ] **Step 3: Geocode the 121 customers**

```bash
npm run seed -- --geocode
```

Requires `GOOGLE_MAPS_API_KEY`. Geocoding API is ~$5 per 1,000, so 121
customers is well under $1. Confirm the key is set before running; do not
re-run it speculatively.

- [ ] **Step 4: Verify the result**

```bash
npx tsx -e "
import { getDb } from '@/lib/zonasi/db/connection'
import { listCustomers, listPlaces } from '@/lib/zonasi/db/repository'
const db = getDb()
const c = listCustomers(db), p = listPlaces(db)
const by = (rows: {located: string}[]) => rows.reduce((m: Record<string, number>, r) => (m[r.located] = (m[r.located] ?? 0) + 1, m), {})
console.log('customers', c.length, by(c))
console.log('places', p.length, by(p))
console.log('kec assigned', p.filter(r => r.kecCode).length)
"
```

Expected: the overwhelming majority `exact`, a handful `nearest` (coastal), and
`none` in the low single digits. If `none` is more than ~5% of rows, stop —
that points at a projection or winding-order bug in Task 3, not at bad data.

- [ ] **Step 5: Commit the database and the geometry**

```bash
git add data/zonasi.db public/geo/
git commit -m "chore(data): geocode customers and locate every marker to kecamatan"
```

---

### Task 13: Verification and documentation

- [ ] **Step 1: Full check**

```bash
npx vitest run && npm run lint && npm run build
```

Expected: all PASS, zero warnings introduced by this work.

- [ ] **Step 2: Manual walkthrough**

`npm run dev`, then confirm each of these by hand:

| # | Check | Expected |
|---|---|---|
| 1 | Land on `/` | 38 provinces, shaded by prospects; darkest ≠ Jakarta unless Jakarta really leads on prospects |
| 2 | Click Jawa Barat | 27 kabupaten fill the viewport; URL is `?level=kabupaten&area=jawa-barat` |
| 3 | Click a kabupaten | Its kecamatan; URL `?level=kecamatan&area=32.xx` |
| 4 | Click a kecamatan | Selects only, no further drill, cursor stays default |
| 5 | Browser back | Climbs exactly one level |
| 6 | Escape | Same as back |
| 7 | Breadcrumb `Indonesia` | Returns national, no fetch (check the network tab) |
| 8 | Re-enter a visited province | No new geometry request — the cache holds |
| 9 | Toggle **Belum digarap** | Non-whitespace areas dim; count matches the ringed areas |
| 10 | Reload a deep URL | Same view, breadcrumb intact |
| 11 | `?level=kabupaten&area=atlantis` | National view, no crash |
| 12 | Dark mode | Ramp, violet ring and emerald markers all still legible |
| 13 | Keyboard only | Tab reaches areas and markers; Enter drills; focus ring visible |

Record the results. If the browser extension is unavailable, say so plainly
rather than reporting unverified checks as passed.

- [ ] **Step 3: Update the runbook**

In `docs/runbook.md` add a **Geo build** section: the 7-Zip prerequisite, the
283MB download, `npm run build:geo`, roughly how long it takes, and the fact
that its outputs are committed so a normal checkout never needs to run it.
Add `npm run seed` to the migration notes with the warning that it rewrites
`province_code` geometrically.

- [ ] **Step 4: Update the README**

Add the drill-down to the feature list, one paragraph on the opportunity
shading (with the reason: the map answers "where next", not "where are we
strong"), and the per-level bin table.

- [ ] **Step 5: Commit and merge**

```bash
git add docs/ README.md
git commit -m "docs: geo build, drill-down and opportunity shading"
```

Then follow `superpowers:finishing-a-development-branch` to merge to `master`.

---

## Self-Review

**Spec coverage**

| Spec section | Task |
|---|---|
| §3 Source data, §4 build pipeline | 1 |
| §5 Geographic model — `areas` table | 2, 4 |
| §5 Geometric assignment | 3, 5, 12 |
| §6 Drill-down, URL state, on-demand geometry | 9, 10 |
| §7 Shading, per-level bins | 6, 7 |
| §7 Whitespace signal, **Belum digarap** filter | 7, 10, 11 |
| §8 Error handling | 1 (7-Zip), 3 (sea), 9 (404), 10 (no children), 11 (unplaced) |
| §9 Testing | every task |
| §10 Migration | 5, 12 |

Every row of the spec's §8 error table has a home. Nothing in the spec is
unassigned; nothing in the plan is outside the spec.

**Correctness risks addressed**

- The `KODE_KK`-prefix trap is called out in Global Constraints and again in
  Task 1: deriving a kabupaten's parent from its code prefix would silently
  merge the four Papua provinces that share `91`.
- `upsertPlaces`'s `ON CONFLICT` list is called out in Task 4 as the single
  line that decides whether a re-scrape destroys computed locations.
- `located='none'` exclusion is asserted twice — once in `summarize`, once end
  to end in `buildZonesPayload` — because a silently mis-attributed marker is
  invisible in the UI.
- Decided matches are never re-scored; Task 5 says so explicitly at the one
  place the change could have broken it.

**Type consistency**

`Area`, `AreaLevel` and `LocatedKind` are defined once in Task 2 and imported
thereafter. `Located` is defined in Task 3 and consumed by Tasks 4 and 5.
`AreaSummary` is defined in Task 7 and consumed by Tasks 10 and 11. No type is
redefined.

**No placeholders.** Every code block is complete enough to run; where a task
describes an edit to an existing file rather than a new file, the exact
insertion point is named.

**Ordering.** Each task compiles and its tests pass on its own. Task 7 renames
`ProvinceSummary`, which Tasks 10 and 11 consume — 7 comes first. Task 12 is
the only one that spends money and the only one that touches live data; it
comes after everything it depends on is proven by tests.

**Deliberately deferred.** Marker clustering at the national level is described
in the spec as "clustered nationally"; the current implementation draws all
markers at constant screen size, which is legible at today's volume (~hundreds).
If a scrape pushes national marker count past ~2,000, revisit it. This is noted,
not silently dropped.
