import type { DatabaseSync } from 'node:sqlite'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import { upsertCustomers } from '@/lib/zonasi/db/repository'
import {
  putCustomerEdit, putPlaceEdit, clearCustomerEdit, clearPlaceEdit,
  readCustomerEdits, readPlaceEdits,
} from '@/lib/zonasi/db/overlay'
// Moved to lib/zonasi/origin.ts so the client components that import from
// there can reach isManual without reaching this file, which imports the
// repository. Imported for the five uses
// below, and re-exported because three call sites import them from here.
import { MANUAL_PREFIX, isManual } from '@/lib/zonasi/origin'

export { MANUAL_PREFIX, isManual }

/**
 * A type alias rather than an interface on purpose: an interface has no
 * implicit index signature, so it cannot be passed to `putCustomerEdit`, whose
 * patch parameter is a `Record<string, unknown>`. `saveCustomer` hands this
 * exact object over as an overlay patch.
 */
export type ManualCustomerInput = {
  title: string | null
  name: string
  addr1: string | null
  addr2: string | null
  addr3: string | null
  city: string
  provinceCode: string
  postal: string | null
  phone: string | null
  lat: number | null
  lng: number | null
}

export function nextManualCode(db: DatabaseSync): string {
  const rows = db
    .prepare("SELECT code FROM customers WHERE code LIKE 'M-%'")
    .all() as { code: string }[]
  let max = 0
  for (const r of rows) {
    const n = Number(r.code.slice(MANUAL_PREFIX.length))
    if (Number.isFinite(n) && n > max) max = n
  }
  return `${MANUAL_PREFIX}${max + 1}`
}

export function createCustomer(db: DatabaseSync, input: ManualCustomerInput): string {
  const code = nextManualCode(db)
  upsertCustomers(db, [{
    code,
    title: input.title,
    name: input.name,
    nameNorm: normalizeCompanyName(input.name),
    addr1: input.addr1, addr2: input.addr2, addr3: input.addr3,
    city: input.city,
    provinceCode: input.provinceCode,
    postal: input.postal,
    phone: input.phone,
  }])
  if (input.lat !== null && input.lng !== null) {
    db.prepare(
      "UPDATE customers SET lat=?, lng=?, geocode_status='exact' WHERE code=?",
    ).run(input.lat, input.lng, code)
  }
  return code
}

/**
 * An M- row has no ERP source to be overwritten by, so it is edited in place.
 * Keeping the overlay strictly for defending against machine writes means a
 * manual row never offers a "revert to ERP" it has no ERP value for.
 */
export function updateManualCustomer(
  db: DatabaseSync, code: string, input: ManualCustomerInput,
): void {
  if (!isManual(code)) {
    throw new Error(`updateManualCustomer: ${code} is not a manual row; edit it through the overlay instead`)
  }

  const geocodeStatus = (input.lat !== null && input.lng !== null) ? 'exact' : 'failed'

  db.prepare(`
    UPDATE customers SET
      title=?, name=?, name_norm=?, addr1=?, addr2=?, addr3=?,
      city=?, province_code=?, postal=?, phone=?, lat=?, lng=?, geocode_status=?
    WHERE code=?
  `).run(
    input.title, input.name, normalizeCompanyName(input.name),
    input.addr1, input.addr2, input.addr3,
    input.city, input.provinceCode, input.postal, input.phone,
    input.lat, input.lng, geocodeStatus, code,
  )
}

/**
 * A hand deletion of a machine-sourced row cannot be a real delete: the next
 * ingest or sweep would resurrect it, silently and repeatedly. Hence the
 * tombstone. Rows created here have no machine source, so they can really go.
 *
 * Tombstoning must not clobber a patch the row already carried — `putEdit`
 * (in overlay.ts) writes whatever patch object it is given as the new
 * `patch` column, so passing `{}` here would silently discard any prior hand
 * correction (e.g. a corrected `name`/`kind`) the moment the row is deleted.
 * Reading the existing patch first and passing it straight through keeps
 * `deleted: true` as the only thing that changes.
 */
export function deleteCustomer(db: DatabaseSync, code: string): void {
  if (isManual(code)) {
    clearCustomerEdit(db, code)
    db.prepare('DELETE FROM customers WHERE code = ?').run(code)
    return
  }
  const existingPatch = readCustomerEdits(db).get(code)?.patch ?? {}
  putCustomerEdit(db, code, existingPatch, { deleted: true })
}

export function deletePlace(db: DatabaseSync, placeId: string): void {
  if (isManual(placeId)) {
    clearPlaceEdit(db, placeId)
    db.prepare('DELETE FROM places WHERE place_id = ?').run(placeId)
    return
  }
  const existingPatch = readPlaceEdits(db).get(placeId)?.patch ?? {}
  putPlaceEdit(db, placeId, existingPatch, { deleted: true })
}
