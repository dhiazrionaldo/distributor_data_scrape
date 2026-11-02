import { describe, it, expect } from 'vitest'
import type { MarkerState } from '@/lib/zonasi/matchState'
import {
  hiddenFromMap, isVisitVerdict, validateVisitReason, VERDICT_LABEL,
  type VisitVerdict,
} from './verdict'

const CUSTOMER_STATES: MarkerState[] = [
  'customer-confirmed', 'customer-auto', 'customer-review',
]
const PROSPECT_STATES: MarkerState[] = ['prospect-rejected', 'prospect-none']
const VERDICTS: (VisitVerdict | null)[] = [null, 'layak', 'tidak_layak']

describe('hiddenFromMap', () => {
  // The whole matrix, because the one rule this feature must never break is
  // "a customer is always worth visiting": a customer vanishing from the map
  // would read as lost data, not as a judgement.
  it('never hides a customer, whatever the ruling says', () => {
    for (const state of CUSTOMER_STATES) {
      for (const verdict of VERDICTS) {
        expect(hiddenFromMap(state, verdict)).toBe(false)
      }
    }
  })

  it('hides a prospect only once a human ruled it unworthy', () => {
    for (const state of PROSPECT_STATES) {
      expect(hiddenFromMap(state, null)).toBe(false)
      expect(hiddenFromMap(state, 'layak')).toBe(false)
      expect(hiddenFromMap(state, 'tidak_layak')).toBe(true)
    }
  })
})

describe('isVisitVerdict', () => {
  it('accepts the two verdicts and nothing else', () => {
    expect(isVisitVerdict('layak')).toBe(true)
    expect(isVisitVerdict('tidak_layak')).toBe(true)
    expect(isVisitVerdict('belum')).toBe(false)
    expect(isVisitVerdict('')).toBe(false)
    expect(isVisitVerdict(null)).toBe(false)
    expect(isVisitVerdict(1)).toBe(false)
  })
})

describe('validateVisitReason', () => {
  it('demands a reason on both verdicts', () => {
    expect(validateVisitReason(null).ok).toBe(false)
    expect(validateVisitReason('').ok).toBe(false)
    expect(validateVisitReason('   ').ok).toBe(false)
  })

  it('trims what it keeps', () => {
    expect(validateVisitReason('  sudah tutup  ')).toEqual({
      ok: true, reason: 'sudah tutup',
    })
  })

  it('accepts 500 characters and refuses 501', () => {
    expect(validateVisitReason('a'.repeat(500)).ok).toBe(true)
    expect(validateVisitReason('a'.repeat(501)).ok).toBe(false)
  })

  // A File from FormData.get, or anything at all from a JSON body.
  it('refuses a non-string', () => {
    expect(validateVisitReason({ reason: 'x' }).ok).toBe(false)
  })
})

describe('VERDICT_LABEL', () => {
  it('names both verdicts in Indonesian', () => {
    expect(VERDICT_LABEL.layak).toBe('Layak dikunjungi')
    expect(VERDICT_LABEL.tidak_layak).toBe('Tidak layak dikunjungi')
  })
})
