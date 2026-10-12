'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { timingSafeEqual } from 'node:crypto'
import { SESSION_COOKIE, MAX_AGE_SECONDS, signSession } from '@/lib/zonasi/auth/token'
import { authSecret, adminUser, adminPassword, requireSession } from '@/lib/zonasi/auth/session'
import { newAttemptState, allowAttempt } from '@/lib/zonasi/auth/throttle'
import { clientKey } from '@/lib/zonasi/analis/guard'
import { getDb } from '@/lib/zonasi/db/connection'
import { putCustomerEdit, clearCustomerEdit, putPlaceEdit, clearPlaceEdit } from '@/lib/zonasi/db/overlay'
import {
  createCustomer, updateManualCustomer, deleteCustomer, isManual, deletePlace,
} from '@/lib/zonasi/manage/records'
import { resolveProvince } from '@/lib/zonasi/provinces'
import { listCustomers, putMatch } from '@/lib/zonasi/db/repository'
import { resolveCustomerId } from '@/lib/zonasi/manage/tagging'
import type { LoginState, FormState } from './types'

export type { LoginState, FormState }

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
    return { error: 'Nama pengguna atau kata sandi salah.' }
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

function num(form: FormData, key: string): number | null {
  const raw = String(form.get(key) ?? '').trim()
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function str(form: FormData, key: string): string | null {
  const raw = String(form.get(key) ?? '').trim()
  return raw.length ? raw : null
}

/** Indonesia's bounding box, generously rounded. */
function inIndonesia(lat: number, lng: number): boolean {
  return lat >= -11.5 && lat <= 6.5 && lng >= 94.5 && lng <= 141.5
}

export async function saveCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  await requireSession()

  const name = str(form, 'name')
  const city = str(form, 'city')
  if (!name) return { ok: false, error: 'Nama wajib diisi.' }
  if (!city) return { ok: false, error: 'Kota wajib diisi.' }

  const province = resolveProvince(str(form, 'provinceCode') ?? city)
  if (!province) {
    return { ok: false, error: 'Provinsi wajib diisi.' }
  }

  const lat = num(form, 'lat')
  const lng = num(form, 'lng')
  if ((lat === null) !== (lng === null)) {
    return { ok: false, error: 'Isi latitude dan longitude, atau kosongkan keduanya.' }
  }
  if (lat !== null && lng !== null && !inIndonesia(lat, lng)) {
    return { ok: false, error: 'Koordinat di luar wilayah Indonesia.' }
  }

  const db = getDb()
  const code = str(form, 'code')
  const patch = {
    title: str(form, 'title'),
    name, city, provinceCode: province,
    addr1: str(form, 'addr1'), addr2: str(form, 'addr2'), addr3: str(form, 'addr3'),
    postal: str(form, 'postal'), phone: str(form, 'phone'),
    lat, lng,
  }

  if (!code) {
    createCustomer(db, patch)
  } else if (isManual(code)) {
    // No machine source to defend against, so write the base row directly.
    // Keeping the overlay purely about defending against ingest and sweep
    // means an M- row never needs a "revert to ERP" it has no ERP value for.
    updateManualCustomer(db, code, patch)
  } else {
    putCustomerEdit(db, code, patch)
  }

  revalidatePath('/manage/customers')
  revalidatePath('/')
  return { ok: true, error: null }
}

export async function removeCustomer(form: FormData): Promise<void> {
  await requireSession()
  const code = String(form.get('code') ?? '')
  if (code) deleteCustomer(getDb(), code)
  revalidatePath('/manage/customers')
  revalidatePath('/')
}

export async function revertCustomer(form: FormData): Promise<void> {
  await requireSession()
  const code = String(form.get('code') ?? '')
  if (code) clearCustomerEdit(getDb(), code)
  revalidatePath('/manage/customers')
  revalidatePath('/')
}

/** For the tagging combobox in Task 9. */
export async function searchCustomers(q: string): Promise<{ id: number; code: string; name: string }[]> {
  await requireSession()
  const needle = q.trim().toLowerCase()
  return listCustomers(getDb())
    .filter((c) => !needle || c.name.toLowerCase().includes(needle))
    .slice(0, 20)
    .map((c) => ({ id: c.id, code: c.code, name: c.name }))
}

export async function savePlace(_prev: FormState, form: FormData): Promise<FormState> {
  await requireSession()

  const placeId = str(form, 'placeId')
  if (!placeId) return { ok: false, error: 'Data tidak lengkap. Muat ulang halaman.' }

  const name = str(form, 'name')
  if (!name) return { ok: false, error: 'Nama wajib diisi.' }

  const city = str(form, 'city')
  const province = resolveProvince(str(form, 'provinceCode') ?? city ?? '')
  if (!province) return { ok: false, error: 'Provinsi wajib diisi.' }

  const kind = String(form.get('kind') ?? 'unknown')
  if (kind !== 'distributor' && kind !== 'processor' && kind !== 'retail' && kind !== 'unknown') {
    return { ok: false, error: 'Jenis usaha tidak valid.' }
  }

  const lat = num(form, 'lat')
  const lng = num(form, 'lng')
  if (lat === null || lng === null) {
    return { ok: false, error: 'Latitude dan longitude wajib diisi.' }
  }
  if (!inIndonesia(lat, lng)) {
    return { ok: false, error: 'Koordinat di luar wilayah Indonesia.' }
  }

  putPlaceEdit(getDb(), placeId, {
    name, address: str(form, 'address'), city,
    provinceCode: province, kind, lat, lng,
  })

  revalidatePath('/manage/places')
  revalidatePath('/')
  return { ok: true, error: null }
}

export async function removePlace(form: FormData): Promise<void> {
  await requireSession()
  const placeId = String(form.get('placeId') ?? '')
  if (placeId) deletePlace(getDb(), placeId)
  revalidatePath('/manage/places')
  revalidatePath('/')
}

export async function revertPlace(form: FormData): Promise<void> {
  await requireSession()
  const placeId = String(form.get('placeId') ?? '')
  if (placeId) clearPlaceEdit(getDb(), placeId)
  revalidatePath('/manage/places')
  revalidatePath('/')
}

/**
 * Tagging reuses the existing `matches` table rather than inventing a new
 * one: a human decision here is exactly what `status: 'confirmed' |
 * 'rejected'` already means, and `runScrape.ts` already refuses to revisit a
 * human decision.
 */
export async function setTag(form: FormData): Promise<void> {
  await requireSession()
  const placeId = String(form.get('placeId') ?? '')
  const tag = String(form.get('tag') ?? '')
  if (!placeId) return

  const db = getDb()
  if (tag === 'customer') {
    // Validated against real customer ids, not just "is a finite number":
    // Number(null) and Number('') both coerce to 0, and a stale or typo'd id
    // would otherwise write a match the map (customerById.get miss) and
    // /manage/places (tagOf only looks at status) disagree about.
    const customerId = resolveCustomerId(
      form.get('customerId'),
      listCustomers(db).map((c) => c.id),
    )
    if (customerId === null) return
    // score 1: a human said so, which outranks any similarity number.
    putMatch(db, { placeId, customerId, score: 1, status: 'confirmed' })
  } else if (tag === 'prospek') {
    putMatch(db, { placeId, customerId: null, score: 1, status: 'rejected' })
  } else {
    db.prepare('DELETE FROM matches WHERE place_id = ?').run(placeId)
  }

  revalidatePath('/manage/places')
  revalidatePath('/')
}
