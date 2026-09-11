import { describe, it, expect } from 'vitest'
import { newAttemptState, allowAttempt, LOGIN_LIMIT } from './throttle'

const T0 = 1_760_000_000_000

describe('allowAttempt', () => {
  it('allows up to the limit', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) {
      expect(allowAttempt(s, 'ip', T0)).toBe(true)
    }
  })

  it('blocks the attempt past the limit', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) allowAttempt(s, 'ip', T0)
    expect(allowAttempt(s, 'ip', T0)).toBe(false)
  })

  it('recovers once the window slides past', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) allowAttempt(s, 'ip', T0)
    expect(allowAttempt(s, 'ip', T0 + LOGIN_LIMIT.windowMs + 1)).toBe(true)
  })

  it('tracks each key separately', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) allowAttempt(s, 'ip-a', T0)
    expect(allowAttempt(s, 'ip-a', T0)).toBe(false)
    expect(allowAttempt(s, 'ip-b', T0)).toBe(true)
  })
})
