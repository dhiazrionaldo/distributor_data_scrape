# Peta Zonasi — Brand Guidelines

Internal sales-intelligence mapping for **Mulia Glass Float (MGF)**.

## Quick Reference

| Token | Value |
|-------|-------|
| Primary Color | #007A55 |
| Secondary Color | #7719C1 |
| Accent Color | #28EDAF |
| Heading Font | IBM Plex Sans |
| Body Font | IBM Plex Sans |
| Mono Font | Geist Mono |
| Radius | 0.625rem |

## Brand Concept

**Theme name: Zona Emerald.**

Peta Zonasi is not a marketing surface. It is a decision instrument used by
sales people to answer one question: *where have we not sold flat glass yet?* The
visual language is therefore built on a single governing rule.

> **Emerald means MGF presence. Nothing else is ever emerald.**

Every design decision follows from that rule. The map's ground is neutral gray
so that the brand green carries information rather than decoration. When a
region looks green, that is not styling — that is revenue.

**Mood:** precise, factual, industrial, quiet. Reads like an instrument panel,
not a dashboard template.

## Color Palette

The map surfaces are the load-bearing part of this palette. They were derived
numerically, not chosen by eye, against two hard constraints:

1. **WCAG non-text contrast ≥ 3:1** for every marker against every possible
   background it can land on.
2. **Worst-case colour-vision-deficiency separation ≥ 0.12 ΔE (OKLab)** across
   protanopia, deuteranopia and tritanopia.

### Primary Colors

| Name | Hex | OKLCH | Usage |
|------|-----|-------|-------|
| Mulia Emerald | #007A55 | oklch(0.508 0.118 165.6) | Buttons, links, focus rings, brand chrome |
| Emerald Dark | #006045 | oklch(0.432 0.095 166.9) | Dark-theme primary, pressed states |
| Emerald Light | #5EE9B5 | oklch(0.845 0.143 165.0) | Tints, selected province wash |

### Secondary Colors

| Name | Hex | OKLCH | Usage |
|------|-----|-------|-------|
| Prospek Violet | #7719C1 | oklch(0.47 0.23 303) | Prospect markers, light theme |
| Violet Light | #A258F0 | oklch(0.62 0.22 303) | Prospect markers, dark theme |
| Violet Dark | #4E0C82 | oklch(0.35 0.19 303) | Prospect pressed / borders |

### Accent Colors

| Name | Hex | OKLCH | Usage |
|------|-----|-------|-------|
| Signal Mint | #28EDAF | oklch(0.84 0.17 165) | Customer markers, dark theme |
| Signal Deep | #008252 | oklch(0.52 0.15 165) | Customer markers, light theme |

### Why violet and not amber

The intuitive contrast partner for green is amber or orange. It is the wrong
choice here and the numbers say so plainly. Measuring worst-case separation
between an emerald marker and each candidate hue, simulated across all three
dichromacies:

| Prospect hue | Worst-case ΔE | Verdict |
|---|---|---|
| **Violet (303°)** | **0.125** | best |
| Amber (70°) | 0.086 | fails |
| Orange (48°) | 0.086 | fails |
| Red (25°) | 0.049 | fails |
| Magenta (350°) | 0.046 | fails |
| Blue (265°) | 0.046 | fails |
| Cyan (220°) | 0.033 | worst |

Green against amber is the classic red-green confusion pair: to a deuteranope
they resolve to two similar browns. Roughly 8% of men have some form of CVD, so
on a national sales map this is not a hypothetical.

Hue alone was still not enough. Adding a **lightness gap** on top of the hue gap
(customer light, prospect dark in the light theme) raised worst-case separation
from 0.125 to **0.28–0.32**. Customer and prospect therefore differ on two
independent channels, and the distinction survives greyscale printing.

### Zone Ramp — the map ground

The choropleth ramp is **neutral, not emerald**. An emerald ramp was tested and
rejected: emerald customer markers fell to 1.38:1 contrast against the darkest
ramp steps, meaning markers disappeared precisely in the highest-density zones —
the exact places the map exists to show. Neutral ground, saturated figure.

Light theme — `oklch(L 0.004 285)`:

| Step | L | Hex | Meaning |
|------|---|-----|---------|
| zone-0 | 0.970 | #F5F5F8 | no customers |
| zone-1 | 0.946 | #EDEDF0 | 1–2 |
| zone-2 | 0.922 | #E5E5E8 | 3–7 |
| zone-3 | 0.898 | #DDDDE0 | 8–19 |
| zone-4 | 0.874 | #D5D5D8 | 20–49 |
| zone-5 | 0.850 | #CDCDD0 | 50+ |

Dark theme — `oklch(L 0.004 285)`:

| Step | L | Hex |
|------|---|-----|
| zone-0 | 0.180 | #111113 |
| zone-1 | 0.208 | #18181A |
| zone-2 | 0.236 | #1E1E20 |
| zone-3 | 0.264 | #252527 |
| zone-4 | 0.292 | #2B2C2E |
| zone-5 | 0.320 | #323335 |

Bin edges are fixed rather than quantile-based, so a province's shade means the
same thing before and after a re-scrape.

### Verified results

| Theme | Min marker contrast vs any ramp step | Worst-case CVD ΔE |
|-------|--------------------------------------|-------------------|
| Light | 3.07 (target ≥ 3.0) | 0.171 (target ≥ 0.12) |
| Dark | 3.15 (target ≥ 3.0) | 0.307 (target ≥ 0.12) |

### Marker encoding

Colour is never the only channel.

| State | Encoding |
|-------|----------|
| Existing customer | Solid emerald disc, 2px background-coloured halo |
| Prospect | Solid violet disc, smaller radius, 2px halo |
| Match awaiting review | Dashed halo instead of solid — no third hue |
| Approximate geocode | Hollow ring instead of solid fill |
| Selected | Emerald focus ring, 2px offset |

A third marker hue for "awaiting review" was tested and rejected: it scored 0.100
worst-case ΔE against the customer emerald. Stroke style carries that state
instead, which costs no colour budget.

### Semantic Colors

| Name | Hex | Usage |
|------|-----|-------|
| Success | #007A55 | Confirmed match, successful scrape |
| Warning | #C66D00 | Partial scrape run, stale data |
| Error | #E7000B | Failed run, geocode failure |
| Info | #3B82F6 | Neutral notices |

Warning and error never appear as map markers — only in chrome, where no
emerald/violet confusion is possible.

## Typography

`IBM Plex Sans` is already wired as `--font-sans` in `app/layout.tsx`. It is the
right choice for this product: a typeface designed for technical documentation,
with unambiguous figures — which matters when a panel is dense with customer
codes, phone numbers and coordinates.

| Role | Font | Weight | Size | Tracking |
|------|------|--------|------|----------|
| Screen title | IBM Plex Sans | 600 | 1.25rem | -0.01em |
| Panel heading | IBM Plex Sans | 600 | 0.9375rem | -0.005em |
| Body | IBM Plex Sans | 400 | 0.875rem | 0 |
| Label / legend | IBM Plex Sans | 500 | 0.75rem | 0.02em |
| Metric | IBM Plex Sans | 600 | 1.5rem | -0.02em |
| Code / coordinates | Geist Mono | 400 | 0.8125rem | 0 |

Customer codes, phone numbers, latitude/longitude and `place_id` always set in
Geist Mono, so identifiers are visibly identifiers.

## Voice

Written for an internal audience who knows the business better than the tool
does. The tool reports; it does not sell.

**Principles**

- **State the number.** "121 pelanggan di 20 provinsi" — not "several customers
  across many regions."
- **Admit uncertainty.** Where the data is a guess, say so. `kind` is inferred
  and the UI labels it "perkiraan", never presents it as fact.
- **No congratulation.** No "Great job!", no celebratory empty states. A finished
  scrape says "Selesai · 1.247 lokasi · 18 menit."
- **Bilingual, consistently.** Indonesian for domain nouns the sales team already
  uses (pelanggan, prospek, provinsi, zona, kota); English for interface verbs
  that have no settled Indonesian equivalent (refresh, export, filter). Never mix
  within a single label.

**Vocabulary**

| Use | Not |
|-----|-----|
| Pelanggan | Existing client, account |
| Prospek | Lead, opportunity, target |
| Zona | Territory, region |
| Perlu ditinjau | Action required, needs your attention |
| Perkiraan | Estimated, roughly, about |
| Selesai | Success!, All done! |

**Number formatting.** Indonesian locale throughout: `1.247` for thousands,
`4,3` for the decimal rating. Dates as `26 Agu 2026`. Relative times in
Indonesian: "2 jam lalu".

## Messaging

**One-liner:** Peta sebaran distributor, prosesor, dan toko kaca lembaran di
Indonesia, dengan pelanggan MGF yang sudah terpetakan.

**What it is for:** finding the flat-glass businesses MGF has not sold to yet, and
seeing which zones are already covered.

**What it is not:** a CRM, a reporting tool, or a source of truth for customer
master data. The Excel export remains authoritative for who is a customer; this
screen only visualises it.
