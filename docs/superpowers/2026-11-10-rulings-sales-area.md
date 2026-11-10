# Decisions taken on your behalf — sales areas

Every call made without asking you first, while executing
`docs/superpowers/plans/2026-11-10-sales-area.md`. Each entry says what was
decided, why, and **what it costs if the decision was wrong** — so you can
reverse any one of them without re-reading the whole diff.

Commit range: `5ce9019..acb3571` (13 commits, one of which is your own).

---

## A. Decisions that OVERRODE the spec, the plan, or a review

These matter most, because each one refused something written down.

### A1. Task order changed — Task 4 ran before Task 3

The plan put the band's row builders (Task 3) before the URL contract (Task 4),
arguing they were separately reviewable. They are, but `zoneSummary.test.ts:46`
builds a `DrillState` literal with exactly four fields, and Task 4 adds two
**required** ones. Running Task 3 first would have left the tree red between
tasks.

**If wrong:** nothing — the content of both tasks is unchanged, only their order.

### A2. Four defects in the plan's own code were overridden before they shipped

The plan is mine, and it was wrong in four places. Each was found before or
during execution and corrected against the plan's text:

| Where | The plan said | Why it was wrong |
|---|---|---|
| Task 3 imports | import `JABODETABEK_KAB` | No Task 3 code uses it — lint failure |
| Task 6 `framedCodes` | two versions, one referencing an undefined constant | An implementer could write the dead one |
| Task 6 filter | `JABODETABEK_KAB.has(code)` | That set holds 8 codes and **no DKI kota**, so framing Jabodetabek would have dimmed 6 of its own 14 members, and Luar Jabodetabek would have kept them bright. Proven by running the module. |
| Task 6 test | called `framedCodes` with no feature list | Returns `null` by its own contract, so the assertion was `undefined` — and the test used only non-DKI codes, which is exactly why the filter defect was invisible |

**If wrong:** the filter correction is load-bearing; the other three are
mechanical. All four are covered by tests now.

### A3. Two plan gaps were found by reviews and folded into existing tasks

- **`lib/zonasi/export/scope.ts`** had no `salesAreaCode` branch and no task
  touched it, so an export taken from an Area 2 view would silently tick all 38
  provinces instead of six. Folded into Task 7 rather than becoming a ninth task.
- **The `areas` summary** was never mentioned for the half-of-Area-1 view, so it
  counted markers by kabupaten while enumerating the 38 provinces — every map
  polygon rendering 0/0 beside a band showing real numbers. Found by Task 7's
  review, fixed in Task 7.

**If wrong:** both are now covered; the export fix's only production consumer is
`ExportDialog`, so see C2.

### A4. Test-only Minor findings were promoted into fix rounds, three times

Process says Minor findings never enter the fix loop. Three were promoted
anyway, each time for the same reason: the Minor **was** the test that would
have verified the Important beside it. A weak guard and an unvalidated script
cannot catch each other's failures.

**If wrong:** three fix rounds were larger than necessary.

### A5. One reviewer finding was overruled in the implementer's favour

A reviewer called `?sarea=jabodetabek&level=kabupaten&area=dki-jakarta` a
defect. The implementer disagreed: DKI is wholly inside Jabodetabek, so the
claim is a true containment, and it deleted the test it had written expecting a
rejection. Adjudicated by a third agent rather than by me, because the
implementer was grading its own pushback. The implementer was right.

**If wrong:** a hand-edited URL shows DKI's six kota under a trail ending
"Jabodetabek" without naming DKI — coarse, not false.

---

## B. Decisions about your work, not mine

### B1. Your uncommitted work was committed separately, twice

Tasks 5 and 6 had to edit `ZoneSummaryCard.tsx` and `ZonaMap.tsx`, both of which
carried your uncommitted changes. Staging either by path would have swept your
work into a sales-area commit under my message. You chose to commit them first;
they are `96b7ce8`, with no `Co-Authored-By` trailer because I did not write
that code. Earlier, the customer-registration work was committed as `5ce9019`
with an explicit file list, leaving your other 28 files untouched.

Every dispatch afterwards carried an explicit "never `git add -A`" constraint
and a post-commit check that the dirty count had not moved. It never did.

**If wrong:** both commits are ordinary and can be reverted or amended.

### B2. The SDD workspace was excluded via `.git/info/exclude`, not `.gitignore`

Your `.gitignore` has uncommitted edits; committing it would have swept them in.

**If wrong:** nothing — the exclude is local and complete.

---

## C. Open items that are YOURS to decide

### C1. The band header's totals are commented out

In `96b7ce8` you replaced the header's prospect/customer numbers with the chip
labels experiment, leaving `Customer · NN% cakupan` — the word "Customer" with
no number. The spec's central user-visible promise is that the header's totals
equal the sum of the chips. **The branch ships the machinery for a trustworthy
header without showing one.**

Also: the band-height check that cleared the new toggle (clientHeight 75 ==
scrollHeight 75 against `h-[76px]`) was measured against that *shortened*
column. Restoring the two spans adds a line to a column with ~1px of slack, and
that file's own comment warns that a band which grows silently resets the map's
pan/zoom. **Re-measure after you finish or revert the experiment.**

### C2. `ExportDialog.tsx` is untracked but imported

`ZonasiScreen.tsx:26` imports it, so a fresh clone of this branch does not
build. Every `next build` success reported during this work came from a working
tree containing your untracked file. This blocks the merge, not the feature —
one commit by you, or dropping the import, resolves it.

---

## D. Findings deliberately left for later

The final review triaged 26 deferred findings. Five were promoted and fixed.
Five were judged not real. The remaining sixteen are genuine but not blocking:

**Test coverage** — no assertion that the head crumb's `kind` is `'salesArea'`;
the `grup=pulau` + `sarea=jabodetabek` trail untested; no `whitespace`/`share`/
row-count assertions on area rows; `toContain('Area')` is vacuous (it matches
the level noun); no `aria-pressed="false"` assertion and no click test on the
toggle; no test for a feature with a null `parentCode`; a stale `view` literal
in `route.test.ts`. The two worth doing first are the two that *cannot fail*.

**Shape** — `allSalesAreas()` returns the live internal array rather than a
copy; `scope.ts` copies the sales area's provinces but returns the island's by
reference; `build-sarea-geo.ts` casts after validating four fields.

**Performance** — the `framed` memo rebuilds per drill; `summarizeHalfKabupaten`
summarises three provinces then filters. Both bounded by 41 features.

**Refactor** — `tally` in `zoneSummary.ts` still duplicates `summarize`'s
counting loop. Both drop `located: 'none'` identically today; the risk is future
drift. Exporting `tally` from `query/summarize.ts` is the right end state.

**Accessibility** — the active toggle chip is a fill change plus `aria-pressed`,
with no weight or underline cue.

**One residual from the last review** — `readDrill`'s `viaHalf` still derives
the half-membership polarity itself, a sixth site the consolidation did not
reach. Not a defect; it could use `kabInSalesArea`.

---

## E. What was verified, and how

Against your real database, read-only — nothing registered, deleted or tagged.

- **The design's load-bearing invariant, on real data:** the four Areas total
  2113 prospects / 659 customers; the seven Pulau total 2113 / 659. Identical.
  Area 1's three provinces sum to 417/390, exactly its national chip.
  Jabodetabek 343/375 + Luar Jabodetabek 74/15 = 417/390, exactly Area 1.
- **Band and map agree** inside Jabodetabek: both sum to 343/375.
- **The DKI case:** exactly 14 polygons bright and 27 dim under `jabodetabek`,
  inverting exactly under `luar-jabodetabek`.
- **Navigation:** Escape from Jabodetabek steps up to Area 1; the "Indonesia"
  crumb clears `sarea` and goes home.
- **The legacy link** `?island=sumatera` still opens, with matching numbers.
- **Suite:** 1023 passing. Three failures in `lib/zonasi/ingest/customers.test.ts`
  were proven pre-existing against a clean tree at the start of the work.
- `tsc --noEmit` silent, `eslint` with no new warnings, `next build` succeeds
  (subject to C2).

**Not verified:** the analis panel's live answer from inside a sales area — the
code path and its tests were checked, but no question was actually asked of the
assistant.
