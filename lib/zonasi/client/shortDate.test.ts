import { describe, it, expect } from 'vitest'
import { shortDate } from './shortDate'

describe('shortDate', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty string', ''],
    ['an unparseable string', 'not a date'],
  ])('is null for %s', (_label, iso) => {
    expect(shortDate(iso)).toBeNull()
  })

  it('formats a real timestamp in Indonesian', () => {
    expect(shortDate('2026-10-28T01:02:07.311Z')).toMatch(/2026/)
  })
})
