import type { DatabaseSync } from 'node:sqlite'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import type { CustomerRow, PlaceRow } from './repository'

export interface EditRecord {
  patch: Record<string, unknown>
  deleted: boolean
  updatedAt: string
}

/**
 * Identity and derived columns are absent on purpose. `nameNorm`, `located`,
 * `kabCode` and friends are recomputed from the merged values, so letting a
 * patch set them directly would let the two disagree.
 */
export const CUSTOMER_PATCHABLE = [
  'title', 'name', 'addr1', 'addr2', 'addr3',
  'city', 'provinceCode', 'postal', 'phone', 'lat', 'lng',
] as const

export const PLACE_PATCHABLE = [
  'name', 'address', 'city', 'provinceCode', 'kind', 'lat', 'lng',
] as const

function pick(patch: Record<string, unknown>, allowed: readonly string[]) {
  const out: Record<string, unknown> = {}
  for (const key of allowed) {
    if (Object.hasOwn(patch, key)) out[key] = patch[key]
  }
  return out
}

function readEdits(db: DatabaseSync, table: string, keyCol: string): Map<string, EditRecord> {
  const rows = db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]
  const map = new Map<string, EditRecord>()
  for (const r of rows) {
    map.set(String(r[keyCol]), {
      patch: JSON.parse(String(r.patch)) as Record<string, unknown>,
      deleted: Number(r.deleted) === 1,
      updatedAt: String(r.updated_at),
    })
  }
  return map
}

export function readCustomerEdits(db: DatabaseSync): Map<string, EditRecord> {
  return readEdits(db, 'customer_edits', 'customer_code')
}

export function readPlaceEdits(db: DatabaseSync): Map<string, EditRecord> {
  return readEdits(db, 'place_edits', 'place_id')
}

function putEdit(
  db: DatabaseSync, table: string, keyCol: string, key: string,
  patch: Record<string, unknown>, allowed: readonly string[],
  opts: { deleted?: boolean } = {},
): void {
  db.prepare(`
    INSERT INTO ${table} (${keyCol}, patch, deleted, updated_at)
    VALUES (?,?,?,?)
    ON CONFLICT(${keyCol}) DO UPDATE SET
      patch=excluded.patch, deleted=excluded.deleted, updated_at=excluded.updated_at
  `).run(
    key,
    JSON.stringify(pick(patch, allowed)),
    opts.deleted ? 1 : 0,
    new Date().toISOString(),
  )
}

export function putCustomerEdit(
  db: DatabaseSync, code: string,
  patch: Record<string, unknown>, opts: { deleted?: boolean } = {},
): void {
  putEdit(db, 'customer_edits', 'customer_code', code, patch, CUSTOMER_PATCHABLE, opts)
}

export function putPlaceEdit(
  db: DatabaseSync, placeId: string,
  patch: Record<string, unknown>, opts: { deleted?: boolean } = {},
): void {
  putEdit(db, 'place_edits', 'place_id', placeId, patch, PLACE_PATCHABLE, opts)
}

/** Drop the override entirely, so the machine value shows through again. */
export function clearCustomerEdit(db: DatabaseSync, code: string): void {
  db.prepare('DELETE FROM customer_edits WHERE customer_code = ?').run(code)
}

export function clearPlaceEdit(db: DatabaseSync, placeId: string): void {
  db.prepare('DELETE FROM place_edits WHERE place_id = ?').run(placeId)
}

export function applyCustomerPatch(
  base: CustomerRow, patch: Record<string, unknown>,
): CustomerRow {
  const safe = pick(patch, CUSTOMER_PATCHABLE)
  const merged = { ...base, ...safe } as CustomerRow
  if (Object.hasOwn(safe, 'name')) merged.nameNorm = normalizeCompanyName(merged.name)
  // geocodeStatus is derived from the point, the way nameNorm is derived from
  // the name, so a patch that moves the point must restate it or the row
  // contradicts itself: `zones.ts` draws a marker as a guess on
  // `geocodeStatus !== 'exact'`, and the customers summary card reads 'failed'
  // as "no coordinates at all". A coordinate typed into CustomerDialog, or
  // carried over from a confirmed place, was invisible to both.
  //
  // Only a patch that mentions the point may restate it — a patch about the
  // phone must not promote a city_centroid guess — and `updateManualCustomer`
  // derives it from the same two values, so the overlay and the M- path agree.
  if (Object.hasOwn(safe, 'lat') || Object.hasOwn(safe, 'lng')) {
    merged.geocodeStatus = merged.lat !== null && merged.lng !== null ? 'exact' : 'failed'
  }
  return merged
}

export function applyPlacePatch(
  base: PlaceRow, patch: Record<string, unknown>,
): PlaceRow {
  const safe = pick(patch, PLACE_PATCHABLE)
  const merged = { ...base, ...safe } as PlaceRow
  if (Object.hasOwn(safe, 'name')) merged.nameNorm = normalizeCompanyName(merged.name)
  return merged
}
