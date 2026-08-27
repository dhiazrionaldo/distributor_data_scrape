import { describe, it, expect } from 'vitest'
import { presenceOf } from './summarize'

describe('presenceOf', () => {
  it('reports an empty area', () => {
    expect(presenceOf(0, 0)).toBe('none')
  })

  it('reports customers only', () => {
    expect(presenceOf(3, 0)).toBe('customer')
  })

  it('reports prospects only', () => {
    expect(presenceOf(0, 5)).toBe('prospect')
  })

  it('reports both', () => {
    expect(presenceOf(2, 9)).toBe('both')
  })

  it('agrees with the whitespace definition', () => {
    // Whitespace is exactly the prospect-only case, so the two must never
    // disagree — the fill is what communicates it now.
    for (const [c, p] of [[0, 0], [0, 4], [4, 0], [4, 4]] as const) {
      const whitespace = p > 0 && c === 0
      expect(presenceOf(c, p) === 'prospect').toBe(whitespace)
    }
  })
})
