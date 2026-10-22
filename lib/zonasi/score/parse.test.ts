import { describe, it, expect } from 'vitest'
import { parseScores } from './parse'
import type { ScoreInput } from './contract'

function input(placeId: string): ScoreInput {
  return {
    placeId, name: 'KACA JAYA', types: [], rating: null, ratingCount: null,
    city: null, address: null, hasWebsite: false, hasPhone: false,
  }
}

const asked = [input('p1'), input('p2')]

function reply(scores: unknown[]): string {
  return JSON.stringify({ scores })
}

const good = {
  id: 'p1', business_type: 'processor',
  type_confidence: 82, visit_score: 71, reason: 'Nama menyebut tempered.',
}

describe('parseScores', () => {
  it('reads a well-formed reply', () => {
    expect(parseScores(reply([good]), asked)).toEqual([{
      placeId: 'p1', businessType: 'processor',
      typeConfidence: 82, visitScore: 71, reason: 'Nama menyebut tempered.',
    }])
  })

  it('drops an id that was never asked about', () => {
    expect(parseScores(reply([{ ...good, id: 'ghost' }]), asked)).toEqual([])
  })

  it('keeps the first entry when an id is answered twice', () => {
    const out = parseScores(reply([good, { ...good, visit_score: 9 }]), asked)
    expect(out).toHaveLength(1)
    expect(out[0].visitScore).toBe(71)
  })

  it('clamps numbers that fall outside 0-100', () => {
    const out = parseScores(reply([{ ...good, type_confidence: 140, visit_score: -5 }]), asked)
    expect(out[0].typeConfidence).toBe(100)
    expect(out[0].visitScore).toBe(0)
  })

  it('drops an entry with a business type outside the four', () => {
    expect(parseScores(reply([{ ...good, business_type: 'bengkel' }]), asked)).toEqual([])
  })

  it('drops an entry whose visit_score is null rather than scoring it 0', () => {
    expect(parseScores(reply([{ ...good, visit_score: null }]), asked)).toEqual([])
  })

  it('drops an entry whose type_confidence is not a number', () => {
    expect(parseScores(reply([{ ...good, type_confidence: 'abc' }]), asked)).toEqual([])
  })

  it('drops an entry whose visit_score is an empty string rather than scoring it 0', () => {
    expect(parseScores(reply([{ ...good, visit_score: '' }]), asked)).toEqual([])
  })

  it('drops an entry whose visit_score key is missing', () => {
    expect(parseScores(reply([{ ...good, visit_score: undefined }]), asked)).toEqual([])
  })

  it('drops an entry whose reason is empty', () => {
    expect(parseScores(reply([{ ...good, reason: '   ' }]), asked)).toEqual([])
  })

  it('returns nothing for malformed JSON rather than throwing', () => {
    expect(parseScores('not json at all', asked)).toEqual([])
  })

  it('returns nothing when the reply has no scores array', () => {
    expect(parseScores(JSON.stringify({ result: 'ok' }), asked)).toEqual([])
  })
})
