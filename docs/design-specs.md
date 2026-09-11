# Peta Zonasi — Component Specifications

Companion to `docs/brand-guidelines.md`. Tokens live in `app/globals.css`
(three layers: primitive → semantic → component) and `assets/design-tokens.css`.

**Rule: no raw hex in components.** Every colour goes through a token, so the
light/dark swap and the verified contrast guarantees hold automatically.

## Layout

One screen, CSS Grid, three regions plus a header.

```
grid-template-columns: 260px minmax(0,1fr) 340px;
grid-template-rows: 56px minmax(0,1fr);
```

| Breakpoint | Behaviour |
|---|---|
| ≥1280px | All three regions visible |
| 1024–1279px | Detail panel overlays the map as a right drawer |
| 768–1023px | Filter rail collapses to an icon strip; detail becomes a bottom sheet |
| <768px | Map full-bleed; filters and detail both become sheets |

The map region must never be narrower than 480px — below that Indonesia's
east–west extent renders too small to click accurately. Collapse the rails
first, always.

## Header

| Property | Value |
|---|---|
| Height | 56px, `border-b border-border` |
| Background | `bg-background` |
| Title | 1.25rem / 600 / -0.01em, `text-foreground` |
| Search | 280px, `h-9`, `rounded-md`, muted placeholder |
| Status | 0.75rem / 500, `text-muted-foreground`, mono for counts |
| Refresh | Icon + label, `h-9` |

Status line reads `1.247 lokasi · diperbarui 2 jam lalu`. Counts in Geist Mono
so digits align as they change. Stale data (>7 days) turns the dot
`--color-warning`; it never blocks use.

### Refresh button states

| State | Background | Text | Notes |
|---|---|---|---|
| Default | `primary` | `primary-foreground` | |
| Hover | `primary-600` | `primary-foreground` | |
| Active | `primary-700` | `primary-foreground` | |
| Running | `muted` | `muted-foreground` | Spinner + live count, click cancels |
| Disabled | `muted` | `muted-foreground` | No API key — tooltip explains |

## Filter rail

Width 260px, `border-r border-border`, `bg-sidebar`, 16px padding, sections
separated by 20px.

### Legend / category toggle

Each row is a toggle, not just a key — clicking filters the map.

| Element | Spec |
|---|---|
| Swatch | 10px disc, fill `--color-marker-customer` / `--color-marker-prospect`, 2px `--color-marker-halo` ring |
| Label | 0.8125rem / 500 |
| Count | 0.8125rem / 400 mono, `text-muted-foreground`, right-aligned |
| Off state | Swatch drops to 35% opacity, label `text-muted-foreground`, strikethrough on count |

Turning a category off must not renumber the other — counts always reflect the
full dataset under the *other* active filters, so the numbers stay comparable.

### Zone density scale

Six 20×10px chips in a row, `--color-zone-0` … `--color-zone-5`, with `0` and
`50+` end labels. Bin edges are fixed (0, 1–2, 3–7, 8–19, 20–49, 50+), so a
shade means the same thing across re-scrapes.

### Review queue entry

| Property | Value |
|---|---|
| Layout | Full-width button, `h-9`, `rounded-md` |
| Idle (0 pending) | `bg-muted`, `text-muted-foreground`, not emphasised |
| Pending | `bg-warning/10`, `text-warning`, count badge right |

Never emerald or violet — those two hues are reserved for map categories, and
a warning-coloured control here cannot be confused with a marker.

## SVG choropleth ("Zona")

`viewBox` fitted to Indonesia's bounds via `d3-geo` `geoMercator().fitExtent()`.
Pan/zoom by transform on a single `<g>`, scale clamped 1–8.

### Province paths

| State | Fill | Stroke | Width |
|---|---|---|---|
| Default | `--color-zone-{n}` by density bin | `--color-province-stroke` | `--province-stroke-w` |
| Hover | zone step +1 | `--color-province-stroke` | `--province-stroke-w-selected` |
| Selected | zone step, `primary` 12% overlay | `primary` | `--province-stroke-w-selected` |
| Filtered out | `--color-zone-0`, 50% opacity | same | `--province-stroke-w` |

Hover shifting one step up the ramp — rather than tinting — keeps hover
readable for users who cannot see the tint hue.

### Markers

Rendered after all paths so they always sit on top.

| Category | Radius | Fill | Halo |
|---|---|---|---|
| Customer | `--marker-r-customer` (5.5px) | `--color-marker-customer` | 2px `--color-marker-halo` |
| Prospect | `--marker-r-prospect` (4px) | `--color-marker-prospect` | 2px `--color-marker-halo` |

Radius is a second channel on top of hue and lightness: customer markers are
larger. The distinction survives greyscale and every dichromacy.

| Modifier | Encoding | Meaning |
|---|---|---|
| Dashed halo (`2 2`) | stroke-dasharray | Match awaiting review |
| Hollow (fill none, 2px coloured stroke) | — | Approximate geocode |
| Focus ring | 2px `primary`, 2px offset | Selected |

Markers keep constant screen size under zoom (`r / scale`), so a dense zone
does not turn into a blob. Above ~150 markers in view, cluster into a labelled
disc showing the count; a cluster containing any customer takes the customer
fill, because "is there a customer here" is the question the map exists to
answer.

Marker hit area is 44×44px minimum via a transparent overlay circle,
independent of visual radius.

## Zona / Peta toggle

Segmented control, bottom-left of the map, `h-8`, `rounded-md`, `bg-card`,
`border border-border`, `shadow-sm`.

| State | Background | Text |
|---|---|---|
| Active | `background` | `foreground`, 500 |
| Inactive | transparent | `muted-foreground` |
| Hover (inactive) | `muted` | `foreground` |

Switching modes preserves filters, selection and viewport. Leaflet is
dynamically imported with SSR disabled and only loaded on first switch to
`Peta`, so the SVG view carries no tile-library cost.

In `Peta` mode markers use the identical token set, so a marker means the same
thing in both views.

## Detail panel

Width 340px, `border-l border-border`, `bg-card`, 20px padding.

| Element | Spec |
|---|---|
| Company name | 1rem / 600 / -0.005em, wraps to 3 lines max |
| Status pill | `h-5`, `rounded-full`, 0.6875rem / 500, marker colour at 12% bg, marker colour text |
| Field label | 0.6875rem / 500 / 0.02em uppercase, `text-muted-foreground` |
| Field value | 0.8125rem / 400 |
| Identifiers | Geist Mono 0.8125rem — customer code, phone, lat/lng, `place_id` |
| Divider | `border-t border-border`, 16px margins |
| Action | `h-9` outline button |

Order: name → status pill → address → city/province → phone → rating → source
type → actions. Missing fields are omitted entirely, never rendered as "—":
the Excel has 51 customers with no phone, and a column of dashes reads as broken.

Inferred `kind` is labelled `Perkiraan: toko` or `Perkiraan: distributor` with a
help affordance, never stated flat.

Approximate geocodes show `Lokasi perkiraan (pusat kota)` in `--color-warning`
beneath the address, so a pin is never trusted more than it deserves.

### Province summary (no marker selected)

Province name, customer count, prospect count, coverage percentage, then a
virtualised list of companies. Row height 44px, hover `bg-muted`, marker swatch
at left, name and city stacked.

## Review queue

Replaces the detail panel; one card per pending match.

| Element | Spec |
|---|---|
| Card | `rounded-lg border border-border bg-card`, 16px padding, 12px gap |
| Pair | Two-column: scraped name / customer name, mono 0.75rem codes below |
| Score | 0.6875rem mono badge, `bg-muted` |
| Diff | Matching tokens `text-foreground`, differing tokens `text-muted-foreground` |
| Confirm | `h-8`, `bg-primary`, `text-primary-foreground` |
| Reject | `h-8`, outline, `text-muted-foreground` |

Optimistic update with an undo toast (6s). A decision is a one-click action
that is trivially reversible, which is what makes the queue fast enough to
actually clear.

## Motion

| Interaction | Duration | Easing |
|---|---|---|
| Panel open/close | 180ms | `cubic-bezier(.4,0,.2,1)` |
| Province hover | 90ms | `ease-out` |
| Map zoom to province | 420ms | `cubic-bezier(.4,0,.2,1)` |
| Marker enter | 140ms, staggered 4ms | `ease-out` |
| Toast | 150ms | `ease-out` |

All of it inside `@media (prefers-reduced-motion: reduce)` guards that collapse
duration to 0 — except the map zoom, which becomes an instant viewport jump
rather than nothing, since the viewport must still change.

## Accessibility

- Province paths are `<button>`-role elements: focusable, Enter/Space activate,
  arrow keys move between provinces in geographic order west→east.
- Every marker carries an accessible name: `"{name}, {city} — pelanggan"`.
- Escape clears selection, one level at a time: marker → province → national.
- The map is not the only path to the data. The province list is a complete,
  keyboard-navigable equivalent — this is what makes the screen usable without
  a pointer, and it is a requirement, not an enhancement.
- Focus ring is `2px primary` with `2px` offset everywhere, never removed.
- Live region announces filter results: `"210 lokasi di Jawa Barat"`.
