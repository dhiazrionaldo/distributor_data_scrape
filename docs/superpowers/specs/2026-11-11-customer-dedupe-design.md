# Customer Dedupe — Design

Date: 2026-11-11
Status: designed

## Problem

The same shop is in the customers table more than once, and the matcher that is
supposed to notice cannot.

Names arrive from three places and agree on nothing. The ERP export spells a
shop one way, a marketing visit recorded on a phone spells it another, and
Google Places spells it a third. `tokenSetScore` in `lib/zonasi/match/link.ts`
compares them with Jaccard over **exact** token sets, so one wrong character
drops a whole word out of the intersection: `KERAMIK` against `KERMAIK`
contributes nothing rather than nearly everything. Below `REVIEW_THRESHOLD`
(0.55) no row is written at all, so those pairs never reach the review queue —
they are invisible, not merely unranked.

Measured against the live database (740 customers, 2274 places, 3014 names,
1995 distinct tokens), the defect is not typos. It is three things:

**Generic tokens weigh as much as distinctive ones.** `KACA` appears in 58.5% of
all names (1763), `TOKO` in 33.2% (1001), `ALUMINIUM` in 29.3% (882), `JAYA` in
13.3%, `GLASS` in 12.0%, `DAN` in 11.2%. The median name is **three tokens**.
Jaccard therefore mostly measures "are both of these glass shops?", which is
true of everyone; 84 names (2.8%) consist of nothing but the seven tokens that
appear in 5% or more of names. This causes false negatives *and* false
positives: a probe that added plain character-level fuzziness surfaced 43 new
pairs, of which almost all were wrong — "Toko aluminium dan kaca" against "Toko
Kaca Permata dan Alumunium", 11.7 km apart, scoring 0.76 on shared boilerplate.

**Spelling variants are systematic, not random.** `ALUMINIUM` (882),
`ALUMUNIUM` (279), `ALMUNIUM` (44) and `ALMANIUM` are the same word; Indonesian
spells it several ways and the data contains all of them.

**The proximity gate ignores how precise a coordinate is.** `geocode_status`
already records it: of 656 geocoded customers, ERP rows are 119 `approximate`
plus 2 `city_centroid` — essentially none are precise — while marketing-visit
rows are 535 `exact`, real GPS fixes. `findMatch` treats a 120 m gap as equally
meaningful either way. It is not: 17% of ERP rows sit on a point shared with
another ERP row, because street-level geocodes collapse onto the same place. One
ERP customer appeared within 500 m of six unrelated visit shops, all of them on
the same glass-trading street.

The consequence reaches past dedupe. `Toko Kaca Permata dan Alumunium` exists
twice in `customers` (MT250315 and MT250434), so it competed against the same
places twice and polluted the candidate list for prospect matching.

## Goal

One shared definition of "similar" for names and addresses, and a dedupe pass
built on it that collapses a duplicated customer into a single row — merging
without asking only where the evidence leaves no room for doubt, and putting
everything else in front of a human.

## Non-goals

- **Prospect matching is not touched here.** `findMatch`, `runScrape`, and the
  0.85 exact-token gate at `lib/zonasi/ingest/visits.ts:310` keep their current
  behaviour. They move to the shared engine in a second sub-project, so a change
  that deletes rows is not mixed with a change that alters what a scrape writes.
- **No schema repair.** An earlier reading of this work claimed `schema.sql` had
  lost `kab_code`, `kec_code` and `located`. It has not: `migrate()`
  (`lib/zonasi/db/repository.ts:113`) runs `schema.sql` and then
  `migrateLocationColumns()`, which adds them through `ensureColumn` because
  node:sqlite has no `ADD COLUMN IF NOT EXISTS`. A fresh database gets all
  three. Nothing to do.
- **No field absorption on merge.** See "What is deliberately not built".
- No automatic resolution of the 0.45–0.99 similarity band. Those are candidates
  for a person, not decisions for a machine.

## Evidence the thresholds rest on

Every number below is measured on `data/zonasi.db`, not assumed. Re-measure
before changing any threshold.

Grouping customers by `kec_code` plus canonical name and requiring an exact name
match yields **15 groups, every one of them exactly two rows**, 30 rows in
total. Of those 15 groups:

| Property | Count |
|---|---|
| Groups where more than one row already has a place match | 0 |
| Groups touched by `customer_edits` | 0 |
| Groups whose rows disagree on province | 0 |
| Groups where the losing row holds a field the winner lacks | 0 |
| Groups whose rows sit at different coordinates | 8 |

Distance turns out to be the wrong evidence, in both directions.

Fourteen of the fifteen pairs are within 184 m and most within a few metres. The
one outlier, `MATAHARI ANUGERAH SEJATI` (1100272 / 1102700), is **845 m apart
and certainly the same shop**: both rows read `JL RAYA PONOROGO KM 6 KERTOSARI`,
and the gap is nothing but ERP geocode error.

Three pairs point the other way. Their names are identical and their coordinates
agree, but their address text names a different street:

| Pair | Apart | Address A | Address B |
|---|---|---|---|
| `GARUDA KACA BINTARO` MT250164 / MT260086 | 184 m | JL. JOMBANG RAYA NO. 55 | Jl. Arya Kemuning No.7, Periuk |
| `YAYAN GLASS` MT250305 / MT250397 | 16 m | Jl. Pajajaran No.9, Kec. Pamulang | Jl. Aria Putra No.66, Kec. Ciputat |
| `ANUGRAH JAYA` MT250402 / MT250403 | 0 m | r.e martadinata no44 | aria putra no 26 |

`YAYAN GLASS` is the sharpest: the two rows carry the same `kec_code` while
their own address text names two different kecamatan, so one of the two geocodes
is wrong. These are either two shops with one name or one shop with a bad
coordinate, and a machine cannot tell which.

**Therefore the auto-merge rule keys on address agreement, not proximity.**

Supporting coverage, which the kecamatan gate depends on: `kec_code` is set for
2274/2274 places, 121/121 ERP customers and 534/618 visit customers (86%),
655/740 overall. Address text is present for 736/740 customers and all places.
The 85 customers without a kecamatan cannot be grouped and are reported as
skipped rather than guessed at.

## The similarity engine

New module `lib/zonasi/match/nameScore.ts`. Pure, no module-level state, corpus
passed in — the discipline `link.ts` and `auth/token.ts` already follow, so it
tests without a database.

- `canonicalToken(tok)` — an explicit variant table, each entry justified by a
  corpus count: `ALUMUNIUM`, `ALMUNIUM`, `ALMANIUM`, `ALUMINUM` → `ALUMINIUM`.
  `KACA` and `GLASS` are **not** merged. They are different words, and
  collapsing them would make every name in the corpus more alike, which is the
  opposite of what the engine is for.
- `buildIdf(names)` → `Map<token, weight>` with `ln(N / df)`. Computed from
  customers and places together and passed to the scorer as a parameter. `KACA`
  lands near 0.5; a distinctive token like `RUKUN` near 7.
- `nameScore(a, b, idf)` → 0..1. Greedy token alignment, each matched pair
  contributing the lesser of the two tokens' IDF weights, normalised by the
  weighted union. Two tokens match when their canonical forms are equal, **or**
  when their Levenshtein similarity is at least 0.8 *and both tokens are
  distinctive* (IDF above the weight of a token appearing in 5% of names). The
  second condition is the one that matters: fuzzy-matching generic tokens is
  exactly what produced the 11 km false positives.
- `addressScore(a, b)` → `number | null`. **Containment**, not Jaccard:
  `shared / min(|A|, |B|)`, over address tokens after dropping generic street
  words (`JL`, `JALAN`, `NO`, `NOMOR`, `RT`, `RW`, `KEL`, `KELURAHAN`, `KEC`,
  `KECAMATAN`, `KAB`, `KABUPATEN`, `KOTA`, `DESA`, `BLOK`, `RAYA`, `GG`,
  `GANG`, `KM`) and bare numbers under four digits. Returns `null`, not 0, when
  either side has no address: "unknown" and "not similar" lead to different
  decisions and the caller must be able to tell them apart.

  Jaccard is the wrong measure here and the data says so plainly. The two
  `MATAHARI ANUGERAH SEJATI` rows tokenise to `[PONOROGO KERTOSARI]` and
  `[PONOROGO KERTOSARI GEGER MADIUN JAWA TIMUR]` — the ERP row is a complete
  subset of the visit row, which is the strongest address agreement obtainable,
  and Jaccard scores it 2/6 = 0.33 purely because one row is more verbose.
  Containment scores it 1.00. The same asymmetry runs through the corpus: one
  side is an ERP export field, the other a full Google-style address, and the
  shorter one is almost always a prefix of the longer.

## Duplicate classification

New module `lib/zonasi/match/duplicates.ts`. Groups customers by `kec_code` plus
canonical name, then classifies each group:

- **auto** — names identical after canonicalisation, same kecamatan, **and**
  addresses corroborate: `addressScore >= 0.5`, or — when `addressScore` is
  `null` because *either* row has no address, which also covers both of them
  missing — coordinates within 50 m. A group where `addressScore` is `null` and
  the rows are further apart than 50 m, or have no coordinates at all, is not
  auto.

  Distance is deliberately **not** an alternative route to auto when an address
  exists and disagrees. `ANUGRAH JAYA` sits 3 m apart with addresses naming two
  different streets, and `CV. NATUNA GLASS` 3 m apart with `[CAMAN]` against
  `[JATIBENING]`; both must stay out of auto, and a distance fallback would let
  them in.
- **confirm** — everything else: the four identical-name groups whose addresses
  fail to corroborate, and the 16 groups scoring between 0.45 and 0.99.

Measured on `data/zonasi.db`, not projected: **11 auto, 4 confirm** out of the
15 identical-name groups, so roughly 20 pending decisions on first run once the
0.45–0.99 band is added. The four that fall to confirm are `YAYAN GLASS`
(containment 0.38), `CV. NATUNA GLASS`, `GARUDA KACA BINTARO` and
`ANUGRAH JAYA` (all 0.00).

`BINTANG MAS` lands in auto at exactly 0.50 — `[JATINEGARA TIMUR]` against
`[JAN JATI NEGARA TIMUR]`, sharing only `TIMUR` — and is the boundary case. It
is the same shop (9 m apart, identical name), but it qualifies on a weak token.
Its test pins the 0.50, so that a later addition to the address stop word list
which pushes it under the threshold shows up as a deliberate change rather than
silent drift.

Customers with no `kec_code` (85 rows) form no group and are counted as skipped
in the report.

### Winner rule

Applied in order, and this order is derived from the data rather than taste:

1. More non-empty fields among `addr1`, `addr2`, `addr3`, `city`, `postal`,
   `phone`, `lat`, `kec_code`, `kab_code`. Settles the four ERP pairs.
2. Has a place match attached. Settles three more, and keeps the existing link
   without repointing anything.
3. `geocode_status = 'exact'`.
4. Lowest `code`, lexicographically.

Rule 4 is not a formality. Every marketing-visit pair ties at six filled fields
and both are `exact`, so without a deterministic last resort the winner would
depend on row order and two runs could disagree.

The winner keeps its own coordinates. Averaging two GPS fixes would invent a
third location that is neither of them.

## `customer_merges`

A new table, added to `schema.sql` directly — `CREATE TABLE IF NOT EXISTS` is
executed on every `migrate()`, so only columns added to *existing* tables need
`ensureColumn`.

```sql
CREATE TABLE IF NOT EXISTS customer_merges (
  id            INTEGER PRIMARY KEY,
  winner_code   TEXT NOT NULL,
  loser_code    TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('pending','merged','rejected')),
  name_score    REAL NOT NULL,
  address_score REAL,                  -- NULL when either address is missing
  metres        REAL,                  -- NULL when either row has no coordinate
  reason        TEXT,
  decided_at    TEXT,
  loser_row     TEXT,                  -- { "customer": {...}, "edit": {...}|null }
  UNIQUE(winner_code, loser_code)
);
```

One table carries both jobs: the queue of candidates awaiting a decision, and
the record of what a merge destroyed. `loser_row` is the reconstruction path — a
hard merge done properly keeps one, and it costs one column.

`loser_row` records **both** rows the merge may destroy: the `customers` row
under `customer`, and the loser's `customer_edits` row under `edit` (`null` when
it had none). The overlay is up to eleven hand-typed fields that exist nowhere
else, and the merge discards it whenever the winner carries its own edit or the
loser's is tombstoned — so recording only the machine row would leave part of
the deletion unrecoverable, which is the one thing a hard merge may not do. A
reader tells the two apart by key rather than by guessing at columns.

`status` carries a `CHECK` for the same reason `visit_rulings.verdict` does: the
queue filter, the merge guard and the reject guard all compare against these
three strings, so a fourth value would make a row invisible to every one of them
rather than loudly wrong.

## Merge execution

`lib/zonasi/match/merge.ts`, one transaction per merge:

1. Read the loser's `customers` row and its `customer_edits` row, before any
   branch decides either one's fate.
2. Repoint `matches.customer_id` from loser to winner.
3. Move the loser's `customer_edits` row to the winner's code, keeping the
   winner's own edit if both exist. A **tombstoned** loser edit is never moved:
   carrying `deleted = 1` onto the surviving code would hide the shop that was
   meant to survive, from the app and from the map. It is discarded instead of
   refusing the merge — a tombstoned loser is already invisible, so finishing is
   harmless cleanup, and the patch is in `loser_row` either way.
4. Tombstone the loser's code: `putCustomerEdit(db, loserCode, {}, { deleted:
   true })`. The `customers` row is still hard-deleted in step 6; this is what
   makes that deletion stick. A machine-sourced code cannot be removed by
   deletion alone, because `import-visits`/`applyVisits` and `seed` re-upsert
   their whole source and would resurrect it — while `decidedMergePairs` drops
   the pair whatever its status, so the resurrected duplicate would never be
   offered again. `deleteCustomer` (`lib/zonasi/manage/records.ts`) already uses
   exactly this mechanism for exactly this reason, and `applyVisits` skips a
   tombstoned code outright. An empty patch is correct: the loser's own patch
   has just been moved or discarded, and it survives in `loser_row`.
5. Write `loser_row` as JSON — `{ customer, edit }` from step 1 — and set
   `status = 'merged'`, `decided_at`.
6. Delete the losing customer row.
7. `COMMIT`, or `ROLLBACK` on any failure.

Steps 2 and 3 have no work to do on today's data — zero match conflicts, zero
overlay rows — but they are implemented because tomorrow's data will differ and
the failure would be silent data loss. Step 3's reachability in particular rises
after shipping: the confirm queue invites an operator to correct both rows before
deciding, which is precisely when both carry an edit.

Undoing a merge is therefore two operations, not one: restore the row from
`loser_row` **and** clear the tombstone. The runbook says so.

## The command

`scripts/dedupe-customers.ts`, wired as `npm run dedupe:customers`, following
`scripts/import-visits.ts` for argument handling, the `--db` option and a CSV
report written to `data/dedupe-<ISO timestamp>.csv` beside the existing
`visit-import-*.csv` files.

One deliberate departure from that script: `import-visits` writes by default and
takes `--dry-run` to hold back. **This one reports by default and writes only
with `--apply`.** The safe default for an operation that deletes rows is to do
nothing.

With `--apply`, the auto class is merged and the confirm class is inserted as
`pending`.

**A human decision is final and the command must never overturn it.** Before
classifying, the command reads `customer_merges` and drops every pair already
recorded there, whatever its status. A pair marked `rejected` is not re-offered
as `pending` on the next run, and — this is the case that would do real damage —
a pair a person rejected is never promoted into the auto class by a later
spelling fix that happens to raise its score. `UNIQUE(winner_code, loser_code)`
enforces this at the table, and the pair is checked in both orders, since which
row wins can change when a field is filled in later. This mirrors the rule
`runScrape.ts` already follows for `matches`: a machine does not revisit a
human's verdict.

A tripwire, the pattern `import-visits` already uses: if the auto class exceeds
5% of the customers table the command refuses to run and names
`--ignore-tripwire`. The most likely and most expensive failure in this feature
is a scorer bug that makes every name resemble every other, and that is what it
catches.

## Confirmation UI

A section on `/manage/customers` listing `customer_merges` where status is
`pending`: the two candidates side by side with name, full address, kecamatan,
coordinates, distance, name score and address score, plus **Gabung** and **Bukan
duplikat**.

Two server actions in `app/manage/actions.ts`, each opening with
`await requireSession()` as every action in that file does, then
`revalidatePath('/manage/customers')` and `revalidatePath('/')` because the map
changes too. Both return `TagResult` rather than `void`, for the reason already
written beside `setTag`: every early return is a case where nothing was written,
and the caller must not toast success over it.

## Testing

Written before the implementation, fixtures taken from the measured pairs rather
than invented names.

- `nameScore.test.ts` — must rescue: `CV. NATUNA GLASS` / `Natuna Glass`, `ADI
  JAYA ALUMINIUM` / `PD ANDI JAYA ALUMINIUM`, `Toko Kaca & Alumunium *Rukun 59*`
  / `TOKO ALUMINIUM RUKUN 59`. Must reject: `Toko aluminium dan kaca` / `Toko
  Kaca Permata dan Alumunium`, `Sumber Kaca Toko` / `TOKO BESI SUMBER BARU`,
  `Garuda Mandiri Kaca` / `GARUDA DEPOK`. Plus symmetry and empty input,
  mirroring `link.test.ts`.
- `duplicates.test.ts` — `GARUDA KACA BINTARO`, `YAYAN GLASS`, `ANUGRAH JAYA`
  and `CV. NATUNA GLASS` must land in **confirm** despite identical names, and
  `MATAHARI ANUGERAH SEJATI` must land in **auto** despite being 845 m apart.
  Those assertions are what prove the rule reads addresses and not distance.
  `BINTANG MAS` pins the 0.50 boundary. Note that `CV. NATUNA GLASS` scores 1.00
  on *name* in `nameScore.test.ts` and still classifies as confirm here; the two
  are not in conflict, because classification needs the address to agree too.
- `merge.test.ts` — against an in-memory database: match repointed, overlay edit
  moved, `loser_row` written whole (both the `customers` row and the loser's
  overlay edit), the loser's code tombstoned, a tombstoned loser edit **not**
  moved and the winner left untombstoned, loser gone, and a mid-transaction
  failure leaving the database untouched.
- `winner.test.ts` — each tier of the winner rule in isolation, including the
  six-against-six tie that only rule 4 can break.

## Verification before claiming completion

Re-run the before/after candidate counts against a **copy** of `zonasi.db`,
never the live file, and report the auto and confirm counts with the top pairs
for a human to read. `npm test`, `npm run typecheck`, `npm run lint` and `npm
run build` all clean. Three test failures in
`lib/zonasi/ingest/customers.test.ts` predate this work and are unrelated.

## What is deliberately not built

**Field absorption.** The obvious feature — the winner takes any field the loser
has and it lacks — is not built, because zero of the 15 groups need it. Code
that never runs is code that is never tested, and a merge path is the worst
place to keep some.

**A distance-based auto-merge rule.** The 845 m true pair and the 0 m false pair
in the evidence table rule it out.

## Risks

- `matches.score` written before this change is on the old scale and is not
  comparable with scores written after it. Existing rows are not touched or
  rewritten.
- The confirm queue starts at a projected 19 items. That is the intended cost of
  surfacing pairs that were previously invisible.
- The variant table is hand-maintained. It should grow only from measured corpus
  counts, and the counts belong in the commit message that adds an entry.

## Follow-up

Sub-project 2, specified separately: move `findMatch` and the `visits.ts`
ERP-hit gate onto this engine, replace the 120 m same-site rule with the
kecamatan gate plus address corroboration, and recalibrate `AUTO_THRESHOLD` and
`REVIEW_THRESHOLD` against the measured pairs. Dedupe comes first because
prospect matching against a table that still contains duplicates produces links
to the row that is about to lose.
