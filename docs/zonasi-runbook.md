# Peta Zonasi — Runbook

Operating guide for the floor-ceramics distributor and tile-shop map.

## Requirements

- **Node 24.16+.** The database layer uses the built-in `node:sqlite`. On Node 22
  or older the app will not start.
- A Google Cloud API key with **Places API (New)** and **Geocoding API** enabled,
  only if you want to scrape or geocode. The app runs read-only without one.

## Environment

Copy `.env.example` to `.env` and fill in — **`.env`, not `.env.example`**. The
example file is the blank template; a key left there is not read by anything.

`npm run seed` and `npm run build:geo` load `.env` through Node's
`--env-file-if-exists`. Without that flag `tsx` reads no env file at all, and
the key silently never reaches the script.

| Variable | Purpose |
|---|---|
| `GOOGLE_MAPS_API_KEY` | Places + Geocoding. Without it the app serves cached data and refresh is disabled. |
| `CRON_SECRET` | Shared secret for `POST /api/scrape`. When set, every call must send `Authorization: Bearer <value>`. |
| `PLACES_USD_PER_1000` | Optional. Price used for the dry-run cost estimate. Defaults to 32. **Verify against current Google pricing** — this is not fetched. |
| `AUTH_SECRET` | Signs the `/manage` session cookie. **Required in production** — the app throws on the first request without it, since without a unique value session cookies are forgeable across deployments. Generate it once and **keep the same value across releases**: a new secret invalidates every cookie already issued, logging everyone out on deploy. Optional in development, where a hardcoded fallback is used instead. |
| `ALLOW_INSECURE_SESSION_COOKIE` | Set to `1` **only** when `/manage` is served over plain `http://`. The session cookie then drops its `Secure` attribute, which browsers refuse to store over HTTP — without this, login on an HTTP deploy appears to succeed and bounces straight back to the form. The cost is real: the session cookie and the password that earned it travel in the clear. Only `1` and `true` count as an opt-in. |
| `ADMIN_USER` | `/manage` login username. Defaults to `admin` when unset. |
| `ADMIN_PASSWORD` | `/manage` login password. Defaults to `123` when unset. |
| `ANTHROPIC_API_KEY` | Powers the Analis Pasar chat (`claude-haiku-4-5`). Unset, `/api/analis` refuses with a 503 and the rest of the app is unaffected. |
| `ZONASI_DB_PATH` | Optional. The SQLite file the app and the scripts open when no `--db` is given. **Leave it blank in production.** Unset, the path is `data/zonasi.db` under the working directory, exactly as before. Set it to a copy to exercise `/manage` against real data without risking it. Read once at import, so it must be in the process environment before the server starts. |

### Analis Pasar cost and limits

Every question is billed by Anthropic per token. The system prompt and the
national brief are prompt-cached (~4.6K tokens, read back at a tenth of the
price on later questions within five minutes), so a plain data question is
cheap. Questions that trigger web search cost noticeably more: searches are
billed per use and their result pages enter the context.

The endpoint is same-origin and unauthenticated, like every other route here,
with a 20-request / 5-minute per-client brake to stop a stuck tab spending real
money. It is a brake, not a security boundary.

If `cache_read_input_tokens` is ever zero on a follow-up question, something
volatile has leaked into the cached prefix, or the prefix has dropped below
Haiku 4.5's 4096-token caching minimum.

`/manage` is the admin area for editing pelanggan and prospek records behind a
login form — everything under the public map at `/` stays open with no
credentials required.

### Login sessions

The session is one signed cookie (`zonasi_session`), not a server-side table:
`base64url({ sub, exp })` plus an HMAC-SHA256 of that body under `AUTH_SECRET`.
Nothing is stored, so restarting the app or replacing `data/zonasi.db` never
logs anyone out.

The window is 8 hours of **inactivity**. Every signed-in request that goes
through `getSession` renews the cookie once it is past half the window, so an
operator who keeps working is never interrupted; one who walks away for 8 hours
logs in again. Renewal is skipped while a page renders — Next only permits
`Set-Cookie` from a Server Function or a Route Handler — and picked up by the
next action or review-queue POST.

Three things end a session early, in the order worth checking when someone is
asked to log in again unexpectedly:

1. **`AUTH_SECRET` changed.** Every existing cookie fails its signature check.
   The usual cause is regenerating the secret during a release instead of
   carrying `.env` over.
2. **The cookie was never stored.** Production sets `Secure`, which browsers
   refuse over plain HTTP (`localhost` excepted), so login appears to succeed
   and bounces straight back to the form. DevTools → Application → Cookies
   tells this apart from the other two: no `zonasi_session` at all after a
   successful login means this one. The fix that keeps the session off the wire
   is HTTPS at a reverse proxy. An internal deploy with no certificate can
   instead set `ALLOW_INSECURE_SESSION_COOKIE=1`, accepting that the cookie and
   the password are then readable by anyone who can watch the network.
3. **8 idle hours passed.** Expected behaviour, not a fault.

## First run

```bash
npm install
npm run seed          # ingest 121 pelanggan from the xlsx; makes no API calls
npm run dev
```

`npm run seed` creates `data/zonasi.db`. It is git-ignored and rebuildable at any
time — delete it and re-run to start clean.

To place customers on the map you must geocode them. This costs money:

```bash
npm run seed -- --geocode
```

## Geo build

The boundary files under `public/geo/` are **committed**, so an ordinary
checkout never needs to run this. Re-run it only to refresh the source data or
change the simplification level.

```bash
npm run build:geo
```

Requirements, beyond the usual install:

- **7-Zip**, at `C:\Program Files\7-Zip\7z.exe` or as `7z` on PATH. The script
  fails immediately, naming the tool and the download URL, if it is absent.
- **283MB of download** on the first run — four split archives from
  `Alf-Anas/batas-administrasi-indonesia` (branch `master`). Each part's size is
  checked against the GitHub API before extraction, and a short download is
  deleted rather than handed to 7-Zip.
- **~10 minutes and about 1GB** of scratch space in `.geo-build/`, which is
  git-ignored. Downloads and the simplified GeoJSON are cached there, so a
  re-run after a failure resumes rather than re-downloading.

What it writes:

| Output | Contents |
|---|---|
| `public/geo/kab/{provinceSlug}.json` | 38 files, one per province, ~90KB each |
| `public/geo/kec/{kabCode}.json` | 514 files, one per kabupaten/kota, ~40KB each |
| `public/geo/index.json` | 7,819 areas — code, name, parent, bbox. No geometry. |

Expected console output, and every number must match:

```
provinces: 38
=== Kab_Kota ===
  wrote 38 files to public\geo\kab
=== Kecamatan ===
  wrote 514 files to public\geo\kec
  skipped 8 nameless placeholder features
index.json: 7819 areas
```

The build also **rewinds** every polygon. Shapefiles wind exterior rings the
ESRI way (clockwise); d3-geo reads GeoJSON as spherical geometry, where that
means "the whole globe except this shape". One mis-wound polygon reports an
area of 4π steradians, blows the collection's bounds up to the entire earth and
collapses `fitExtent` onto its clip square — the map renders as a grey
rectangle with no coastlines. The rewind is idempotent and covers the province
file too, which shipped inside-out.

Turf's point-in-polygon is planar and ignores winding, so this never affected
`locate()`; only rendering. `lib/zonasi/geo/assets.test.ts` guards it.

If Kab_Kota writes **34** files rather than 38, a kabupaten's parent is being
taken from `KODE_PROV` instead of the `PROVINSI` name — that column assigns
code `91` to four different Papua provinces.

The 8 skipped features are nameless placeholder slivers in the source kecamatan
layer, a few hundred metres across; six of them hang off a `XX.--` parent that
exists in no layer. Dropping them leaves exactly the 514 real kabupaten as
kecamatan parents. `7,275 − 8 = 7,267`, and `38 + 514 + 7,267 = 7,819`.

## Re-locating existing data

`npm run seed` now also syncs the area vocabulary into the database and
re-derives province, kabupaten and kecamatan for **every** point by
point-in-polygon:

```
Sinkron 7.819 wilayah administratif.
Pemetaan wilayah: 1.204 lokasi, 121 pelanggan · 1.290 tepat, 31 terdekat, 4 di luar wilayah.
118 titik pindah provinsi (koreksi dari tebakan teks ke geometri).
```

**This rewrites `province_code`.** A scraped place used to inherit the province
that was *searched*, so Bekasi businesses returned by a "DKI Jakarta" query were
filed under Jakarta. The `pindah provinsi` line counts that correction — it is
not data loss, but back up `data/zonasi.db` first if the numbers matter.

Match decisions are never touched. `matches` is a separate table and the
relocation does not write to it.

If `di luar wilayah` exceeds roughly 5% of rows, stop and investigate: that
points at a geometry problem, not at bad addresses. A `none` point still renders
as a dot but is excluded from every area's counts, so it can neither inflate nor
deflate a territory.

## Scraping — always dry-run first

**`POST /api/scrape` defaults to a dry run and makes no network call.** It returns
the projected request count and cost so you can decide before spending.

```bash
curl -s -X POST http://localhost:3000/api/scrape \
  -H 'Content-Type: application/json' -d '{}'
```

A full national sweep is currently **228 queries / 684 requests ≈ USD 21.89**.
Confirm the number looks right, then run for real:

```bash
# One province first. Always start small.
curl -s -X POST http://localhost:3000/api/scrape \
  -H 'Content-Type: application/json' \
  -d '{"dryRun":false,"provinceCodes":["dki-jakarta"],"pagesPerQuery":1,"maxRequests":20}'
```

| Option | Default | Effect |
|---|---|---|
| `dryRun` | `true` | `false` is required to spend money |
| `maxRequests` | `1500` | Hard ceiling; the run stops and reports `partial` |
| `pagesPerQuery` | `3` | Pagination depth per query |
| `provinceCodes` | all 38 | Restrict the sweep |
| `staleAfterDays` | — | Only refresh provinces older than this |

Province codes are **name slugs**: `dki-jakarta`, `jawa-barat`, `papua-pegunungan`.
`GET /api/zones` lists them all.

### Scheduling

Point any scheduler at the same endpoint. Use `staleAfterDays` so a tick is cheap
after the first full sweep:

```bash
curl -X POST https://your-host/api/scrape \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H 'Content-Type: application/json' \
  -d '{"dryRun":false,"staleAfterDays":30,"maxRequests":200}'
```

Only one run executes at a time; a concurrent call gets HTTP 409.

## Reviewing matches

Scraped companies are matched to customers by normalized-name similarity, gated
on province. High scores link automatically; borderline scores wait in the
review queue in the left rail on the map (a `matches` row with
`status = 'review'`). Confirm or reject each one.

A decision is permanent: the scraper writes only the `places` table, never
`matches`, so your review survives every future re-scrape.

### Dedupe customers

The ERP import can record one shop twice under two customer codes.
`npm run dedupe:customers` finds those rows and collapses each pair into one.

**It reports by default, and `--apply` is what changes customer rows.** This
is deliberately the opposite of `npm run import:visits`, which writes by
default: for an operation that deletes rows, the safe default is to do
nothing to them. Run it bare first, read the CSV, then add `--apply`.

A report run is not entirely read-only, though. It still runs the schema
migration, which creates any missing tables in whichever database it opens,
and it still writes the CSV. `--db` does not redirect the CSV: it always
lands in `./data/` relative to the working directory.

```bash
npm run dedupe:customers                  # report only
npm run dedupe:customers -- --apply       # merge the auto class, queue the rest
npm run dedupe:customers -- --db <path>   # operate on another database
```

Every run, applied or not, writes `data/dedupe-<ISO timestamp>.csv` listing
every candidate pair with its name score, address score, distance, and both
addresses.

**What merges without asking.** A pair is merged automatically only when all
three hold: the names are the same words in any order (so `KACA JAYA` and
`JAYA KACA` count as the same name), ignoring case, punctuation, legal-form
words (`PT`, `CV`, `UD`, `PD`, `FA`, `TBK`, `PERSERO`) and the known spellings
of ALUMINIUM (`ALUMUNIUM`, `ALMUNIUM`, `ALMANIUM`, `ALUMINUM`); the kecamatan
is the same; **and** the addresses corroborate — address containment of at
least 0.5, or, when **either** row has no usable address, coordinates within
50 m. A blank address on one side therefore does not protect a pair: it is
merged on distance alone. Distance is never enough when both addresses exist
and disagree.
Customers with no kecamatan are skipped and reported as such. On the real
database (740 customers) this gave 11 automatic merges, 21 pairs for the
queue, and 85 customers skipped for lacking a kecamatan.

**Tripwire.** If the auto class would exceed 5% of the customers table, the
command refuses to run and names `--ignore-tripwire`. It guards against a
scorer bug that makes every name resemble every other. It protects customer
rows and applies only under `--apply`; the CSV has already been written by the
time it fires, which is what to read before overriding it.

**What a merge destroys.** It is a hard merge: the losing row is deleted. Its
`matches` links move to the winner, and an unopposed manual edit moves too, but
**field data is not merged**. The loser's address, phone, postal code and
coordinates leave the `customers` table and survive only as JSON in
`customer_merges.loser_row`. That column is the only way back from a wrong
merge, so back up the database before `--apply`.

`loser_row` holds **two** things, as
`{ "customer": {...}, "edit": {...} | null }`: the deleted `customers` row, and
the loser's own `customer_edits` row — the hand-typed overlay — or `null` when
it had none. The overlay is recorded because the merge may discard it: the
winner's own edit wins when both rows carry one, and a tombstoned loser edit is
never carried across.

**The loser's code is tombstoned.** Deleting the row is not enough on its own:
`npm run import:visits` and `npm run seed` both re-upsert their whole source, so
the next routine import would bring the deleted code straight back — and the
command drops every pair already recorded, so it would never be offered for
merging again. The merge therefore writes a `customer_edits` tombstone for the
loser's code inside the same transaction, exactly as deleting a customer from
`/manage` does. A re-import then skips the code outright (visits) or restores
the raw row but keeps it hidden from the app and the map (ERP).

**Undoing a merge** therefore means two things, not one: restore the row from
`loser_row` *and* clear the tombstone — delete the loser's `customer_edits` row,
or re-apply the overlay recorded under `edit` with `deleted` back to 0. Restoring
the row alone leaves it invisible.

The winner is chosen in this order: more filled fields, then a row that
already carries a place match, then an `exact` geocode, then the
lexicographically lowest code. The last rule exists so two runs cannot
disagree.

**The queue.** Everything else waits on `/manage/customers`. Each pair is
shown with both addresses in full and the row to be deleted marked in red.
**Gabungkan** asks for confirmation, then merges. **Bukan duplikat** records a
rejection.

A rejection is permanent as far as the command is concerned: it drops every
pair already recorded, whatever its status, so a rejected pair is never
re-offered and a later spelling improvement cannot promote it into the auto
class.

**Trying it on a copy.** The database runs in WAL mode. Copy `zonasi.db`,
`zonasi.db-wal` and `zonasi.db-shm` together; the main file alone is only as
current as the last checkpoint.

### Match prospects

Most scraped Google places have no customer behind them, and a few of those are
in fact existing customers listed under a different name.
`npm run match:prospects` finds those and offers each to a person as a review
candidate, using location and address as the evidence.

**It reports by default, and `--apply` is what writes match rows.** Run it
bare first and read the CSV. A report run is not entirely read-only: it still
runs the schema migration and writes `data/match-prospects-<ISO timestamp>.csv`
(always under `./data/` relative to the working directory, whatever `--db`
says). What it never writes without `--apply` is a match row.

```bash
npm run match:prospects                  # report only
npm run match:prospects -- --apply       # queue the candidates as review rows
npm run match:prospects -- --db <path>   # operate on another database
```

**Nothing is auto-linked.** Every row `--apply` writes has
`status = 'review'`; the decision is always a person's. Two reasons, both
measured. The thresholds were calibrated against the 7 human-confirmed matches
in this database, which is too thin a basis for a link nobody looks at. And
distance and name can disagree: for `Yuli Kaca & Aluminium` the nearest
customer, at 142 m, scores 0.00 on name, while `TOKO KACA YULI` at 896 m
scores 0.80. Neither signal alone picks the right one.

**A low name score is expected, not a bug.** In the command's terminal output
and in the CSV you will see lines such as
`PT.MEGA PACKINDO JAYA -> SEJAHTERA TRANSINDO ABADI` with `nama 0.00`
and an address score between 0.50 and 1.00. That is the design. The 7
confirmed matches have a median name score of 0.20, and four of the seven
score exactly 0.00: one name is Google's shopfront label, the other an ERP or
legal entity, and they routinely share no word at all while describing one
building. So the gate is location and address; the name only ranks and
contests. When reviewing, judge the address and the distance, not the name. The map's
review card shows the customer's name, code, city and distance, but neither the
prospect's name nor any score, so the CSV (which carries both addresses) is
where this evidence is read.

**`--apply` changes the map before anyone decides.** `isCustomerState` counts
`customer-review` as a customer state, so the moment `--apply` writes the rows,
those shops stop being counted as prospects: the prospect counts, the
whitespace shading, the `/manage` prospect filter and the AI scorer all treat
them as customers, before any person has ruled. This is a consequence of
`--apply`, not a defect. "Nothing is auto-linked" means no link is final, not
that nothing changes.

**The CSV is the only record of the scores.** `confirmMatch` overwrites `score`
with 1, so after a confirmation the name and address scores that justified the
row survive only in `data/match-prospects-<timestamp>.csv`. Keep those files.

**Resolving the queue.** Candidates are `matches` rows with
`status = 'review'`, and wait in the review queue in the left rail on the map.
Both verdicts go through `/api/match`, which accepts `confirmed` and
`rejected`; only a rejection requires a reason. Confirming runs
`confirmMatch`, which also copies the place's precise Google coordinates onto
the customer **unless** the customer's geocode is already `exact`. Customers that are `approximate` or
`city_centroid` therefore improve one decision at a time, with no API call.

### Placing customers without spending anything

`geocode:missing --apply --from-city` fills a row's location from data already
in the database, in order of how much the evidence is worth:

| Source | Written as | Why it is allowed |
|---|---|---|
| A point on another row with the same canonical name, in the same kabupaten | `approximate` | Already geocoded once; copying it costs nothing. Refused when the twin is itself a `city_centroid`, or when two equally good twins sit more than `SAME_SITE_METRES` apart. |
| The centre of the kabupaten the `Kota` value names | `city_centroid` | Honest imprecision, and the only kind the kabupaten gate needs. Written **only** when the centre falls inside that kabupaten — an island regency centres on open sea, and `relocateAll` would re-derive it into the wrong regency. |
| Nothing fits, but the kabupaten is known | no point at all | `kab_code` alone reaches the kabupaten gate. The row draws no pin and is listed as an unplaced customer. |

The `Kota` value is resolved by `lib/zonasi/ingest/kota.ts`: the regency name
itself, then the `KOTA` tier, then the segment after a comma or dash, then a
single word, then `KOTA_ALIASES` for towns the ERP writes instead of their
regency (`Curup` → Rejang Lebong, `Luwuk` → Banggai). A regency outside the
province the ingest already established is always rejected, which is why
`JURUMUDI - TANGERANG` on a DKI Jakarta row resolves to nothing rather than to
Kab. Tangerang in Banten. A value that names only a province — `JAKARTA`,
`LAMPUNG` — resolves to nothing by design.

Measured on the 2026-11 export (610 rows with no point): 38 points copied from
twins, 436 kabupaten centres, 25 kabupaten with no point, 111 province-only.
499 of 610 reached the kabupaten gate for $0.00.

**Take care with `tanpa-titik` rows.** These are the kabupaten-gate
candidates, and they are the weakest evidence in the queue: there is no
distance in the report, and the 0.5 address floor is the only thing supporting them.
Their customer's coordinate is a kabupaten centre, not a shop, and because a
`city_centroid` geocode is not `exact`, confirming one **replaces that
customer's coordinates** with the place's. A wrong confirmation therefore
relocates the customer on the map. The map's card still shows a distance for
these rows, because `lib/zonasi/query/zones.ts` computes one anyway; it is the
distance to the kabupaten centre. It looks precise and says nothing about the
shop, so do not trust it.

**Ambiguous groups appear only in the CSV.** When one place has several
plausible customers, when one customer fits several places, or when the
customer already holds a match row from an earlier run or from the visit
importer, the command queues none of them. `matches.place_id` is a primary
key, so a place can hold exactly one match row, and the queue cannot say "one
of these three". The CSV lists every candidate of such a group, class
`ambigu`, with its rivals; decide there, then link by hand.

That third case is the common one, and the `saingan` column is what makes it
readable: it names the place that already speaks for that customer. Usually
the existing link is the right one and the candidate is noise. Sometimes it
is the reverse, which is why these rows are reported rather than dropped — on
the run that introduced the check, `TOKO QN` (MT250199) was linked to
`Rukun59 Jaya` at a score of 0.17 while the candidate `Toko QN Kaca` sat 18 m
away with a name score of 0.94.

**Customers that cannot be placed.** A customer with neither a real kecamatan
nor a kabupaten is skipped and counted in every run (`dilewati`). On the real
database 5 of 729 customers were in that state, all null on both.

**Guessed kecamatan.** Customers placed by `geocode:missing --from-city` carry
a kecamatan that is a placement artifact, marked
`geocode_status = 'city_centroid'`. They
are reached by a kabupaten gate instead, and their distance is reported as
unknown (`tanpa-titik`, blank in the CSV) rather than as a misleading figure.

**Tripwire.** If the queue would exceed 5% of the unmatched places, `--apply`
refuses to write and names `--ignore-tripwire`. It guards against a scoring
change that suddenly matches everything. The CSV has already been written by
then; read it before overriding.

**The kabupaten gate also needs name evidence.** `PROSPECT_KAB_NAME_FLOOR`
(0.3) applies to that gate only. It exists because the gate has no distance by
construction, so without it the 0.5 address floor is the whole claim, and on
ERP address lines that floor is reached by tokens like "JALAN", "KH" and a city
name. The first run after 520 customers were placed at regency centres queued
21 candidates of which 15 scored exactly 0.00 on name; one matched a Palopo
glass distributor to a furniture shop and turned that kecamatan from prospect
to customer on the map. The floor is deliberately not applied to the kecamatan
gate, where proximity under 250 m corroborates and the confirmed pairs score a
median of 0.20 on name.

**Measured on this database, not guarantees:** of 2103 unmatched prospects, 21
were queued and 27 groups were ambiguous. Before the name floor the same data
produced 21 queued and 509 ambiguous, and the queue was mostly coincidence.

**Trying it on a copy.** The database runs in WAL mode. Copy `zonasi.db`,
`zonasi.db-wal` and `zonasi.db-shm` together; the main file alone is only as
current as the last checkpoint.

## When the key is rejected

Enabling billing is not enough — each API must be switched on individually for
the project. Symptoms and fixes:

| Symptom | Cause |
|---|---|
| `Geocode aborted on the first request: Geocoding API REQUEST_DENIED` | Geocoding API not enabled on the project |
| `Places API failed with 403: PERMISSION_DENIED — Places API (New) has not been used…` | Places API **(New)** not enabled. The legacy "Places API" is a different product and does not satisfy this. |
| Either API returning `OVER_QUERY_LIMIT` | Billing not enabled, or the quota is exhausted |
| Works locally, denied from a server | The key carries an HTTP-referrer restriction. Server-side calls need an IP restriction or none. |

Both are enabled at
<https://console.cloud.google.com/apis/library> — search for "Geocoding API"
and "Places API (New)". Allow a few minutes to propagate.

The geocoder aborts on the **first** request when the fault is a project
setting rather than an address, so a misconfigured key costs one request
instead of one per customer.

The two APIs are enabled independently, so a project can have Places working
while Geocoding is still off. When that happens the customers can be placed
through Places Text Search instead:

```bash
npm run seed -- --geocode --via-places
```

It resolves the same addresses but costs roughly **six times as much per
lookup** (~$3.90 for 121 customers rather than ~$0.60) and reports no
precision grade, so every hit is recorded as `approximate` and renders as a
hollow ring. It is opt-in for that reason — never a silent fallback.

## Scoring prospects

`npm run score` asks Claude to judge every unjudged prospect: what kind of
business it is, how confident that is, and how worth a visit it is. Results
land in `place_scores` and show in the prospect's detail card.

- Needs `ANTHROPIC_API_KEY` in `.env`. Without it the script exits and the
  cards read "Belum dinilai AI."
- Roughly $4-5 for a full pass over the ~2,300 prospects, at Opus 5.5 rates.
- Incremental: a prospect already judged with the current rubric costs nothing
  on a re-run. `--force` overrides that, and pays full price again for
  prospects that are already judged.
- `--province=<code>` narrows the pass; `--limit <n>` stops it short. A bad
  `--limit` or an unrecognised argument is refused before anything is spent.
- Before spending, it prints how many prospects it will judge and the rough
  cost. A pass nothing narrows (no `--limit`, no `--province`) and any
  `--force` run is refused unless `--yes` is added. Note `npm run score --limit 5`
  without the `--` is swallowed by npm and becomes a bare run, hence the refusal.

Two other things score prospects, both incremental in the same way: the tail of
a Pindai sweep judges the places that sweep found, and the green Refresh button
tops up one batch of 25 per click.

A Pindai sweep now holds its run lock for the scoring time as well as the sweep
time, so the window in which a second sweep gets a 409 is longer than it used
to be. That is expected, not a stuck lock.

Changing the rubric in `lib/zonasi/score/prompt.ts` means bumping
`PROMPT_VERSION` in `lib/zonasi/score/contract.ts` — otherwise every stored row
keeps its old numbers forever.

## Known limitations

- **`kind` is a heuristic.** Distributor versus retail is inferred from the
  search term and name keywords. The UI labels it `Perkiraan:` and shows the raw
  Google categories so you can judge. Do not treat it as fact.
- **Geocoding is imprecise for vague addresses.** A customer that could not be
  resolved to a street falls back to the city centroid and renders as a hollow
  ring. Customers that could not be placed at all are counted in the left rail
  and excluded from the map, never silently dropped.
- **Province boundaries** come from a community GeoJSON
  (`ardian28/GeoJson-Indonesia-38-Provinsi`, MIT). It has all 38 post-2022
  provinces, but its `KODE_PROV` field is unreliable — it reuses code `91` for
  four Papua provinces — so the app keys on the province name slug instead.
  It is used for **rendering the national view only**. Assignment works
  bottom-up from the kabupaten layer, because the two sources' coastlines
  disagree by a few hundred metres and testing them independently produced
  points that were inside a province but inside none of its regencies.
- **Kelurahan/desa is out of scope.** Kecamatan is the deepest level; the next
  one down is roughly 83,000 units.
- **Offshore points snap to the nearest area within 2km.** Distance is measured
  to the polygon boundary, never the bounding box — an archipelagic province's
  bbox is mostly open sea. Beyond 2km a point is `none`.
- **Cost estimates use a hardcoded default price.** Google's pricing changes;
  set `PLACES_USD_PER_1000` to the current rate.

## Rebuilding from scratch

```bash
rm -rf data/
npm run seed
```

Scraped places and match decisions live only in `data/zonasi.db`. Deleting it
discards them — re-scraping is a paid operation, so back the file up before
deleting if the data matters.

## Reference

- Design spec: `docs/superpowers/specs/2026-08-26-peta-zonasi-design.md`
- Drill-down spec: `docs/superpowers/specs/2026-08-27-drill-down-design.md`
- Implementation plans: `docs/superpowers/plans/2026-08-26-peta-zonasi.md`,
  `docs/superpowers/plans/2026-08-27-drill-down.md`
- Brand guidelines: `docs/brand-guidelines.md`
- Component specs: `docs/design-specs.md`
# Marketing visits (SELECT-only MySQL)

Set `MYSQL_HOST`, `MYSQL_PORT` (default 3306), `MYSQL_USER`, and
`MYSQL_PASSWORD` in `.env`. Use an account with SELECT permissions only.
The reader runs one SELECT joining the visit table to the regency table;
it never sends SET, INSERT, UPDATE, DELETE, or schema changes to MySQL.

Run `npm run import:visits -- --dry-run` to validate records and produce a
timestamped issue CSV in `data/`. The local database is opened read-only
for this preview. Run `npm run import:visits` to import into `data/zonasi.db`,
or add `--db <path>` to choose another local database. Back up the local
database before importing. Writes are atomic and repeatable by MT code.

Valid GPS becomes an exact marketing visit marker. Invalid/conflicting GPS
is stored without coordinates and listed in the map sidebar; suspected ERP
duplicates are held in the CSV. Competing scraped-place links choose the
nearest visit, with MT code breaking exact distance ties. Human decisions
and existing ERP links are preserved. The map's source filters distinguish
ERP, Marketing Visits, and Scraping; linked details also show scrape overlap.
Visits retain the existing customer classification. No automatic sync or
paid geocoding is performed; rerun the command to refresh the source data.

