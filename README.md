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
- **Locate** assigns every point to a province, kabupaten/kota and kecamatan by
  point-in-polygon at seed and scrape time. Geometry decides, not the search
  query — a Bekasi business found by a "DKI Jakarta" search belongs to Jawa
  Barat.
- **The screen** offers a *Zona* SVG choropleth and a *Peta* Leaflet street map
  that share filters and selection.

## Drill-down

Click a province to see its 27-odd kabupaten/kota, click one of those to see its
kecamatan. The level lives entirely in the URL, so any view is linkable and the
back button climbs one level at a time:

```
/                                      38 provinces
/?level=kabupaten&area=jawa-barat      27 regencies
/?level=kecamatan&area=32.16           23 districts of Kab. Bekasi
```

Geometry is fetched per parent (~40–105KB) and cached for the tab's lifetime.
The area index — 7,819 codes, names, parents and bounding boxes, no geometry —
loads once and powers the breadcrumb without touching a polygon file.

## Opportunity shading

Areas shade by **unserved prospects**, not customer count.

This is deliberate and it inverts the obvious choice. The map exists to answer
*which area should we approach next*; a customer-count choropleth makes the
territories MGF has already saturated the most visually prominent, which is
exactly backwards for prospecting.

Bins are fixed per level, because a province with 200 prospects and a kecamatan
with 5 are both dense in context, and fixed rather than quantile-derived, so a
shade means the same thing before and after a re-scrape:

| Bin | Province | Kabupaten | Kecamatan |
|---|---|---|---|
| 0 | 0 | 0 | 0 |
| 1 | 1–9 | 1–4 | 1–2 |
| 2 | 10–29 | 5–11 | 3–5 |
| 3 | 30–59 | 12–24 | 6–9 |
| 4 | 60–99 | 25–39 | 10–14 |
| 5 | 100+ | 40+ | 15+ |

An area with prospects and **zero customers** — proven demand, no presence — is
the highest-value case on the map, and gets a violet outline over the neutral
fill. The **Belum digarap** control in the left rail counts and filters them.
No new colour is introduced: violet already means prospect, and outline is a
different visual channel from fill, so the signal survives colour-vision
deficiency on its own.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm test` | Vitest suite |
| `npm run seed` | Rebuild `data/zonasi.db` from the xlsx |
| `npm run seed -- --geocode` | Also geocode customers (costs money) |
| `npm run build:geo` | Rebuild the boundary slices. Needs 7-Zip and a 283MB download; outputs are committed, so this is rarely needed. |

## Requirements

Node 24.16+ — the storage layer uses the built-in `node:sqlite`, so there is no
native compile step.

## Documentation

| Document | Contents |
|---|---|
| [Runbook](docs/zonasi-runbook.md) | Environment, scraping, scheduling, limitations |
| [Design spec](docs/superpowers/specs/2026-08-26-peta-zonasi-design.md) | Architecture and decisions |
| [Drill-down spec](docs/superpowers/specs/2026-08-27-drill-down-design.md) | Three-level navigation and opportunity shading |
| [Implementation plan](docs/superpowers/plans/2026-08-26-peta-zonasi.md) | Task-by-task build |
| [Drill-down plan](docs/superpowers/plans/2026-08-27-drill-down.md) | Task-by-task drill-down build |
| [Brand guidelines](docs/brand-guidelines.md) | Zona Emerald palette and voice |
| [Component specs](docs/design-specs.md) | Layout and component behaviour |
