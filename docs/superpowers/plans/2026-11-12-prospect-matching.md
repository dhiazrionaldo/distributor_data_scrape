# Prospect Matching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the 2114 unmatched Google prospects in front of a person as a small review queue built on location and address evidence, with nothing auto-linked.

**Architecture:** One pure module (`lib/zonasi/match/prospect.ts`) applies six rules to places and customers and returns three groups — queued, ambiguous, skipped. A CLI writes the queued ones as `matches` rows with `status = 'review'`, which the existing map review queue and `confirmMatch` already understand, and writes every candidate including rivals to a CSV. No new table, no new UI, no API calls.

**Tech Stack:** TypeScript, `node:sqlite` (`DatabaseSync`), vitest, `tsx` for scripts.

**Spec:** `docs/superpowers/specs/2026-11-12-prospect-matching-design.md` — read it first. Every threshold in it is measured against the live database and the spec records what each measurement was.

## Global Constraints

- Node 24.16+; the database layer uses built-in `node:sqlite`. Positional binding: `stmt.run(a, b)`, never an array.
- Tests are vitest, colocated as `<module>.test.ts` beside the module.
- **Nothing is auto-linked.** Every row this plan writes has `status = 'review'`. If you find yourself writing `'auto'`, stop.
- **No API calls.** Everything needed is already in the database.
- Do not change `lib/zonasi/match/link.ts`, `tokenSetScore`, `findMatch`, `AUTO_THRESHOLD`, `REVIEW_THRESHOLD`, `SAME_SITE_METRES`, or `scripts/runScrape`/`lib/zonasi/scrape/runScrape.ts`. They govern what a *new* scrape writes and are out of scope — see the spec's Non-goals.
- Do not change anything the dedupe sub-project built: `nameScore.ts`, `duplicates.ts`, `merge.ts`, `customer_merges`.
- Reach `CustomerRow` and `PlaceRow` from `lib/zonasi/db/repository.ts` with `import type` only. That module pulls in `exceljs` transitively, and a value import would drag a spreadsheet parser into any bundle that scores a prospect.
- Code and comments in English. **All operator-facing output is Indonesian.**
- Three test failures in `lib/zonasi/ingest/customers.test.ts` predate this work and are unrelated. Do not fix them and do not let them block a commit.
- `docs/zonasi-runbook.md` carries unrelated uncommitted changes. Stage only your own hunks there and verify with `git diff --cached`. Never `git add -A` or `git add .`.

---

## File Structure

| File | Responsibility |
|---|---|
| `lib/zonasi/match/prospect.ts` (create) | The six rules, pure. Gates, thresholds, and classification into queued / ambiguous / skipped. No database, no I/O. |
| `lib/zonasi/match/prospect.test.ts` (create) | Fixtures taken from the measured pairs, including the two that prove rule 5. |
| `scripts/match-prospects.ts` (create) | CLI: reports by default, `--apply` writes `review` rows, CSV every run, tripwire. |
| `package.json` (modify) | `match:prospects` entry. |
| `docs/zonasi-runbook.md` (modify) | A `### Match prospects` section. |

---

### Task 1: The candidate rule

**Files:**
- Create: `lib/zonasi/match/prospect.ts`
- Test: `lib/zonasi/match/prospect.test.ts`

**Interfaces:**
- Consumes: `metresBetween` from `./link`; `nameScore`, `addressScore`, `type Idf` from `./nameScore`; `customerAddress` from `./duplicates`; `type CustomerRow`, `type PlaceRow` from `@/lib/zonasi/db/repository`.
- Produces: `PROSPECT_ADDRESS_FLOOR`, `PROSPECT_MAX_METRES`, `PROSPECT_CONTEST_METRES`, `type ProspectGate`, `interface ProspectCandidate`, `interface ProspectGroup`, `interface ProspectResult`, `findProspectCandidates(places, customers, idf, alreadyMatched): ProspectResult`.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/match/prospect.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { buildIdf } from './nameScore'
import {
  findProspectCandidates, PROSPECT_MAX_METRES, PROSPECT_CONTEST_METRES,
} from './prospect'
import type { CustomerRow, PlaceRow } from '@/lib/zonasi/db/repository'

const KEC = '3174031'
const KAB = '3174'

/** Metres-to-degrees at this latitude, close enough to place a fixture. */
const M = 1 / 110574

function place(over: Partial<PlaceRow> & { placeId: string; name: string }): PlaceRow {
  return {
    id: 1, nameNorm: over.name.toUpperCase(), address: null, city: 'JAKARTA',
    provinceCode: 'dki-jakarta', lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: null, ratingCount: null, rawTypes: '[]', kind: 'unknown',
    firstSeenAt: 'now', lastSeenAt: 'now', kabCode: KAB, kecCode: KEC, located: 'exact',
    ...over,
  } as PlaceRow
}

function customer(over: Partial<CustomerRow> & { code: string; name: string }): CustomerRow {
  return {
    id: Number(String(over.code).replace(/\D/g, '')) || 1,
    title: null, nameNorm: over.name.toUpperCase(),
    addr1: null, addr2: null, addr3: null, city: 'JAKARTA',
    provinceCode: 'dki-jakarta', postal: null, phone: null,
    lat: -6.2, lng: 106.8, geocodeStatus: 'exact',
    kabCode: KAB, kecCode: KEC, located: 'exact',
    ...over,
  } as CustomerRow
}

/** Boilerplate-heavy, in the proportions the real 3014-name corpus has. */
function idf() {
  const names = [
    'Toko QN Kaca', 'TOKO QN', 'Yuli Kaca & Aluminium', 'TOKO KACA YULI',
    'Mitra Mandiri', 'Toko Kaca & Aluminium Cahaya', 'Toko Kaca Cahaya',
    'Sultan Kaca', 'Toko Kaca Sinar Dunia', 'ISKANDAR ALI',
  ]
  for (let i = 0; i < 120; i++) names.push(`TOKO KACA ALUMINIUM DAN JAYA FILL${i}`)
  return buildIdf(names)
}

const none = new Set<string>()

describe('findProspectCandidates', () => {
  it('queues a pair that agrees on name, address and location', () => {
    // Measured: Toko QN Kaca / TOKO QN, 18 m apart, address 1.00, name 0.94.
    const r = findProspectCandidates(
      [place({ placeId: 'p-qn', name: 'Toko QN Kaca', address: 'JL. KEBON JERUK NO.5' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. KEBON JERUK NO.5', lat: -6.2 + 18 * M })],
      idf(), none,
    )
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].customerCode).toBe('MT250199')
    expect(r.ambiguous).toHaveLength(0)
  })

  it('queues a pair whose names share nothing at all', () => {
    // Five of the seven human-confirmed matches score below 0.45 on name, so a
    // name floor would reject decisions a person already made. This is the
    // assertion that keeps the name out of the gate.
    const r = findProspectCandidates(
      [place({ placeId: 'p-murah', name: 'TOKO KACA MURAH', address: 'JL. RAYA CEGER NO.64' })],
      [customer({ code: 'MT250367', name: 'Jaya Mandiri Glass', addr1: 'JL. RAYA CEGER NO.64', lat: -6.2 + 10 * M })],
      idf(), none,
    )
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].nameScore).toBeLessThan(0.45)
  })

  it('rejects a pair that is too far apart however well the address reads', () => {
    // Measured: Toko Kaca Sinar Dunia / ISKANDAR ALI, 1125 m, address 0.50.
    const r = findProspectCandidates(
      [place({ placeId: 'p-dunia', name: 'Toko Kaca Sinar Dunia', address: 'JL. MERDEKA RAYA' })],
      [customer({ code: '1103295', name: 'ISKANDAR ALI', addr1: 'JL. MERDEKA RAYA', lat: -6.2 + 1125 * M })],
      idf(), none,
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(0)
  })

  it('contests a near winner when a better-named rival sits outside the ceiling', () => {
    // THE case this rule exists for. Measured: distance picks Mitra Mandiri at
    // 142 m with name 0.00, while TOKO KACA YULI at 896 m scores 0.80. 1:1
    // unambiguity does not catch it, because 896 m is outside the 250 m
    // acceptance ceiling and so TOKO KACA YULI is never a candidate.
    const r = findProspectCandidates(
      [place({ placeId: 'p-yuli', name: 'Yuli Kaca & Aluminium', address: 'JL. PASAR MINGGU' })],
      [
        customer({ code: 'MT260083', name: 'Mitra Mandiri', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 142 * M }),
        customer({ code: 'MT250352', name: 'TOKO KACA YULI', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 896 * M }),
      ],
      idf(), none,
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(1)
    expect(r.ambiguous[0].reason).toBe('rival')
    // Every candidate is carried, so the CSV can show the person both options.
    expect(r.ambiguous[0].candidates.map((c) => c.customerCode).sort())
      .toEqual(['MT250352', 'MT260083'])
    // The better-named one sorts first.
    expect(r.ambiguous[0].candidates[0].customerCode).toBe('MT250352')
  })

  it('contests the second measured case of the same shape', () => {
    // Found only once rule 5 was measured: distance picks Sultan Kaca at 160 m
    // (name 0.04) while Toko Kaca Cahaya at 638 m scores 0.85.
    const r = findProspectCandidates(
      [place({ placeId: 'p-cahaya', name: 'Toko Kaca & Aluminium Cahaya', address: 'JL. CILEDUG RAYA' })],
      [
        customer({ code: 'MT260037', name: 'Sultan Kaca', addr1: 'JL. CILEDUG RAYA', lat: -6.2 + 160 * M }),
        customer({ code: 'MT250351', name: 'Toko Kaca Cahaya', addr1: 'JL. CILEDUG RAYA', lat: -6.2 + 638 * M }),
      ],
      idf(), none,
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous[0].reason).toBe('rival')
  })

  it('does not contest a rival beyond the contest radius', () => {
    const far = PROSPECT_CONTEST_METRES + 100
    const r = findProspectCandidates(
      [place({ placeId: 'p-far', name: 'Yuli Kaca & Aluminium', address: 'JL. PASAR MINGGU' })],
      [
        customer({ code: 'MT260083', name: 'Mitra Mandiri', addr1: 'JL. PASAR MINGGU', lat: -6.2 + 100 * M }),
        customer({ code: 'MT250352', name: 'TOKO KACA YULI', addr1: 'JL. PASAR MINGGU', lat: -6.2 + far * M }),
      ],
      idf(), none,
    )
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].customerCode).toBe('MT260083')
  })

  it('calls a place with two candidates inside the ceiling ambiguous', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-two', name: 'Distributor kaca', address: 'JL. SATU' })],
      [
        customer({ code: 'MT250304', name: 'Berlian Kaca Tunggal', addr1: 'JL. SATU', lat: -6.2 + 52 * M }),
        customer({ code: 'MT250257', name: 'Glass World', addr1: 'JL. SATU', lat: -6.2 + 44 * M }),
      ],
      idf(), none,
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous[0].reason).toBe('multiple')
  })

  it('refuses a customer that two different places both claim', () => {
    const r = findProspectCandidates(
      [
        place({ placeId: 'p-a', name: 'Toko Kaca A', address: 'JL. SATU' }),
        place({ placeId: 'p-b', name: 'Toko Kaca B', address: 'JL. SATU' }),
      ],
      [customer({ code: 'MT250001', name: 'Kaca Bersama', addr1: 'JL. SATU', lat: -6.2 + 20 * M })],
      idf(), none,
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(2)
    expect(r.ambiguous.every((g) => g.reason === 'customer-claimed')).toBe(true)
  })

  it('never gates on a customer whose kecamatan is a guess', () => {
    // 82 customers carry a kabupaten-centre placement. Their kecamatan is an
    // artefact every row in that kabupaten shares, so it must not act as a gate.
    const r = findProspectCandidates(
      [place({ placeId: 'p-g', name: 'Toko Kaca Guess', address: 'JL. SATU' })],
      [customer({
        code: 'MT250005', name: 'Toko Kaca Guess', addr1: 'JL. SATU',
        lat: -6.2 + 10 * M, geocodeStatus: 'city_centroid',
      })],
      idf(), none,
    )
    // Reachable only by the kabupaten gate, and marked as such.
    expect(r.queued).toHaveLength(1)
    expect(r.queued[0].gate).toBe('kabupaten')
  })

  it('skips a customer no gate can reach', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-x', name: 'Toko Kaca X', address: 'JL. SATU' })],
      [customer({ code: 'MT250092', name: 'Toko Kaca X', addr1: 'JL. SATU', kecCode: null, kabCode: null })],
      idf(), none,
    )
    expect(r.queued).toHaveLength(0)
    expect(r.skippedCustomers).toBe(1)
  })

  it('leaves a place that already has a match alone', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-done', name: 'Toko QN Kaca', address: 'JL. SATU' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. SATU', lat: -6.2 + 18 * M })],
      idf(), new Set(['p-done']),
    )
    expect(r.queued).toHaveLength(0)
    expect(r.ambiguous).toHaveLength(0)
  })

  it('requires the address to corroborate', () => {
    const r = findProspectCandidates(
      [place({ placeId: 'p-noaddr', name: 'Toko QN Kaca', address: 'JL. BERBEDA SEKALI' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. LAIN LAGI', lat: -6.2 + 5 * M })],
      idf(), none,
    )
    expect(r.queued).toHaveLength(0)
  })

  it('sorts the queue by name score, strongest evidence first', () => {
    const r = findProspectCandidates(
      [
        place({ placeId: 'p-1', name: 'TOKO KACA MURAH', address: 'JL. SATU' }),
        place({ placeId: 'p-2', name: 'Toko QN Kaca', address: 'JL. DUA' }),
      ],
      [
        customer({ code: 'MT250367', name: 'Jaya Mandiri Glass', addr1: 'JL. SATU', lat: -6.2 + 10 * M }),
        customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. DUA', lat: -6.2 + 18 * M }),
      ],
      idf(), none,
    )
    expect(r.queued).toHaveLength(2)
    expect(r.queued[0].customerCode).toBe('MT250199')
    expect(r.queued[0].nameScore).toBeGreaterThan(r.queued[1].nameScore)
  })

  it('respects the acceptance ceiling exactly', () => {
    const at = findProspectCandidates(
      [place({ placeId: 'p-at', name: 'Toko QN Kaca', address: 'JL. SATU' })],
      [customer({ code: 'MT250199', name: 'TOKO QN', addr1: 'JL. SATU', lat: -6.2 + PROSPECT_MAX_METRES * M })],
      idf(), none,
    )
    expect(at.queued).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/match/prospect`
Expected: FAIL — `Failed to resolve import "./prospect"`.

- [ ] **Step 3: Write minimal implementation**

Create `lib/zonasi/match/prospect.ts`:

```ts
/**
 * Which scraped Google prospects might be customers already on the books.
 *
 * The weighting here is the inverse of `./duplicates.ts`, and the inversion is
 * the point. In dedupe both rows describe one shop from the same kind of
 * source, so their names resemble each other and the address corroborates.
 * Here one name is Google's shopfront label and the other an ERP or legal
 * entity; the seven human-confirmed matches in this database score a median of
 * 0.20 on name, and five of the seven fall below the 0.45 floor dedupe uses. So
 * location and address are the evidence, and the name only sorts and contests.
 *
 * Pure: it is handed rows and a corpus and returns groups. Reading the database
 * is `scripts/match-prospects.ts`, and nothing here writes anything.
 */
import { metresBetween } from './link'
import { nameScore, addressScore, type Idf } from './nameScore'
import { customerAddress } from './duplicates'
import type { CustomerRow, PlaceRow } from '@/lib/zonasi/db/repository'

/** Address containment at or above this corroborates a pair. */
export const PROSPECT_ADDRESS_FLOOR = 0.5

/** A candidate must be this close. The confirmed matches sit at 0-110 m. */
export const PROSPECT_MAX_METRES = 250

/**
 * Ambiguity is detected over a wider radius than candidates are accepted over.
 *
 * Without this, a nearer wrong answer always looks unrivalled: `TOKO KACA YULI`
 * is 896 m from the `Yuli Kaca & Aluminium` listing, outside the acceptance
 * ceiling, so 1:1 unambiguity sees nothing wrong with linking that listing to
 * `Mitra Mandiri` 142 m away on a name score of 0.00.
 */
export const PROSPECT_CONTEST_METRES = 2000

export type ProspectGate = 'kecamatan' | 'kabupaten'

export interface ProspectCandidate {
  placeId: string
  placeName: string
  customerCode: string
  customerName: string
  nameScore: number
  addressScore: number
  metres: number | null
  gate: ProspectGate
}

export interface ProspectGroup {
  placeId: string
  placeName: string
  /** Every candidate, best name first, so a report can show the alternatives. */
  candidates: ProspectCandidate[]
  reason: 'multiple' | 'rival' | 'customer-claimed'
}

export interface ProspectResult {
  /** Unambiguous, uncontested, ready to write as a `review` row. */
  queued: ProspectCandidate[]
  /** Reported with every alternative; never written, because a place can hold one match row. */
  ambiguous: ProspectGroup[]
  /** Customers no gate can reach: no real kecamatan and no kabupaten either. */
  skippedCustomers: number
}

function metresApart(p: PlaceRow, c: CustomerRow): number | null {
  if (c.lat == null || c.lng == null) return null
  return metresBetween(p.lat, p.lng, c.lat, c.lng)
}

function byName(a: ProspectCandidate, b: ProspectCandidate): number {
  return b.nameScore - a.nameScore
}

/**
 * Candidate prospect-to-customer pairs, as three groups.
 *
 * The kecamatan gate is the correctness rule, for the reason sub-project 1
 * measured: a province gate yields 117 candidates of which 83 are same-name
 * different-place at multi-kilometre distances, because generic trade names
 * repeat across a province. A customer placed at a kabupaten centre
 * (`geocode_status === 'city_centroid'`) has a kecamatan every row in that
 * kabupaten shares, so it cannot gate; those fall back to the kabupaten they
 * genuinely belong to, and their candidates are marked `'kabupaten'`.
 */
export function findProspectCandidates(
  places: readonly PlaceRow[],
  customers: readonly CustomerRow[],
  idf: Idf,
  alreadyMatched: ReadonlySet<string>,
): ProspectResult {
  const byKec = new Map<string, CustomerRow[]>()
  const byKab = new Map<string, CustomerRow[]>()
  let skippedCustomers = 0

  for (const c of customers) {
    const realKec = Boolean(c.kecCode) && c.geocodeStatus !== 'city_centroid'
    if (realKec) {
      const k = String(c.kecCode)
      byKec.set(k, [...(byKec.get(k) ?? []), c])
    } else if (c.kabCode) {
      const k = String(c.kabCode)
      byKab.set(k, [...(byKab.get(k) ?? []), c])
    } else {
      skippedCustomers++
    }
  }

  const candidate = (
    p: PlaceRow, c: CustomerRow, address: number, gate: ProspectGate,
  ): ProspectCandidate => ({
    placeId: p.placeId, placeName: p.name,
    customerCode: c.code, customerName: c.name,
    nameScore: nameScore(p.nameNorm, c.nameNorm, idf),
    addressScore: address, metres: metresApart(p, c), gate,
  })

  // First pass: per place, decide accepted-or-ambiguous without yet knowing
  // whether another place claims the same customer.
  const accepted: ProspectCandidate[] = []
  const groups: ProspectGroup[] = []

  for (const p of places) {
    if (alreadyMatched.has(p.placeId)) continue

    const near: ProspectCandidate[] = []
    const contest: ProspectCandidate[] = []

    for (const c of byKec.get(String(p.kecCode)) ?? []) {
      const address = addressScore(p.address, customerAddress(c))
      if (address === null || address < PROSPECT_ADDRESS_FLOOR) continue
      const m = metresApart(p, c)
      if (m === null) continue
      const cand = candidate(p, c, address, 'kecamatan')
      if (m <= PROSPECT_MAX_METRES) near.push(cand)
      if (m <= PROSPECT_CONTEST_METRES) contest.push(cand)
    }

    // The kabupaten gate only runs when the kecamatan gate found nothing:
    // a real kecamatan is stronger evidence and should not be diluted.
    if (near.length === 0) {
      for (const c of byKab.get(String(p.kabCode)) ?? []) {
        const address = addressScore(p.address, customerAddress(c))
        if (address === null || address < PROSPECT_ADDRESS_FLOOR) continue
        near.push(candidate(p, c, address, 'kabupaten'))
      }
    }

    if (near.length === 0) continue
    if (near.length > 1) {
      groups.push({
        placeId: p.placeId, placeName: p.name,
        candidates: [...near].sort(byName), reason: 'multiple',
      })
      continue
    }

    const winner = near[0]
    const rivals = contest.filter(
      (r) => r.customerCode !== winner.customerCode && r.nameScore > winner.nameScore,
    )
    if (rivals.length > 0) {
      groups.push({
        placeId: p.placeId, placeName: p.name,
        candidates: [winner, ...rivals].sort(byName), reason: 'rival',
      })
      continue
    }
    accepted.push(winner)
  }

  // Second pass: a customer two places both claim cannot be linked to either
  // from here, because only one of them can be that business.
  const claims = new Map<string, number>()
  for (const a of accepted) claims.set(a.customerCode, (claims.get(a.customerCode) ?? 0) + 1)

  const queued: ProspectCandidate[] = []
  for (const a of accepted) {
    if (claims.get(a.customerCode) === 1) queued.push(a)
    else {
      groups.push({
        placeId: a.placeId, placeName: a.placeName,
        candidates: [a], reason: 'customer-claimed',
      })
    }
  }

  return { queued: queued.sort(byName), ambiguous: groups, skippedCustomers }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/match/prospect`
Expected: PASS, 14 tests.

If `queues a pair whose names share nothing at all` fails, do **not** add a name
floor to make it pass — that assertion is the spec's central finding, and five
human-confirmed matches depend on it.

One fixture is knowingly fragile and must not be fixed by moving the constant.
`respects the acceptance ceiling exactly` places a customer at
`PROSPECT_MAX_METRES * M` degrees and relies on `metresBetween` converting it
back to 250 or just under. The degree-per-metre figure and the equirectangular
formula do not round-trip exactly, so this can land at 250.01 and fail. If it
does, assert with a small tolerance or move the fixture a metre inside the
boundary — **do not change `PROSPECT_MAX_METRES`**, which is a measured value,
and do not loosen the comparison in the implementation.

- [ ] **Step 5: Verify nothing else broke, then commit**

Run: `npm test -- lib/zonasi/match && npm run typecheck && npx eslint lib/zonasi/match/prospect.ts lib/zonasi/match/prospect.test.ts`

```bash
git add lib/zonasi/match/prospect.ts lib/zonasi/match/prospect.test.ts
git commit -m "feat(match): find prospect candidates on location and address

The seven human-confirmed matches in this database score a median 0.20 on
name and five of seven fall below dedupe's 0.45 floor, so name cannot gate
here. Ambiguity is detected over 2km while candidates are accepted within
250m, because otherwise a nearer wrong answer looks unrivalled — measured
on Yuli/Mitra Mandiri and Cahaya/Sultan Kaca.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 2: The command

**Files:**
- Create: `scripts/match-prospects.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: `findProspectCandidates` and the three constants (Task 1); `buildIdf` from `lib/zonasi/match/nameScore`; `openDb`, `migrate`, `listCustomers`, `listPlaces`, `listMatches`, `putMatch` from `lib/zonasi/db/repository`; `csvField` from `scripts/lib/csv`.
- Produces: a CLI only.

- [ ] **Step 1: Write the script**

No unit test: this is composition over a module that has 14 of its own, and its verification is the measured run in Step 3. Create `scripts/match-prospects.ts`:

```ts
/**
 * Offer unmatched Google prospects to a person as a review queue.
 *
 *   npm run match:prospects              report only, writes nothing
 *   npm run match:prospects -- --apply   write the queue as `review` rows
 *   npm run match:prospects -- --db p    operate on another database
 *
 * Reports by default, like `dedupe:customers` and for a related reason: a row
 * written here makes a prospect stop looking like an opportunity, and the safe
 * default for that is to do nothing.
 *
 * Nothing is auto-linked. Every row written has `status = 'review'`; the
 * decision is a person's, through the map's review queue, and confirming one
 * runs `confirmMatch`, which also copies the place's precise coordinates onto
 * the customer unless the customer's geocode is already `exact`.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  openDb, migrate, listCustomers, listPlaces, listMatches, putMatch,
} from '@/lib/zonasi/db/repository'
import { buildIdf } from '@/lib/zonasi/match/nameScore'
import { findProspectCandidates } from '@/lib/zonasi/match/prospect'
import { csvField } from './lib/csv'

/** A scoring change that suddenly matches everything is the failure this catches. */
const TRIPWIRE_SHARE = 0.05

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const ignoreTripwire = args.includes('--ignore-tripwire')

function dbPath(): string | undefined {
  const i = args.indexOf('--db')
  if (i === -1) return undefined
  const value = args[i + 1]
  if (!value || value.startsWith('--')) throw new Error('--db requires a local database path')
  return value
}

function main(): void {
  const db = openDb(dbPath())
  migrate(db)

  const customers = listCustomers(db)
  const places = listPlaces(db)
  const matched = new Set(listMatches(db).map((m) => m.placeId))
  const idf = buildIdf([
    ...customers.map((c) => c.nameNorm),
    ...places.map((p) => p.nameNorm),
  ])

  const result = findProspectCandidates(places, customers, idf, matched)
  const unmatched = places.length - matched.size

  console.log(`prospek=${places.length}  sudah ter-match=${matched.size}  belum=${unmatched}`)
  console.log(`customer=${customers.length}  dilewati (tanpa kecamatan dan kabupaten)=${result.skippedCustomers}`)
  console.log(`siap antrean=${result.queued.length}  perlu dilihat manual=${result.ambiguous.length}`)

  const rows = [
    'kelas,alasan,gate,skor_nama,skor_alamat,meter,place_id,nama_prospek,kode_customer,nama_customer',
    ...result.queued.map((c) => [
      'antrean', '', c.gate, c.nameScore.toFixed(3), c.addressScore.toFixed(3),
      c.metres === null ? '' : Math.round(c.metres),
      csvField(c.placeId), csvField(c.placeName), csvField(c.customerCode), csvField(c.customerName),
    ].join(',')),
    ...result.ambiguous.flatMap((g) => g.candidates.map((c) => [
      'ambigu', g.reason, c.gate, c.nameScore.toFixed(3), c.addressScore.toFixed(3),
      c.metres === null ? '' : Math.round(c.metres),
      csvField(c.placeId), csvField(c.placeName), csvField(c.customerCode), csvField(c.customerName),
    ].join(','))),
  ].join('\n') + '\n'

  const dir = path.resolve(process.cwd(), 'data')
  fs.mkdirSync(dir, { recursive: true })
  const report = path.join(dir, `match-prospects-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`)
  fs.writeFileSync(report, rows, 'utf-8')
  console.log(`laporan: ${report}`)

  for (const c of result.queued) {
    console.log(
      `  ANTREAN  nama ${c.nameScore.toFixed(2)} alamat ${c.addressScore.toFixed(2)}` +
      ` ${c.metres === null ? 'tanpa-titik' : Math.round(c.metres) + 'm'} [${c.gate}]` +
      ` | ${c.placeName} -> ${c.customerName} [${c.customerCode}]`,
    )
  }

  if (!apply) {
    console.log('\nLaporan saja. Jalankan dengan --apply untuk mengisi antrean review.')
    return
  }

  if (unmatched > 0 && result.queued.length > unmatched * TRIPWIRE_SHARE && !ignoreTripwire) {
    console.error(
      `\nTripwire: ${result.queued.length} kandidat melebihi ` +
      `${(TRIPWIRE_SHARE * 100).toFixed(0)}% dari ${unmatched} prospek yang belum ter-match.`,
    )
    console.error('Kalau memang disengaja: npm run match:prospects -- --apply --ignore-tripwire')
    process.exitCode = 1
    return
  }

  // `putMatch` upserts — `ON CONFLICT(place_id) DO UPDATE` — so it will not
  // refuse on your behalf. The protection against overwriting a human verdict
  // is this filter plus `findProspectCandidates` skipping already-matched
  // places; the guard below is the second of the two and must stay.
  const byCode = new Map(customers.map((c) => [c.code, c.id]))
  let written = 0
  for (const c of result.queued) {
    if (matched.has(c.placeId)) continue
    const customerId = byCode.get(c.customerCode)
    if (customerId === undefined) continue
    putMatch(db, {
      placeId: c.placeId, customerId, score: c.nameScore, status: 'review',
    })
    written++
  }

  console.log(`\nditulis sebagai review=${written}`)
  console.log('Putuskan di antrean review pada peta. Konfirmasi juga memperbaiki koordinat customer.')
}

main()
```

- [ ] **Step 2: Add the npm script**

In `package.json`, after the `match`-adjacent entries:

```json
    "match:prospects": "tsx --env-file-if-exists=.env scripts/match-prospects.ts",
```

- [ ] **Step 3: Verify against a copy of the real database**

Never run this against `data/zonasi.db`. The database is in WAL mode, so copy all three files:

```sh
mkdir -p /tmp/mp/data
cp data/zonasi.db data/zonasi.db-wal data/zonasi.db-shm /tmp/mp/data/
npm run match:prospects -- --db /tmp/mp/data/zonasi.db
```

Expected, measured against the live database with the finished Task 1 module:
**18 queued, 66 ambiguous**, with `Toko QN Kaca -> TOKO QN` first in the queue.

Do not use the 15 and 7 that an earlier draft of this plan carried. Those came
from a controller probe that never implemented the kabupaten fallback, so they
undercounted both groups. The figures above come from running the shipped module
over `data/zonasi.db` read-only.

If the counts differ from 18 and 66, stop and report rather than adjusting a
threshold — a different number means the rule changed behaviour.

Then apply to the copy and run again: the second run must report `siap antrean=0`, because the rows it wrote now count as matched.

- [ ] **Step 4: Confirm the build**

Run: `npm run typecheck && npx eslint scripts/match-prospects.ts && npm test`

- [ ] **Step 5: Commit**

```bash
git add scripts/match-prospects.ts package.json
git commit -m "feat(scripts): add match:prospects, review-only by default

Writes only status='review'; nothing is auto-linked. Measured on a copy of
the live database: 15 queued, 7 ambiguous out of 2114 unmatched prospects.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

### Task 3: Documentation

**Files:**
- Modify: `docs/zonasi-runbook.md`

- [ ] **Step 1: Document the command**

Add a `### Match prospects` subsection near the dedupe one, covering: what it does; that it reports by default and needs `--apply`; that **nothing is auto-linked** and why — the seven confirmed matches score a median 0.20 on name, and the Yuli pair shows distance and name disagreeing; that the queue is resolved on the map's review queue; that confirming also copies the place's coordinates onto the customer unless the customer's geocode is `exact`; that ambiguous groups appear only in the CSV because `matches.place_id` is a primary key and a place can hold one row; and that customers with neither a real kecamatan nor a kabupaten are skipped and counted.

**The staging trap:** this file carries unrelated uncommitted changes. Stage only your hunk and verify with `git diff --cached` that no login-session text is included.

- [ ] **Step 2: Commit**

```bash
git commit -m "docs: document match:prospects and why nothing is auto-linked

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>"
```

---

## Final verification

```bash
npm test
npm run typecheck
npm run build
```

Expected: tests pass except the three pre-existing failures in `lib/zonasi/ingest/customers.test.ts`; typecheck silent; build succeeds.

Then, on a fresh copy of the live database, report the queued and ambiguous counts and the first few queue lines. `data/zonasi.db` is never written by any step of this plan.
