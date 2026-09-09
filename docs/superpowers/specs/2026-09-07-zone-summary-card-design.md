# Zone Summary Card — Design

Date: 2026-09-07
Status: implemented

## Problem

The zone map shows *where* prospects and customers are, but never *how many*
until you click a single polygon. Opening Indonesia tells you nothing
quantitative; you must click 38 provinces one at a time to compare them.

Sales people ask a coarser question first — "which part of the country is
worth a trip?" — and the map cannot answer it. At the national scale the unit
they think in is the island, not the province: *Sumatera* is a territory, and
its ten provinces are how you plan once you have chosen it.

## Goal

A card that is always on the map, summarising the zone currently **open** by
breaking it into its children, ranked by untapped opportunity.

| Open zone | Card rows |
|---|---|
| Indonesia | the 7 islands |
| An island | its provinces |
| A province | its kabupaten/kota |
| A kabupaten | its kecamatan |

Islands become a real navigable step, so the drill-down reads
`Indonesia / Sumatera / Riau / Pekanbaru`.

## Non-goals

- No new data collection. The card summarises the payload already shipped.
- No change to how zones are coloured, binned, or scraped.
- The existing click-a-polygon detail panel keeps its current job (one area,
  or one marker, in full detail). The card is about comparison, not detail.

## Island taxonomy

New module `lib/zonasi/geo/islands.ts`. Seven groups, the conventional
Indonesian breakdown, keyed by the province slugs already in
`public/geo/index.json`:

| Code | Name | Provinces |
|---|---|---|
| `sumatera` | Sumatera | aceh, sumatera-utara, sumatera-barat, riau, jambi, sumatera-selatan, bengkulu, lampung, kepulauan-bangka-belitung, kepulauan-riau |
| `jawa` | Jawa | dki-jakarta, jawa-barat, jawa-tengah, daerah-istimewa-yogyakarta, jawa-timur, banten |
| `kalimantan` | Kalimantan | kalimantan-barat, kalimantan-tengah, kalimantan-selatan, kalimantan-timur, kalimantan-utara |
| `sulawesi` | Sulawesi | sulawesi-utara, sulawesi-tengah, sulawesi-selatan, sulawesi-tenggara, sulawesi-barat, gorontalo |
| `bali-nusra` | Bali & Nusa Tenggara | bali, nusa-tenggara-barat, nusa-tenggara-timur |
| `maluku` | Maluku | maluku, maluku-utara |
| `papua` | Papua | papua, papua-tengah, papua-selatan, papua-pegunungan, papua-barat, papua-barat-daya |

10 + 6 + 5 + 6 + 3 + 2 + 6 = 38, matching the province count in the index.

### Why a static table and not a computed grouping

Islands are not in the shipped GeoJSON and cannot be derived from geometry
without a coastline dataset. The table is the smallest honest encoding of a
fact that does not change. Its risk is drift — a renamed or re-split province
would fall out of every island silently — so the table is guarded by an
invariant test rather than by care.

### API

```ts
export interface Island { code: IslandCode; name: string; provinces: ProvinceCode[] }

export function allIslands(): Island[]
export function islandByCode(code: string): Island | null
export function islandOf(provinceCode: ProvinceCode): Island | null
```

No bbox helper here. `fitBox` in `viewport.ts` takes **viewBox** coordinates,
not lon/lat, so framing an island means unioning the *projected* bounds of its
member province features — done in `ZonaMap` with a new pure `unionBox` helper
in `viewport.ts`, the same path `zoomToFeature` already uses.

### Invariant test (must fail loudly)

- Every province in `public/geo/index.json` maps to exactly one island.
- Every slug named in the table exists in the index.
- No slug appears in two islands.
- The union of all island province lists has 38 entries.

## Summary model

New module `lib/zonasi/client/zoneSummary.ts`. Pure — no DOM, no database, no
React — so it is unit-tested directly and safe to bundle for the browser.

```ts
export interface ZoneRow {
  code: string
  name: string
  kind: 'island' | 'area'
  prospects: number
  customers: number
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

export function buildZoneSummary(input: {
  markers: Marker[]
  drill: DrillState
}): ZoneSummary
```

### Rules

- **Input.** `markers` is the *filter-visible, un-scoped* array — the whole
  country after the category and search filters. `buildZoneSummary` does its
  own scoping from `drill`, so the card and the map cannot disagree about
  which zone is open.
- **Rows.** Indonesia → `allIslands()`, each rolled up from markers whose
  province belongs to it. Island open → `summarize(markers, 'province', null)`
  filtered to that island's provinces. Province open →
  `summarize(markers, 'kabupaten', code)`. Kabupaten open →
  `summarize(markers, 'kecamatan', code)`.
- **Sort.** `prospects` desc, then `customers` desc, then `name` (id locale).
  Untapped opportunity first — the same ranking the zone shading encodes.
  Empty areas are kept, at the bottom: an area with no prospects is
  information, not absence of data.
- **Totals.** Summed from the rows, never from a separate query, so the header
  always reconciles with the list beneath it.
- **Coverage.** `round(customers / (customers + prospects) * 100)`, `0` when
  the zone is empty. Matches the existing `AreaDetail` definition.
- **`share`.** Relative to the largest row on screen, not to `bins.ts`. Bins
  are defined per `AreaLevel` and no island level exists; more importantly a
  fixed scale flattens every row to the same width at kecamatan level, where
  the card is most needed.
- **Markers with `located: 'none'`** are excluded, exactly as `summarize`
  already excludes them — a marker no polygon claimed cannot move a territory.
- **Filters.** The card is fed the *filtered* markers, so switching off a
  category changes the card in step with the map.

## Islands as a drill step

`DrillState` gains `islandCode: IslandCode | null`, and `readDrill` learns
`?island=<code>`:

| URL | Level | Parent | Island | Trail |
|---|---|---|---|---|
| *(none)* | province | null | null | Indonesia |
| `?island=jawa` | province | null | jawa | Indonesia / Jawa |
| `?level=kabupaten&area=jawa-barat` | kabupaten | jawa-barat | *derived* jawa | Indonesia / Jawa / Jawa Barat |

**Island is explicit only at the island view.** Once an area is drilled, the
island is derived from that area's province ancestor. Carrying it in the URL
as well would create two sources for one fact and a way for them to disagree
(`?island=papua&area=jawa-barat`).

An unknown or malformed island code degrades to the national view, matching
how every other malformed drill URL already behaves: a shared link must still
open the map.

### Breadcrumb

The trail widens from `Area[]` to a small union, because an island is not an
`Area` and must not be forced into one (it has no `parentCode`, no level in
`LEVEL_ORDER`, and no geometry file):

```ts
export type Crumb =
  | { kind: 'island'; code: IslandCode; name: string }
  | { kind: 'area'; area: Area }
```

`Breadcrumb` keeps rendering the "Indonesia" root itself, as it does today, so
the nation stays out of the union; navigating home is `null`, unchanged.
Navigation becomes one function, `onNavigate(crumb | null)`, so every crumb —
island or area — takes the same code path.

### Map behaviour while an island is open

- Geometry is unchanged — the island view is the province level, same file.
- Provinces outside the island dim to `fillOpacity 0.3` (the treatment
  `whitespaceOnly` already uses). They are dimmed, never removed: hiding
  polygons leaves holes in the coastline.
- The view fits the union of the member provinces' projected bounds, through
  the existing `fitBox`. It is *derived* from the view key, not set in an
  effect, so it does not trip `react-hooks/set-state-in-effect` and a manual
  pan is still preserved while the island stays open.
- Markers are scoped to the island's provinces.
- **Province summaries are not rescoped.** A dimmed province keeps its true
  national numbers, so clicking one still tells the truth, and clicking it
  drills normally (the breadcrumb then reflects that province's own island).

## The card

New component `components/zonasi/ZoneSummaryCard.tsx`.

### Placement

A **band**, not a floating card: a fixed row above the map inside the map
column, which becomes `grid-rows-[auto_minmax(0,1fr)]`.

Its height is **fixed at 76px at every level**, and that is load-bearing.
`ZonaMap` keys its pan/zoom on the measured container size, so anything that
changed the band's height mid-session would reset the view the user had just
set. There is therefore no vertical expander: the children **scroll
horizontally** instead, showing all 38 provinces or all 27 kecamatan at no
cost in height and with no second state to reason about.

The map column must be spelled out as `grid-cols-[minmax(0,1fr)]`, not left
implicit. An implicit grid column is auto-sized to max-content, and the strip
of chips sizes it: 17 kabupaten chips widened the map to 2440px and squashed
it to 168px, blanking it entirely. The cap is what lets the strip scroll
instead of pushing.

The detail pane is an overlay spanning the whole grid row, so it would cover
the right end of the band. The band takes `pr-[min(340px,80vw)]` while the
pane is open — that reflows the band's *content*, never its height, so the map
below is untouched.

```
+- PULAU ---------------+---------------------------------------------+
| Indonesia             | |Jawa      |Sumatera   Sulawesi   Kalimantan |
| 412 prospek . 88      |  180  c52   96  c1     54  c8     41  c12  > |
| pelanggan . 21%       | =========   =====      ===        ==         |
+-----------------------+---------------------------------------------+
```

### Anatomy

| Element | Spec |
|---|---|
| Container | `border-b border-border bg-card`, `h-[76px]` (an explicit value — the `h-19` spacing utility did not generate), two blocks split by a vertical rule |
| Level noun | 11px / 500 / uppercase / `text-muted-foreground` — Pulau, Provinsi, Kabupaten/Kota, Kecamatan |
| Title | 15px / 600, the open zone's name |
| Totals | Prospek in `--color-marker-prospect`, Pelanggan in `--color-marker-customer`, figures in Geist Mono; Cakupan % in `text-muted-foreground` |
| Chip | ~132px `button` per child: name 12px truncated, prospek 18px / 600 mono, pelanggan 12px mono |
| Chip bar | 3px fill, width = `share`, `color-mix(in oklch, var(--color-zone-prospect) 30%, transparent)` |
| Whitespace chip | 2px left edge in `--color-marker-prospect` |
| Scroller | `overflow-x-auto`, native scrollbar hidden (it would eat a sixth of the band) |
| Scrolling | a vertical wheel over the band moves it sideways; `‹ ›` buttons appear at an end only while that end continues, moving three chips a click |
| Edge fade | 28px, applied only to an end that actually continues, so it never implies content that is not there |

Brand rule from `docs/brand-guidelines.md` holds: emerald means MGF presence
and nothing else, the band's ground stays neutral, and every colour goes
through a token — no raw hex.

### Interaction

- A chip is a `button` that drills into that child (island → island view,
  area → its children).
- Chips are keyboard reachable in document order; focusing one scrolls it
  into view, which is what `overflow-x-auto` does natively. The arrows are a
  mouse affordance only — `tabIndex={-1}` and `aria-hidden`, because they are a
  second route to something tabbing already does.
- The wheel listener must be non-passive: React's `onWheel` cannot call
  `preventDefault`, and without it a mouse cannot move the strip at all — the
  band sits in a viewport that does not scroll and the scrollbar is hidden.
- No `scroll-behavior: smooth` on the scroller: it would also smooth the wheel
  handler's direct `scrollLeft` writes and make a wheel feel laggy. Only the
  arrows ask for smooth scrolling.
- Changing zone resets `scrollLeft` to 0. A new zone is a new list, and staying
  scrolled into the middle of it would hide the highest-ranked children.
- The band is `aria-live="polite"` on the totals line, so switching a filter
  is announced rather than silently changing numbers.
- Escape's existing ladder is untouched.

### Empty and degenerate states

- Zero markers anywhere: the band shows the zone name, `0 prospek · 0
  pelanggan`, and a single muted line where the chips would be — no chips,
  no bars.
- All rows zero: chips still render, every `share` is 0, no bars drawn.
- Few enough chips to fit: no arrows, no fade, nothing to scroll.

## Testing

TDD on the pure modules, written failing first:

- `lib/zonasi/geo/islands.test.ts` — the invariant above, plus `islandOf` and
  `islandByCode` on a bad code.
- `lib/zonasi/client/viewport.test.ts` — `unionBox` over zero, one and many
  boxes.
- `lib/zonasi/client/zoneSummary.test.ts` — rows and sort at all four levels;
  totals reconcile with rows; coverage rounding; `share` relative to max;
  `located: 'none'` excluded; ties broken by name; empty input.
- `lib/zonasi/client/useDrillDown.test.ts` — `?island=` parsing, unknown code
  degrading to national, island derived into the trail from a drilled area,
  and the island param ignored when an area is present.

The repo runs vitest in a **node** environment with no React Testing Library,
so `ZoneSummaryCard` has no automated test. It is verified in the browser
against the seeded database, and screenshots are the evidence — not a passing
test suite.

## Files

New: `lib/zonasi/geo/islands.ts` (+ test), `lib/zonasi/client/zoneSummary.ts`
(+ test), `components/zonasi/ZoneSummaryCard.tsx`.

Modified: `lib/zonasi/client/useDrillDown.ts` (+ test),
`components/zonasi/Breadcrumb.tsx`, `components/zonasi/ZonasiScreen.tsx`,
`components/zonasi/ZonaMap.tsx`, `app/globals.css`.
