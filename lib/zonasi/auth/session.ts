/**
 * Framework-bound half of the session gate: cookies, env, and the redirect
 * for unauthenticated access. Pure sign/verify logic lives in `./token` so it
 * can be unit tested without `next/headers` / `next/navigation` at module
 * scope — see `token.ts` for why that split matters.
 */
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import {
  SESSION_COOKIE, MAX_AGE_SECONDS, signSession, verifySession, shouldRenew,
  type SessionPayload,
} from './token'

export { SESSION_COOKIE, MAX_AGE_SECONDS, type SessionPayload }

type CookieStore = Awaited<ReturnType<typeof cookies>>

/**
 * Whether this deploy has explicitly asked for a session cookie without the
 * `Secure` attribute, because it is served over plain HTTP.
 *
 * Only `1` and `true` count. Reading it as a plain truthiness check would turn
 * `ALLOW_INSECURE_SESSION_COOKIE=false` — which any operator would read as
 * "no" — into an opt-in, and strip `Secure` from a deploy that asked to keep
 * it. Anything else, including a blank value, leaves the default alone.
 */
function allowsInsecureCookie(): boolean {
  const raw = process.env.ALLOW_INSECURE_SESSION_COOKIE?.trim().toLowerCase()
  return raw === '1' || raw === 'true'
}

/**
 * The attributes the session cookie is written with, in one place because
 * login and renewal must agree on every one of them: a renewal that forgot
 * `path: '/'` would silently shadow the real cookie with a narrower one, and
 * one that forgot `httpOnly` would hand the session to any script on the page.
 *
 * `secure` is the attribute to remember when a deploy cannot hold a login at
 * all. Browsers refuse to store a `Secure` cookie that arrives over plain HTTP
 * (`localhost` excepted), so on an HTTP deploy the login form accepts the
 * password, sets a cookie the browser throws away, and the next request lands
 * back on the login form with nothing to show for it. HTTPS is the answer that
 * keeps the session off the wire; `ALLOW_INSECURE_SESSION_COOKIE` is the
 * answer for an internal deploy that has no certificate, and it is opt-in
 * precisely because the trade — the session cookie, and the password that
 * earned it, travelling in the clear — is the operator's to accept, not this
 * module's to assume. See docs/zonasi-runbook.md.
 */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: process.env.NODE_ENV === 'production' && !allowsInsecureCookie(),
    maxAge: MAX_AGE_SECONDS,
  }
}

/**
 * The dev fallback must never leak into production: it is a fixed, publicly
 * readable string (it's right here in the source), so a production deploy
 * that relies on it would let anyone who knows it mint a valid `admin`
 * session without ever touching the login form or its throttle.
 */
export function authSecret(): string {
  const secret = process.env.AUTH_SECRET
  if (secret) return secret
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'AUTH_SECRET is not set. Set the AUTH_SECRET environment variable before ' +
      'deploying to production — without it, /manage session cookies are all ' +
      'signed with a hardcoded fallback secret and can be forged by anyone who ' +
      'knows it.',
    )
  }
  return 'dev-only-insecure-secret'
}
export function adminUser(): string {
  return process.env.ADMIN_USER ?? 'admin'
}
export function adminPassword(): string {
  return process.env.ADMIN_PASSWORD ?? '123'
}

/**
 * Pushes the expiry of an already-valid session back out to a full window.
 *
 * Only writes once the session is past `RENEW_AFTER_SECONDS`, so a burst of
 * requests does not put a `Set-Cookie` on every response.
 *
 * The `try` is not defensive padding. Next only allows `Set-Cookie` from a
 * Server Function or a Route Handler, and sessions are also read while a page
 * renders — the /manage layout and the public map both do it — where `.set`
 * throws by design. Letting that throw would turn a page load into an error
 * for the sake of a cookie refresh, so a render leaves the cookie alone and
 * the operator's next action or review-queue POST renews it instead. Safe to
 * swallow because nothing downstream depends on the write: the session that
 * was just verified is returned either way.
 */
function renewSession(store: CookieStore, session: SessionPayload): void {
  if (!shouldRenew(session, Date.now())) return
  const token = signSession(
    { sub: session.sub, exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS },
    authSecret(),
  )
  try {
    store.set(SESSION_COOKIE, token, sessionCookieOptions())
  } catch {
    // Render path — see above.
  }
}

/**
 * `cookies()` is async in Next 16 — always await it.
 *
 * Renews here rather than in `requireSession` so that both doors into a
 * signed-in action keep the session alive: /manage goes through
 * `requireSession`, but the map's review queue POSTs to /api/match, which
 * gates on this function directly. Renewing only in the /manage half would
 * still log out a reviewer who spent the afternoon in the map.
 */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies()
  const session = verifySession(store.get(SESSION_COOKIE)?.value, authSecret(), Date.now())
  if (session) renewSession(store, session)
  return session
}

export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession()
  if (!session) redirect('/manage/login')
  return session
}
