# Zonasi Data Quality Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the map presenting MGF's own plants and rival float-glass
producers as untapped prospects, give every scraped place a city, and fill the
30 provinces that have never been scraped.

**Architecture:** One new pure module (`scrape/exclude.ts`) decides what is not
a prospect. Its verdict is stored on the place row rather than used to drop the
row, so a rule that later proves too broad can be widened back without paying
for another sweep. `buildZonesPayload` is the single choke point where excluded
places leave the payload.

**Tech Stack:** TypeScript, node:sqlite, vitest 4 (node env), Google Places API
(New) Text Search.

**Spec:** none — this plan follows a systematic-debugging investigation recorded
in the "Evidence" section below.

## Evidence this plan is built on

Measured against `data/zonasi.db` and `lib/data_ref/Data Customer Lokal MGF.xlsx`
on 2026-09-09:

| Finding | Measurement |
|---|---|
| Customer sheet is duplicated, ingest is correct | 588 data rows, 121 distinct codes, 467 dropped rows **identical on all 10 columns** |
| Only one province was ever scraped | 1 scrape run (27 Aug, 14 requests); `province_state` holds only `jawa-barat` |
| Most of the country has no data | 30 of 38 provinces hold zero places |
| Own sites and rivals shown as prospects | `PT Muliaglass - Float Glass Division`, `PT Muliaglass Float Div. 3`, `PT Mulia Glass Safety Glass`, `Muliaglass Container Div`, `PT Mulia Industrindo Tbk`, `PT Muliakeramik Indahraya`, `Saint-Gobain Mulia Synergy`, and 3 × `PT Asahimas Flat Glass Tbk` |
| `city` never populated | `placesClient.ts` hardcodes `city: null`; 200 of 200 rows are NULL |

**Decision taken by the user, 2026-09-09:** exclude float-glass *producers* and
MGF's own sites only. The ~112 tempered/laminated/safety processors stay — they
buy float glass, so they are the target market, not competitors. The 63 places
Google types `manufacturer` are NOT the criterion.

## Global Constraints

- **Never exclude a shop for merely naming a brand.** These are real prospects
  and every one must survive the rule:
  `Toko Kaca Asahimas`,
  `SPESIALIS KACA MOBIL CIKARANG (ASAHI,DIAMOND,MULIA)`,
  `Kaca Mobil GASARI Sejak Tahun 1956 Mulia Asahi AGC Import SNI`.
  The rule matches producer *entities*, never brand mentions.
- **Exclusion is recorded, not enforced by deletion.** A sweep costs money;
  a row deleted by a rule that turns out too broad can only come back by paying
  again.
- Copy stays Indonesian for domain nouns; numbers use `id-ID`.
- Tests run in a node environment. Run with `npx vitest run`, lint with
  `npm run lint`.
- `node:sqlite` has no `ADD COLUMN IF NOT EXISTS`; use the existing
  `ensureColumn` helper in `repository.ts`.

---

### Task 1: The exclusion rule

**Files:**
- Create: `lib/zonasi/scrape/exclude.ts`
- Test: `lib/zonasi/scrape/exclude.test.ts`

**Interfaces:**
- Consumes: `normalizeCompanyName` from `@/lib/zonasi/ingest/customers`
- Produces: `excludeReason(name: string): ExcludeReason | null`, and
  `type ExcludeReason = 'own' | 'float-producer'`

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/scrape/exclude.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { excludeReason } from './exclude'

describe('excludeReason — MGF and its group', () => {
  it.each([
    'PT Muliaglass - Float Glass Division',
    'PT Muliaglass Float Div. 3',
    'PT Mulia Glass Safety Glass',
    'Muliaglass Container Div',
    'PT Mulia Industrindo Tbk',
    'PT Muliakeramik Indahraya',
    'Saint-Gobain Mulia Synergy',
  ])('excludes our own site %s', (name) => {
    expect(excludeReason(name)).toBe('own')
  })
})

describe('excludeReason — rival float-glass producers', () => {
  it.each([
    'PT Asahimas Flat Glass Tbk (Cikampek Factory)',
    'PT Asahimas Flat Glass Tbk (Head Office)',
    'PT Asahimas Flat Glass Tbk (Automotive Glass General Division)',
  ])('excludes producer %s', (name) => {
    expect(excludeReason(name)).toBe('float-producer')
  })
})

describe('excludeReason — brand mentions are NOT producers', () => {
  // These are shops that stock or fit the brand. Excluding them would delete
  // exactly the prospects the map exists to find.
  it.each([
    'Toko Kaca Asahimas',
    'SPESIALIS KACA MOBIL CIKARANG (ASAHI,DIAMOND,MULIA)',
    'Kaca Mobil GASARI Sejak Tahun 1956 Mulia Asahi AGC Import SNI',
    'Mulia Jaya Aluminium',
    'Toko Mulia Kaca',
  ])('keeps %s', (name) => {
    expect(excludeReason(name)).toBeNull()
  })

  it('keeps the tempered and laminated processors that buy float glass', () => {
    for (const name of [
      'Kaca Tempered Jakarta',
      'PT. Intan Safety Glass',
      'GDMI GLASS - Processor Kaca',
      'Himalaya Abadi Cikarang Factory',
      'PT Tamindo Lamiglass',
    ]) {
      expect(excludeReason(name)).toBeNull()
    }
  })

  it('is not fooled by punctuation or case', () => {
    expect(excludeReason('pt muliaglass float div 3')).toBe('own')
    expect(excludeReason('P.T. ASAHIMAS FLAT GLASS TBK')).toBe('float-producer')
  })

  it('returns null for an empty name', () => {
    expect(excludeReason('')).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/scrape/exclude.test.ts`
Expected: FAIL — `Failed to resolve import "./exclude"`.

- [ ] **Step 3: Write the implementation**

Create `lib/zonasi/scrape/exclude.ts`:

```ts
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'

/** Why a place is not a prospect. */
export type ExcludeReason = 'own' | 'float-producer'

/**
 * MGF and its group. These are our own sites: showing them as untapped
 * demand is the map arguing we should sell to ourselves.
 */
const OWN = [
  'MULIAGLASS',
  'MULIA GLASS',
  'MULIA INDUSTRINDO',
  'MULIAKERAMIK',
  'SAINT GOBAIN MULIA',
]

/**
 * Float-glass producers — the people we compete with for the same buyers,
 * never buyers themselves.
 *
 * Entity names, not brands. A shop called "Toko Kaca Asahimas" sells the
 * brand and is a prospect; "PT Asahimas Flat Glass Tbk" makes the glass and
 * is not. That distinction is the whole reason this list is phrases rather
 * than single words, and it is guarded by tests.
 */
const FLOAT_PRODUCERS = [
  'ASAHIMAS FLAT GLASS',
  'TOSSA SHAKTI',
  'NIPPON SHEET GLASS',
  'GUARDIAN GLASS',
  'XINYI GLASS',
  'CARDINAL GLASS',
]

/**
 * Whether this place is something other than a prospect, and why.
 *
 * Name-only on purpose. Google's `manufacturer` type covers every tempered
 * and laminated workshop in the country, which are precisely the businesses
 * that buy float glass — using it here would delete the target market.
 */
export function excludeReason(name: string): ExcludeReason | null {
  const norm = normalizeCompanyName(name)
  if (!norm) return null

  if (OWN.some((entity) => norm.includes(entity))) return 'own'
  if (FLOAT_PRODUCERS.some((entity) => norm.includes(entity))) return 'float-producer'
  return null
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/scrape/exclude.test.ts`
Expected: PASS.

If `pt muliaglass float div 3` fails, check `normalizeCompanyName`: it strips
`PT` as a whole token and collapses punctuation, so `P.T.` becomes `P T` and
the bare `T` survives — that is fine, since matching is `includes` on the rest.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/scrape/exclude.ts lib/zonasi/scrape/exclude.test.ts
git commit -m "feat(scrape): rule for what is not a prospect"
```

---

### Task 2: Record the verdict, and keep excluded places out of the payload

**Files:**
- Modify: `lib/zonasi/db/repository.ts` (`migrateLocationColumns` sibling, `upsertPlaces`, `listPlaces`, `PlaceRow`)
- Modify: `lib/zonasi/query/zones.ts` (skip excluded places)
- Test: `lib/zonasi/query/zones.test.ts` (existing file)

**Interfaces:**
- Consumes: `excludeReason`, `ExcludeReason` (Task 1)
- Produces: `PlaceRow.excluded: ExcludeReason | null`, and
  `backfillExclusions(db): number`

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/query/zones.test.ts`. That file already has `db`
(`openDb(':memory:')` in `beforeEach`), a `place(id, province)` factory and an
`addPlaces` helper — but `place()` hardcodes the name to `PLACE ${id}`, so these
tests build the row inline with a real name instead:

```ts
describe('buildZonesPayload — exclusions', () => {
  const named = (id: string, name: string, province = JKT) => ({
    placeId: id, name, nameNorm: name.toUpperCase(),
    address: null, city: 'JAKARTA', provinceCode: province,
    lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
  })

  function add(rows: ReturnType<typeof named>[]): void {
    upsertPlaces(db, rows)
    for (const r of rows) {
      setPlaceLocation(db, r.placeId, {
        provinceCode: r.provinceCode, kabCode: null, kecCode: null,
        located: 'exact',
      })
    }
  }

  it('keeps our own plants and rival producers out of the markers', () => {
    add([
      named('p1', 'PT Muliaglass - Float Glass Division'),
      named('p2', 'PT Asahimas Flat Glass Tbk (Head Office)'),
      named('p3', 'Toko Kaca Asahimas'),
      named('p4', 'Kaca Tempered Jakarta'),
    ])

    const names = buildZonesPayload(db).markers.map((m) => m.name)

    expect(names).not.toContain('PT Muliaglass - Float Glass Division')
    expect(names).not.toContain('PT Asahimas Flat Glass Tbk (Head Office)')
    // A shop that stocks or fits the brand is still a prospect.
    expect(names).toContain('Toko Kaca Asahimas')
    expect(names).toContain('Kaca Tempered Jakarta')
  })

  it('does not count an excluded place toward a zone', () => {
    add([named('p1', 'PT Muliaglass Float Div. 3', JABAR)])
    const jabar = buildZonesPayload(db).provinces.find((p) => p.code === JABAR)!
    expect(jabar.prospects).toBe(0)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/query/zones.test.ts`
Expected: FAIL — the excluded names are still in `markers`.

- [ ] **Step 3: Add the column and the backfill**

In `lib/zonasi/db/repository.ts`, extend the existing column migration:

```ts
export function migrateLocationColumns(db: DatabaseSync): void {
  for (const table of ['customers', 'places']) {
    ensureColumn(db, table, 'kab_code', 'TEXT')
    ensureColumn(db, table, 'kec_code', 'TEXT')
    ensureColumn(db, table, 'located', "TEXT NOT NULL DEFAULT 'none'")
  }
  // Why a column and not a DELETE: a sweep costs money, and a rule that later
  // proves too broad must be widened without paying for the data again.
  ensureColumn(db, 'places', 'excluded', 'TEXT')
}
```

Add `excluded` to the `PlaceRow` interface as `excluded: ExcludeReason | null`,
map it in `listPlaces` as `(r.excluded as ExcludeReason) ?? null`, and set it in
`upsertPlaces` — compute it there from the name, so no caller can forget:

```ts
// In the INSERT column list add `excluded`, in VALUES add one more `?`, and in
// the ON CONFLICT SET add `excluded=excluded.excluded`. Then per row:
stmt.run(r.placeId, r.name, r.nameNorm, r.address, r.city, r.provinceCode,
         r.lat, r.lng, r.phone, r.website, r.rating, r.ratingCount,
         JSON.stringify(r.rawTypes), r.kind, excludeReason(r.name), now, now)
```

Careful: `excluded=excluded.excluded` is confusing but correct — the second
`excluded` is SQLite's pseudo-table for the proposed row. Alias it in a comment.

Then add the one-time backfill for rows already stored:

```ts
/** Re-applies the exclusion rule to every stored place. Returns rows changed. */
export function backfillExclusions(db: DatabaseSync): number {
  const rows = db.prepare('SELECT place_id, name, excluded FROM places')
    .all() as Record<string, unknown>[]
  const stmt = db.prepare('UPDATE places SET excluded = ? WHERE place_id = ?')
  let changed = 0
  for (const r of rows) {
    const next = excludeReason(String(r.name))
    const prev = (r.excluded as string) ?? null
    if (next === prev) continue
    stmt.run(next, String(r.place_id))
    changed++
  }
  return changed
}
```

Call it from `migrate(db)` immediately after `migrateLocationColumns(db)`, so an
existing database is corrected the first time the app opens it.

- [ ] **Step 4: Filter in the payload**

In `lib/zonasi/query/zones.ts`, at the top of the `for (const p of places)`
loop:

```ts
  for (const p of places) {
    // Our own plants and rival float producers are not prospects. Recorded on
    // the row rather than deleted, so this is the one place that decides
    // whether they are on the map.
    if (p.excluded) continue
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run`
Expected: PASS, including the new zones tests.

- [ ] **Step 6: Verify against the real database**

```bash
npx tsx -e "
import { getDb } from './lib/zonasi/db/connection'
import { buildZonesPayload } from './lib/zonasi/query/zones'
const db = getDb()
const rows = db.prepare('SELECT excluded, COUNT(*) n FROM places GROUP BY excluded').all()
console.log('by exclusion:', rows)
console.log('names excluded:', db.prepare('SELECT name, excluded FROM places WHERE excluded IS NOT NULL ORDER BY name').all())
console.log('markers in payload:', buildZonesPayload(db).markers.length)
"
```

Expected: roughly 10 rows excluded — the 7 Mulia-group sites and the 3
Asahimas sites — and **none** of `Toko Kaca Asahimas`,
`SPESIALIS KACA MOBIL CIKARANG (ASAHI,DIAMOND,MULIA)` or
`Kaca Mobil GASARI ...` among them. If a brand-mention shop appears, STOP and
narrow the rule; that is the failure this whole task is shaped to avoid.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/db/repository.ts lib/zonasi/query/zones.ts lib/zonasi/query/zones.test.ts
git commit -m "feat(zonasi): keep our own plants and rival producers off the map"
```

---

### Task 3: Give every place a city

`placesClient.ts` hardcodes `city: null`, so all 200 rows have none.

The city is derived from the kabupaten the place was located in, not fetched
from Google: `locate()` already runs on every place, the kabupaten name is
exactly the city for a `Kota`, and it costs no extra API field — which matters,
because widening the Places field mask can move the request into a higher
billing tier on the sweep this plan is about to run.

**Files:**
- Modify: `lib/zonasi/db/repository.ts` (`setPlaceLocation`)
- Test: `lib/zonasi/db/repository.test.ts`

**Interfaces:**
- Consumes: `areaByCode` from `@/lib/zonasi/geo/areas`

- [ ] **Step 1: Write the failing test**

`lib/zonasi/db/repository.test.ts` already has, inside the location describe
block, a `bekasi` constant (`kabCode: '32.16'`) and a `placeAt(id)` factory
whose `city` is `null`. Add alongside them:

```ts
  it('names the city from the kabupaten a place was located in', () => {
    upsertPlaces(db, [placeAt('p1')])
    setPlaceLocation(db, 'p1', bekasi)
    expect(listPlaces(db)[0].city).toBe('Bekasi')
  })

  it('keeps any existing city when no kabupaten claimed the place', () => {
    upsertPlaces(db, [{ ...placeAt('p2'), city: 'JAKARTA' }])
    setPlaceLocation(db, 'p2', {
      provinceCode: null, kabCode: null, kecCode: null, located: 'none',
    })
    // COALESCE: a null verdict must never erase a city that is already there.
    expect(listPlaces(db)[0].city).toBe('JAKARTA')
  })
```

Check `areaByCode('32.16').name` first — the test above assumes `Bekasi`. If the
shipped index says otherwise, use the shipped name.

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/db/repository.test.ts`
Expected: FAIL — `city` is null.

- [ ] **Step 3: Implement**

In `setPlaceLocation`, set the city from the kabupaten when one claimed the
place, and leave any existing value alone when none did:

```ts
// The kabupaten IS the city for a Kota, and it is already known — so this
// costs no extra Places field, which keeps the sweep in the same billing tier.
const city = loc.kabCode ? areaByCode(loc.kabCode)?.name ?? null : null
```

then include `city = COALESCE(?, city)` in the UPDATE so a null verdict never
erases a city that is already there.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 5: Backfill the existing rows and commit**

```bash
npx tsx -e "
import { getDb } from './lib/zonasi/db/connection'
import { listPlaces, setPlaceLocation } from './lib/zonasi/db/repository'
const db = getDb()
let n = 0
for (const p of listPlaces(db)) {
  setPlaceLocation(db, p.placeId, { provinceCode: p.provinceCode, kabCode: p.kabCode, kecCode: p.kecCode, located: p.located })
  n++
}
console.log('re-located', n, 'places')
console.log('still without a city:', db.prepare('SELECT COUNT(*) c FROM places WHERE city IS NULL').all())
"
git add lib/zonasi/db/repository.ts lib/zonasi/db/repository.test.ts
git commit -m "fix(scrape): name a place's city from the kabupaten that claimed it"
```

---

### Task 4: Run the national sweep

**The user authorised this on 2026-09-09.** ~684 requests, ~USD 21.90 at the
configured `PLACES_USD_PER_1000=32`. Do not run it without that authorisation
still standing.

**Files:** none — this task only runs code and records what happened.

- [ ] **Step 1: Back up the database first**

A sweep rewrites `places` and cannot be undone by re-running it for free.

```bash
cp data/zonasi.db "data/zonasi.db.bak-$(date +%Y%m%d-%H%M%S)"
ls -la data/*.bak-*
```

- [ ] **Step 2: Confirm the cost with a dry run**

```bash
npx tsx --env-file-if-exists=.env -e "
import { getDb } from './lib/zonasi/db/connection'
import { runScrape } from './lib/zonasi/scrape/runScrape'
runScrape(getDb(), { dryRun: true }).then((r) => console.log(JSON.stringify(r, null, 2)))
"
```

Expected: `provinces: 38`, `queries: 228`, `estimatedRequests: 684`,
`estimatedUsd: ~21.9`, `status: 'estimate'`. A dry run makes no API calls and
costs nothing. **If the estimate is materially higher than ~$22, STOP and
report it rather than spending.**

- [ ] **Step 3: Run the sweep**

```bash
npx tsx --env-file-if-exists=.env -e "
import { getDb } from './lib/zonasi/db/connection'
import { runScrape } from './lib/zonasi/scrape/runScrape'
runScrape(getDb(), { dryRun: false }).then((r) => console.log(JSON.stringify(r, null, 2)))
" 2>&1 | tail -30
```

This runs for several minutes. Run it in the background and wait for it rather
than polling in a tight loop.

Expected: `status: 'ok'` (or `'partial'` if a quota was hit — that is not a
failure, and partial results are kept deliberately).

- [ ] **Step 4: Report what changed**

```bash
npx tsx -e "
import { getDb } from './lib/zonasi/db/connection'
const db = getDb()
const q = (s) => db.prepare(s).all()
console.log('places:', q('SELECT COUNT(*) c FROM places'))
console.log('excluded:', q('SELECT excluded, COUNT(*) n FROM places GROUP BY excluded'))
console.log('provinces with places:', q('SELECT COUNT(DISTINCT province_code) c FROM places'))
console.log('provinces scraped:', q('SELECT COUNT(*) c FROM province_state WHERE last_scraped_at IS NOT NULL'))
console.log('no city:', q('SELECT COUNT(*) c FROM places WHERE city IS NULL'))
console.log('top provinces:', q('SELECT province_code, COUNT(*) n FROM places GROUP BY 1 ORDER BY n DESC LIMIT 10'))
console.log('newly excluded names:', q('SELECT name, excluded FROM places WHERE excluded IS NOT NULL ORDER BY name'))
"
```

Report: places before/after, provinces covered (was 8 of 38), provinces scraped
(was 1 of 38), how many rows the exclusion rule caught, and **read the excluded
names** to confirm no brand-mention shop was caught.

- [ ] **Step 5: Check the map**

Load the app and confirm the summary band shows data across the country rather
than only Java, and that no Mulia or Asahimas plant appears as a prospect.

- [ ] **Step 6: Commit nothing but the record**

`data/zonasi.db` is not tracked; there is nothing to commit here. Report the
numbers in the final summary instead.

---

## Notes for the executor

- The customer sheet needs no work. 588 rows collapsing to 121 is the file
  repeating each customer ~5×, verified identical across all ten columns.
- Do not widen the exclusion rule to Google's `manufacturer` type. That was
  considered and rejected with evidence: it tags the tempered and laminated
  workshops that are MGF's actual buyers.
- `components/zonasi/ZoneSummaryCard.tsx` has uncommitted user edits. Leave
  them alone and never stage that file.
