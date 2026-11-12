import { describe, it, expect, afterEach, vi } from 'vitest'
import { authSecret, sessionCookieOptions, MAX_AGE_SECONDS } from './session'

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

/**
 * These attributes are the difference between a login that sticks and one
 * that silently does not: a `Secure` cookie is dropped outright by the
 * browser over plain HTTP, so production behind a non-HTTPS reverse proxy
 * would bounce every operator straight back to the login form. Pinned here so
 * the login and the renewal path cannot drift apart on them either.
 */
describe('sessionCookieOptions', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('marks the cookie Secure in production', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ALLOW_INSECURE_SESSION_COOKIE', '')
    expect(sessionCookieOptions().secure).toBe(true)
  })

  it('leaves the cookie usable over plain HTTP in development', () => {
    vi.stubEnv('NODE_ENV', 'development')
    expect(sessionCookieOptions().secure).toBe(false)
  })

  it('keeps the cookie out of reach of client scripts, site-wide', () => {
    expect(sessionCookieOptions()).toMatchObject({
      httpOnly: true, sameSite: 'lax', path: '/', maxAge: MAX_AGE_SECONDS,
    })
  })
})

/**
 * The escape hatch for an internal deploy served over plain HTTP, where a
 * `Secure` cookie is dropped by the browser and the login silently never
 * sticks. It has to be opt-in and explicit: the default must stay safe, and
 * the only way to drop `Secure` is to say so in the environment.
 */
describe('sessionCookieOptions with ALLOW_INSECURE_SESSION_COOKIE', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('drops Secure in production when the deploy opts in with 1', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ALLOW_INSECURE_SESSION_COOKIE', '1')
    expect(sessionCookieOptions().secure).toBe(false)
  })

  it('accepts true as the opt-in, whatever the casing', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('ALLOW_INSECURE_SESSION_COOKIE', 'TRUE')
    expect(sessionCookieOptions().secure).toBe(false)
  })

  it('keeps Secure for a value that is not an opt-in', () => {
    // `=false` and `=0` read as "no" to a human, and an env var that turned
    // them into "yes" would strip Secure from a deploy that asked for it.
    vi.stubEnv('NODE_ENV', 'production')
    for (const value of ['false', '0', 'no', 'maybe', ' ']) {
      vi.stubEnv('ALLOW_INSECURE_SESSION_COOKIE', value)
      expect(sessionCookieOptions().secure).toBe(true)
    }
  })
})
