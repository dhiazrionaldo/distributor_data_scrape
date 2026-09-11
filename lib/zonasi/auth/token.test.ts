import { describe, it, expect } from 'vitest'
import { signSession, verifySession, MAX_AGE_SECONDS } from './token'

const SECRET = 'test-secret'
const NOW = 1_760_000_000_000

function freshToken(sub = 'admin'): string {
  return signSession({ sub, exp: Math.floor(NOW / 1000) + MAX_AGE_SECONDS }, SECRET)
}

describe('signSession / verifySession', () => {
  it('round-trips a payload', () => {
    const out = verifySession(freshToken(), SECRET, NOW)
    expect(out?.sub).toBe('admin')
  })

  it('rejects a tampered payload', () => {
    // The whole point of signing: a forged cookie must not authenticate.
    const token = freshToken()
    const forged = Buffer.from(JSON.stringify({ sub: 'root', exp: 9e9 })).toString('base64url')
      + '.' + token.split('.')[1]
    expect(verifySession(forged, SECRET, NOW)).toBeNull()
  })

  it('rejects a token signed with a different secret', () => {
    expect(verifySession(freshToken(), 'other-secret', NOW)).toBeNull()
  })

  it('rejects an expired token', () => {
    const expired = signSession({ sub: 'admin', exp: Math.floor(NOW / 1000) - 1 }, SECRET)
    expect(verifySession(expired, SECRET, NOW)).toBeNull()
  })

  it('rejects malformed and missing input without throwing', () => {
    expect(verifySession(undefined, SECRET, NOW)).toBeNull()
    expect(verifySession('', SECRET, NOW)).toBeNull()
    expect(verifySession('no-dot', SECRET, NOW)).toBeNull()
    expect(verifySession('a.b.c', SECRET, NOW)).toBeNull()
    expect(verifySession('!!!.###', SECRET, NOW)).toBeNull()
  })
})
