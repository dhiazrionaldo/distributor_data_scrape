import { describe, it, expect } from 'vitest'
import { selectStale } from './select'
import { hashInput } from './input'
import { PROMPT_VERSION, type ScoreInput, type PlaceScoreRow } from './contract'

function input(placeId: string, name = 'KACA JAYA'): ScoreInput {
  return {
    placeId, name, types: ['store'], rating: null, ratingCount: null,
    city: 'BANDUNG', address: null, hasWebsite: false, hasPhone: false,
  }
}

function scored(i: ScoreInput, over: Partial<PlaceScoreRow> = {}): PlaceScoreRow {
  return {
    placeId: i.placeId, businessType: 'retail', typeConfidence: 50,
    visitScore: 50, reason: 'x', model: 'claude-opus-5-5',
    promptVersion: PROMPT_VERSION, inputHash: hashInput(i),
    scoredAt: '2026-10-22T00:00:00.000Z',
    ...over,
  }
}

describe('selectStale', () => {
  it('selects a place that has never been scored', () => {
    const a = input('p1')
    expect(selectStale([a], new Map(), 10)).toEqual([a])
  })

  it('skips a place whose stored hash and prompt version both match', () => {
    const a = input('p1')
    expect(selectStale([a], new Map([['p1', scored(a)]]), 10)).toEqual([])
  })

  it('selects a place whose input changed under it', () => {
    const before = input('p1')
    const after = input('p1', 'KACA JAYA TEMPERED')
    expect(selectStale([after], new Map([['p1', scored(before)]]), 10)).toEqual([after])
  })

  it('selects a place scored by an older prompt', () => {
    const a = input('p1')
    const old = scored(a, { promptVersion: PROMPT_VERSION - 1 })
    expect(selectStale([a], new Map([['p1', old]]), 10)).toEqual([a])
  })

  it('never returns more than the limit', () => {
    const all = [input('p1'), input('p2'), input('p3')]
    expect(selectStale(all, new Map(), 2)).toHaveLength(2)
  })

  it('skips a place scored by a newer prompt, even with a matching hash', () => {
    const a = input('p1')
    const newer = scored(a, { promptVersion: PROMPT_VERSION + 1 })
    expect(selectStale([a], new Map([['p1', newer]]), 10)).toEqual([])
  })

  it('skips a place scored by a newer prompt even when its input has since changed', () => {
    const before = input('p1')
    const after = input('p1', 'KACA JAYA TEMPERED')
    const newer = scored(before, { promptVersion: PROMPT_VERSION + 1 })
    expect(selectStale([after], new Map([['p1', newer]]), 10)).toEqual([])
  })

  it('selects everything when forced, fresh rows included', () => {
    const a = input('p1')
    expect(selectStale([a], new Map([['p1', scored(a)]]), 10, true)).toEqual([a])
  })
})
