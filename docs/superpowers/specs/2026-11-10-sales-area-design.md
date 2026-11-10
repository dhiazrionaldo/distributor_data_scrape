# Sales Area — Design

Date: 2026-11-10
Status: designed

## Problem

The map groups Indonesia one way: by island. That grouping is geographic, and
it is not how the business is run. Sales is organised into four **areas**, and
no screen can answer "how is Area 2 doing?" without clicking six provinces one
at a time and adding the numbers up by hand.

The four areas, as given:

| Area | Territory as stated |
|---|---|
| AREA 1 | Jabodetabek, Jabar |
| AREA 2 | Jateng, Jatim, Bali, Nusa Tenggara |
| AREA 3 | Kalimantan, Sulawesi, Indonesia Timur (Papua) |
| AREA 4 | Sumatera |

Three things in that list had to be settled before it could be built, and all
three were settled with the user:

1. **Areas are not below islands.** Area 3 spans four island groups
   (Kalimantan, Sulawesi, Maluku, Papua); Area 2 cuts across Jawa and
   Bali–Nusra; Areas 1 and 2 split Jawa between them. Areas and islands are two
   independent partitions of the same 38 provinces, not two levels of one tree.
2. **Three territories were unassigned.** DI Yogyakarta → Area 2. Maluku and
   Maluku Utara → Area 3 ("Indonesia Timur"). Banten → Area 1, whole.
3. **Jabodetabek is not a province.** It is six DKI cities plus five
   kabupaten/kota in Jawa Barat and three in Banten. It must be clickable in
   its own right.

With Banten assigned whole, the four areas partition the 38 provinces exactly.
Jabodetabek is therefore the only grouping in this design that crosses
provincial boundaries.

## Goal

Area becomes a navigable step on the map, the way island already is, and
Jabodetabek becomes a navigable step inside Area 1.

```
Indonesia / Area 1 / Jabodetabek / Kota Bekasi
Indonesia / Area 2 / Jawa Timur / Surabaya / Rungkut
Indonesia / Sumatera / Riau / Pekanbaru        (unchanged)
```

## Non-goals

- No new data collection. Every number comes from the payload already shipped.
- Islands are not removed. They stay exactly as they are, reachable through a
  toggle rather than deleted.
- No change to binning, zone colouring, scraping, or the detail panel.
- Jabodetabek is the only cross-province grouping. Nothing here generalises to
  user-defined territories.

## Naming

The codebase already uses `Area` for an administrative unit — `AreaLevel` is
`'province' | 'kabupaten' | 'kecamatan'`, `areaByCode` resolves one, and
`drill.areaCode` holds one. A second meaning for the same word in the same
modules would be a standing invitation to bugs.

So: **`SalesArea`** in code, "Area 1"–"Area 4" on screen. The Indonesian UI
never says "sales area"; the English type name exists to keep the two apart
where it matters, which is in the source.

## Sales area taxonomy

New module `lib/zonasi/geo/salesAreas.ts`, modelled directly on
`lib/zonasi/geo/islands.ts` — a static table keyed by the province slugs in
`public/geo/index.json`, guarded by an invariant test rather than by care.

| Code | Name | Provinces |
|---|---|---|
| `area-1` | Area 1 | `dki-jakarta`, `jawa-barat`, `banten` |
| `area-2` | Area 2 | `jawa-tengah`, `daerah-istimewa-yogyakarta`, `jawa-timur`, `bali`, `nusa-tenggara-barat`, `nusa-tenggara-timur` |
| `area-3` | Area 3 | 5 Kalimantan, 6 Sulawesi, `maluku`, `maluku-utara`, 6 Papua |
| `area-4` | Area 4 | 10 Sumatera |

3 + 6 + 19 + 10 = 38.

Jabodetabek and Luar Jabodetabek are sales areas too — they are what Area 1
divides into — so the code space is six, not four:

```ts
export type SalesAreaCode =
  | 'area-1' | 'area-2' | 'area-3' | 'area-4'
  | 'jabodetabek' | 'luar-jabodetabek'
```

The last two differ from the first four in one way that the type does not
capture and the table does: they are defined by kabupaten, carry
`parent: 'area-1'`, and are excluded from the national grouping. Only the four
top-level areas partition the country.

### Why a static table and not a column

The same reason `islands.ts` is static: this is a business grouping, not a
geographic fact derivable from the shipped GeoJSON. Putting it in the `areas`
table would mean a migration, a sync step, and a second place for it to drift
from the province list. The risk of a static table is that a renamed or
re-split province falls out silently, and that risk is answered by the
invariant test below, not by a database.

### Jabodetabek

```
JABODETABEK = { every kabupaten of dki-jakarta }
            ∪ { 32.01 Bogor, 32.71 Kota Bogor, 32.76 Kota Depok,
                32.16 Bekasi, 32.75 Kota Bekasi }          (jawa-barat)
            ∪ { 36.03 Tangerang, 36.71 Kota Tangerang,
                36.74 Kota Tangerang Selatan }             (banten)
```

Membership is decided by this rule, in this order:

```
jabodetabek(marker) =
  marker.provinceCode === 'dki-jakarta'          → true
  marker.kabCode ∈ JABODETABEK_KAB               → true
  otherwise                                      → false
```

DKI is answered by province alone because the whole province is inside, which
means a DKI marker is classified correctly even when `kabCode` is null. A Jawa
Barat or Banten marker with a null `kabCode` falls to `false` — counted in
"Luar Jabodetabek" rather than claimed without evidence. This is the
conservative direction: it can understate Jabodetabek, never overstate it.

### Invariants (tested)

1. Every one of the 38 provinces in `index.json` belongs to exactly one sales
   area — no province uncovered, none in two.
2. Every province code named in the table exists in `index.json`.
3. Every Jabodetabek kabupaten code exists in `index.json` and its
   `parentCode` is `dki-jakarta`, `jawa-barat` or `banten`.
4. Jabodetabek ⊂ Area 1: no Jabodetabek member resolves to another area.
5. Every Jabodetabek kabupaten code appears as a feature in the generated
   `public/geo/sarea/area-1.json`, so the map can never be asked to frame a
   polygon that was not built.

Invariant 1 is the one that matters most — it is what makes the totals
reconcile, and it is what a province re-split would break.

## Navigation: one mechanism, used twice

Area and island are two ways of cutting the same country, and Provinsi and
Jabodetabek are two ways of cutting Area 1. Rather than two special cases,
this is one idea: **a grouping is a way of dividing the scope that is open,
and every grouping divides it exhaustively.**

Exhaustive is the load-bearing word. Because each grouping covers its scope
completely and without overlap, the band header's totals always equal the sum
of the chips below it, whichever grouping is selected.

| Open scope | Groupings | Rows |
|---|---|---|
| Indonesia | **Area** (default) / Pulau | 4 areas / 7 islands |
| Area 1 | **Provinsi** (default) / Jabodetabek | DKI, Jabar, Banten / Jabodetabek + Luar Jabodetabek |
| Area 2, 3, 4 | Provinsi only — no toggle shown | member provinces |
| Jabodetabek | — | its 14 kabupaten/kota |
| Luar Jabodetabek | — | the remaining kabupaten/kota of Jabar + Banten |
| An island, a province, a kabupaten | — | unchanged |

"Luar Jabodetabek" exists for exactly one reason: without it the Jabodetabek
grouping would not be exhaustive, and the header would disagree with its own
chips. The alternative considered and rejected was putting a Jabodetabek chip
beside DKI, Jabar and Banten — which counts every DKI marker twice.

The toggle appears only where a second grouping exists (Indonesia, Area 1).
Everywhere else there is nothing to choose and nothing is shown.

## URL contract

Two new parameters; `island` keeps its current meaning, so every existing link
still opens.

| Param | Values | Meaning |
|---|---|---|
| `grup` | `area` \| `pulau` | Which grouping is selected at the national view. Absent = `area`. |
| `sarea` | `area-1`…`area-4`, `jabodetabek`, `luar-jabodetabek` | The sales area framing the view. |

`grup` is only meaningful at the national view; below it the grouping is
implied by what is open. As with `island` today, it is not carried down the
drill-down, because two sources for one fact is how they come to disagree.

`sarea` and `island` are mutually exclusive: setting either clears the other.
A URL carrying both, or carrying a code that does not resolve, degrades to the
national view rather than throwing — the rule `readDrill` already follows.

### Crumbs

`Crumb` gains a third member:

```ts
export type Crumb =
  | { kind: 'island'; code: IslandCode; name: string }
  | { kind: 'salesArea'; code: SalesAreaCode; name: string }
  | { kind: 'area'; area: Area }
```

A sales area is not an `Area` for the same reason an island is not: no
`parentCode`, no place in `LEVEL_ORDER`, and — for `area-1` through `area-4` —
no geometry file. Forcing it into `Area` would mean lying to `childLevel` and
`ancestorsOf`.

## Map framing and geometry

`ZonaMap` currently frames an island by taking the province polygons whose
codes are in `island.provinces`, from the single province geometry file, and
dimming everything else. Areas 1–4 are province sets, so they reuse that path
unchanged — `islandProvinces` generalises to "the province codes kept bright",
with the island or the sales area as its source.

**Jabodetabek cannot reuse it.** Its 14 members are kabupaten, living in three
different files (`/geo/kab/dki-jakarta.json`, `/geo/kab/jawa-barat.json`,
`/geo/kab/banten.json`), while `geometryUrl(level, parentCode)` is built on one
file per view.

Two ways out were considered:

1. **Build `/geo/sarea/area-1.json` at build time** (recommended). Extend
   `scripts/build-geo.ts`, which already produces the per-province kabupaten
   files, to emit one collection holding **every** kabupaten of Area 1's three
   provinces — about 41 features. One file, one request, `useGeometry`
   untouched.

   The file holds all of Area 1 rather than only the 14, because
   "Luar Jabodetabek" needs the other 27, and they live in two further files.
   A `jabodetabek.json` of 14 features would have solved half the problem and
   left the other half with the same multi-file fetch it was meant to avoid.
2. Teach `useGeometry` to fetch and merge several files. More machinery in the
   hot path of every view, to serve one grouping. Rejected.

`geometryUrl` gains one case: a sales area with kabupaten children resolves to
`/geo/sarea/<code>.json`. Both Jabodetabek views read that one file and differ
only in which half is kept bright — the same bright/dim mechanism, inverted,
so the two cannot drift apart.

Its cost is a build step that must be re-run when Area 1's province list or
the Jabodetabek list changes. Invariant 3 fails loudly if a code goes missing,
and a fifth invariant is added: every Jabodetabek code appears as a feature in
the generated file.

## Counting

`summarize()` groups by `provinceCode` / `kabCode` / `kecCode` and is unchanged.

`salesAreas.ts` exports two pure resolvers, `salesAreaOf(provinceCode)` and
`isJabodetabek({ provinceCode, kabCode })`, and `zoneSummary.ts` uses them
exactly as `islandRows()` uses `islandOf()` today: one pass over the markers,
`located: 'none'` dropped first because a marker no polygon claimed cannot move
a territory.

Scoping in `ZonasiScreen.scopedMarkers` gains the mirror of its island branch —
a sales area filters by `provinceCode ∈ area.provinces`, Jabodetabek by the
membership rule above.

## Testing

Unit, pure, no DOM:

- The four invariants above.
- `isJabodetabek`: DKI answered by province with a null `kabCode`; a Jawa Barat
  member by `kabCode`; a Banten member by `kabCode`; Bandung false; a Jawa
  Barat marker with a null `kabCode` false.
- `readDrill`: each new parameter, the `sarea` + `island` conflict, an
  unresolvable `sarea`, and a legacy `island` link still opening.
- Crumb trails for `Indonesia / Area 1 / Jabodetabek / Kota Bekasi`.

The test that justifies the design:

- **Every grouping of a scope sums to that scope.** The four areas' totals
  equal the seven islands' totals equal the national total; Jabodetabek plus
  Luar Jabodetabek equals Area 1. If a province is ever dropped from the table
  or claimed twice, this is what catches it.

## Files

New: `lib/zonasi/geo/salesAreas.ts` + test, `public/geo/sarea/area-1.json`
(generated).

Changed: `scripts/build-geo.ts`, `lib/zonasi/client/zoneSummary.ts`,
`lib/zonasi/client/useDrillDown.ts`, `components/zonasi/ZoneSummaryCard.tsx`,
`components/zonasi/ZonaMap.tsx`, `components/zonasi/Breadcrumb.tsx`,
`components/zonasi/ZonasiScreen.tsx`, `lib/zonasi/analis/contract.ts`,
`lib/zonasi/analis/tools.ts`.

## Open question deferred

The analis chat receives `islandCode` in its view contract. It will receive
`salesAreaCode` the same way, so the assistant knows which area is on screen.
Teaching it to *reason* about areas — "compare Area 2 against Area 4" — is a
prompt and tool-schema change that belongs with the next piece of analis work,
not here.
