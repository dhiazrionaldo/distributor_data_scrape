# Visit Worthiness — Design

Date: 2026-11-02
Status: designed

## Problem

The map and `/manage/places` carry 2,274 scraped places, 2,115 of them judged
by the AI scorer. Nobody has ruled on a single one.

`/manage/places` has exactly one decision axis today: `matches.status` —
Customer MGF, bukan Customer, belum dikonfirmasi — written by `setTag` and
`/api/match`, with `matches.reason` attached. That axis answers "is this place
the same business as a customer in our ERP". It says nothing about whether a
place is worth a salesperson's trip.

The only answer to that question today is `place_scores.visit_score`, an AI
judgement that no human has confirmed and that the detail card itself labels
"bukan hasil verifikasi lapangan". So a surveyor who learns on the ground that
a shop closed down, or is a household glazier rather than a trade buyer, has
nowhere to record it. The pin stays on the map, the province's prospect count
keeps counting it, and the next person to open that area makes the same wasted
trip.

Two different questions, and only one of them has a home:

1. Is this place the same business as an MGF customer? — `matches.status`
2. Is this place worth visiting at all? — nothing

## Decisions taken with the user

| Decision | Chosen | Rejected |
|---|---|---|
| Relationship to the customer axis | A separate axis, offered only on non-customer rows; a customer is always worth visiting | One merged status dropdown; a separate axis on every row |
| Hiding the unworthy | Gone from the payload entirely, and not counted in zone fill, AreaList or whitespace | Drawn dim; hidden but still counted; hidden by default with a map toggle |
| Reason | Mandatory on **both** verdicts | Mandatory only on "tidak layak", as `matches` does |
| Where decisions are made | `/manage/places`, per row plus multi-select with one shared reason | Per row only; also from the map's detail panel; an automatic rule from `visit_score` |
| History | Append-only: every decision kept | Latest decision only, overwritten in place |
| Export | None for now; the list lives in `/manage/places` | An export button on `/manage/places`; extra columns on the map's export |

Three things the user did not pick, added here with reasons:

- **The AI never hides anything by itself.** `visit_score` stays a suggestion.
  A score has no accountable author, and a rule like "hide everything under 20"
  would quietly remove prospects nobody chose to remove.
- **Scoring skips places already ruled unworthy.** Same reasoning that already
  makes `staleCandidates` skip customers: a human has decided, so paying Opus
  to re-judge it buys an answer nobody will read. `--force` still reaches them,
  because that is a human asking.
- **No `decided_by` column.** `/manage` has a single admin account
  (`adminUser()`), so a column that always reads `'admin'` records nothing.

## Data model

```sql
CREATE TABLE IF NOT EXISTS visit_rulings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  place_id   TEXT NOT NULL REFERENCES places(place_id) ON DELETE CASCADE,
  verdict    TEXT NOT NULL,           -- 'layak' | 'tidak_layak'
  reason     TEXT NOT NULL,           -- required for both verdicts, max 500
  decided_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS visit_rulings_place ON visit_rulings(place_id, id DESC);
```

Its own table, for the reason `matches` and `place_scores` are their own
tables: a sweep rewrites `places` wholesale, and a human judgement must outlive
that.

Append-only. Nothing is ever updated, so the history is a consequence of the
write path rather than a feature bolted onto it. The ruling in force for a
place is its highest `id`:

```sql
SELECT * FROM visit_rulings
WHERE id IN (SELECT MAX(id) FROM visit_rulings GROUP BY place_id)
```

`reason` is `NOT NULL` with no default: unlike `matches.reason`, which is
nullable because decisions predate the column, every row in this table is
written by a dialog that refuses to save without one.

Not in v1: a way back to "belum diputuskan". Changing one's mind means
appending the opposite verdict with a new reason. A third state needs its own
UI, and nothing yet asks for it.

## Module layout

- `lib/zonasi/visit/verdict.ts` — pure rules, no `node:sqlite` import, so it
  can be bundled for the browser the way `matchState.ts` is:
  - `type VisitVerdict = 'layak' | 'tidak_layak'` and its screen labels
  - `hiddenFromMap(state: MarkerState, verdict: VisitVerdict | null): boolean`
    — `true` only when `!isCustomerState(state) && verdict === 'tidak_layak'`.
    One function, read by both `query/zones.ts` and `/manage`, so "hidden from
    the map" and "marked unworthy in manage" cannot drift apart.
- `lib/zonasi/manage/tagging.ts` — extract the text half of `validateReason`
  into `validateReasonText(raw: unknown, opts: { required: boolean })`.
  `tagging` and `visit` then share one trim/length/`REASON_MAX` rule instead of
  keeping two copies that can diverge.
- `lib/zonasi/db/repository.ts` — `latestVisitRulings(db)`,
  `listVisitRulingHistory(db, placeId)`, `putVisitRulings(db, rows)` (one
  transaction for the whole batch), plus `migrateVisitRulings(db)` called from
  `migrate()` in the shape of `migrateMatchReason`.
- `components/manage/VisitControl.tsx` — the Kelayakan cell, the reason dialog,
  and the multi-select bar.
- `app/manage/actions.ts` — `setVisitVerdict(form)` and `visitHistory(placeId)`.

## The map

`buildZonesPayload` loads `latestVisitRulings(db)` and, inside the place loop,
computes `state` first and then skips:

```ts
if (hiddenFromMap(state, ruling?.verdict ?? null)) continue
```

The marker is never created, so it is absent from `markers` — and because
`provinces`, the AreaList counts and `whitespaceCount` are all derived from
that same array through `summarize(markers, …)`, every number cleans up with
it. There is no second filter on the client that could disagree.

Three invariants this ordering preserves, each worth stating because a later
edit could break them silently:

- A customer can never be hidden. `hiddenFromMap` refuses customer states, and
  a place with a resolved `linked` customer always has one.
- `coveredCustomers` is unaffected, so no customer starts being drawn twice
  from the registry because its place vanished.
- `reviewCount` is unaffected, since `customer-review` is a customer state.

The payload carries `visitVerdict: 'layak' | null` and
`visitReason: string | null` on `Marker`. Unworthy markers never arrive, so in
practice this ships only confirmed-worthy ones, and the detail panel prints one
line — *"Dinilai layak dikunjungi · 2 Nov"* plus the reason — which answers the
question the field will actually ask: why is this pin still here. History is
not sent to the browser; that is `/manage`'s job.

The map gets no layak/tidak layak buttons. The decision has exactly one home.

## Scoring

`staleCandidates` in `lib/zonasi/score/run.ts` gains one guard beside the
customer guard it already has: a place whose ruling in force is `tidak_layak`
is not a candidate. `force` overrides it, as it overrides the staleness rules.

## UI — `/manage/places`

A new **Kelayakan** column beside Status and Alasan:

| Row | Cell |
|---|---|
| Customer MGF | `—`, and its checkbox is disabled: the axis does not apply |
| No ruling yet | grey dot "Belum diputuskan", plus small **Layak** / **Tidak layak** buttons |
| Ruled | coloured dot and label, the reason clamped to two lines (full text in `title`), the date, and a **Riwayat** link |

The reason lives inside this cell rather than in a second Alasan column: the
existing Alasan column belongs to `matches.reason`, and two adjacent reason
columns invite reading the wrong one.

**The dialog** follows `TagReasonDialog`, which already works: mounted only
while open so every open starts empty, an `n/500` counter, a save button
disabled while the reason is invalid, and client validation that calls the same
function the server action calls — so the button is dead in exactly the cases
the action would refuse, including a reason past `REASON_MAX`. Required on both
verdicts. A failed save keeps the dialog open with the text intact.

Wording per verdict:

- Layak — "Kenapa tempat ini layak dikunjungi?", e.g. *"distributor kaca
  lembaran, 340 ulasan, dekat gudang Cikarang"*
- Tidak layak — "Kenapa tempat ini tidak layak dikunjungi?", e.g. *"sudah
  tutup"*, *"cuma tukang kaca rumahan"*, *"duplikat lokasi"*

**Multi-select.** A checkbox column; the header checkbox selects the rows on
the current page only. Deliberately not "select every row matching this
filter": that is a single click that can hide thousands of places. The bar
reads "N dipilih → Tandai layak / Tandai tidak layak", opens the same dialog
for one shared reason, and writes N rows in one transaction with one
`decided_at`. A failed transaction writes nothing.

**Finding the hidden again** — the point of keeping the data at all:

- A second URL filter, `?kelayakan=layak|tidak-layak|belum`, separate from the
  existing `tag` chips. Two axes in one chip row would overwrite each other
  confusingly.
- One new count card, **"Tidak layak (disembunyikan dari peta)"**, linking
  straight to that list. Whatever the map drops stays one click from the front
  of `/manage/places`, with its reason and date.

**History** opens from the cell and calls `visitHistory(placeId)` on open, the
way `searchCustomers` is called — not shipped for 2,274 rows on every page
load. Newest first: verdict, reason, date.

## Error handling

- A verdict whose place no longer exists: `setVisitVerdict` resolves the place
  first and refuses otherwise, the way `resolveCustomerId` refuses a customer
  that has been deleted. The toast reports the server's own answer, never an
  optimistic success.
- An empty, whitespace-only or over-long reason is refused by
  `validateReasonText` on both sides.
- A batch write failing mid-way: one transaction, so nothing is written and the
  dialog stays open.

## Testing

1. **Rules** — `hiddenFromMap` across all five `MarkerState` values × three
   verdict states (none, layak, tidak_layak): 15 explicit cases, including
   customer + `tidak_layak` staying visible. Reason validation: empty,
   whitespace-only, exactly 500, 501.
2. **Repository** — two rulings on one place: the later one is in force and the
   history holds both in order. A batch with one invalid row writes nothing.
   `migrateVisitRulings` on a database that predates the table.
3. **Map** — a `tidak_layak` place is absent from `markers` *and* from its
   province's prospect count and whitespace; a `layak` ruling reaches the
   marker with its reason; a customer row carrying a `tidak_layak` ruling stays
   on the map.
4. **Scoring** — `countStale` excludes `tidak_layak`; `force: true` includes it.
5. **Cards** — the "Tidak layak" card's number equals the row count its own
   filter produces, the invariant `manage/summary.ts` is written around.
6. **UI** — in the `TagControl.test.ts` render-to-string style: dialog wording
   per verdict, save disabled while the reason is invalid, the "N dipilih"
   count, checkbox disabled on customer rows, and the cell showing reason plus
   date.

Manual check before calling it done: mark one place unworthy in a dev server,
then confirm four things at once — the pin is gone from the map, that
province's prospect count fell by exactly one, the place appears under the
"Tidak layak" filter with its reason, and its history holds one row.

## Order of work

Each step green before the next:

1. Pure rules, schema, repository. Nothing changes on screen.
2. Map filtering and the scoring skip. The feature now *works*; there is simply
   no way to enter a decision yet, and an empty table hides nothing.
3. The Kelayakan column and the per-row dialog.
4. Multi-select, the filter, the count card.
5. History, and the one line in `DetailPanel`.

## Out of scope

- An export of the unworthy list. The map's export runs from the payload these
  places are no longer in, so it cannot carry them; `/manage/places` is where
  they are read for now.
- A way back to "belum diputuskan".
- Any automatic verdict derived from `visit_score`.
- `decided_by` / per-user attribution, until `/manage` has more than one
  account.
- Buttons on the map or in the review queue.
