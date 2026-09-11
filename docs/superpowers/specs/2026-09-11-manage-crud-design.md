# Manage — CRUD Design

Date: 2026-09-11
Status: designed

## Problem

Every row in the database arrives from a machine and can only be corrected by a
machine. Customers come from an ERP export that lands as
`lib/data_ref/Data Customer Lokal MKR.xlsx`; places come from a Places sweep.
Neither can be touched from the app.

That is fine until the data is wrong, which it routinely is:

- A customer's geocode lands on a city centroid because the ERP address is
  `JL RAYA SERPONG KM 2 KP BARU UTARA`. The pin is a kilometre out and nothing
  in the product can move it.
- A new customer signs in the week after the export. They do not exist on the
  map until somebody regenerates the xlsx.
- The scrape returns a laundromat because its name contains *keramik*. It
  inflates the untapped-prospect count for that kabupaten forever.
- A scraped place plainly *is* an existing customer, but the name similarity
  scored below the review threshold, so it renders twice — once green, once
  violet — and overstates the opportunity.

The last of those is half-solved: `matches` plus the ReviewQueue let a human
confirm or reject a *borderline* pair. But only pairs the matcher already
surfaced. There is no way to reach in and tag an arbitrary place.

Editing the xlsx and re-seeding is the current answer to all four. It requires
file access to the server, it cannot fix a place at all, and it makes the ERP
export responsible for corrections that have nothing to do with the ERP.

## Goal

A `/manage` section, behind a login, where an operator can create, edit and
delete customers and places, and tag any place as *pelanggan* or *prospek* —
with every hand edit surviving the next ingest and the next sweep.

## Non-goals

- **No user management.** One hardcoded account. No registration, no roles, no
  password reset, no user table.
- **No audit log.** `updated_at` on the overlay row, nothing more. Who changed
  what, when, over time is a later problem.
- **No bulk import.** CSV upload, multi-row paste and mass edit are out. The
  xlsx ingest remains the bulk path.
- **No change to the map.** The zonasi screen gains exactly one thing: a link
  to `/manage`, and only when a session exists.
- **No gating of existing routes.** `/api/zones`, `/api/areas` and
  `/api/analis` stay open, as does `POST /api/scrape/start` — which still
  spends roughly $14 per call with no authentication. Explicitly deferred, not
  overlooked.

## The governing constraint

Machine writes must never destroy hand edits.

`upsertCustomers` overwrites `title`, `name`, `addr1..3`, `city`,
`province_code`, `postal` and `phone` on every `npm run seed`. `upsertPlaces`
overwrites `name`, `address`, `rating` and `rating_count` on every sweep. Both
are correct as they stand — they are the machine's own tables.

So an edit cannot live in those tables. This is not a new problem here, and it
already has an answer in `schema.sql`:

> Deliberately a separate table. The scraper only ever writes `places`, so a
> human decision recorded here survives every future re-scrape.

That is `matches`. This design extends the same pattern to the remaining
mutable fields rather than inventing a second philosophy alongside it.

## Data model

### Tagging needs nothing new

*Is this place ours or not* is exactly what `matches` records:
`status: 'confirmed'` with a `customer_id` links a place to a customer;
`status: 'rejected'` means a human said it is not. `runScrape.ts` already
honours both — "Decisions already made by a human are never revisited."

`/manage` therefore writes `matches` through the same `putMatch` that
`POST /api/match` already uses. The new part is reach: the ReviewQueue offers
only the borderline pairs the matcher surfaced, while `/manage` offers all
2,502 places. No new table, no new protection, no new semantics.

Note that *rejected* and *untagged* render identically on the map. The
difference is permanence: a rejected place is never re-proposed. The UI must
say so, or the distinction is invisible and therefore mysterious.

### Two overlay tables

```sql
CREATE TABLE IF NOT EXISTS customer_edits (
  customer_code TEXT PRIMARY KEY,
  patch         TEXT NOT NULL DEFAULT '{}',
  deleted       INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS place_edits (
  place_id   TEXT PRIMARY KEY,
  patch      TEXT NOT NULL DEFAULT '{}',
  deleted    INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
```

`patch` is JSON holding **only** the fields actually overridden.

The alternative — mirrored nullable columns — cannot express clearing a value.
`NULL` would already mean "no override", so there is no way to say "this
customer genuinely has no phone number". A patch distinguishes the two: an
absent key is untouched, `{"phone": null}` is a deliberate clearing.

Merge is `{ ...base, ...patch }`.

Editable through a patch: for customers, `title`, `name`, `addr1..3`, `city`,
`province_code`, `postal`, `phone`, `lat`, `lng`; for places, `name`,
`address`, `city`, `province_code`, `kind`, `lat`, `lng`. Identity columns
(`code`, `place_id`) and derived ones (`name_norm`, `kab_code`, `kec_code`,
`located`, `geocode_status`, `first_seen_at`) are not patchable — they are
recomputed from the merged values, so overriding them would let the two
disagree.

### Create, edit, delete

| | From the machine | Made in `/manage` |
|---|---|---|
| Create | — | Inserted directly into the base table with an `M-` prefixed key |
| Edit | JSON patch in the overlay | Written to the base row |
| Delete | Tombstone `deleted = 1` | Hard delete |

ERP customer codes are numeric (`1100003`) and Google place IDs are opaque
Google strings, so an `M-` prefix cannot collide with either. Ingest and scrape
only ever upsert — neither deletes — so a hand-created row is safe in the base
table without any overlay entry.

A hand *deletion* of a machine-sourced row cannot be a real delete: the next
ingest or sweep would resurrect it, silently and repeatedly. Hence the
tombstone.

### Where the merge happens

In `listCustomers()` and `listPlaces()` in `repository.ts` — the two functions
every read in this codebase already funnels through.

Putting it there rather than inside `/manage` means the map, `/api/zones`, the
Analis tools and the national brief all see corrected data with no caller
changes. It is the Data Access Layer pattern the Next.js authentication guide
argues for, applied to correctness rather than to access.

Two existing callers change behaviour as a direct result, both desirably, both
worth stating so they are not discovered as surprises:

- `geocodeCustomers` skips on `lat !== null`, so a hand-placed coordinate stops
  it re-geocoding — and re-billing — that customer.
- `relocateAll` derives kabupaten and kecamatan from the merged coordinate, so
  a corrected pin lands in the correct area counts.

Writes continue to target base tables. Overlay wins on read, always.

## Authentication

### Routes

```
app/manage/login/page.tsx           ungated   → /manage/login
app/manage/(app)/layout.tsx         gated
app/manage/(app)/customers/page.tsx           → /manage/customers
app/manage/(app)/places/page.tsx              → /manage/places
app/manage/page.tsx                 redirect  → /manage/customers
```

A route group keeps login outside the gate without putting it at a URL outside
`/manage`.

### Session

An `httpOnly`, `sameSite: 'lax'`, `path: '/'` cookie, `secure` in production:

```
base64url({ sub: 'admin', exp }) + '.' + HMAC-SHA256(payload, AUTH_SECRET)
```

Verified with `timingSafeEqual`. Node's built-in `crypto`; no new dependency.

The signature is not ceremony. An unsigned `session=admin` cookie is forgeable
from the browser console in one line, which would make the entire gate
decorative. `AUTH_SECRET` comes from the environment with a development
fallback and is added to `.env.example`.

Expiry is 8 hours, absolute — one working day.

### The guard

```ts
// lib/zonasi/auth/session.ts
export async function getSession(): Promise<Session | null>
export async function requireSession(): Promise<Session>   // else redirect
```

Called in three places, each necessary:

1. **The gated layout** — for the redirect, so an unauthenticated visitor lands
   on the login form rather than an error.
2. **The first line of every Server Action.** A layout check is not sufficient
   and the Next.js guide says so plainly: layouts do not re-run when navigating
   between child routes, and a Server Action invoked directly never renders the
   layout at all. This is the check that actually protects the data.
3. **`app/page.tsx`** — to decide whether the map renders its "Kelola data"
   link. Cosmetic only; it hides the door, it does not lock it.

### Credentials

`admin` / `123`, read from `ADMIN_USER` and `ADMIN_PASSWORD` with exactly those
values as defaults — zero configuration today, changeable later without a code
edit. Login is throttled to 10 attempts per 15 minutes per IP, reusing the
sliding-window logic already in `analis/guard.ts`.

These credentials will not withstand anyone who can reach the server: the
password is guessable immediately and, over plain HTTP, readable on the wire.
That is an accepted trade for an internal tool on a trusted network. The
hardening path, cheapest first, is a real `ADMIN_PASSWORD` in `.env`, then
HTTPS, then a user table. Nothing in this design blocks any of them.

## Screens

### `/manage/customers`

The 454 pelanggan. Columns: code, name, city, province, phone, geocode status,
and a **diubah manual** badge on any row carrying a patch.

Row actions: Edit, Delete, and — on edited rows only — **Kembalikan ke data
ERP**, which drops the patch and lets the ERP value show through again. Without
that, a hand edit is a one-way door and the overlay's main advantage is wasted.

### `/manage/places`

The 2,502 places. Same shape, plus channel (distributor / retail / unknown) and
a tag filter. The tagging control per row:

| Control | Writes | Map effect |
|---|---|---|
| Pelanggan | `status:'confirmed'` + `customer_id` | Green, merged with that customer |
| Prospek | `status:'rejected'` | Violet, never re-proposed by the matcher |
| Belum ditandai | match row deleted | Whatever the matcher scores it |

*Pelanggan* needs a searchable combobox over the 454 customer names.

### State in the URL

`?q=`, `?prov=`, `?page=`, with server-side pagination and RSC reads. This
follows the existing convention rather than inventing one: drill-down level,
area, filters and selection already live in the URL, for the reason given in
`useDrillDown.ts` — any view is linkable and the back button behaves. A table
of 2,502 rows earns the same treatment.

### Components

shadcn is configured (`base-nova`, zinc, lucide) but only `button` is
installed. To add: `table`, `input`, `label`, `dialog`, `select`, `badge`,
`command`, `sonner`.

## Validation

- `name` and `city` required.
- Province must resolve through the existing `resolveProvince`, so `/manage`
  cannot create a customer the map is unable to place.
- `lat`/`lng` bounded to Indonesia.
- Deleting a customer holding confirmed matches warns first — those places
  would silently revert to prospects.

Actions return `{ ok: false, error }` and surface through `useActionState`.
Concurrent edits are last-write-wins; `updated_at` records when. Optimistic
locking is not worth it for a single-account tool.

## Testing

- **`session.ts`** — sign/verify roundtrip, tampered payload rejected, expired
  payload rejected.
- **Every Server Action rejects without a session**, asserted per action rather
  than inferred from the layout.
- **Overlay merge** — patch applies, tombstone hides the row, `M-` rows survive
  an ingest, revert restores the ERP value.
- **The load-bearing test:** seed the database, make an edit, run the full
  ingest over it, assert the edit survived. That is this design's central
  promise, and the test that will catch its regression in a year.
- The existing suite stays green: 409 passing, plus the one pre-existing
  `scanState.test.ts` failure that predates this work (an uncommitted rename of
  the idle label from `Pindai` to `Scan ulang` whose test was not updated).
  This design must not add a second failure, and must not fix that one.

## Risks

- **A silent overlay is confusing.** Someone reading `customers` directly in
  SQL sees ERP values and will not know an override exists. Mitigated by the
  **diubah manual** badge and by confining all reads to `listCustomers` /
  `listPlaces`; not eliminated.
- **Patch and schema drift.** A patch holding a key that no longer exists is
  silently ignored by the spread. Acceptable now, worth a validation pass if
  the customer shape ever changes.
- **`M-` rows never geocode themselves.** A hand-created customer needs
  coordinates entered or a geocode run. The form should make the coordinate
  fields prominent rather than optional-looking.
- **The gate is one shared password.** Everything under `/manage` is
  attributable to "admin" and nothing more.

## Sequencing

This design is `/manage` only. The separate proposal to make the map's Refresh
button run the xlsx ingest is unbuilt and unapproved; it should follow this,
because these overlay tables are precisely what make it safe. Its principal
risk was silently clobbering hand edits — a risk that did not exist until hand
edits did.
