# Peta Zonasi — Glass Distributor & Processor Mapping

**Date:** 2026-08-26
**Status:** Approved design, ready for implementation planning

## 1. Purpose

A single interactive screen that shows every glass distributor and glass
processor we can find across Indonesia on a map, visually separating companies
that are already Mulia Glass Float (MGF) customers from those that are not.

The business question it answers: *where are the prospects we have not sold to
yet, and which zones are we already saturated in?*

## 2. Scope

**In scope**

- Scrape glass distributors/processors nationwide from the Google Places API.
- Ingest the existing MGF customer list from
  `lib/data_ref/Data Customer Lokal MGF.xlsx`.
- Geocode customers, which the source file lacks coordinates for.
- Fuzzy-match scraped companies against customers, with a human review queue
  for borderline scores.
- One screen with two map modes: an SVG province ("zona") choropleth and a
  Leaflet tile map, sharing filters and selection.
- Scheduled re-scrape plus a manual refresh, with cost guards.

**Out of scope (YAGNI)**

Authentication and multi-user support; editing customer master data in the app;
export to Excel; historical trend charts; province-level sales targets or quota
logic.

## 3. Source data

`lib/data_ref/Data Customer Lokal MGF.xlsx`, sheet `Data`, 588 rows x 10
columns. Verified characteristics:

- 467 rows are exact duplicates. **121 unique customers** remain after
  deduplication. 121 unique customer codes, 115 unique names — so a small
  number of customers share a name across codes, and the code is the identity.
- Columns: `Customer`, `Title`, `Nama Customer`, `Street/House Number`,
  `Street4`, `Street5`, `Kota`, `Region Name`, `Kode Pos`, `Telepon`.
- No latitude or longitude anywhere. Geocoding is mandatory.
- 20 distinct `Region Name` values out of 38 Indonesian provinces, so 18
  provinces contain zero known customers. These are whitespace and must render
  as explicit empty zones, never as missing geometry.
- 52 distinct `Kota` values, inconsistently formatted:
  `MAKASSAR - SULAWESI SELATAN`, `KOTA BANDUNG, JAWA BARAT`, `SEMARANG BARAT`,
  plus five separate spellings of Jakarta.
- Nulls: `Kode Pos` 330, `Telepon` 316, `Street5` 289, `Street4` 103,
  `Title` 87, `Street/House Number` 21. `Nama Customer`, `Kota` and
  `Region Name` are always present.

Consequences for the design: dedupe on ingest; treat the `Customer` code as the
primary key; never assume a phone or postcode exists; canonicalize `Kota` and
`Region Name` through one lookup table rather than at each call site.

## 4. Architecture

Five modules under `lib/zonasi/`, each independently testable.

```
Excel ──▶ ingest ──┐
                   ├──▶ SQLite (data/zonasi.db) ──▶ query ──▶ /api/zones ──▶ Map screen
Places API ─▶ scrape ─▶ normalize ─▶ match ──┘
```

| Module | Responsibility | Depends on |
|---|---|---|
| `ingest/customers.ts` | Read xlsx, dedupe 588 to 121, canonicalize city/province, geocode | `xlsx`, geocode client |
| `scrape/places.ts` | Province x term sweep, paginate, dedupe by `place_id` | Places client |
| `match/link.ts` | Name normalization, token-set scoring, province gate | pure — no I/O |
| `provinces.ts` | Canonical province vocabulary and alias resolution | pure — no I/O |
| `db/repository.ts` | The only module that touches SQLite | `better-sqlite3` |
| `app/api/*` | Thin route handlers over the repository | repository |

**Rationale for the seams.** `match/link.ts` and `provinces.ts` are pure, so the
two pieces of logic most likely to be wrong are testable with no fixtures and
no network. `repository.ts` is the single I/O chokepoint, so a later move to
Postgres touches one file.

**Why SQLite rather than JSON files.** The scrape is scheduled and repeated,
while match decisions are made by a human once. Those two lifecycles must not
overwrite each other. A separate `matches` table means the scraper only ever
upserts `places`, and a confirmed link survives every future re-scrape. JSON
files would require hand-rolled merge logic and offer no protection against a
cron run racing a manual refresh.

## 5. Data model

```sql
customers(
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,      -- Excel `Customer`
  title TEXT,                     -- PT / CV, nullable
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,        -- normalized for matching
  addr1 TEXT, addr2 TEXT, addr3 TEXT,
  city TEXT NOT NULL,             -- raw `Kota`, preserved
  province_code TEXT NOT NULL,
  postal TEXT, phone TEXT,
  lat REAL, lng REAL,
  geocode_status TEXT NOT NULL    -- exact|approximate|city_centroid|failed
)

places(
  id INTEGER PRIMARY KEY,
  place_id TEXT NOT NULL UNIQUE,  -- Google identity
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  address TEXT, city TEXT,
  province_code TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL,
  phone TEXT, website TEXT,
  rating REAL, rating_count INTEGER,
  raw_types TEXT,                 -- JSON array from Places, shown in detail panel
  kind TEXT NOT NULL,             -- distributor|processor|unknown (heuristic)
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
)

matches(
  place_id TEXT PRIMARY KEY REFERENCES places(place_id),
  customer_id INTEGER REFERENCES customers(id),
  score REAL NOT NULL,
  status TEXT NOT NULL,           -- auto|confirmed|rejected|review
  decided_at TEXT
)

scrape_runs(
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL, finished_at TEXT,
  requests_used INTEGER NOT NULL DEFAULT 0,
  places_found INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,           -- running|ok|partial|failed
  error TEXT
)

province_state(
  province_code TEXT PRIMARY KEY,
  last_scraped_at TEXT
)
```

**`kind` is a heuristic, not a fact.** It is inferred from the search term that
surfaced the place plus name keywords: `tempered`, `pabrik`, `industri`,
`safety` lean processor; `distributor`, `toko`, `supplier` lean distributor.
Because it will sometimes be wrong, it drives a *filter* only, and the detail
panel always shows `raw_types` so a human can judge.

**`province_code` is the universal join key.** It is a slug of the province
name (`jawa-barat`), not the GeoJSON's `KODE_PROV`: that field assigns `91`
to all four Papua provinces and `92` to both Papua Barat and Papua Barat
Daya, giving only 34 distinct codes for 38 features. Province names are
distinct, so the slug is unique and needs no external numbering scheme.
The canonical list is still derived from the GeoJSON that renders the map,
not from a hand-typed table —
the map geometry is the source of truth, and any code absent from the GeoJSON
is a bug caught by a test. `provinces.ts` holds an alias map from every observed
`Kota` and `Region Name` spelling to that canonical code.

## 6. Scraping

**Query plan.** For each of the 38 provinces, run Indonesian-language Text
Search queries: `distributor kaca`, `kaca tempered`, `pabrik kaca`,
`glass processor`, `kaca patri`, `safety glass`. With pagination this is
roughly 600–1,200 requests for a full national sweep.

**Cost guards** — all three are required:

1. **Dry run is the default.** `POST /api/scrape` with no body returns the
   projected request count and estimated USD without calling Google. A real run
   requires an explicit `{ "dryRun": false }`.
2. **Hard cap.** `maxRequests` aborts a runaway job; already-written results are
   kept and the run is recorded as `partial`.
3. **Incremental.** Scheduled runs skip provinces whose `last_scraped_at` is
   newer than `staleAfterDays`, so a cron tick is cheap after the first sweep.

**Scheduling.** `POST /api/scrape` is guarded by a `CRON_SECRET` bearer token
and serves both the in-app refresh button and any external scheduler (Vercel
Cron, Windows Task Scheduler, GitHub Actions). One endpoint, one code path.
Concurrency is prevented by a `running` row in `scrape_runs`; a second caller
receives HTTP 409.

## 7. Matching

1. Normalize both names: uppercase, strip legal forms (`PT`, `CV`, `TBK`,
   `PERSERO`, `UD`), strip punctuation, collapse whitespace.
2. Score with token-set similarity.
3. **Province gate:** a link is only possible when `province_code` agrees. This
   prevents two unrelated `CV KACA MAKMUR` in different provinces from
   collapsing into one.
4. Banding: high score becomes `auto`; a middle band becomes `review`; below
   that, no row is written.
5. The review queue in the UI promotes `review` to `confirmed` or `rejected`. A
   decided row is never re-scored by a later run.

Exact thresholds are calibrated during implementation against real pairs from
the customer list and recorded in the module. The banding structure is fixed;
the numbers are tuned.

## 8. The screen

One route, `app/page.tsx`. Three regions; the detail view is a panel and a map
mode toggle, never a second page.

```
┌──────────────────────────────────────────────────────────────────────────┐
│  Peta Zonasi   [ search company… ]   ● 1,247 places · updated 2h ago  [↻]│
├────────────┬─────────────────────────────────────┬───────────────────────┤
│ FILTERS    │                                     │  DETAIL               │
│ ● Customer │            SVG / Leaflet            │  company card         │
│ ∘ Prospect │                                     │  status · address     │
│ Type ☑ ☑   │   [ Zona ]  [ Peta ]      [ − + ⌂ ] │  phone · rating       │
│ Province ▾ ├─────────────────────────────────────┤  links                │
│ ⚠ Review 14│ selected province summary + list    │  [ Not a customer ]   │
└────────────┴─────────────────────────────────────┴───────────────────────┘
```

- **Province click** filters the list and zooms the SVG to that province.
  Clicking again or pressing Escape returns to the national view.
- **Dot click** opens the detail panel. Selection is a single piece of state,
  `{ kind: 'province' | 'place', id }`, so conflicting selections are
  unrepresentable.
- **Zona / Peta toggle** switches between SVG choropleth and Leaflet tile map.
  Both render the same filtered dataset and share selection state, so switching
  never loses the user's place.
- **Review queue** opens in the right panel: scraped name beside candidate
  customer, score, confirm and reject actions.
- **URL is the state**: `?prov=32&type=processor&sel=place:abc`. A zone view is
  shareable and survives reload.

**Color constraint.** The existing theme defines `--chart-1` through
`--chart-5` as five points on a single emerald ramp — a sequential scale. It
cannot encode the categorical distinction between customer and prospect. If
provinces are shaded emerald by customer density while customer dots are also
emerald, the dots disappear precisely in the strongest zones. Therefore: the
choropleth uses a **low-chroma** emerald ramp that reads as ground, and dots
carry the categorical weight — solid emerald for customer, a contrasting hue
for prospect, each with a background-colored halo stroke for legibility over
any shade. Exact values are set by the brand pass and must satisfy WCAG
non-text contrast against every choropleth step, in both light and dark themes.

Points with `geocode_status` of `approximate` or `city_centroid` render as a
hollow ring rather than a solid dot, so map precision is never overstated.

## 9. Error handling

| Failure | Behavior |
|---|---|
| `GOOGLE_MAPS_API_KEY` missing | App serves cached data; refresh disabled with an explanatory tooltip |
| Places quota or HTTP 429 | Exponential backoff, 3 retries, then abort; partial results kept, run marked `partial` |
| Geocode fails for a customer | `geocode_status='failed'`; surfaced in an "unplaced customers" list, never silently dropped |
| Province returns zero results | Rendered as an explicit empty zone |
| Concurrent scrape request | HTTP 409 |
| Expected Excel column missing | Ingest fails loudly, naming the missing column |

## 10. Testing

Test-driven: tests first, observed failing, then implementation.

- **`match/link.ts`** — pure unit tests over real pairs from the customer list
  (`PT ALAMKACA PRABAWA INDONESIA` against `Alamkaca Prabawa Indonesia`),
  including negative cases that must not link.
- **`provinces.ts`** — table test asserting that all 52 observed `Kota` values
  and all 20 `Region Name` values resolve to a province code present in the map
  GeoJSON. Highest-value test in the suite.
- **`ingest`** — fixture xlsx; asserts 588 rows collapse to 121 customers.
- **`scrape`** — recorded Places JSON fixtures; no live network in tests. Plus
  an assertion that the dry-run cost estimate equals the actual request plan.
- **`repository`** — in-memory SQLite per test.

## 11. Technical notes

- Next.js 16.3.3, React 19, Tailwind v4, shadcn on Base UI. This Next.js version
  generates typed `LayoutProps` and `PageProps` helpers, already used in
  `app/layout.tsx`; the implementation uses those rather than hand-written prop
  types. Consult `node_modules/next/dist/docs/` before writing framework code,
  per `AGENTS.md`.
- Route handlers are uncached by default, which is what the scrape and zone
  endpoints want.
- Leaflet is browser-only and must be dynamically imported with SSR disabled.
- `data/zonasi.db` is git-ignored. A seed script rebuilds it from the Excel file
  plus the last scrape export.
