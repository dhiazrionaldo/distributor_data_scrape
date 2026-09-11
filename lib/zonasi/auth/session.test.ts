import { describe, it, expect, afterEach, vi } from 'vitest'
import { authSecret } from './session'

/**
 * `authSecret` is the only piece of `session.ts` that needs its own test
 * (the rest is either re-exported from `./token`, already covered there, or
 * a thin cookie/redirect wrapper not worth mocking `next/headers` for).
 *
 * Importing `./session` directly works fine under this project's vitest
 * config — `next/headers` / `next/navigation` do not trip a server-only
 * guard at module scope here — so there was no need to relocate
 * `authSecret` into a separate framework-free module for testability.
 *
 * `NODE_ENV` is typed `readonly` by Next's global env types, so direct
 * assignment fails `tsc`. `vi.stubEnv` sidesteps that and `vi.unstubAllEnvs`
 * restores both `NODE_ENV` and `AUTH_SECRET` after every test, so nothing
 * leaks into the rest of the suite.
 */
describe('authSecret', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('throws in production when AUTH_SECRET is unset', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AUTH_SECRET', '')
    expect(() => authSecret()).toThrow(/AUTH_SECRET/)
  })

  it('returns the dev fallback in development when AUTH_SECRET is unset', () => {
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('AUTH_SECRET', '')
    expect(authSecret()).toBe('dev-only-insecure-secret')
  })

  it('returns the env value in production when AUTH_SECRET is set', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AUTH_SECRET', 'a-real-production-secret')
    expect(authSecret()).toBe('a-real-production-secret')
  })
})
