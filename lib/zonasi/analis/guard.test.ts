import { describe, it, expect } from 'vitest'
import { newRateState, clientKey, allowRequest, trimHistory } from './guard'
import { RATE_LIMIT, MAX_HISTORY, type ChatMessage } from './contract'

describe('clientKey', () => {
  it('takes the first x-forwarded-for entry', () => {
    const h = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })
    expect(clientKey(h)).toBe('203.0.113.7')
  })

  it('falls back to local when the header is absent', () => {
    expect(clientKey(new Headers())).toBe('local')
  })
})

describe('allowRequest', () => {
  it('allows up to the cap inside one window', () => {
    const state = newRateState()
    for (let i = 0; i < RATE_LIMIT.max; i++) {
      expect(allowRequest(state, 'a', 1000)).toBe(true)
    }
    expect(allowRequest(state, 'a', 1000)).toBe(false)
  })

  it('counts each key separately', () => {
    const state = newRateState()
    for (let i = 0; i < RATE_LIMIT.max; i++) allowRequest(state, 'a', 1000)
    expect(allowRequest(state, 'b', 1000)).toBe(true)
  })

  it('slides the window', () => {
    const state = newRateState()
    for (let i = 0; i < RATE_LIMIT.max; i++) allowRequest(state, 'a', 1000)
    expect(allowRequest(state, 'a', 1000)).toBe(false)
    expect(allowRequest(state, 'a', 1000 + RATE_LIMIT.windowMs + 1)).toBe(true)
  })
})

describe('trimHistory', () => {
  const user = (n: number): ChatMessage => ({ role: 'user', content: `u${n}` })
  const bot = (n: number): ChatMessage => ({ role: 'assistant', content: `a${n}` })

  it('keeps everything when under the cap', () => {
    const msgs = [user(1), bot(1)]
    expect(trimHistory(msgs)).toEqual(msgs)
  })

  it('keeps the most recent messages', () => {
    const msgs = Array.from({ length: MAX_HISTORY + 6 }, (_, i) =>
      i % 2 === 0 ? user(i) : bot(i),
    )
    const out = trimHistory(msgs)
    expect(out.length).toBeLessThanOrEqual(MAX_HISTORY)
    expect(out[out.length - 1]).toEqual(msgs[msgs.length - 1])
  })

  // The API rejects a history that opens on an assistant turn, and slicing
  // the tail can easily land on one.
  it('never starts on an assistant turn', () => {
    const msgs = Array.from({ length: MAX_HISTORY + 4 }, (_, i) =>
      i % 2 === 0 ? bot(i) : user(i),
    )
    const result = trimHistory(msgs)
    expect(result).not.toHaveLength(0)
    expect(result[0].role).toBe('user')
    expect(result.length).toBeLessThan(msgs.slice(-MAX_HISTORY).length)
  })

  it('returns empty rather than an assistant-only history', () => {
    expect(trimHistory([bot(1)])).toEqual([])
  })
})
