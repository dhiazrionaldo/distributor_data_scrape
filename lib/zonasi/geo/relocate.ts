import type { DatabaseSync } from 'node:sqlite'
import {
  listCustomers, listPlaces, setCustomerLocation, setPlaceLocation,
} from '@/lib/zonasi/db/repository'
import { locate } from './locate'

export interface RelocateReport {
  customers: number
  places: number
  exact: number
  nearest: number
  none: number
  /** Points whose geometric province differs from the one already recorded. */
  provinceChanged: number
}

/**
 * Re-derive province, kabupaten and kecamatan for every point in the database.
 *
 * This corrects a real defect: a scraped place used to inherit the province
 * that was *searched*, so Bekasi businesses returned by a "DKI Jakarta" query
 * were filed under Jakarta.
 */
export function relocateAll(db: DatabaseSync): RelocateReport {
  const r: RelocateReport = {
    customers: 0, places: 0, exact: 0, nearest: 0, none: 0, provinceChanged: 0,
  }

  for (const p of listPlaces(db)) {
    const loc = locate(p.lng, p.lat)
    if (loc.provinceCode && loc.provinceCode !== p.provinceCode) r.provinceChanged++
    setPlaceLocation(db, p.placeId, loc)
    r.places++
    r[loc.located]++
  }

  for (const c of listCustomers(db)) {
    if (c.lat === null || c.lng === null) continue
    const loc = locate(c.lng, c.lat)
    if (loc.provinceCode && loc.provinceCode !== c.provinceCode) r.provinceChanged++
    setCustomerLocation(db, c.code, loc)
    r.customers++
    r[loc.located]++
  }

  return r
}
