import { describe, it, expect } from 'vitest'
import { BUSINESS_TYPE_LABEL, scoreBand, type BusinessType } from './contract'

describe('scoreBand', () => {
  // The bands are what the list and the card both call a score, so the
  // boundaries are pinned rather than left to whoever reads the numbers next.
  it('names the band at each boundary', () => {
    expect(scoreBand(100)).toBe('Prioritas tinggi')
    expect(scoreBand(70)).toBe('Prioritas tinggi')
    expect(scoreBand(69)).toBe('Prioritas sedang')
    expect(scoreBand(40)).toBe('Prioritas sedang')
    expect(scoreBand(39)).toBe('Prioritas rendah')
    expect(scoreBand(0)).toBe('Prioritas rendah')
  })
})

describe('BUSINESS_TYPE_LABEL', () => {
  it('labels every business type the model can answer', () => {
    const types: BusinessType[] = ['distributor', 'processor', 'retail', 'not_glass']
    for (const t of types) expect(BUSINESS_TYPE_LABEL[t]).toBeTruthy()
  })
})
