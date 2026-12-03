import { describe, it, expect } from 'vitest'
import type { MatchRow } from '@/lib/zonasi/db/repository'
import type { MatchStatus } from '@/lib/zonasi/types'
import {
  markerStateOf, isCustomerState, isSuggestion, isUndecided, STATE_LABEL,
  type MarkerState,
} from './matchState'

function match(over: Partial<MatchRow> = {}): MatchRow {
  return {
    placeId: 'p1', customerId: 7, score: 0.9, status: 'auto',
    decidedAt: null, reason: null, ...over,
  }
}
const exists = (id: number) => id === 7
const noneExist = () => false

describe('markerStateOf', () => {
  it('is prospect-none with no match at all', () => {
    expect(markerStateOf(undefined, exists)).toBe('prospect-none')
  })

  it('is customer-confirmed when a human said yes', () => {
    expect(markerStateOf(match({ status: 'confirmed' }), exists)).toBe('customer-confirmed')
  })

  it('is customer-auto for the matcher own guess', () => {
    expect(markerStateOf(match({ status: 'auto' }), exists)).toBe('customer-auto')
  })

  it('is customer-review when the matcher asked for a look', () => {
    expect(markerStateOf(match({ status: 'review' }), exists)).toBe('customer-review')
  })

  it('is prospect-rejected when a human said no', () => {
    expect(markerStateOf(match({ status: 'rejected' }), exists)).toBe('prospect-rejected')
  })

  it('is prospect-none when the match names no customer', () => {
    expect(markerStateOf(match({ customerId: null }), exists)).toBe('prospect-none')
  })

  // A customer can be deleted while its match row survives. Today summary.ts's
  // tagFor would still call such a place a confirmed customer while its
  // isProspect calls it a prospect, so the place lands in both cards. One rule
  // cannot disagree with itself.
  it('is prospect-none when the named customer no longer exists', () => {
    expect(markerStateOf(match({ status: 'confirmed' }), noneExist)).toBe('prospect-none')
    expect(markerStateOf(match({ status: 'auto' }), noneExist)).toBe('prospect-none')
  })

  // rejected wins over a missing customer: a human said "not this one", and
  // that decision is about the place, not about the customer row.
  it('keeps prospect-rejected even when the customer is gone', () => {
    expect(markerStateOf(match({ status: 'rejected' }), noneExist)).toBe('prospect-rejected')
  })
})

describe('the derived predicates', () => {
  it('isCustomerState covers exactly the three customer states', () => {
    expect(isCustomerState('customer-confirmed')).toBe(true)
    expect(isCustomerState('customer-auto')).toBe(true)
    expect(isCustomerState('customer-review')).toBe(true)
    expect(isCustomerState('prospect-rejected')).toBe(false)
    expect(isCustomerState('prospect-none')).toBe(false)
  })

  it('isSuggestion is the matcher having a customer in mind, undecided', () => {
    expect(isSuggestion('customer-auto')).toBe(true)
    expect(isSuggestion('customer-review')).toBe(true)
    expect(isSuggestion('customer-confirmed')).toBe(false)
    expect(isSuggestion('prospect-none')).toBe(false)
  })

  it('isUndecided is everything no human has ruled on', () => {
    expect(isUndecided('customer-auto')).toBe(true)
    expect(isUndecided('customer-review')).toBe(true)
    expect(isUndecided('prospect-none')).toBe(true)
    expect(isUndecided('customer-confirmed')).toBe(false)
    expect(isUndecided('prospect-rejected')).toBe(false)
  })
})

// The test this whole module exists for. The map drew a customer when the
// status was in {auto, confirmed, review}; /manage decided the same thing by
// asking status !== 'rejected'. Those agree only because MatchStatus has
// exactly four members. This goes red the day somebody adds a fifth.
describe('the map rule and the /manage rule agree for every status', () => {
  // A table rather than an array: `satisfies Record<MatchStatus, …>` makes tsc
  // fail on a missing key, so adding a fifth status cannot slip through, and the
  // loop below then visits it automatically.
  const ALL = {
    auto: true, confirmed: true, rejected: true, review: true,
  } satisfies Record<MatchStatus, true>

  for (const status of Object.keys(ALL) as MatchStatus[]) {
    it(`agrees for status "${status}"`, () => {
      const m = match({ status })
      // The rule both surfaces used to implement separately. Stated once here,
      // then checked against the real function.
      const expectedCustomer = status !== 'rejected'
      expect(isCustomerState(markerStateOf(m, exists))).toBe(expectedCustomer)
    })
  }
})

describe('STATE_LABEL', () => {
  it('has Indonesian copy for every state', () => {
    const states: MarkerState[] = [
      'customer-confirmed', 'customer-auto', 'customer-review',
      'prospect-rejected', 'prospect-none',
    ]
    for (const s of states) expect(STATE_LABEL[s].length).toBeGreaterThan(0)
    expect(STATE_LABEL['customer-confirmed']).toBe('Kecocokan toko sudah dikonfirmasi')
    expect(STATE_LABEL['customer-auto']).toBe('Kemungkinan toko yang sama — belum dikonfirmasi')
    expect(STATE_LABEL['customer-review']).toBe('Perlu dicek apakah ini toko yang sama')
    expect(STATE_LABEL['prospect-rejected']).toBe('Sudah diperiksa: bukan toko yang dicocokkan')
    expect(STATE_LABEL['prospect-none']).toBe('Belum dicocokkan dengan data ERP atau kunjungan')
  })
})
