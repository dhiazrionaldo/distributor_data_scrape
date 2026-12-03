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
import type { CustomerRow, MatchRow, PlaceRow } from '@/lib/zonasi/db/repository'

/** Address containment at or above this corroborates a pair. */
export const PROSPECT_ADDRESS_FLOOR = 0.5

/** A candidate must be this close. The confirmed matches sit at 0-110 m. */
export const PROSPECT_MAX_METRES = 250

/**
 * The kabupaten gate, and only it, also asks for this much name agreement.
 *
 * That gate has no distance by construction — its customer sits at a regency
 * centre — so the 0.5 address floor is its only evidence, and on ERP address
 * lines that floor is reached by tokens like "JALAN", "KH" and a city name.
 * Measured on the 2026-11 run: of 21 candidates it queued, 15 scored exactly
 * 0.00 on name, and one of those matched a Palopo glass distributor to a
 * furniture shop, flipping that kecamatan from prospect to customer.
 *
 * Deliberately NOT applied to the kecamatan gate: there, proximity under
 * `PROSPECT_MAX_METRES` is the corroboration, and the seven human-confirmed
 * pairs in this database score a median of 0.20 on name — a floor there would
 * discard most of what the matcher is for.
 *
 * 0.3 keeps the three candidates of that run that a person would recognise
 * (1.00, 0.62, 0.53) and drops the other 18.
 */
export const PROSPECT_KAB_NAME_FLOOR = 0.3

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
  placeAddress: string | null
  customerCode: string
  customerName: string
  customerAddress: string | null
  nameScore: number
  addressScore: number
  metres: number | null
  gate: ProspectGate
}

/** A match row that already speaks for a customer, used to contest claims. */
export interface ExistingLink {
  customerCode: string
  placeId: string
  placeName: string
}

export interface ProspectGroup {
  placeId: string
  placeName: string
  /** Every candidate, best name first, so a report can show the alternatives. */
  candidates: ProspectCandidate[]
  reason: 'multiple' | 'rival' | 'customer-claimed'
  /** For `customer-claimed`: the other places speaking for that customer. */
  claimedBy?: string[]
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
  existingLinks: readonly ExistingLink[],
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
    placeId: p.placeId, placeName: p.name, placeAddress: p.address,
    customerCode: c.code, customerName: c.name, customerAddress: customerAddress(c),
    nameScore: nameScore(p.nameNorm, c.nameNorm, idf),
    addressScore: address,
    // A kabupaten-gate customer sits at a city centre, so a distance to it
    // would read as precise while measuring nothing about a shop.
    metres: gate === 'kabupaten' ? null : metresApart(p, c), gate,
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
        const cand = candidate(p, c, address, 'kabupaten')
        // No distance here, so the name has to carry some of the claim.
        if (cand.nameScore < PROSPECT_KAB_NAME_FLOOR) continue
        near.push(cand)
      }
    }

    if (near.length === 0) continue
    if (near.length > 1) {
      groups.push({
        placeId: p.placeId, placeName: p.name,
        candidates: near.sort(byName), reason: 'multiple',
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

  // Second pass: a customer that another place already speaks for cannot be
  // linked from here, because only one of them is that business. The claim
  // can come from this run or from a match row written earlier — the earlier
  // kind is the one a within-run count cannot see, and on live data it is the
  // majority of them.
  const claimants = new Map<string, ExistingLink[]>()
  const claim = (code: string, l: ExistingLink) =>
    claimants.set(code, [...(claimants.get(code) ?? []), l])

  for (const l of existingLinks) claim(l.customerCode, l)
  for (const a of accepted) {
    claim(a.customerCode, {
      customerCode: a.customerCode, placeId: a.placeId, placeName: a.placeName,
    })
  }
  for (const g of groups) {
    for (const c of g.candidates) {
      claim(c.customerCode, {
        customerCode: c.customerCode, placeId: g.placeId, placeName: g.placeName,
      })
    }
  }

  const queued: ProspectCandidate[] = []
  const claimed: ProspectGroup[] = []
  for (const a of accepted) {
    const all = claimants.get(a.customerCode) ?? []
    if (all.length === 1) {
      queued.push(a)
      continue
    }
    claimed.push({
      placeId: a.placeId, placeName: a.placeName,
      candidates: [a], reason: 'customer-claimed',
      // Naming the rivals is what makes this row actionable: sometimes the
      // prior link is the weak one and this candidate is the correction.
      claimedBy: all.filter((l) => l.placeId !== a.placeId).map((l) => l.placeName),
    })
  }

  return { queued: queued.sort(byName), ambiguous: [...groups, ...claimed], skippedCustomers }
}

/**
 * The links already in `matches`, as claims a candidate has to contest.
 *
 * Three kinds of row claim nothing, and each exclusion is load-bearing:
 *
 * A `rejected` row says this place is not that customer. It says nothing
 * about the customer being taken, so counting it would freeze a customer
 * whose only link was rejected out of the queue permanently.
 *
 * A row with no `customerId` names no customer to claim.
 *
 * A row whose customer no longer exists lost its claim along with the row it
 * pointed at. `listCustomers` omits customers a merge or an edit deleted, so
 * this is what stops a customer that is gone from holding a place hostage.
 */
export function linksFromMatches(
  matches: readonly MatchRow[],
  customers: readonly Pick<CustomerRow, 'id' | 'code'>[],
  places: readonly Pick<PlaceRow, 'placeId' | 'name'>[],
): ExistingLink[] {
  const codeById = new Map(customers.map((c) => [c.id, c.code]))
  const nameById = new Map(places.map((p) => [p.placeId, p.name]))

  const links: ExistingLink[] = []
  for (const m of matches) {
    if (m.customerId === null || m.status === 'rejected') continue
    const customerCode = codeById.get(m.customerId)
    if (customerCode === undefined) continue
    links.push({
      customerCode,
      placeId: m.placeId,
      // A place absent from the pool still claims its customer. Its id reads
      // worse in a report than its name, but dropping the claim would be the
      // bug this function exists to prevent.
      placeName: nameById.get(m.placeId) ?? m.placeId,
    })
  }
  return links
}
