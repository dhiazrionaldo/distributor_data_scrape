# Marketing Visit Import — Design

Date: 2026-10-07
Status: designed

## Problem

Three datasets describe the same market and only two of them are in this
database.

**ERP customers** arrive as `lib/data_ref/Data Customer Lokal MGF.xlsx`, an SAP
export read by `scripts/seed.ts`. 122 distinct customer codes; 121 of them are
in `customers` today. Flat glass customers that carry an SAP code.

**Scraped places** arrive from the Google Places sweep. 2,274 rows, of which
2,259 have no match to any customer.

**Marketing visits** are the missing third. A field team has surveyed 617 glass
shops over the past year (2025-10-14 to 2026-10-05, three surveyors), recording
each one's name, owner, phone, business type, address and a GPS fix taken at the
door. They live in `mionetrans_prod.ext_marketingsur_toko` on
`svrsql02.muliagroup.co.id` and have never been loaded here.

The gap this leaves is not subtle. Every customer coordinate in the database is
a guess: 119 `approximate`, 2 `city_centroid`, **zero `exact`**. The map draws
121 pins geocoded from ERP address strings and 2,274 pins from Google. The one
source that recorded where a shop actually stands is absent.

## Goal

Load the marketing visits into `customers`, link the ones already represented by
a scraped place, and make a row's origin visible in the UI so an operator can
tell survey data from scrape data at a glance.

There are three data categories and only one of them is prospects:

| `origin` | Source | Meaning |
|---|---|---|
| `erp` | SAP export xlsx | Customer, has an SAP code |
| `visit` | MySQL `ext_marketingsur_toko` | Customer, **not yet onboarded into SAP** |
| `scrape` | Google Places sweep | Prospect — the only prospect source |

So `origin = 'visit'` is not merely provenance, it is a work queue: 616 customers
that still need an SAP code, three of which turn out to have one already.

The effect on the map's headline numbers:

```
customers           121  ->  733    (121 SAP-coded + 612 surveyed)
matched places       15  ->  158    (15 + 143 distinct places)
prospect places   2,259  -> 2,116   (143 flip from prospect to customer)
```

612 rather than 616, because the four suspected ERP duplicates are held back for
a human rather than imported.

143 rather than 174, because the link rule is per visit and several visits fall
within 50 m of the same scraped place. A measured dry run gives 174 links over
only 143 distinct places, so 31 visits contend for a place another visit already
claimed — and `putMatch` upserts on `place_id`, so without a tie-break the loser's
link is silently dropped. The write path must choose nearest-wins explicitly. The
dry run prints both numbers and warns when they diverge.

The untapped-whitespace count drops by 143 — not because anything was lost, but
because 143 of those pins were our own customers all along, uncounted.

## Non-goals

- **No scheduled sync.** A one-off script, run by hand. The import is naturally
  idempotent, so turning it into a sync later is small; building the scheduler
  now is not justified by one year of data.
- **No writes back to MySQL.** Read-only. Data quality problems go out as a CSV
  for the marketing team, not as UPDATE statements.
- **No change to the matcher.** `findMatch()` stays as it is for place-to-ERP
  matching. Visit linking uses its own rule, for reasons measured below.
- **No new tables and no schema change.** Everything lands in `customers` and
  `matches`, and origin is derived from the code prefix.

## What the spike measured

Every threshold below comes from running the project's own matcher over the live
data on 2026-10-07. The numbers will drift as the table grows; the reasoning
will not.

### Visits do not match ERP customers, and that is correct

```
VISIT (615 parsed) vs CUSTOMERS (121)
  auto (>=0.85) : 0
  review        : 1    <- false positive: score 0.00, matched on an 83m coincidence
  nothing       : 614
```

Both datasets are flat glass, so zero was initially surprising. The explanation
is simple and comes from the business, not from the data: **these are two
registries of customers that do not overlap yet.** The xlsx holds customers that
have an SAP code; the MySQL table holds customers the field team has signed up
who have not been onboarded into SAP. Different customers, so near-zero name
overlap is the expected result — it validates the matcher rather than condemning
it.

The three exceptions below are precisely the rows where a surveyed customer
*does* already have an SAP code, which is why the duplicate gate exists.

### The existing matcher is wrong for visit-to-place linking

Reusing `findMatch()` here would fail in both directions at once.

**False positives.** 195 visits have a name match scoring >=0.55 against a place
more than a kilometre away:

```
934 km   0.75   "TOKO KACA SINAR CIBUBUR"        <->  "Toko Sinar Kaca"
1000 km  0.67   "TOKO VARIASI ALUMINIUM"         <->  "Toko Aluminium"
 13 km   0.80   "TOKO KACA DAN ALUMINIUM MERIAH" <->  "Toko aluminium dan kaca"
```

The cause is token frequency. Across 615 visit names: `KACA` appears in 40%,
`TOKO` 23%, `JAYA` 18%, `GLASS` 15%, `ALUMINIUM` 10%. Jaccard over token sets
cannot distinguish two unrelated shops that are both "toko kaca aluminium". The
province gate stops the 934 km pair; it does not stop the 13 km one.

**False negatives.** Of 147 visits sitting within 50 m of a scraped place — in
practice the same shop — the name score is:

```
  >=0.85 (auto)  : 26
  0.55-0.85      : 31
  below 0.55     : 90    <- 61% missed
```

```
 23m  0.50   "BINTANG MAS"        <->  "Toko Kaca Bintang Mas"
 28m  0.25   "GABINA GLASS"       <->  "Toko Kaca Gabina"
 11m  0.50   "CV. CITRA MANDIRI"  <->  "Toko Kaca Citra Mandiri"
```

Jaccard divides by the union, so the generic words Google prepends *lower* the
score even when the distinguishing token matches exactly:
`{GABINA, GLASS}` against `{TOKO, KACA, GABINA}` is 1 shared over 4 union = 0.25.

For this data, distance is the trustworthy signal and the name is noise. That is
the inverse of `findMatch()`'s priority, which is why visit linking gets its own
rule instead of a threshold tweak.

### 11% of the GPS fixes are wrong

`lat` and `long` are `varchar(100)` in MySQL, so nothing enforced that they hold
a coordinate. Cross-checking each fix against the regency named in the same row
covers 596 of 616 rows (97%) and finds:

```
clean (coordinate and address agree)     529   86%
regency conflict                          67   11%
(before the ERP duplicate gate, which moves 4 rows out of these buckets — see
 the Execution order section for the figures the shipped code produces)
locate() finds no area (lands in water)   19    3%
outside the Indonesia bounding box         1
unparseable                                0
```

The conflicts are systematic, not random. `alamat` and `kota` are independent
fields, they agree with each other, and they disagree with the coordinate — whose
longitude is consistently 20–40 km too far west:

```
MT250021 "GOLDEN TEKNIK"   alamat: JL. RAYA KALIMULYA NO.107 (Depok)
   recorded : -6.2624882, 106.49124284
   Kalimulya Depok is at longitude ~106.83  -> ~38 km west, lands in Tangerang

MT250010 "SURYA KENCANA"   alamat: JL. RAYA HANKAM NO.27 (Bekasi)
   recorded : -6.18265752, 106.55261336
   Jl. Raya Hankam is at longitude ~106.92  -> ~41 km west
```

Two fields agreeing against one makes the coordinate the suspect. `locate()` is
sound: every `places` row it assigned to Banten carries a genuine Banten regency
(Tangerang, Serang, Pandeglang, Cilegon), with no Bekasi or Depok among them.

Two individual defects, both of which a `DECIMAL` column would have rejected:

- `MT260103` "KODA GLASS" — `lat = "6.2986637"`, missing its minus sign. Plots
  in the South China Sea.
- `MT250043` "TOKO KACA OBOR" — `lat = "-6.188951,"`, trailing comma. `Number()`
  returns `NaN`; `parseFloat` silently succeeds.

The 19 water landings cluster by region: nine around Singkawang (all at
`lat ~ -5.43` when Singkawang is at `+0.90`), four near Pontianak, two at
Mempawah, four at Makassar and Pangkep.

**The cross-check must gate linking, not only import.** `MT250001`
"TOKO KACA DAN ALUMINIUM SINAR CEGER" sits 7 m from a scraped place, which looks
like a certain match — but its address is Jl. Raya Ceger in East Jakarta while
its coordinate lands in South Tangerang. The 7 m is a coincidence in a region
dense with glass shops, and the link would be false.

### Three visits are probably existing ERP customers

Running visit names against the 121 ERP customers returns 24 candidates at
>=0.50, four of them at 1.00:

```
1.00   91.8km  [DEALER MULIA]     MT250067 "BINTANG MULIA"          = 1100251 "BINTANG MULIA"
1.00  116.2km  [PABRIK]           MT250097 "PT. MULIA INDUSTRINDO"  = 1101179 "MULIA INDUSTRINDO Tbk"
1.00   35.9km  [EX DEALER MULIA]  MT250149 "PT. POPULER KACA UTAMA" = 1102583 "POPULER KACA UTAMA"
1.00  588.1km  [RETAIL]           MT250169 "MULIA UD"               = 1100148 "MULIA"
```

The first three are almost certainly one company each: the normalised names are
identical, and `jenis_usaha` independently says `DEALER MULIA`, `PABRIK` and
`EX DEALER MULIA` — labels that only apply to an account Mulia already deals
with. The fourth is a generic-name collision 588 km apart, with `jenis_usaha`
of `RETAIL`. The remaining 20 sit between 300 and 2,200 km and are coincidence.

`MULIA INDUSTRINDO` is Mulia's own float plant. Importing it as a new customer
would import ourselves — the hazard `link.ts:19` already documents for
MULIAGLASS, where an unmatched pair "renders twice, once green and once violet,
and inflates the untapped-prospect count with our own site".

Distance cannot arbitrate these, because every ERP coordinate is an
`approximate` geocode and may be kilometres out. Name plus `jenis_usaha` is the
signal; distance is only context for the human reviewing it.

### The MySQL address hierarchy cannot be joined by code

`ext_addr_provinces` (38), `ext_addr_regencies` (514), `ext_addr_districts`
(7,021) and `ext_addr_villages` (82,727) match this project's `areas` counts at
the top two levels — 38 provinces and 514 regencies — but their `id` columns are
plain autoincrement with `province_id` / `regency_id` parents, dated 2017-03-02.
They are not BPS codes, so they cannot be joined to `areas.code` (`11.71`,
`14.71.08`).

Geography therefore comes from `locate()`, which returns official BPS codes from
polygons. The MySQL regency and district names serve two narrower purposes:
populating `city`, and acting as the independent cross-check above.

## Design

### Where it lives

```
lib/zonasi/ingest/visits.ts    pure, unit-tested: parseCoord, kabKey,
                               classifyVisit -> Verdict, toRawCustomer
scripts/import-visits.ts       thin I/O: read MySQL, call repository, write CSV
```

This follows the split `lib/zonasi/auth/session.ts:1` documents and `token.ts`
exists for: framework- and I/O-bound code separated from pure logic so the logic
can be tested without the environment.

### Pipeline

```
MySQL, isDeleted = 0
  |- parseCoord(varchar)          reject unparseable / outside Indonesia
  |- locate(lng, lat)             province, kabupaten, kecamatan, located
  |- cross-check kota             coordinate vs stated regency
  |- ERP duplicate gate           name >=0.85 within the same province
  |- upsertCustomers()            code = no_toko
  |- setCustomerGeocode()         'exact' only when the cross-check passed
  |- setCustomerLocation()
  '- putMatch()                   only when a place is near enough
```

Every write goes through a function that already exists: `upsertCustomers`
(`repository.ts:170`), `setCustomerGeocode` (`:243`), `setCustomerLocation`
(`:152`), `putMatch` (`:328`). No new repository function is required; the only
addition is reading a customer's `id` back from its `code` to populate
`putMatch`.

### Column mapping

| `customers` | Source | Note |
|---|---|---|
| `code` | `no_toko` | `MT250001`. All 617 are `MT`-prefixed, 8 chars, `MT250001`–`MT260129`, none empty. No existing customer code starts with `MT`. |
| `name` | `nama_outlet` | |
| `name_norm` | `normalizeCompanyName(nama_outlet)` | |
| `title` | `nama_pemilik` | Owner name, which sales needs |
| `addr1` | `alamat` | |
| `city` | `ear.name` via LEFT JOIN | Falls back to the `locate()` regency name; the column is NOT NULL. Currently never needed — zero rows have a null regency — but kept as a guard for future syncs. |
| `province_code` | `locate(lng, lat)` | Not from MySQL; see above |
| `phone` | `no_tlp` | |
| `lat` / `lng` | parsed coordinate | Null when the cross-check fails |

`LEFT JOIN`, never `INNER`. The original exploratory query used three inner
joins, which silently drops any row with a missing kelurahan, kecamatan or kota —
and the coordinate, the valuable part, does not depend on the address at all.

### Idempotency

`upsertCustomers` uses `ON CONFLICT(code) DO UPDATE` and `code` is the stable
`no_toko`, so re-running the script is safe and converges. Hand corrections
survive too: `listCustomers()` merges `customer_edits` at read time, so a
re-import cannot clobber them. This is what makes a future scheduled sync cheap.

### Linking to places

Distance gates; the name never acts alone. Counts over the 526 clean rows:

| Distance to nearest place | Rows | `matches.status` | Effect |
|---|---|---|---|
| <= 50 m | 145 | `auto` | Place renders as a customer, no duplicate pin |
| 50–120 m | 29 | `review` | Goes to `ReviewQueue` for a human |
| > 120 m | 352 | not written | Standalone customer with no place |

The 174 links are counted per visit, not per place. Two visits within 50 m of the
same scraped place would both claim it, and `putMatch` upserts on `place_id`, so
the write path must choose — nearest wins — or one link is silently lost. The dry
run reports the distinct place count beside these figures so the real number is
known before the write path relies on it.

The outer bound reuses `SAME_SITE_METRES` (`link.ts:35`) rather than inventing a
constant.

**`matches.score` keeps its meaning.** The column means name similarity, so the
import writes the real `tokenSetScore` even when it is low — `"GABINA GLASS"`
against `"Toko Kaca Gabina"` at 28 m scores 0.25 and will be stored as 0.25. No
distance-derived pseudo-score. The consequence is that a reviewer sees a
misleadingly low number, so **`ReviewQueue` must also show the distance.** That
UI change is in scope.

**Human decisions are never overwritten.** `putMatch` upserts on `place_id`, so
it would replace an existing row. Of the 174 links this import would write, zero
currently collide — but the script must still read `status` first and skip any
`confirmed` or `rejected` row, because the next run may not be so lucky. The
schema comment above `matches` states this guarantee; the import must honour it.

### The 87 rows with untrustworthy coordinates

They are not dropped. The shops are real, marketing stood in front of them, and
`alamat` and `kota` are good. Only the GPS is bad.

```
province_code  <- from the MySQL regency name (text)
city           <- from the MySQL regency name
lat / lng      <- NULL
geocode_status <- 'failed'
```

Because the coordinate is discarded, the regency name is the *only* source of
`province_code`, which is NOT NULL — so the name match has to hold for all 87.
A naive key (strip `KABUPATEN` / `KOTA` / `KOTA ADMINISTRASI`, collapse
whitespace) leaves three rows unresolvable, and both causes are spelling
variants rather than missing data:

```
MT250083, MT250084   "KABUPATEN PANGKAJENE DAN KEPULAUAN"
                     -> areas "Pangkajene Kepulauan" (73.10)   differs by "DAN"
MT250092             "KABUPATEN MUKOMUKO"
                     -> areas "Muko Muko" (17.06)              differs by spacing
```

`kabKey` therefore also drops the token `DAN` and reduces to alphanumerics with
no spaces, which resolves all three and raises cross-check coverage above the
97% measured with the naive key. If a future row still fails to resolve, it is
reported in the CSV as fully blocked and not inserted — a `province_code`
violation must never be reached.

`lib/zonasi/ingest/geocode.ts` then fills the coordinate from the address, the
same job it already does for the 121 ERP rows, yielding `approximate` — which is
honest, where a retained bad fix labelled `exact` would not be.

The payoff is that `geocode_status` becomes meaningful for the first time:
526 `exact` from verified GPS, and 86 `approximate` from geocoded addresses.

### CSV report

`data/visit-import-<timestamp>.csv`, following the existing `data/recheck-*.csv`
convention. One row per held-back or flagged visit: `no_toko`, name, address,
MySQL regency, `locate()` regency, raw coordinate, and the reason. This is what
goes back to the marketing team — 87 shops needing a fresh GPS fix, plus the
suspected ERP duplicates.

### Origin tagging

Two names in this codebase are already taken and mean something else:
`Marker.source` (`summarize.ts:26`) means which table a marker came from, and
`Tag` (`tagging.ts:3`) means a human decision, with a comment insisting that
"Only a human decision is a tag". So this is a third concept, `origin`, derived
from the code prefix with no schema change:

| `code` | `origin` | UI label | Is it a customer? |
|---|---|---|---|
| numeric (`1101319`) | `erp` | ERP | Yes, SAP-coded |
| `MT…` (`MT250001`) | `visit` | Kunjungan Marketing | Yes, no SAP code yet |
| `M-…` | `manual` | Manual | Yes, entered by hand |
| no customer (bare place) | `scrape` | Hasil Scraping | No — prospect |

Only the fourth row is a prospect. A marker's `kind` already carries that
(`customer` when a customer resolves, `prospect` otherwise), so `origin` adds the
*which registry* axis without redefining `kind`.

This extends the reasoning `records.ts:10` already gives for why code prefixes
cannot collide. One hazard to guard: `isManual()` tests `startsWith('M-')` and
`'MT250001'` is one character away from matching. A test must assert
`isManual('MT250001') === false`.

`originOf(code)` is pure and `origin` is computed in `summarize.ts`, which is
permitted because that module imports no database code — the comment at its head
explains why that matters for the browser bundle.

Surfaced in four places:

1. `DetailPanel` — badge in the header
2. `FilterRail` — toggle, so "survey only" or "scrape only" is one click
3. `CustomerTable` in `/manage` — badge column, filterable
4. Map — an outline or ring on the marker, not a new colour. Colour already
   encodes `kind` (customer green, prospect violet); adding origin as a second
   colour axis would produce an eight-way legend.

## Testing

Pure logic in `lib/zonasi/ingest/visits.ts`, tested with `openDb(':memory:')`
like the other ten database-touching test files:

- `parseCoord` — trailing comma, comma decimal separator, empty, non-numeric,
  outside the bounding box, missing minus sign
- `kabKey` — `KABUPATEN ACEH BARAT`, `KOTA ADMINISTRASI JAKARTA TIMUR` and
  `Kota Banda Aceh` all reduce to comparable keys, plus the two variants that
  broke the naive version: `KABUPATEN PANGKAJENE DAN KEPULAUAN` must equal
  `Pangkajene Kepulauan`, and `KABUPATEN MUKOMUKO` must equal `Muko Muko`
- every one of the 87 held-back rows resolves to a province from its regency
  name alone, since the coordinate is discarded and `province_code` is NOT NULL
- `classifyVisit` — each verdict, including the cross-check conflict
- distance-to-status mapping at the 50 m and 120 m boundaries
- `putMatch` does not overwrite a `confirmed` or `rejected` row
- `isManual('MT250001') === false`

Reading MySQL is not tested; that is someone else's driver.

## Execution order

1. `lib/zonasi/ingest/visits.ts` and its tests, test-first
2. `scripts/import-visits.ts --dry-run` — writes the CSV, prints counts, makes
   **no database writes**. The counts must reproduce **526 clean / 86
   address-only / 4 blocked**, with the link split 145 / 29 / 352 and a conflict
   rate of 11.1% over 592 cross-checkable rows. A mismatch means something is
   wrong and the run stops.

   These supersede the 529 / 67 / 19 / 1 figures measured earlier in this
   document, and the difference is explained, not drift. Two refinements landed
   after that first measurement: the ERP duplicate gate moves 4 rows out of the
   other buckets (3 of them from `clean`), and `kabKey` plus its three regency
   aliases resolve names the naive key could not, which reclassifies one row.
   A verified run on 2026-10-07 produces the figures above.
3. Back up `data/zonasi.db`, then run for real
4. `ReviewQueue` shows distance alongside score
5. Geocode the 87 address-only rows
6. `originOf` plus the four UI surfaces

## Risks

- **The error rate is a tripwire.** 11% of coordinates conflict with their stated
  regency today. The script should report the rate and refuse to continue if it
  jumps sharply — a move to 30% means something changed upstream, and importing
  through it would be worse than stopping.
- **Cross-check coverage is not guaranteed to be 100%.** It depends on the MySQL
  regency name resolving to an `areas` entry, and the two systems spell some
  regencies differently. 97% with a naive key; the refined `kabKey` closes the
  three known gaps, but a future regency could spell differently again. Rows it
  cannot verify must be reported, not assumed clean.
- **One table, two registries.** `customers` will hold 121 SAP-coded rows and
  616 surveyed rows that have no SAP code yet. Both are customers, so a report
  that treats the table as one population is correct for most questions — but
  anything that assumes every customer has an ERP code will be wrong for 84% of
  the table. `origin` is the discriminator. Accepted deliberately: a single
  table keeps the map, `/manage`, Analis Pasar and the review queue working
  unchanged.
- **Numbers are a 2026-10-07 snapshot.** 616 non-deleted visit rows, 2,274
  places. The last visit was 2026-10-05, so the table is still growing and the
  bucket sizes will move.
