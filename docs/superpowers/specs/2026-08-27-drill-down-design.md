# Peta Zonasi — Administrative Drill-Down

**Date:** 2026-08-27
**Status:** Approved design, ready for implementation planning
**Extends:** `docs/superpowers/specs/2026-08-26-peta-zonasi-design.md`

## 1. Purpose

Let the sales team drill from the national view into a province, a
kabupaten/kota, and a kecamatan, and see at each level which areas hold glass
businesses that are **not yet MGF customers**.

The business question: *which specific area should a salesperson visit next?*
The province view answers this too coarsely — "Jawa Barat" is 27 regencies and
47 million people.

## 2. Scope

**In scope**

- Three-level drill-down: province (38) → kabupaten/kota (514) → kecamatan (7,275).
- An offline geo build pipeline producing per-parent GeoJSON slices.
- Geometric (point-in-polygon) assignment of every marker to all three levels,
  replacing today's text-based province assignment.
- Area shading by **unserved prospect count**, with a distinct treatment for
  areas that have prospects but zero customers.
- Geocoding the 121 existing customers so they appear below city level.

**Out of scope (YAGNI)**

Kelurahan/desa level (~83,000 units); boundary editing; drawing boundaries on
the Leaflet view; per-salesperson territory assignment; routing or trip planning.

## 3. Source data

`Alf-Anas/batas-administrasi-indonesia`, split 7-Zip shapefile archives.
Verified 2026-08-27:

| Layer | Archive | Extracted | Records | Fields |
|---|---|---|---|---|
| Kab_Kota | 3 parts, 116MB | 340MB `.shp` | **514** | `KODE_KK`, `KAB_KOTA`, `KODE_PROV`, `PROVINSI` |
| Kecamatan | 4 parts, 167MB | 574MB `.shp` | **7,275** | `KODE_KEC`, `KECAMATAN`, `KODE_KK`, `KODE_PROV`, `PROVINSI` |

Both are WGS84 (`+proj=longlat +datum=WGS84`) with correct Indonesian bounds
(94.97–141.02 E, −11.01–6.08 N).

**Codes are hierarchical and unique.** `14.71.08` (Binawidya) nests under
`14.71` (Kota Pekanbaru) under `14` (Riau). All 514 kabupaten codes are
distinct — unlike the province file already in the repo, whose `KODE_PROV`
reuses `91` across four Papua provinces.

**The province names join perfectly.** Slugifying `PROVINSI` from this source
against the 38 slugs already in `provinces.ts` yields zero mismatches in either
direction. No alias table is needed between layers.

### Sources evaluated and rejected

| Source | Why rejected |
|---|---|
| `ardian28/.../Kabupaten` | Mislabeled: 518 desa/kelurahan sampled at random, not 514 kabupaten |
| `marifauzan/geojson-kabupaten-kota-indonesia` | Byte-identical to the above |
| `rifani/geojson-political-indonesia` adm2 | GADM 2.x: only 394 of 514 units, 33 provinces, obsolete names ("Irian Jaya Barat", renamed 2007) |

### Simplification

Measured with mapshaper 0.7.55 on the 514-feature kabupaten layer:

| `-simplify` | Output |
|---|---|
| 1% | 3.48MB |
| 3% | 9.74MB |
| 8% | 24.5MB |

1% is the working level. A single-province slice (Jawa Barat, 27 regencies)
is **107KB** — which is what makes on-demand loading viable.

`keep-shapes` is mandatory. Without it, aggressive simplification silently
drops small polygons, and Indonesia is mostly small islands.

## 4. Geo build pipeline

`scripts/build-geo.ts`, run as `npm run build:geo`. Deliberately **not** part
of `next build`: outputs are committed, so an ordinary checkout needs no 283MB
download or 7-Zip installation.

```
Alf-Anas SHP archives (283MB)
   ↓ 7-Zip extract
Kab_Kota.shp (340MB) / Kecamatan.shp (574MB)
   ↓ mapshaper -simplify 1% keep-shapes -filter-fields
   ↓ slice by parent code
public/geo/kab/{provinceSlug}.json      38 files, ~90KB average
public/geo/kec/{kabCode}.json          514 files, ~40KB average
public/geo/index.json                  all 7,827 areas: code, name, parent, bbox
```

`index.json` carries no geometry. It loads once and powers breadcrumbs, search,
and zoom-to-bounds without fetching any polygon file.

The script requires 7-Zip at `C:\Program Files\7-Zip\7z.exe` (or `7z` on PATH)
and fails immediately, naming the tool and the download URLs, if absent.

## 5. Geographic model

```sql
areas(
  code        TEXT PRIMARY KEY,   -- 'jawa-barat' | '32.16' | '32.16.05'
  level       TEXT NOT NULL,      -- province | kabupaten | kecamatan
  name        TEXT NOT NULL,
  parent_code TEXT,               -- NULL for province
  bbox_w REAL, bbox_s REAL, bbox_e REAL, bbox_n REAL
)
```

`places` and `customers` each gain:

```sql
kab_code TEXT
kec_code TEXT
located  TEXT NOT NULL DEFAULT 'none'   -- exact | nearest | none
```

`province_code` is retained but now **derived geometrically**.

### Geometric assignment

`lib/zonasi/geo/locate.ts` maps a coordinate to all three levels by
point-in-polygon: bounding-box prefilter, then ray casting. It runs at seed and
scrape time only, never per request, and the result is stored.

**This corrects a real defect.** Today a scraped place's province is whichever
province was *searched*, not where the business sits. Google returns Bekasi
(Jawa Barat) businesses for a "DKI Jakarta" query, and those are currently
filed under Jakarta.

Two consequences, stated explicitly:

1. **Matching gets stricter and more correct.** The province gate compares
   geometric provinces on both sides. A customer geocoded to Bekasi and a place
   located in Bekasi now agree, where previously the place might have carried
   `dki-jakarta` and the match been silently refused. Existing `confirmed` and
   `rejected` decisions are never re-scored.
2. **Points in the sea match nothing.** Coastal geocodes land offshore often
   enough to matter. `locate` falls back to the nearest area within 2km and
   records `located='nearest'`; beyond that `'none'`. A `'none'` marker still
   renders as a dot but is excluded from area aggregates, so it cannot inflate
   or deflate a territory's counts.

## 6. Drill-down

State lives entirely in the URL:

```
?level=province                         national, 38 provinces
?level=kabupaten&area=jawa-barat        27 regencies
?level=kecamatan&area=32.16             districts of Kab. Bekasi
```

- Clicking an area loads its children, animates the viewBox to the child bbox
  over 420ms, and pushes the level to the URL.
- The breadcrumb is the primary way back; Escape climbs one level. Both read
  `index.json`, so ascending fetches nothing.
- Markers render at every level: clustered nationally, individual below
  kabupaten.
- The Leaflet (`Peta`) view stays point-only. Tiles already supply street
  context; drawing boundaries there would fight the basemap.

Child geometry is fetched on demand and cached in a session `Map`. The outgoing
level remains on screen behind a busy state rather than flashing empty.

## 7. Shading

Areas shade by **unserved prospect count** — businesses found that are not
customers. This inverts the province view's original encoding, deliberately:
customer count highlights where MGF is already strong, which is the opposite of
an approach-target map.

Bins are fixed per level, because a province with 200 prospects and a kecamatan
with 5 are both dense in context:

| Bin | Province | Kabupaten | Kecamatan |
|---|---|---|---|
| 0 | 0 | 0 | 0 |
| 1 | 1–9 | 1–4 | 1–2 |
| 2 | 10–29 | 5–11 | 3–5 |
| 3 | 30–59 | 12–24 | 6–9 |
| 4 | 60–99 | 25–39 | 10–14 |
| 5 | 100+ | 40+ | 15+ |

Edges are fixed, not quantile-based, so a shade means the same thing before and
after a re-scrape.

### The whitespace signal

An area with prospects but **zero customers** — proven demand, no presence — is
the highest-value case on the map. Those areas get a **2px violet outline** over
the neutral fill.

This introduces no new colour. Violet already means prospect, so a
violet-ringed area reads as purely prospect territory. Outline versus fill is a
different visual channel from hue, so the distinction survives colour-vision
deficiency without needing its own contrast budget.

The neutral ramp stays neutral, emerald keeps meaning exactly one thing — MGF
presence — and every contrast guarantee verified in `docs/brand-guidelines.md`
carries over unchanged.

The filter rail gains a **Belum digarap** count and a filter showing only such
areas.

## 8. Error handling

| Failure | Behavior |
|---|---|
| Geometry file missing or 404 | Stay at current level; toast `gagal memuat wilayah`; breadcrumb unchanged |
| Coordinate in the sea | Nearest area within 2km (`located='nearest'`); beyond that `'none'`, rendered as a dot but excluded from aggregates |
| Area has no children | Drill-down disabled, default cursor, tooltip explains |
| `build:geo` without 7-Zip | Fails immediately naming the tool and the download URLs |
| Customer not geocoded | Counted under "belum punya koordinat", excluded from aggregates, never counted as a zero |
| Corrupt or partial download | Archive part size is verified against the GitHub API before extraction |

## 9. Testing

Test-driven, with coverage concentrated on the pure logic.

- **`locate.ts`** — the highest-risk logic. Real coordinates with known
  answers: Monas → `dki-jakarta` / `31.71`; a Java Sea point → `none`; a
  coastal Surabaya point → `nearest`. Plus a polygon-with-hole case and a
  point exactly on an edge.
- **`areas.ts`** — all 7,827 codes resolve; every parent chain terminates at a
  province; no orphans; `bbox` is well-formed (`w < e`, `s < n`).
- **`bins.ts`** — pure table test per level, including boundary values.
- **Aggregation** — a fixture where a kecamatan has 0 customers and 3 prospects
  asserts it is flagged as whitespace; another with 0 prospects asserts it is
  not.
- **Payload** — a `located='none'` marker appears in `markers` but in no area's
  counts.

`build-geo.ts` is not unit-tested; it is a one-time offline tool. Its **output**
is validated instead: feature counts (514, 7,275), no empty geometries, every
`parent_code` resolvable, every province slug present.

## 10. Migration

- `areas` and the new columns are added by extending `schema.sql`; existing
  tables are untouched.
- `npm run seed` re-locates all customers and places. Because assignment is
  geometric, some places will change province — this is a correction, not data
  loss, and the seed reports how many moved.
- `matches` is never rewritten. Decided rows keep their status regardless of
  any province change.
