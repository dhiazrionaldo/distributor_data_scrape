'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { timingSafeEqual } from 'node:crypto'
import { SESSION_COOKIE, MAX_AGE_SECONDS, signSession } from '@/lib/zonasi/auth/token'
import {
  authSecret, adminUser, adminPassword, requireSession, sessionCookieOptions,
} from '@/lib/zonasi/auth/session'
import { newAttemptState, allowAttempt } from '@/lib/zonasi/auth/throttle'
import { clientKey } from '@/lib/zonasi/analis/guard'
import { getDb } from '@/lib/zonasi/db/connection'
import { putCustomerEdit, clearCustomerEdit, putPlaceEdit, clearPlaceEdit } from '@/lib/zonasi/db/overlay'
import {
  createCustomer, updateManualCustomer, deleteCustomer, isManual, deletePlace,
} from '@/lib/zonasi/manage/records'
import { resolveProvince } from '@/lib/zonasi/provinces'
import { readCustomerInput, inIndonesia } from '@/lib/zonasi/manage/customerForm'
import { confirmMatch, registerAsCustomer } from '@/lib/zonasi/manage/confirm'
import {
  listCustomers, getMatch, putMatch, getCustomerMerge,
  putVisitRulings, listVisitRulingHistory, listPlaces, type VisitRulingRow,
} from '@/lib/zonasi/db/repository'
import { mergeCustomers } from '@/lib/zonasi/match/merge'
import { isVisitVerdict, validateVisitReason } from '@/lib/zonasi/visit/verdict'
import {
  resolveCustomerId, validateReason, type TagChoice, type TagResult,
} from '@/lib/zonasi/manage/tagging'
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
  // Shared with the renewal in `getSession`: if these two ever disagreed on
  // `path` or `secure`, a renewal would quietly shadow or drop the login.
  store.set(SESSION_COOKIE, token, sessionCookieOptions())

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

export async function saveCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  await requireSession()

  // The same five checks `registerCustomer` applies, read from one place so
  // the two screens cannot disagree about whether a row is saveable.
  const read = readCustomerInput(form)
  if (!read.ok) return { ok: false, error: read.error }
  const patch = read.input

  const db = getDb()
  const code = str(form, 'code')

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

function isTagChoice(v: string): v is TagChoice {
  return v === 'customer' || v === 'prospek' || v === 'belum'
}

/**
 * Tagging reuses the existing `matches` table rather than inventing a new
 * one: a human decision here is exactly what `status: 'confirmed' |
 * 'rejected'` already means, and `runScrape.ts` already refuses to revisit a
 * human decision.
 *
 * Returns the outcome rather than `void`. Every early return below is a case
 * where nothing was written, and while this returned nothing the caller
 * toasted "Ditandai sebagai Customer" over all of them — the one failure mode
 * an operator cannot see for themselves.
 */
export async function setTag(form: FormData): Promise<TagResult> {
  await requireSession()
  const placeId = String(form.get('placeId') ?? '')
  const tag = String(form.get('tag') ?? '')
  if (!placeId) return { ok: false, error: 'Data tidak lengkap. Muat ulang halaman.' }
  if (!isTagChoice(tag)) return { ok: false, error: 'Pilihan penanda tidak dikenal.' }

  const checked = validateReason(tag, form.get('reason'))
  if (!checked.ok) return checked

  const db = getDb()
  if (tag === 'customer') {
    // Validated against real customer ids, not just "is a finite number":
    // Number(null) and Number('') both coerce to 0, and a stale or typo'd id
    // would otherwise write a match the map (customerById.get miss) and
    // /manage/places (which asks markerStateOf) disagree about.
    const customerId = resolveCustomerId(
      form.get('customerId'),
      listCustomers(db).map((c) => c.id),
    )
    if (customerId === null) {
      return { ok: false, error: 'Customer tidak ditemukan. Muat ulang halaman.' }
    }
    // Not a bare putMatch any more. Confirming is also a statement about the
    // customer row — it gets the exact point the scrape has and the geocoder
    // never found — and `confirmMatch` is shared with the map's review queue so
    // the two doors into this decision do the same thing.
    const res = confirmMatch(db, { placeId, customerId, reason: checked.reason })
    if (!res.ok) return res
  } else if (tag === 'prospek') {
    // Carry the customer forward instead of blanking it. The operator has just
    // said this place is not that customer, and "not PT Kaca" is a more useful
    // record than "not anybody" — it is what the reason is written against.
    // markerStateOf answers 'prospect-rejected' before it looks at the
    // customer, so no status anywhere changes because of this.
    putMatch(db, {
      placeId, customerId: getMatch(db, placeId)?.customerId ?? null,
      score: 1, status: 'rejected', reason: checked.reason,
    })
  } else {
    // The reason goes with the row: there is no decision left to explain.
    db.prepare('DELETE FROM matches WHERE place_id = ?').run(placeId)
  }

  revalidatePath('/manage/places')
  // A confirmation can now change a customer row (its coordinates, a phone the
  // ERP never had), so the Data Customer screen is stale after this too.
  revalidatePath('/manage/customers')
  revalidatePath('/')
  return { ok: true }
}

/**
 * Registers a prospect as a Customer MGF in its own right.
 *
 * The other half of `setTag`'s `customer` branch, and the half that was
 * missing: that branch points a place at a customer the database already
 * holds, so marking places as customers all day never moved the count on
 * /manage/customers. This one creates the row — an `M-` customer built from
 * the values the operator confirmed in the dialog — and then links the place
 * to it, so the place stops being a prospect by the same rule as before.
 *
 * Shaped for `useActionState` like `saveCustomer`, because the dialog is a
 * form with field-level problems to report, not a one-click decision.
 */
export async function registerCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  await requireSession()

  const placeId = str(form, 'placeId')
  if (!placeId) return { ok: false, error: 'Data tidak lengkap. Muat ulang halaman.' }

  // 'customer' rather than a literal: the reason is optional for a
  // confirmation and `requiresReason` is the one place that decides so.
  const checked = validateReason('customer', form.get('reason'))
  if (!checked.ok) return { ok: false, error: checked.error }

  const read = readCustomerInput(form)
  if (!read.ok) return { ok: false, error: read.error }

  const res = registerAsCustomer(getDb(), {
    placeId, input: read.input, reason: checked.reason,
  })
  if (!res.ok) return { ok: false, error: res.error }

  revalidatePath('/manage/places')
  revalidatePath('/manage/customers')
  revalidatePath('/')
  return { ok: true, error: null }
}

/**
 * Records one visit ruling, or the same ruling over a whole selection.
 *
 * `placeId` may appear more than once in the form: the selection bar sets one
 * entry per selected row, and they are written in a single transaction under
 * one `decidedAt`, because a bulk decision is one decision.
 *
 * Returns the outcome rather than `void`, for the reason `setTag` does: every
 * early return here is a case where nothing was written, and the caller must
 * not toast success over it.
 */
export async function setVisitVerdict(form: FormData): Promise<TagResult> {
  await requireSession()
  const placeIds = form.getAll('placeId').map(String).filter(Boolean)
  const verdict = String(form.get('verdict') ?? '')

  if (placeIds.length === 0) {
    return { ok: false, error: 'Tidak ada lokasi yang dipilih.' }
  }
  if (!isVisitVerdict(verdict)) {
    return { ok: false, error: 'Pilihan kelayakan tidak dikenal.' }
  }

  const checked = validateVisitReason(form.get('reason'))
  if (!checked.ok) return checked
  // validateVisitReason requires a reason, so `reason` is non-null here; the
  // shared ReasonResult type cannot express that, hence the guard.
  if (checked.reason === null) {
    return { ok: false, error: 'Alasan wajib diisi untuk setiap penilaian kelayakan.' }
  }

  const db = getDb()
  // Refused rather than silently dropped, the way resolveCustomerId refuses a
  // customer deleted since the picker listed it: a selection made against a
  // stale page must not half-apply.
  const known = new Set(listPlaces(db).map((p) => p.placeId))
  const missing = placeIds.filter((id) => !known.has(id))
  if (missing.length > 0) {
    return { ok: false, error: 'Sebagian lokasi sudah tidak ada. Muat ulang halaman.' }
  }

  const decidedAt = new Date().toISOString()
  try {
    putVisitRulings(db, placeIds.map((placeId) => ({
      placeId, verdict, reason: checked.reason!, decidedAt,
    })))
  } catch {
    return { ok: false, error: 'Gagal menyimpan penilaian.' }
  }

  revalidatePath('/manage/places')
  revalidatePath('/')
  return { ok: true }
}

/** Every ruling ever written for one place, newest first. Called when the
 *  history dialog opens, never for a whole page of rows. */
export async function visitHistory(placeId: string): Promise<VisitRulingRow[]> {
  await requireSession()
  if (!placeId) return []
  return listVisitRulingHistory(getDb(), placeId)
}

/**
 * Confirms one duplicate pair from the queue and merges it.
 *
 * Returns the outcome rather than `void`, for the reason `setTag` does: every
 * early return here is a case where nothing was written, and the caller must
 * not toast success over it. This one matters more than most — the toast would
 * be claiming a row was deleted.
 */
export async function confirmMerge(form: FormData): Promise<TagResult> {
  await requireSession()

  const id = Number(String(form.get('mergeId') ?? ''))
  if (!Number.isInteger(id)) {
    return { ok: false, error: 'Data tidak lengkap. Muat ulang halaman.' }
  }

  const db = getDb()
  const row = getCustomerMerge(db, id)
  if (!row) return { ok: false, error: 'Pasangan sudah tidak ada. Muat ulang halaman.' }
  if (row.status !== 'pending') {
    return { ok: false, error: 'Pasangan ini sudah diputuskan sebelumnya.' }
  }

  const reason = String(form.get('reason') ?? '').trim() || null
  const result = mergeCustomers(db, {
    winnerCode: row.winnerCode, loserCode: row.loserCode, mergeId: id, reason,
  })
  if (!result.ok) return { ok: false, error: result.error }

  revalidatePath('/manage/customers')
  revalidatePath('/')
  return { ok: true }
}

/**
 * Records that a pair is not a duplicate.
 *
 * The row stays in `customer_merges` as `rejected` rather than being deleted,
 * because that is what stops the dedupe command offering it again — and, more
 * to the point, what stops a later spelling fix that raises its score from
 * promoting it into the auto class and merging it without asking.
 */
export async function rejectMerge(form: FormData): Promise<TagResult> {
  await requireSession()

  const id = Number(String(form.get('mergeId') ?? ''))
  if (!Number.isInteger(id)) {
    return { ok: false, error: 'Data tidak lengkap. Muat ulang halaman.' }
  }

  const db = getDb()
  const row = getCustomerMerge(db, id)
  if (!row) return { ok: false, error: 'Pasangan sudah tidak ada. Muat ulang halaman.' }
  if (row.status !== 'pending') {
    return { ok: false, error: 'Pasangan ini sudah diputuskan sebelumnya.' }
  }

  // `AND status = 'pending'` rather than trusting the read above, the same
  // guard mergeCustomers puts on its own log write. The dedupe CLI is a
  // separate process: if it merged this pair in the window between the read
  // and this UPDATE, a bare `WHERE id = ?` would flip a 'merged' row to
  // 'rejected' and wipe its decided_at and reason — leaving a record that says
  // "not a duplicate" for a pair whose customer row was in fact deleted.
  const updated = db.prepare(`
    UPDATE customer_merges
       SET status = 'rejected', decided_at = ?, reason = ?
     WHERE id = ? AND status = 'pending'
  `).run(new Date().toISOString(), String(form.get('reason') ?? '').trim() || null, id)

  if (updated.changes !== 1) {
    return { ok: false, error: 'Pasangan ini sudah diputuskan sebelumnya.' }
  }

  revalidatePath('/manage/customers')
  return { ok: true }
}
