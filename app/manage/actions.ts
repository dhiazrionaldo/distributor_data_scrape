'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { timingSafeEqual } from 'node:crypto'
import { SESSION_COOKIE, MAX_AGE_SECONDS, signSession } from '@/lib/zonasi/auth/token'
import { authSecret, adminUser, adminPassword } from '@/lib/zonasi/auth/session'
import { newAttemptState, allowAttempt } from '@/lib/zonasi/auth/throttle'
import { clientKey } from '@/lib/zonasi/analis/guard'
import type { LoginState } from './types'

export type { LoginState }

// Module scope: one state per server process, same as the analis rate limiter.
const attempts = newAttemptState()

function sameSecret(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const head = await headers()
  const key = clientKey(head)

  if (!allowAttempt(attempts, key, Date.now())) {
    return { error: 'Terlalu banyak percobaan. Coba lagi dalam 15 menit.' }
  }

  const user = String(form.get('username') ?? '')
  const pass = String(form.get('password') ?? '')

  if (!sameSecret(user, adminUser()) || !sameSecret(pass, adminPassword())) {
    return { error: 'Username atau password salah.' }
  }

  const token = signSession(
    { sub: user, exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS },
    authSecret(),
  )

  const store = await cookies()
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: MAX_AGE_SECONDS,
  })

  redirect('/manage/customers')
}

export async function logout(): Promise<void> {
  const store = await cookies()
  store.delete(SESSION_COOKIE)
  redirect('/manage/login')
}
