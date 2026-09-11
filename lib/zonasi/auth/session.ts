/**
 * Framework-bound half of the session gate: cookies, env, and the redirect
 * for unauthenticated access. Pure sign/verify logic lives in `./token` so it
 * can be unit tested without `next/headers` / `next/navigation` at module
 * scope — see `token.ts` for why that split matters.
 */
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { SESSION_COOKIE, MAX_AGE_SECONDS, verifySession, type SessionPayload } from './token'

export { SESSION_COOKIE, MAX_AGE_SECONDS, type SessionPayload }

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

/** `cookies()` is async in Next 16 — always await it. */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies()
  return verifySession(store.get(SESSION_COOKIE)?.value, authSecret(), Date.now())
}

export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession()
  if (!session) redirect('/manage/login')
  return session
}
