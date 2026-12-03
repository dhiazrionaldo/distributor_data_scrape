# Prospect Matching — Design

Date: 2026-11-12
Status: designed
Follows: `docs/superpowers/specs/2026-11-11-customer-dedupe-design.md` (sub-project 1)

## Problem

2114 of 2274 scraped Google places have no `matches` row at all. The 160 that
do were written by the old matcher and predate this work.

That matcher compares names with `tokenSetScore` — Jaccard over exact token
sets — gated on province, with a 120 m same-site boost. Sub-project 1 measured
why it is blind: `KACA` appears in 58.5% of the 3014 names in this corpus,
`TOKO` in 33.2%, and the median name is three tokens, so unweighted token
overlap mostly asks "are both of these glass shops?". Below the 0.55 review
floor it writes no row, so a missed pair is invisible rather than low-ranked.

Sub-project 1 built the replacement engine — IDF-weighted, variant-canonicalising,
fuzzy only on distinctive tokens, with address containment — and this sub-project
was meant to move prospect matching onto it with the same weighting: name first,
address corroborating.

**That plan was wrong, and calibration against the only ground truth in the
database refuted it before any code was written.**

The 7 `confirmed` matches are human-verified. Under the new engine their name
scores are:

| name | address | metres | same kecamatan |
|---|---|---|---|
| 0.00 | 1.00 | 110 | yes |
| 0.00 | 1.00 | 0 | yes |
| 0.21 | 1.00 | 7 | yes |
| 0.20 | 0.75 | 57 | yes |
| 0.10 | 1.00 | 0 | no |
| 0.50 | 0.11 | 4975 | no |
| 0.49 | 0.14 | 8922 | no |

Median name score **0.20**, maximum 0.50. **Five of seven fall below the 0.45
floor** sub-project 1 uses, so a name-first design would reject five matches a
human has already confirmed as true.

The reason is structural, not a tuning accident. In dedupe both rows describe
the same shop from the same kind of source, so their names resemble each other
and the address corroborates. Here one name is Google's shopfront label ("Toko
Bangunan Jaya") and the other is an ERP or legal entity ("PT SINAR AGUNG"). They
routinely share no token at all while describing one building.

**So for this pair type location and address are the evidence, and the name is a
corroborator.** That is the inverse of sub-project 1, and the inversion is the
whole content of this design.

## Goal

Surface prospect↔customer candidates on location and address evidence, as a
review queue a person works through, and let their decisions become the
calibration data that a later auto-link threshold can rest on.

## Non-goals

- **No auto-linking, at any threshold, in this sub-project.** See "Why nothing
  is auto-linked".
- **`findMatch` and `runScrape` are not changed.** They decide what a *new*
  scrape writes; this sub-project is about the 2114 places already stored. The
  old matcher's `auto` fires only at 0.85 exact-token agreement, which is the
  case where names genuinely do match, so leaving it is conservative. Revisit it
  once this queue has produced calibration data.
- **No API calls.** Everything needed is already local: places are 2274/2274
  complete on name, address, kecamatan and coordinates. This is pure comparison.
- No change to the dedupe feature or to `customer_merges`.
- No coordinate-copying code: `precisionPatch` already does it. See below.

## Why nothing is auto-linked

Measured, not assumed. Applying the rule the 7 confirmed matches suggest — same
real kecamatan, `addressScore >= 0.5`, place not already matched — to the live
database yields:

| | |
|---|---|
| candidate links | 867 |
| places involved | 304 of 2114 |
| customers involved | 328 of 642 with a real kecamatan |
| places with more than one candidate customer | 155 |
| customers claimed by more than one place | 216 (worst: 14 places each) |
| links whose name score is below 0.45 | 855 of 867 |
| links more than 2 km apart | 444 |

867 links across 304 places is not a matching; it is an over-connected graph.
Address containment reaches 0.5 on short ERP address text from a single shared
street or kelurahan word, which is why `Toko Kaca Sinar Dunia` reaches
`ISKANDAR ALI` — a person's name — at 1125 m.

Tightening to same kecamatan + address `>= 0.5` + within 150 m + strictly 1:1
leaves 13 links. **One of those 13 is demonstrably wrong**, and the measurement
names it:

```
name 0.00  address 0.89  142 m | Yuli Kaca & Aluminium -> Mitra Mandiri [MT260083]
name 0.80  address 1.00  896 m | Yuli Kaca & Aluminium -> TOKO KACA YULI [MT250352]
```

Distance points at `Mitra Mandiri`; the name points at `YULI`. The 1:1 filter
selects the nearer one only because the right answer sits outside the ceiling.
An auto-link would write the wrong row, `precisionPatch` would then move
`Mitra Mandiri`'s coordinates onto Yuli's shopfront, and the real Yuli prospect
would disappear from the opportunity list with nothing to show it had been
decided.

Requiring *more than one axis to agree* — name `>= 0.45` **and** address **and**
within 150 m — leaves exactly **one** link, `Toko QN Kaca -> TOKO QN`. One link
does not justify an auto-link path.

A review queue is therefore not ceremony here. It is the only mechanism that can
resolve two evidence axes that disagree, and the Yuli pair is the proof.

The queue is also small. Measured against the live database with the finished
module — kecamatan gate, kabupaten fallback, rule 5's wider-radius contest and
strict claim counting all in place — there are **18 queued candidates and 66
ambiguous groups**. Eighteen decisions, not hundreds.

An earlier draft of this spec said 15 and 7. Those numbers came from a probe
that had not yet implemented the kabupaten fallback, and are corrected here
rather than quietly dropped, because the gap between them is the fallback's
entire contribution.

## The candidate rule

For each place with no `matches` row:

1. **Gate on a real kecamatan.** Same `kec_code` as the place, and the
   customer's kecamatan must not be a guess. 82 customers carry
   `geocode_status = 'city_centroid'` — a kabupaten-centre placement from
   `geocode:missing --from-city` — so their kecamatan is a placement artifact,
   and every row in one kabupaten shares it. Including them would cluster
   unrelated shops. 642 of 729 customers have a real kecamatan.
2. **Require address corroboration:** `addressScore >= 0.5`.
3. **Require proximity:** within `PROSPECT_MAX_METRES = 250`.
4. **Require unambiguity:** exactly one candidate customer for the place, and
   that customer claimed by exactly one place. An ambiguous group is reported,
   never queued — see "What the queue cannot represent".
5. **Contest the winner against a wider radius.** A rival customer in the same
   kecamatan, with `addressScore >= 0.5`, within `PROSPECT_CONTEST_METRES = 2000`,
   and with a **higher name score** than the accepted pair, makes the place
   ambiguous.

   This rule exists because writing the test for rule 4 showed rule 4 does not
   do the job alone. The Yuli pair that this spec uses as its proof of why
   nothing may be auto-linked is *not* caught by 1:1 unambiguity: `TOKO KACA
   YULI` sits 896 m away, outside the 250 m acceptance ceiling, so it is never a
   candidate, and `Yuli -> Mitra Mandiri` at 142 m therefore looks unique.
   **Ambiguity has to be detected over a wider radius than candidates are
   accepted over**, or a nearer wrong answer always looks unrivalled.

   Measured on the live database, the rule catches 7 of 22 — including both
   demonstrably wrong pairs, the second of which only surfaced when this rule
   was tested:

   ```
   Yuli Kaca & Aluminium          chosen by distance: name 0.00  142m  Mitra Mandiri
                                  name rival:         name 0.80  896m  TOKO KACA YULI
   Toko Kaca & Aluminium Cahaya   chosen by distance: name 0.04  160m  Sultan Kaca
                                  name rival:         name 0.85  638m  Toko Kaca Cahaya
   ```

   The comparison is a bare "higher", with no margin threshold, and that is
   deliberate. Because nothing is auto-linked, being contested does not exclude a
   pair from consideration — it moves it from the queue, which can show only one
   option, into the CSV, which shows every candidate with its rivals. When the
   evidence is unclear the safe direction is to show the person more, so a
   sensitive test costs nothing and a tuned threshold would be one more number
   fitted to 22 data points.
6. **Sort by name score, do not filter on it.** The name decides presentation
   order, because a pair that also agrees on name is the one a person should see
   first. It never excludes a pair, which is what the 7 confirmed matches
   require.

### The 87 without a usable kecamatan, which are two groups and not one

Measured: 642 customers have a real kecamatan, 82 have a guessed one, and 5 have
none. The two deficient groups need different answers, and an earlier draft of
this spec wrongly treated them as one.

**The 82 guessed get a kabupaten gate**, with the same address and unambiguity
requirements, and their candidates are marked so the queue shows them as weaker.
`kab_code` is real information for these rows — it came from the `city` field —
even though their coordinate is only the kabupaten's centre.

**The 5 with no kecamatan have no `kab_code` either**, verified: all 5 are null
on both. No gate reaches them, so they are not matchable by this design at all
and the command reports them as skipped. They are only reachable once they have a
real point, which needs the Google geocode that `geocode:missing --apply` will
do when billing is enabled. Naming them in the report is the whole mitigation —
a blind spot that is counted is one somebody can act on.

This is a deliberate narrowing of the chosen fallback. The decision taken was
"province gate plus a distance ceiling, review-only"; the implementation uses
kabupaten and drops the distance ceiling for these rows, because `kab_code` is
real information for the 82 — it came from the `city` field — while their
coordinate is the kabupaten's centre. A 2 km ceiling measured from a city centre
tests whether a prospect is near the city centre, not whether it is near the
shop. The intent is unchanged: a path exists, and its results are review-only.

## What the queue cannot represent

`matches.place_id` is the PRIMARY KEY, so a place can hold exactly one match
row. 155 places have more than one candidate under the loose rule, and at the
250 m ceiling 22 of 43 links are ambiguous.

The queue therefore carries only the 1:1 candidates. Ambiguous groups go to the
CSV report with every candidate listed, and are not written to `matches` at all,
because the table cannot say "one of these three" and inventing a second table
for a first pass of 21 decisions would be building ahead of evidence.

This is a stated limitation, not an oversight. If the first pass shows ambiguous
groups are common and worth resolving, a `match_candidates` table is the obvious
next step — and by then there will be decisions to calibrate it against.

## Where candidates are written

Existing machinery, no new table:

- A candidate is a `matches` row with `status = 'review'`, which is what
  `markerStateOf` and the map's `ReviewQueue` already understand.
- Confirming one goes through the existing `confirmMatch`, which already does
  the second thing asked for here: `precisionPatch` copies the place's
  coordinates onto the customer unless the customer's geocode is already
  `exact`. `approximate`, `city_centroid` and `null` are all replaced. So the 82
  guessed placements and the 119 `approximate` ERP rows improve one decision at
  a time, with no API call and no new code.
- Rejecting one goes through the existing `/api/match` path, which already
  refuses a rejection without a reason.

## The command

`scripts/match-prospects.ts`, as `npm run match:prospects`, following
`dedupe:customers`:

- Reports by default; writes only with `--apply`. The default is inert because
  this writes rows that make a prospect stop looking like an opportunity.
- `--db <path>` for operating on a copy.
- A CSV report to `data/match-prospects-<ISO timestamp>.csv` on every run,
  listing every candidate including the ambiguous groups the queue cannot hold,
  with name score, address score, distance and both addresses.
- A tripwire: if candidates exceed 5% of unmatched places the command refuses
  and names `--ignore-tripwire`, guarding the same failure dedupe guards — a
  scoring change that suddenly matches everything. 5% of the 2114 unmatched places is 106, against the 21 candidates measured
  today — five times the headroom before it fires, wide enough not to be a
  nuisance and narrow enough to catch a scorer that has started matching
  everything.
- It never overwrites an existing `matches` row, whatever its status. A human
  verdict is final, and the dedupe spec's rule applies unchanged: a machine does
  not revisit a human's decision.

## Calibration, which is the point of the first pass

The first run's ~21 decisions are the first ground truth this problem has had
beyond 7 rows. Record what each decision was and what the three scores were, so
that a later auto-link threshold rests on measured human verdicts rather than on
a 7-row sample. Until there are 50–100 verdicts, no auto-link threshold should
be chosen.

## Risks

- **7 rows is a thin basis even for the rule above.** The gate and the
  thresholds are shaped by them plus the negative evidence of the 867-link
  measurement. They are a starting point to be re-measured after the first pass,
  not settled values.
- **A confirmation moves the customer's coordinates.** That is wanted, and it is
  also why a wrong confirmation costs more than a wrong rejection: the coordinate
  it overwrites may have been merely imprecise rather than absent. The
  confirmation dialog should say so.
- **Ambiguous groups stay invisible in the UI.** Only the CSV shows them.

## Testing

Pure logic tested, fixtures from the measured pairs rather than invented names:

- The candidate rule: `Toko QN Kaca`/`TOKO QN` (18 m, address 1.00, name 0.94)
  must be queued; `Toko Kaca Sinar Dunia`/`ISKANDAR ALI` (1125 m) must not;
  `Yuli Kaca & Aluminium` with both `Mitra Mandiri` at 142 m and `TOKO KACA YULI`
  at 896 m must be classified **ambiguous and not queued**. That case proves
  rule **5**, not rule 4: `TOKO KACA YULI` is outside the 250 m acceptance
  ceiling, so 1:1 unambiguity sees nothing wrong with it. A test written against
  rule 4 alone would pass while the defect shipped.
- `Toko Kaca & Aluminium Cahaya` with `Sultan Kaca` at 160 m (name 0.04) and
  `Toko Kaca Cahaya` at 638 m (name 0.85) must also be ambiguous — the same
  shape, found only once rule 5 was measured.
- A customer whose `geocode_status` is `city_centroid` must never satisfy the
  kecamatan gate.
- A name score of 0.00 must not exclude a pair that satisfies rules 1–4, which
  is what the confirmed matches require.
- The command must not overwrite an existing `matches` row of any status.
