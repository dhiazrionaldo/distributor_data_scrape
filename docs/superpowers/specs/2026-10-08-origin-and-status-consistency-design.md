# Data Origin and Status Consistency — Design

Date: 2026-10-08
Status: designed

## Problem

Three sources feed this map, and an operator cannot tell them apart.

`customers` holds rows from an SAP export (121 today) and, once the marketing-visit
import runs, rows surveyed by the field team that have no SAP code yet (612).
`places` holds 2,274 rows from a Google Places sweep. On the map all three render
as the same two colours — green for a customer, violet for a prospect — so
"where did this pin come from?" has no answer short of clicking it and reading a
code prefix.

The second half of the problem was reported as the map and `/manage` disagreeing.
Measured, they do not:

```
map markers whose source is a place, kind=customer :    15
/manage/places  customer(5) + saran(10)            :    15   agree
map markers whose source is a place, kind=prospect : 2,259
/manage/places  prospek                            : 2,259   agree
```

The real defect is narrower and worse. `/manage/places` separates the 5 places a
human confirmed from the 10 the matcher merely guessed, through its `customer`
and `saran` cards. **The map cannot:** `auto` and `confirmed` both render as solid
green, indistinguishable. So the map shows a machine's guess with the same
confidence as a human's decision, and an operator who reads green as "settled"
then finds `/manage` calling it undecided — which looks like two systems
disagreeing when it is really one surface losing information.

Underneath both sits a structural hazard the codebase already half-admits.
`lib/zonasi/manage/summary.ts:112` carries this comment above `isProspect`:

> The same rule `lib/zonasi/query/zones.ts` uses to draw a marker ... **Mirrored
> rather than re-derived**, so this card and the map never disagree.

Mirrored means written twice and kept in step by hand. There are four copies of
related logic in play:

| Where | What |
|---|---|
| `zones.ts` | `status ∈ {auto, confirmed, review}` and the customer exists → marker is a customer |
| `summary.ts` `isProspect` | `status !== 'rejected'` and the customer exists → not a prospect |
| `summary.ts` `tagFor` | private duplicate of `tagOf` |
| `tagging.ts` `tagOf` | **dead code** — zero callers in the app, and a coarser vocabulary than `/manage` actually uses |

The first two are equivalent **only because `MatchStatus` happens to have exactly
four members**. Add a fifth and they diverge silently, with no failing test.

## Goal

One function decides what a match means. The map and `/manage` both render that
one answer in their own vocabulary, and a row's data origin is visible on the map
without clicking.

## Non-goals

- **No new colour tokens.** Fill stays green/violet. Origin and status ride on
  channels that are free.
- **The map does not separate `rejected` from `none`.** Both stay violet;
  `/manage` separates them through its `bukan` and `belum` cards. Forcing all
  five states onto an 11px dot would cost more than it tells anyone.
- **No change to `PLACE_TAGS` URL values.** `prospek`/`customer`/`saran`/`belum`/
  `bukan` appear in links that may be bookmarked.
- **No change to the `/manage/places` cards or filters as the operator sees
  them.** Only where their rule comes from changes.
- **Nothing that needs visit rows in the database.** That is the deferred import
  task. This work ships before it.

## What was measured

### The two rules agree today, by coincidence

`MatchStatus` is `'auto' | 'confirmed' | 'rejected' | 'review'`, so
`status !== 'rejected'` and `status ∈ {auto, confirmed, review}` describe the same
set. Verified against live data: place-sourced customer markers 15 against
`customer + saran` 15, and prospect markers 2,259 against `prospek` 2,259.

An earlier comparison appeared to show 124 against 15. That was a measurement
error, not a divergence: the map also draws 109 customers that have no place at
all, which `/manage/places` does not count because it counts places. Comparing
only place-sourced markers is the apples-to-apples test.

### What the map cannot say

Of 15 matches: 10 `auto`, 5 `confirmed`, 0 `review`, 0 `rejected`. The 10 and the
5 are drawn identically.

### The marker is already saturated

```
ZonaMap.tsx:447   r = (isCustomer ? 5.5 : 4) / view.k    screen-constant
ZonaMap.tsx:449   fill        = kind
ZonaMap.tsx:467   strokeWidth = approximate ? 1 : 2
ZonaMap.tsx:469   strokeDash  = needsReview ? '2 2' : undefined
ZonaMap.tsx:464   stroke      = always --color-marker-halo
```

11px diameter for a customer, 8px for a prospect. **Shape is not a usable
channel at that size** — circle, square and triangle are indistinguishable once a
2px stroke eats into them. Stroke colour is spoken for by a documented decision:
a hollow dot over a coloured zone is nearly invisible, so the ring is always the
page colour.

Free channels: the stroke's dash pattern, and the interior.

## Design

### A single source of truth

New module `lib/zonasi/matchState.ts`, with no runtime imports, so
`lib/zonasi/query/summarize.ts` can use it without dragging `node:sqlite` into
the browser bundle — the constraint that module's own header documents.

```ts
export type MarkerState =
  | 'customer-confirmed'    // a human said yes
  | 'customer-auto'         // the matcher guessed; nobody has decided
  | 'customer-review'       // the matcher is unsure and asked for a look
  | 'prospect-rejected'     // a human said this is not the customer
  | 'prospect-none'         // no match at all

export function markerStateOf(
  match: MatchRow | undefined,
  customerExists: (id: number) => boolean,
): MarkerState

export function isCustomerState(s: MarkerState): boolean
```

Five mutually exclusive states covering every place. A match naming a customer
that no longer exists falls to `prospect-none`, which is what both surfaces
already do by checking membership.

Each surface translates that one answer:

| `MarkerState` | Map | `/manage/places` card |
|---|---|---|
| `customer-confirmed` | green, solid ring | `customer` |
| `customer-auto` | green, dotted ring | `saran` |
| `customer-review` | green, dashed ring | `saran` |
| `prospect-rejected` | violet | `bukan` |
| `prospect-none` | violet | `belum` |

`belum` stays what it is today — not confirmed and not rejected — which spans
`customer-auto`, `customer-review` and `prospect-none`. It is a derived view over
the primitive states, not a sixth state.

**Deleted:** `tagOf` and the `Tag` type from `lib/zonasi/manage/tagging.ts`, which
have no callers, and the private `tagFor`, `isSuggestion` and `isProspect` in
`summary.ts`, which become imports. `resolveCustomerId` stays in `tagging.ts`;
it is live and unrelated.

### Origin

New module `lib/zonasi/origin.ts`, pure, no imports:

```ts
export type Origin = 'erp' | 'visit' | 'manual' | 'scrape'
export const MANUAL_PREFIX = 'M-'
export function isManual(code: string): boolean
export function originOf(customerCode: string | null): Origin
```

| `customers.code` | `Origin` | Label |
|---|---|---|
| numeric (`1101319`) | `erp` | ERP (SAP) |
| `MT…` (`MT250001`) | `visit` | Kunjungan Marketing |
| `M-…` | `manual` | Manual |
| `null` — a place with no customer | `scrape` | Hasil Scraping |

`MANUAL_PREFIX` and `isManual` move here from `lib/zonasi/manage/records.ts`,
which re-exports them so its three existing importers keep working:
`app/manage/(app)/customers/page.tsx:7`, `app/manage/actions.ts:14` and
`lib/zonasi/manage/summary.ts:10`. The move is what lets `summarize.ts` reach
`isManual` without reaching `records.ts`, which imports the repository.

**A linked place takes its customer's origin, not `scrape`.** A surveyed shop
that Google also found is still a surveyed shop, and filtering to "survey data"
must include it — coordinate-based attribution would hide the 143 such shops from
the very filter meant to show them. `DetailPanel` shows both facts:
*Kunjungan Marketing · dicocokkan dengan hasil scraping, 7 m*.

That choice gives the filter a useful property: **every marker has exactly one
origin, so the toggles partition the marker set** — their counts always sum to the
total, with no overlap and no gap. They count markers rather than customers; see
the FilterRail section for why that distinction has to reach the label.

### Marker encoding

```
fill          linkage      green = customer, violet = prospect      unchanged
strokeWidth   approximate  1 = geocode guess, 2 = real coordinate    unchanged
strokeDash    state        solid / '1 2' dotted / '3 2' dashed        new
interior dot  origin       present = visit                           new
stroke        —            stays --color-marker-halo
```

**Dash varies only on green markers.** Both prospect states are solid violet, so
the added complexity lands only where it carries information.

Legibility is arithmetic, not taste: a customer marker's circumference is
2π·5.5 ≈ 35px, so `'1 2'` gives about 11 segments and `'3 2'` about 7 —
distinguishable from each other and from solid. `vectorEffect="non-scaling-stroke"`
keeps those in screen pixels at every zoom.

**The interior dot appears only on green markers.** An unlinked place is
scrape-origin by definition, so a violet marker never carries one.

**The common combination is a dot inside a dotted ring.** After the import all
174 links are visit-origin and all are `auto` or `review`, so this is the majority
of linked green markers, not an edge case:

```
  ,- - -.
 ( . o . )    surveyed shop, machine-matched, undecided
  `- - -'
```

Accepted deliberately. It reads as a target glyph and names a category an
operator genuinely needs. It is recorded here so it is not a surprise later.

**A customer-sourced marker has no match**, so it is always solid, with width
from `approximate` and a dot if its origin is `visit`.

### Payload

`Marker` gains three fields, all computed in `lib/zonasi/query/zones.ts`:

```ts
origin: Origin
state: MarkerState
matchMetres: number | null    // place-to-customer distance, for ReviewQueue
```

`needsReview` is kept as a derived value (`state === 'customer-review'`) rather
than deleted, so `ReviewQueue` and `reviewCount` keep working; it is removed once
its readers move. `matchMetres` uses `metresBetween` from
`lib/zonasi/match/link.ts`, whose only import is type-only, so `summarize.ts`
stays bundle-safe.

### FilterRail

Three origin toggles with counts, following the existing `Customer`/`Prospek`
toggle pattern. The `Manual` toggle renders only when its count is non-zero, so
it adds nothing today.

Without a legend none of this encoding is discoverable, so the legend is part of
the work, not a nicety:

```
Marker
  ● green            customer              ● violet         prospek
  ● thick ring       real coordinate       ● thin ring      geocode guess
  ● solid            confirmed by a person
  ◌ dotted           matcher's guess
  ◌ dashed           asked for a look
  ◉ interior dot     marketing visit

Asal data
  [x] ERP (SAP)             124
  [x] Kunjungan Marketing     0     (612 after the import)
  [x] Hasil Scraping      2,259     (2,116 after the import)
```

**These counts are markers, not customers, and the difference is visible today.**
`customers` holds 121 ERP rows but the ERP toggle reads 124, because a customer
linked to several scraped places is drawn once per place: customer 90 has 3 linked
places and customer 107 has 2, so 15 matches cover only 12 distinct customers. The
label must therefore say markers, or an operator will read 124 as a customer count
and distrust the table that says 121. (That one business renders as three pins is
pre-existing behaviour and out of scope here.)

The partition invariant holds regardless of that multiplicity: 124 + 0 + 2,259 =
2,383, which is exactly 2,274 place markers plus 109 standalone customer markers.

The three toggles are what distinguishes ERP from scrape precisely. On the dot
itself those two differ only by ring width, which is really about coordinate
quality — a consequence accepted when the interior dot was chosen over a
zoom-dependent glyph.

### `/manage`

- `CustomerTable` gains a filterable origin badge column. This is what answers
  "which 612 customers still have no SAP code" without reading code prefixes.
- The `places` page keeps its cards and filters exactly as they look now; only
  the rule behind them moves to the shared module.
- `DetailPanel` gains an origin badge and the state in words.

### ReviewQueue

After the import, links are decided by **distance** while `matches.score` holds
**name similarity**, so the queue shows a misleadingly low number for pairs that
are plainly the same shop. The measured example: `GABINA GLASS` against
`Toko Kaca Gabina` at 28 m scores 0.25. A reviewer reading 0.25 would reject a
correct pair.

`ReviewQueue` shows `matchMetres` as the primary evidence with the name score as
context:

```
GABINA GLASS
MT250xxx · Jakarta Selatan
28 m dari Toko Kaca Gabina · nama 0.25
[ Customer ]  [ Bukan ]
```

## Testing

The test that does not exist today and matters most: **iterate every member of
`MatchStatus` and assert the map's rule and `/manage`'s rule return the same
answer.** That is the test that goes red when somebody adds a fifth status, which
is precisely the drift the current hand-mirroring cannot catch.

Also:

- `originOf` for each code shape, including `isManual('MT250001') === false` — a
  guarantee the import work relies on and that nothing has ever pinned
- `markerStateOf` for all five states, including a match naming a deleted customer
- the three origin toggles partition the marker set: their counts sum to the total
- `summarizePlaces` counts are unchanged by the refactor, pinned against the live
  figures: `customer` 5, `saran` 10, `bukan` 0, `belum` 2,269, `prospek` 2,259

## Execution order

1. `lib/zonasi/origin.ts` and `lib/zonasi/matchState.ts` with their tests, and the
   `MANUAL_PREFIX`/`isManual` move with the re-export
2. `summary.ts` and `zones.ts` switch to the shared functions; the equivalence
   test lands here, and `summarizePlaces` counts must not move
3. `Marker.origin`, `Marker.state`, `Marker.matchMetres` in the payload
4. `ZonaMap` dash patterns and interior dot
5. `FilterRail` origin toggles and the marker legend
6. `DetailPanel` badge, `CustomerTable` badge column, `ReviewQueue` distance
7. Delete `tagOf` and `Tag`

Steps 1 and 2 are verifiable with today's data. Steps 3 to 6 cannot be
eye-verified for the `visit` origin until the import runs, so they are checked
against a throwaway copy of the database seeded with a handful of `MT` rows,
which is deleted afterwards.

## Risks

- **No visit data exists yet.** Built before the import by the operator's choice,
  so the `Kunjungan Marketing` toggle reads 0 and the interior dot never appears
  during development. Mitigated by the seeded throwaway copy above; a bug on the
  visit path would otherwise surface only after the import.
- **Four channels on an 11px dot.** Each is individually legible and the dash
  varies only on green markers, but this is the ceiling. A fifth distinction will
  not fit, and the next request for one should change a channel rather than add
  one.
- **Deleting `tagOf` is safe today** because it has no callers, which was
  verified — but `summary.ts` and `tagging.test.ts` both reference the vocabulary,
  so the delete must land with their updates in the same change.
- **The `/manage/places` cards must not move.** They are the regression surface
  for step 2: the refactor is only correct if the five counts are identical
  before and after.
