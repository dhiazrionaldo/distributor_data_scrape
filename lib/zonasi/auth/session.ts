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

export function authSecret(): string {
  return process.env.AUTH_SECRET ?? 'dev-only-insecure-secret'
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
