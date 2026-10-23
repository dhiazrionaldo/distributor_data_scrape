import { describe, it, expect } from 'vitest'
import { toScoreInput, hashInput } from './input'
import type { PlaceRow } from '@/lib/zonasi/db/repository'

function place(over: Partial<PlaceRow> = {}): PlaceRow {
  return {
    id: 1, placeId: 'p1', name: 'CV SINAR KACA', nameNorm: 'CV SINAR KACA',
    address: 'JL MERDEKA 1', city: 'BANDUNG', provinceCode: 'jawa-barat',
    lat: -6.9, lng: 107.6, phone: '022-1234', website: 'https://x.test',
    rating: 4.5, ratingCount: 12, rawTypes: ['hardware_store', 'store'],
    kind: 'unknown', firstSeenAt: 'x', lastSeenAt: 'y',
    kabCode: null, kecCode: null, located: 'none',
    ...over,
  } as PlaceRow
}

describe('toScoreInput', () => {
  it('carries only the fields the model is shown, with types sorted', () => {
    expect(toScoreInput(place())).toEqual({
      placeId: 'p1',
      name: 'CV SINAR KACA',
      types: ['hardware_store', 'store'],
      rating: 4.5,
      ratingCount: 12,
      city: 'BANDUNG',
      address: 'JL MERDEKA 1',
      hasWebsite: true,
      hasPhone: true,
    })
  })

  it('reports absent contact details as false, not as the value', () => {
    const i = toScoreInput(place({ website: null, phone: null }))
    expect(i.hasWebsite).toBe(false)
    expect(i.hasPhone).toBe(false)
  })
})

describe('hashInput', () => {
  it('is stable across raw_types order', () => {
    const a = toScoreInput(place({ rawTypes: ['store', 'hardware_store'] }))
    const b = toScoreInput(place({ rawTypes: ['hardware_store', 'store'] }))
    expect(hashInput(a)).toBe(hashInput(b))
  })

  it('changes when a field the model sees changes', () => {
    const base = hashInput(toScoreInput(place()))
    expect(hashInput(toScoreInput(place({ name: 'CV SINAR KACA JAYA' })))).not.toBe(base)
  })

  it('ignores a rating change alone: the model is sent it, the hash is not keyed on it', () => {
    const base = hashInput(toScoreInput(place()))
    expect(hashInput(toScoreInput(place({ rating: 3.1 })))).toBe(base)
    expect(hashInput(toScoreInput(place({ rating: null })))).toBe(base)
  })

  it('moves when the review count crosses a bucket boundary, not inside one', () => {
    const h = (ratingCount: number | null) => hashInput(toScoreInput(place({ ratingCount })))
    // 0 / 1-9 / 10-49 / 50-199 / 200+
    expect(h(10)).toBe(h(49))
    expect(h(98)).toBe(h(99))
    expect(h(1)).toBe(h(9))
    expect(h(200)).toBe(h(5000))
    expect(h(0)).not.toBe(h(1))
    expect(h(9)).not.toBe(h(10))
    expect(h(49)).not.toBe(h(50))
    expect(h(199)).not.toBe(h(200))
    expect(h(null)).not.toBe(h(0))
  })

  it('ignores a change to a field the model never sees', () => {
    const base = hashInput(toScoreInput(place()))
    expect(hashInput(toScoreInput(place({ lat: 1, lastSeenAt: 'z' })))).toBe(base)
  })
})
