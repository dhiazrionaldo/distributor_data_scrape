import { describe, it, expect } from 'vitest'
import { tradeOf, isShownOnMap, countsAsProspect } from './mapProspect'

describe('tradeOf', () => {
  // The scorer read the shop's name, its Google categories and its review
  // count. The scraped kind is only which search query happened to find it,
  // and on the live data the two disagree on a fifth of everything — in the
  // distributor group, on two thirds of it.
  it('believes the scorer over the search query that found the shop', () => {
    expect(tradeOf('retail', 'distributor')).toBe('distributor')
    expect(tradeOf('distributor', 'retail')).toBe('other')
    expect(tradeOf('distributor', 'not_glass')).toBe('other')
  })

  // A shop scraped today and not scored yet still has to go somewhere, and
  // the search query is the only evidence there is until the scorer runs.
  it('falls back to the scraped kind when nothing has scored the shop', () => {
    expect(tradeOf('distributor', null)).toBe('distributor')
    expect(tradeOf('processor', null)).toBe('processor')
    expect(tradeOf('retail', null)).toBe('other')
    expect(tradeOf('unknown', null)).toBe('other')
  })
})

describe('isShownOnMap', () => {
  it('draws distributors and processors', () => {
    expect(isShownOnMap('distributor')).toBe(true)
    expect(isShownOnMap('processor')).toBe(true)
  })

  // A retail shop buys from a distributor rather than from the factory, and a
  // shop the scorer says is not in glass at all is not a shop for this map.
  it('draws nothing else', () => {
    expect(isShownOnMap('other')).toBe(false)
  })
})

describe('countsAsProspect', () => {
  // MG sells to distributors. A processor is worth seeing — it is in the
  // trade and a salesperson may want to find it — but it is not an opening
  // for a distributor, so it must not inflate the number the territory
  // shading and the whitespace rule are built on.
  it('counts a distributor and nothing else', () => {
    expect(countsAsProspect('distributor')).toBe(true)
    expect(countsAsProspect('processor')).toBe(false)
    expect(countsAsProspect('other')).toBe(false)
  })
})
