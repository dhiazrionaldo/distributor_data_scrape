import { describe, it, expect } from 'vitest'
import { tagOf } from './tagging'
import type { MatchRow } from '@/lib/zonasi/db/repository'

function match(over: Partial<MatchRow>): MatchRow {
  return { placeId: 'P1', customerId: null, score: 0.9, status: 'auto', decidedAt: null, ...over }
}

describe('tagOf', () => {
  it('is belum when no match row exists', () => {
    expect(tagOf(undefined)).toBe('belum')
  })

  it('is pelanggan for a confirmed link', () => {
    expect(tagOf(match({ status: 'confirmed', customerId: 7 }))).toBe('pelanggan')
  })

  it('is prospek for a rejected link', () => {
    expect(tagOf(match({ status: 'rejected' }))).toBe('prospek')
  })

  it('treats an undecided auto or review match as belum', () => {
    // Only a human decision counts as a tag; the matcher's guess does not.
    expect(tagOf(match({ status: 'auto', customerId: 7 }))).toBe('belum')
    expect(tagOf(match({ status: 'review', customerId: 7 }))).toBe('belum')
  })
})
