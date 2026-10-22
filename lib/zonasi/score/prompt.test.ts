import { describe, it, expect } from 'vitest'
import { RUBRIC, SCORE_SCHEMA, buildUserText } from './prompt'
import type { ScoreInput } from './contract'

const one: ScoreInput = {
  placeId: 'p1', name: 'CV SINAR TEMPERED', types: ['store'],
  rating: 4.5, ratingCount: 30, city: 'BANDUNG', address: 'JL MERDEKA 1',
  hasWebsite: true, hasPhone: false,
}

describe('buildUserText', () => {
  it('names every prospect it was given, by id', () => {
    const text = buildUserText([one, { ...one, placeId: 'p2', name: 'TOKO KACA' }])
    expect(text).toContain('p1')
    expect(text).toContain('p2')
    expect(text).toContain('CV SINAR TEMPERED')
  })

  it('sends contact details as presence, never as the value', () => {
    expect(buildUserText([one])).not.toContain('https')
  })
})

describe('RUBRIC', () => {
  it('forbids the model from guessing at customer coverage', () => {
    // Whitespace is what the map shading already encodes. A model that also
    // scored it would make one fact count twice.
    expect(RUBRIC.toLowerCase()).toContain('whitespace')
  })

  it('states that not_glass is an allowed answer', () => {
    expect(RUBRIC).toContain('not_glass')
  })
})

describe('SCORE_SCHEMA', () => {
  const item = (SCORE_SCHEMA.properties as {
    scores: { items: Record<string, unknown> }
  }).scores.items

  it('forbids extra properties on each score', () => {
    expect(item.additionalProperties).toBe(false)
  })

  it('requires all five keys on each score', () => {
    expect(item.required).toEqual([
      'id', 'business_type', 'type_confidence', 'visit_score', 'reason',
    ])
  })

  it('pins business_type to exactly the four types', () => {
    const props = item.properties as { business_type: { enum: string[] } }
    expect(props.business_type.enum).toEqual([
      'distributor', 'processor', 'retail', 'not_glass',
    ])
  })
})
