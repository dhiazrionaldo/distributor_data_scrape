import { describe, it, expect } from 'vitest'
import { tagOf, resolveCustomerId } from './tagging'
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

describe('resolveCustomerId', () => {
  const known = new Set([1, 7, 42])

  // form.get('customerId') is null when the field is absent and '' when
  // present but empty. Number(null) === 0 and Number('') === 0, and a bare
  // Number.isFinite(0) check lets both through — this is the regression the
  // rest of this suite guards against.
  it.each([
    ['absent field (null)', null],
    ['empty field', ''],
    ['the string zero', '0'],
    ['the number zero', 0],
    ['a negative id', -1],
    ['a non-integer', 1.5],
    ['a non-numeric string', 'abc'],
    ['NaN', NaN],
  ])('is null for %s', (_label, raw) => {
    expect(resolveCustomerId(raw, known)).toBeNull()
  })

  it('is null for a well-formed id that is not in the known set', () => {
    expect(resolveCustomerId(99999, known)).toBeNull()
    expect(resolveCustomerId('99999', known)).toBeNull()
  })

  it('returns the number for a valid id that is in the set', () => {
    expect(resolveCustomerId(7, known)).toBe(7)
    expect(resolveCustomerId('7', known)).toBe(7)
  })

  it('also accepts a plain array of ids', () => {
    expect(resolveCustomerId(7, [1, 7, 42])).toBe(7)
    expect(resolveCustomerId(99999, [1, 7, 42])).toBeNull()
  })
})
