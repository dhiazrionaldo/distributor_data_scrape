import { describe, it, expect } from 'vitest'
import {
  resolveCustomerId, requiresReason, validateReason, validateReasonText, REASON_MAX,
} from './tagging'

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

describe('requiresReason', () => {
  // Only the rejection. Confirming a customer is corroborated by the customer
  // row it points at; a rejection points at nothing, so the sentence the
  // operator types is the only record of why.
  it('is true for a rejection and false for the rest', () => {
    expect(requiresReason('prospek')).toBe(true)
    expect(requiresReason('customer')).toBe(false)
    expect(requiresReason('belum')).toBe(false)
  })
})

describe('validateReason', () => {
  it('keeps a trimmed reason', () => {
    expect(validateReason('prospek', '  sudah tutup  ')).toEqual({
      ok: true, reason: 'sudah tutup',
    })
  })

  it('reads whitespace-only as no reason at all', () => {
    expect(validateReason('customer', '   \n ')).toEqual({ ok: true, reason: null })
  })

  it.each([
    ['an absent field', null],
    ['an undefined field', undefined],
    ['a File, which FormData.get can return', new File([], 'x.txt')],
  ])('accepts %s as no reason when the tag does not need one', (_label, raw) => {
    expect(validateReason('customer', raw)).toEqual({ ok: true, reason: null })
  })

  it('refuses a rejection with no reason', () => {
    const out = validateReason('prospek', '')
    expect(out.ok).toBe(false)
    expect(out.ok === false && out.error).toContain('Alasan')
  })

  it('refuses a reason longer than the column is meant to hold', () => {
    const out = validateReason('prospek', 'x'.repeat(REASON_MAX + 1))
    expect(out.ok).toBe(false)
    expect(out.ok === false && out.error).toContain('panjang')
  })

  it('accepts a reason of exactly the maximum length', () => {
    const at = 'x'.repeat(REASON_MAX)
    expect(validateReason('prospek', at)).toEqual({ ok: true, reason: at })
  })

  // 'belum' deletes the row, so there is nowhere left to keep a reason. Taking
  // one and dropping it silently would be worse than ignoring it outright.
  it('drops a reason given with "belum"', () => {
    expect(validateReason('belum', 'apa pun')).toEqual({ ok: true, reason: null })
  })
})

describe('validateReasonText', () => {
  it('reports the caller\'s missing-message when a reason is required', () => {
    expect(validateReasonText('', { required: true, missingError: 'kosong' }))
      .toEqual({ ok: false, error: 'kosong' })
  })

  it('falls back to a generic message when none is given', () => {
    expect(validateReasonText(null, { required: true })).toEqual({
      ok: false, error: 'Alasan wajib diisi.',
    })
  })

  it('accepts absence when not required, and still measures length', () => {
    expect(validateReasonText(null, { required: false })).toEqual({ ok: true, reason: null })
    expect(validateReasonText('x'.repeat(REASON_MAX + 1), { required: false }).ok).toBe(false)
  })
})
