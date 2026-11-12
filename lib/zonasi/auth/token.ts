/**
 * Signed session token: sign/verify only, no framework imports.
 *
 * Pure by construction — the clock is a parameter — so this tests without
 * cookies or fake timers, the same discipline `analis/guard.ts` uses. Keeping
 * it free of `next/headers` / `next/navigation` also means vitest can import
 * it directly without tripping any server-only guard those modules carry.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export const SESSION_COOKIE = 'zonasi_session'
/** One working day of inactivity — `shouldRenew` keeps an active session alive. */
export const MAX_AGE_SECONDS = 8 * 60 * 60

export interface SessionPayload {
  sub: string
  exp: number
}

function hmac(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

/**
 * Half the window. Renewing earlier than this would put a `Set-Cookie` on
 * nearly every response for no gain; renewing later would leave too little
 * slack for a session to survive a quiet afternoon.
 */
export const RENEW_AFTER_SECONDS = MAX_AGE_SECONDS / 2

/**
 * Whether this session is close enough to its expiry to be re-signed.
 *
 * `exp` is fixed at login and nothing used to move it, so the window was an
 * absolute deadline: an operator who logged in at 08:00 was thrown back to
 * the login form at 16:00 mid-edit, with no warning and no saved work. Making
 * it slide turns those eight hours into an idle timeout instead, which is
 * what "one working day" was always meant to be.
 *
 * Pure and clock-as-parameter for the reason the rest of this file is: the
 * decision is testable without cookies or fake timers.
 */
export function shouldRenew(payload: SessionPayload, nowMs: number): boolean {
  return payload.exp - nowMs / 1000 < RENEW_AFTER_SECONDS
}

export function signSession(payload: SessionPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${hmac(body, secret)}`
}

/**
 * An unsigned `session=admin` cookie would be forgeable from the browser
 * console in one line, which would make the whole gate decorative. Hence the
 * signature, and hence timingSafeEqual rather than `===`.
 *
 * Must never throw: malformed base64, a missing or extra dot, non-JSON,
 * JSON that isn't an object, and wrong-typed or missing fields all resolve to
 * `null` rather than propagating an exception.
 */
export function verifySession(
  token: string | undefined, secret: string, nowMs: number,
): SessionPayload | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [body, sig] = parts
  if (!body || !sig) return null

  try {
    const expected = hmac(body, secret)
    const a = Buffer.from(sig)
    const b = Buffer.from(expected)
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null

    const parsed: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null) return null
    const payload = parsed as Record<string, unknown>
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null
    if (payload.exp * 1000 <= nowMs) return null
    return { sub: payload.sub, exp: payload.exp }
  } catch {
    return null
  }
}
