/**
 * Which customer rows are the same shop recorded twice.
 *
 * Pure: it is handed rows and a corpus and returns pairs. Reading the database
 * is `scripts/dedupe-customers.ts`, and writing it is `./merge.ts`.
 */
import { metresBetween } from './link'
import { nameTokens, nameScore, addressScore, type Idf } from './nameScore'
import type { CustomerRow } from '@/lib/zonasi/db/repository'

/** Below this a pair is not worth a person's time, let alone a merge. */
export const CONFIRM_NAME_FLOOR = 0.45

/** Address containment at or above this corroborates an identical name. */
export const AUTO_ADDRESS_CONTAINMENT = 0.5

/**
 * Used only when neither row has a comparable address.
 *
 * Deliberately not an alternative route into auto when an address exists and
 * disagrees: `ANUGRAH JAYA` sits 3 m apart on two different streets, and
 * `CV. NATUNA GLASS` 3 m apart with `[CAMAN]` against `[JATIBENING]`. A
 * distance fallback that outranked the address would merge both.
 */
export const AUTO_FALLBACK_METRES = 50

/** Completeness is counted over these, and `name` is excluded: both rows have one. */
export const WINNER_FIELDS = [
  'addr1', 'addr2', 'addr3', 'city', 'postal', 'phone', 'lat', 'kecCode', 'kabCode',
] as const satisfies readonly (keyof CustomerRow)[]

export interface DuplicatePair {
  winner: CustomerRow
  loser: CustomerRow
  nameScore: number
  addressScore: number | null
  metres: number | null
  klass: 'auto' | 'confirm'
}

export function customerAddress(c: CustomerRow): string {
  return [c.addr1, c.addr2, c.addr3].filter(Boolean).join(' ')
}

export function filledFieldCount(c: CustomerRow): number {
  return WINNER_FIELDS.filter((f) => {
    const v = c[f]
    return v !== null && v !== undefined && v !== ''
  }).length
}

/** Order-independent identity of a name: sorted canonical tokens. */
export function canonicalNameKey(name: string): string {
  return [...nameTokens(name)].sort().join(' ')
}

/**
 * Which of two duplicate rows survives.
 *
 * The tiers are measured, not preferred. Completeness settles the four ERP
 * pairs; an attached match settles three more and spares a repoint; an exact
 * geocode settles the rest of the mixed cases. The code comparison is the one
 * that matters most in practice: every marketing-visit pair in the data ties
 * on all three tiers — six filled fields, no match, both exact — so without a
 * deterministic last resort the survivor depends on row order and two runs of
 * the same command could delete different rows.
 */
export function chooseWinner(
  a: CustomerRow, b: CustomerRow, linked: ReadonlySet<number>,
): [CustomerRow, CustomerRow] {
  const tiers: ((c: CustomerRow) => number)[] = [
    (c) => filledFieldCount(c),
    (c) => (linked.has(c.id) ? 1 : 0),
    (c) => (c.geocodeStatus === 'exact' ? 1 : 0),
  ]

  for (const tier of tiers) {
    const delta = tier(a) - tier(b)
    if (delta !== 0) return delta > 0 ? [a, b] : [b, a]
  }
  return a.code <= b.code ? [a, b] : [b, a]
}

function metresApart(a: CustomerRow, b: CustomerRow): number | null {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null
  return metresBetween(a.lat, a.lng, b.lat, b.lng)
}

/**
 * Candidate duplicate pairs, within a kecamatan, above the name floor.
 *
 * The kecamatan gate is the correctness rule, not an optimisation, for the
 * reason `findMatch`'s province gate exists: a generic trade name repeats
 * across the country and two of them must never collapse into one shop. It is
 * also the only co-location evidence worth having here, because 17% of ERP
 * rows share a coordinate with another ERP row — street-level geocodes pile up
 * on the same point.
 *
 * Quadratic within a kecamatan, which is cheap: 740 customers spread over
 * hundreds of kecamatan.
 */
export function findDuplicates(
  customers: readonly CustomerRow[],
  idf: Idf,
  linked: ReadonlySet<number>,
): DuplicatePair[] {
  const byKec = new Map<string, CustomerRow[]>()
  for (const c of customers) {
    if (!c.kecCode) continue
    const group = byKec.get(c.kecCode)
    if (group) group.push(c)
    else byKec.set(c.kecCode, [c])
  }

  const pairs: DuplicatePair[] = []
  for (const group of byKec.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const score = nameScore(group[i].nameNorm, group[j].nameNorm, idf)
        if (score < CONFIRM_NAME_FLOOR) continue

        const [winner, loser] = chooseWinner(group[i], group[j], linked)
        const address = addressScore(customerAddress(winner), customerAddress(loser))
        const metres = metresApart(winner, loser)

        const identical = canonicalNameKey(winner.name) === canonicalNameKey(loser.name)
        const corroborated = address === null
          ? metres !== null && metres <= AUTO_FALLBACK_METRES
          : address >= AUTO_ADDRESS_CONTAINMENT

        pairs.push({
          winner, loser, nameScore: score, addressScore: address, metres,
          klass: identical && corroborated ? 'auto' : 'confirm',
        })
      }
    }
  }
  return pairs
}
