# Peta Zonasi — Runbook

Operating guide for the glass distributor and processor map.

## Requirements

- **Node 24.16+.** The database layer uses the built-in `node:sqlite`. On Node 22
  or older the app will not start.
- A Google Cloud API key with **Places API (New)** and **Geocoding API** enabled,
  only if you want to scrape or geocode. The app runs read-only without one.

## Environment

Copy `.env.example` to `.env` and fill in:

| Variable | Purpose |
|---|---|
| `GOOGLE_MAPS_API_KEY` | Places + Geocoding. Without it the app serves cached data and refresh is disabled. |
| `CRON_SECRET` | Shared secret for `POST /api/scrape`. When set, every call must send `Authorization: Bearer <value>`. |
| `PLACES_USD_PER_1000` | Optional. Price used for the dry-run cost estimate. Defaults to 32. **Verify against current Google pricing** — this is not fetched. |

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
on province. High scores link automatically; borderline scores land in the
**Perlu ditinjau** queue in the left rail. Confirm or reject each one.

A decision is permanent: the scraper writes only the `places` table, never
`matches`, so your review survives every future re-scrape.

## Known limitations

- **`kind` is a heuristic.** Distributor versus processor is inferred from the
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
- Implementation plan: `docs/superpowers/plans/2026-08-26-peta-zonasi.md`
- Brand guidelines: `docs/brand-guidelines.md`
- Component specs: `docs/design-specs.md`
