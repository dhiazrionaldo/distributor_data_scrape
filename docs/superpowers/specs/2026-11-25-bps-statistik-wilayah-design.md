# BPS Regional Statistics — Design

Date: 2026-11-25
Status: designed

Written in English like every other spec in this directory, while UI strings
stay Indonesian. The conversation that produced it was in Indonesian.

## Problem

Every per-area number on the map today is derived from `markers`:
`summarize()` returns `AreaSummary { customers, prospects, processors, bin,
whitespace }`, and all of it comes from our own two registries — the ERP
customer list and the Google Places sweep. Not one number describes the area
itself.

So the map can say "this kabupaten has 14 prospects and no MGF customer" and
cannot say whether anything is being built there. A kabupaten with 14 glass
shops and flat construction is a different proposition from one with 14 shops
and 9% construction growth, and the screen presents them identically. The
whitespace rule — prospects, zero customers — is the only opportunity signal in
the product, and it is blind to demand.

BPS publishes what is missing, at kabupaten/kota level, for all 514: regional
GDP (PDRB) with its construction sector, economic and construction growth
rates, household and population counts with their growth, and housing
statistics. Sheet glass demand follows construction; this is the closest
official measure of it that exists per region.

## Scope decided with the user

The deepest level is **kabupaten/kota**. Not kecamatan, and not
desa/kelurahan. This matters because it removes estimation from the design
entirely: every indicator below is officially published at this level, so no
figure in this feature is apportioned, interpolated or modelled by us.

Kecamatan still exists in the drill-down and inherits its kabupaten's value,
labelled as inherited.

## Decisions taken with the user

| Decision | Chosen | Rejected |
|---|---|---|
| Deepest level | Kabupaten/kota, officially published | Kecamatan (needs estimation); desa/kelurahan (needs ~84k new geometries) |
| Ingest path | BPS WebAPI with `BPS_API_KEY` | xlsx/csv download plus ingest script; both paths |
| Storage shape | Long format: one row per (area, indicator, year) | Wide snapshot table, one column per indicator |
| Growth figures | Fetched from BPS as indicators in their own right | Derived by us from two stored years |
| Normalisation | Fixed thresholds in the indicator's own unit | Percentile/quantile ranking across the 514 |
| Payload | Separate lazy `/api/stats` | Added to `/api/zones` |
| Map layer | A fill-source toggle inside Zona mode | A third `MapMode` value beside `zona`/`peta` |
| Area AI output | Verdict plus reason only, no number | A second 0-100 score from the model |
| Area facts in `visit_score` | **Forbidden.** BPS context may inform `business_type` / `type_confidence` only | BPS context raising `visit_score` |
| BPS fields in `ScoreInput` | Coarse buckets from the fixed thresholds | Raw values |
| `PROMPT_VERSION` | Bumped 1 to 2 once, re-score is deliberate | Left alone; raised silently per refresh |

### Why `visit_score` is left alone

`lib/zonasi/score/prompt.ts` already carries a written rule:

> Anda TIDAK tahu wilayah mana yang sudah punya customer Mulia Glass dan mana
> yang belum (whitespace). Jangan memasukkannya ke dalam visit_score — peta
> sudah menunjukkan hal itu lewat warna wilayah, dan kalau Anda ikut
> menghitungnya, satu fakta yang sama dihitung dua kali.

This feature puts BPS demand on the map as a colour, so that reasoning applies
to it unchanged: a place-level score that also priced in its kabupaten's growth
would count the same fact twice, and `visit_score` would stop being readable as
"how worth visiting is this place".

BPS context is still given to the place scorer, because it genuinely informs a
different question. "CV Sinar Abadi" in a kabupaten with a large construction
sector is more likely to be an actual trade supplier than the same name in a
small one — that is evidence about the **place**, and it belongs to
`business_type` and `type_confidence`. "The area is growing" is not evidence
about the place.

### Things the user did not pick, added here with reasons

- **No foreign key on `bps_values.area_code`.** BPS publishes for kabupaten
  created by *pemekaran* that our geometry does not have yet, and vice versa. A
  FK would abort a 5,000-row ingest over one unmatched kabupaten. Unmatched
  codes are reported at the end of the run instead, and the rest is written.
- **Indicator catalogue as rows, not columns.** The user picked four indicator
  groups, about ten figures. As columns, each new indicator and each new year
  is a schema migration; as rows, adding one is data.
- **Three years retained though the UI reads only the latest.** Re-fetching is
  rate-limited, and the analyst can be asked about a trend without a new
  ingest. Storage cost in SQLite is nil.
- **The year is always printed beside the value.** A 2023 figure shown bare in
  2026 is a misleading figure.

## Data model

Four new tables, all kept separate from `areas` for the reason `matches` and
`place_scores` are separate from `places`: `syncAreas()` rewrites `areas` on
every geo build, and fetched data must outlive that.

```sql
-- The indicator catalogue. Rows, not columns: see above.
CREATE TABLE IF NOT EXISTS bps_indicators (
  code     TEXT PRIMARY KEY,   -- 'pdrb_konstruksi_adhk', 'laju_konstruksi'
  label    TEXT NOT NULL,      -- Indonesian; used verbatim in the UI
  unit     TEXT NOT NULL,      -- 'miliar rupiah' | 'persen' | 'rumah tangga'
  level    TEXT NOT NULL CHECK (level IN ('province','kabupaten')),
  bps_var  TEXT,               -- BPS var id; NULL when it differs per domain
  enabled  INTEGER NOT NULL DEFAULT 1
);

-- Values, long format. One row per figure.
CREATE TABLE IF NOT EXISTS bps_values (
  area_code      TEXT NOT NULL,   -- dotted `areas` code: '32.16'
  indicator_code TEXT NOT NULL REFERENCES bps_indicators(code),
  year           INTEGER NOT NULL,
  value          REAL NOT NULL,
  run_id         INTEGER,
  PRIMARY KEY (area_code, indicator_code, year)
);
CREATE INDEX IF NOT EXISTS idx_bps_values_area ON bps_values(area_code);

-- Mirrors `scrape_runs` deliberately: an external, rate-limited fetch needs a
-- record of what was pulled and when.
CREATE TABLE IF NOT EXISTS bps_runs (
  id            INTEGER PRIMARY KEY,
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  requests_used INTEGER NOT NULL DEFAULT 0,
  rows_written  INTEGER NOT NULL DEFAULT 0,
  years         TEXT NOT NULL,   -- '2022,2023,2024'
  status        TEXT NOT NULL,
  error         TEXT
);

-- The model's verdict on one area. Mirrors `place_scores`, including the
-- staleness triple, so `selectStale` is reused unchanged.
CREATE TABLE IF NOT EXISTS area_scores (
  area_code      TEXT PRIMARY KEY,
  verdict        TEXT NOT NULL CHECK (verdict IN ('garap_sekarang','pantau','lewati')),
  reason         TEXT NOT NULL,
  model          TEXT NOT NULL,
  prompt_version INTEGER NOT NULL,
  input_hash     TEXT NOT NULL,
  scored_at      TEXT NOT NULL
);
```

### Indicators

Four groups, all at kabupaten/kota level, with province level fetched
alongside:

1. PDRB construction sector (ADHK) and its growth rate
2. Total PDRB and the economic growth rate
3. Household and population counts and their growth rates
4. Housing statistics (share of adequate housing, mean floor area)

Growth rates are **fetched, not computed**. BPS calculates them on constant
prices; deriving a rate from stored ADHB values would fold inflation into it
and produce a wrong number.

Group 4 is **stored and displayed but kept out of the demand index**. Susenas
housing figures lag by publication year and are not filled in for every
kabupaten, so letting them into the index would mean a kabupaten's colour
depended on whether its row happened to be published — a property of the data
release, not of the kabupaten. They are shown in the statistics block as
context, where a missing value reads as missing instead of as low.

## Ingest

`lib/zonasi/bps/bpsClient.ts`, following `scrape/placesClient.ts`: `apiKey`
passed through opts, a `MissingBpsKeyError` of its own, `fetch` stubbed in
tests with recorded responses so the suite never touches the network.

`scripts/import-bps.ts`, wired as `npm run import:bps`.

- **Dry run by default**, `--apply` to write, following `runScrape`. The reason
  here is not cost — BPS is free — but rate limits and wrong var ids: having
  written 5,000 rows against the wrong variable, there is no way to tell which
  figures are wrong.
- **`--probe <domain>`** prints the variables available for one domain. The
  catalogue is filled from what it returns, not from an assumption: BPS var ids
  differ between domains.
- **Fetch strategy:** domain = province (38) with `vervar` enumerating the
  kabupaten inside it, rather than 514 separate domains. Phase 0 confirms
  whether `vervar` actually serves kabupaten for the PDRB variables. If it does
  not, the per-domain fallback raises the request count by an order of
  magnitude, and that number is reported to the user before phase 1 proceeds.
- **Code mapping:** one tested pure function, `bpsToAreaCode('3216')` returning
  `'32.16'`. Province level must **not** go through `Province.bpsCode`:
  `lib/zonasi/types.ts` records that KODE_PROV is not unique across the Papua
  provinces, so provinces map through `provinces.ts`.
- Unmatched area codes are collected and printed as a report; they do not abort
  the run.

## Reaching the screen

**BPS figures do not enter `/api/zones`.** `score/contract.ts` already refuses
to ship 2,315 hashes to the browser — "150KB of payload nobody reads" — and 514
areas times roughly ten indicators on every page load would repeat exactly the
mistake that comment records.

`/api/stats` instead, fetched lazily the first time the user turns on the
demand layer or opens a kabupaten. One fetch, held in client state; nobody who
does not use the feature pays for it.

Levels:

- **Province and kabupaten/kota** — fetched directly from BPS. Both are
  officially published, so there is no aggregation arithmetic of ours anywhere
  in this feature.
- **Kecamatan** — inherits its kabupaten's value, labelled as the kabupaten's
  figure, so nobody reads it as a kecamatan measurement.

On screen, a "Statistik wilayah" block in `DetailPanel` / `ZoneSummaryCard`
when a kabupaten is open: value, unit, year, BPS as the source, plus the demand
index broken into its components.

## Demand index

`lib/zonasi/stats/demandIndex.ts` — pure, tested, no database import.

`query/bins.ts` sets fixed bin edges rather than quantile-derived ones, with
the reason written down: *a shade means the same thing before and after a
re-scrape*. A percentile ranking of the 514 kabupaten would break that — a
kabupaten's colour could change because BPS published a new year, not because
anything about it changed. So each indicator is scored against **fixed
thresholds in its own unit**:

```
INDICATOR_EDGES
  laju_konstruksi (%)      [0, 2, 4, 6, 8, 10]
  laju_pdrb (%)            [0, 2, 4, 5, 6, 7]
  pdrb_konstruksi (Rp bn)  [0, 500, 1500, 4000, 10000, 25000]
  laju_rumah_tangga (%)    [0, 1, 2, 3, 4, 5]

demandIndex(values) -> { score: 0..100, components: [{ code, subScore, weight }] }
```

Weights, heaviest first: construction growth, construction PDRB size,
household growth, total economic growth. `components` is returned so the figure
can be taken apart on screen — an index that cannot be explained will not be
trusted to direct visits.

**The index measures demand only, never coverage.** MGF coverage stays in
`prospects` and `whitespace`. The combination — growing but unworked — is
expressed by the AreaList ordering and by the analyst's sentence, not folded
into one number, because once folded you can no longer tell which half made the
score high.

### AreaList ordering, precisely

`buildAreaList` is untouched; it orders companies inside one area. What phase 3
adds is a third ordering of the **area cards**, beside the existing ones:

`prioritas` sorts areas by `demandIndex.score` descending; within an equal
score, a whitespace area comes before a covered one; within that, by name using
the existing `id-ID` collator. An area with no BPS row files last, never
mid-list — the same rule `buildAreaList` already applies to an unscored
prospect, and for the same reason: unmeasured must not outrank measured-and-low.

Existing orderings stay the default. Nothing is re-sorted unless the user picks
`prioritas`.

## Map layer

`MapMode` gains no third value. The fill source inside Zona mode does:
`fill: 'prospek' | 'permintaan'`, default `prospek`. Both run through the same
0-5 binning, so the legend, the colour ramp and the shading machinery stay one
thing.

`prospects`, `bin` and `whitespace` are untouched by this feature. Numbers
people already trust keep meaning what they meant.

## AI

**Area verdict (`area_scores`).** The model is shown the BPS indicators with
units and years, the demand index with its components, the customer / prospect
/ processor counts, and the whitespace flag. It returns a verdict and a
sentence — **no number**. The number already exists and is deterministic; a
second 0-100 from the model would compete with it on screen with nothing to
tell the reader which to believe. `selectStale` is reused as-is.

**Place scorer (`ScoreInput`).** BPS context enters as **coarse buckets**, not
raw values, following the `countBucket` precedent in `score/input.ts`:
`konstruksiBucket(laju)` returning 0 to 5 off the fixed thresholds above. The
consequence is the point: an annual refresh that moves construction growth from
5.1% to 5.4% does not move the bucket, does not change the hash, and bills
nothing. Only a kabupaten that genuinely changes class is re-scored.

The rubric directs this context at `business_type` and `type_confidence` and
forbids it from touching `visit_score`, per the decision above.
`PROMPT_VERSION` goes 1 to 2 once, so the one-time re-score of 2,315 places is
a deliberate, recorded event.

**Analyst.** `brief.ts` gains a construction-growth column in the 38-province
table — cheap, and it makes the model's default reading of the country economic
rather than purely count-based. A new `area_stats(areaCode)` tool returns one
area's indicators, index and verdict. "Which kabupaten has growing construction
and zero MGF customers" becomes a question answered from data.

## Testing

Required, not optional:

- **Hash stability.** A test proving 5.1% to 5.4% leaves `hashInput` unchanged
  and 5.9% to 6.2% changes it. The annual-cost mitigation is only real while
  something guards it; without the test, one refactor to raw values brings the
  yearly re-score bill back silently.
- **`demandIndex` boundaries** asserted exactly at each fixed edge, not
  mid-bin. Off-by-one errors in a choropleth are visible only at the edges.
- **`bpsToAreaCode`**, including a test that province mapping does not go
  through `bpsCode`, because KODE_PROV is not unique across Papua.
- **An unknown area code does not fail the run**: a fixture with one
  unrecognised kabupaten leaves the rest written and names it in the report.
- **An inherited kecamatan value is labelled inherited**, not presented as a
  kecamatan measurement.
- **`score/prompt.test.ts` extended** to assert the rubric still carries the
  prohibition on area facts entering `visit_score`. That decision was taken in
  this design; a test is the only thing that keeps it from quietly disappearing
  later.
- Route tests for `/api/stats` following the existing
  `app/api/*/route.test.ts`.

## Phases

| Phase | Work | Why here |
|---|---|---|
| 0 | `--probe` BPS var ids, fill the catalogue from what it returns | The only genuine unknown. Everything else waits on it |
| 1 | Four tables, `bpsClient`, `import-bps`, code mapping | Foundation. Nothing changes on screen |
| 2 | `demandIndex`, `/api/stats`, statistics block in the panel | Existing numbers unchanged — usable and judgeable before anything moves |
| 3 | `prospek`/`permintaan` fill toggle, AreaList priority ordering | First change to what the map looks like |
| 4 | `area_scores`, area scorer, analyst brief and tool | Needs phase 2 in place and trusted |
| 5 | BPS buckets in `ScoreInput`, `PROMPT_VERSION` to 2, deliberate re-score | **Last.** The only phase that spends money and invalidates 2,315 rows |

## Open question for phase 0

Whether BPS `vervar` serves kabupaten figures for the PDRB variables. If it
does, the pull is roughly 38 domains times indicators times years. If it does
not, the fallback is per-domain across 514 and the request count rises
accordingly — reported to the user before phase 1 starts, not absorbed
quietly.
