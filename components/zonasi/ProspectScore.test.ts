import { describe, it, expect } from 'vitest'
import { scoredOn } from './ProspectScore'

describe('scoredOn', () => {
  it('never prints a date it does not have', () => {
    expect(scoredOn(null)).toBeNull()
    expect(scoredOn(undefined)).toBeNull()
    expect(scoredOn('')).toBeNull()
    expect(scoredOn('not a date')).toBeNull()
  })

  it('formats a valid ISO timestamp', () => {
    expect(scoredOn('2026-10-22T08:00:00.000Z')).toMatch(/2026/)
  })
})
