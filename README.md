# Peta Zonasi

Peta sebaran distributor dan prosesor kaca di Indonesia, dengan pelanggan Mulia
Glass Float (MGF) yang sudah terpetakan.

One interactive screen that plots every glass distributor and processor we can
find nationwide, visually separating existing MGF customers from prospects — so
you can see which zones are already covered and where the whitespace is.

## Quick start

```bash
npm install
npm run seed     # ingest 121 pelanggan from the xlsx; no API calls, no cost
npm run dev
```

Open <http://localhost:3000>.

To populate the map you need a Google API key and a scrape. **Scraping costs
money and always dry-runs first** — see the runbook.

## How it works

```
Excel ──▶ ingest ──┐
                   ├──▶ SQLite (data/zonasi.db) ──▶ /api/zones ──▶ Map screen
Places API ─▶ scrape ─▶ normalize ─▶ match ──┘
```

- **Ingest** reads `lib/data_ref/Data Customer Lokal MGF.xlsx` (588 rows → 121
  unique customers across 20 provinces).
- **Scrape** sweeps 38 provinces × 6 Indonesian search terms against the Google
  Places API, with a dry-run default, a hard request cap, and incremental
  refresh.
- **Match** links scraped companies to customers by name similarity, gated on
  province, with a human review queue for borderline scores. Review decisions
  survive re-scrapes.
- **The screen** offers a *Zona* SVG choropleth and a *Peta* Leaflet street map
  that share filters and selection.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | Vitest suite |
| `npm run seed` | Rebuild `data/zonasi.db` from the xlsx |
| `npm run seed -- --geocode` | Also geocode customers (costs money) |

## Requirements

Node 24.16+ — the storage layer uses the built-in `node:sqlite`, so there is no
native compile step.

## Documentation

| Document | Contents |
|---|---|
| [Runbook](docs/zonasi-runbook.md) | Environment, scraping, scheduling, limitations |
| [Design spec](docs/superpowers/specs/2026-08-26-peta-zonasi-design.md) | Architecture and decisions |
| [Implementation plan](docs/superpowers/plans/2026-08-26-peta-zonasi.md) | Task-by-task build |
| [Brand guidelines](docs/brand-guidelines.md) | Zona Emerald palette and voice |
| [Component specs](docs/design-specs.md) | Layout and component behaviour |
