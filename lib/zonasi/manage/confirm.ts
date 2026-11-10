import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, listPlaces, getMatch, putMatch } from '@/lib/zonasi/db/repository'
import type { CustomerRow, PlaceRow } from '@/lib/zonasi/db/repository'
import { putCustomerEdit } from '@/lib/zonasi/db/overlay'
import { isCustomerState, markerStateOf } from '@/lib/zonasi/matchState'
import { isManual } from '@/lib/zonasi/origin'
import { createCustomer, updateManualCustomer } from './records'
import type { ManualCustomerInput } from './records'
import { precisionPatch } from './promote'
import type { TagResult } from './tagging'

/**
 * Saying "this place is a Customer MGF" writes to two tables, not one.
 *
 * `matches` records the decision; `customers` is the Data Customer screen, and
 * the reason anyone confirms a place is that the business belongs there. The
 * old flow only ever wrote `matches`, so an operator could mark places as
 * customers all day and watch the customer count never move — which is exactly
 * what it was reported as.
 *
 * Two entry points because there are two situations, and only one of them
 * should add a row:
 *
 *  - `confirmMatch` — the matcher already named an ERP customer. That row *is*
 *    this business, so inserting another would be a duplicate; instead the
 *    fields the scrape knows better are merged in (`precisionPatch`).
 *  - `registerAsCustomer` — nobody has named one, so a hand-made `M-` row is
 *    created from the place's data and the count grows by exactly one.
 *
 * Both end at the same `putMatch`, and both live here rather than in the
 * server action so that /manage/places and the map's review queue
 * (`app/api/match/route.ts`) cannot drift into doing different things with the
 * same word.
 *
 * The prospect row itself is left alone. It keeps the exact point, the Google
 * rating and the visit rulings that the map draws this customer from, and
 * `buildZonesPayload` already stops counting it as a prospect the moment the
 * match is confirmed — `coveredCustomers` is what keeps the business from
 * being drawn twice.
 */

/** Every refusal below is a case where nothing was written. */
const notFound: TagResult = { ok: false, error: 'Lokasi sudah tidak ada. Muat ulang halaman.' }
const noCustomer: TagResult = { ok: false, error: 'Customer tidak ditemukan. Muat ulang halaman.' }

function livePlace(db: DatabaseSync, placeId: string): PlaceRow | null {
  return listPlaces(db).find((p) => p.placeId === placeId) ?? null
}

/**
 * Carries a precision patch to wherever that customer's values are kept.
 *
 * An ERP row goes through the overlay, so the next ingest cannot undo it. An
 * `M-` row has no machine source to defend against, so it is edited in place —
 * the same split `saveCustomer` makes, kept here so a confirmation cannot
 * invent a third rule.
 */
function applyPrecision(db: DatabaseSync, customer: CustomerRow, place: PlaceRow): void {
  const patch = precisionPatch(customer, place)
  // Nothing to improve. Writing anyway would stamp an untouched ERP row as
  // hand-edited, and the "Diedit" badge is supposed to mean something.
  if (Object.keys(patch).length === 0) return

  if (!isManual(customer.code)) {
    putCustomerEdit(db, customer.code, patch)
    return
  }

  const merged: ManualCustomerInput = {
    title: customer.title,
    name: customer.name,
    addr1: patch.addr1 ?? customer.addr1,
    addr2: customer.addr2,
    addr3: customer.addr3,
    city: customer.city,
    provinceCode: customer.provinceCode,
    postal: customer.postal,
    phone: patch.phone ?? customer.phone,
    lat: patch.lat ?? customer.lat,
    lng: patch.lng ?? customer.lng,
  }
  updateManualCustomer(db, customer.code, merged)
}

/**
 * Confirms that a place is a customer the database already holds.
 *
 * `score: 1` because a human said so, which outranks any similarity number.
 */
export function confirmMatch(
  db: DatabaseSync,
  { placeId, customerId, reason }: { placeId: string; customerId: number; reason: string | null },
): TagResult {
  const place = livePlace(db, placeId)
  if (!place) return notFound

  // Resolved against `listCustomers`, not the base table, so a row hidden by a
  // tombstone is refused here rather than written and then displayed as a
  // prospect by every screen that asks `markerStateOf`.
  const customer = listCustomers(db).find((c) => c.id === customerId)
  if (!customer) return noCustomer

  applyPrecision(db, customer, place)
  putMatch(db, { placeId, customerId, score: 1, status: 'confirmed', reason })
  return { ok: true }
}

/**
 * Registers a prospect as a customer in its own right.
 *
 * The caller passes the values the operator confirmed rather than the place's
 * raw fields: `customers.city` is NOT NULL where `places.city` is not, and the
 * scraped name is a shopfront label that often needs the badan-usaha form
 * typed in. `customerDraftFromPlace` is what prefills that form.
 */
export function registerAsCustomer(
  db: DatabaseSync,
  { placeId, input, reason }: { placeId: string; input: ManualCustomerInput; reason: string | null },
): TagResult {
  const place = livePlace(db, placeId)
  if (!place) return notFound

  // Refused rather than creating a second M- row for the same business, which
  // is the one mistake this function could make that nobody would notice until
  // the customer count was wrong. Re-pointing an existing customer at a
  // different row is `confirmMatch`'s job, through the picker.
  const existing = getMatch(db, placeId)
  if (isCustomerState(markerStateOf(existing, (id) => listCustomers(db).some((c) => c.id === id)))) {
    return { ok: false, error: 'Lokasi ini sudah terdaftar sebagai Customer.' }
  }

  const code = createCustomer(db, input)
  const created = listCustomers(db).find((c) => c.code === code)
  if (!created) return { ok: false, error: 'Gagal menyimpan Customer baru.' }

  putMatch(db, { placeId, customerId: created.id, score: 1, status: 'confirmed', reason })
  return { ok: true }
}
