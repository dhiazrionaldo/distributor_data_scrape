/**
 * What "tandai sebagai Customer" writes outside the `matches` table.
 *
 * Confirming a place is not only a status: the business becomes a row in
 * `customers`, because that table is the Data Customer screen and the point of
 * confirming is that the count there grows. Two cases, one module:
 *
 *  - the matcher already named an ERP customer, so the row exists and only the
 *    fields the scrape knows better are worth writing — `precisionPatch`;
 *  - nobody has, so a hand-made `M-` row is minted from the place's own data —
 *    `customerDraftFromPlace` prepares what the operator confirms.
 *
 * Pure, and imported by a client component, so the imports here are
 * type-only: a value import from `db/repository` would pull `node:sqlite`
 * into the browser bundle. Same rule as `lib/zonasi/matchState.ts`.
 */
import type { GeocodeStatus } from '@/lib/zonasi/types'

/** The customer fields the rules below read. `CustomerRow` satisfies it. */
export interface PrecisionCustomer {
  lat: number | null
  lng: number | null
  geocodeStatus: GeocodeStatus
  phone: string | null
  addr1: string | null
  addr2: string | null
  addr3: string | null
}

/** The place fields the rules below read. `PlaceRow` satisfies it. */
export interface PrecisionPlace {
  name: string
  address: string | null
  city: string | null
  provinceCode: string
  lat: number
  lng: number
  phone: string | null
}

/** Only the keys worth overwriting, so an already-complete row gets `{}`. */
export type PrecisionPatch = Partial<Pick<PrecisionCustomer, 'lat' | 'lng' | 'phone' | 'addr1'>>

function blank(v: string | null): boolean {
  return v === null || v.trim().length === 0
}

/**
 * The fields a scraped place knows better than the ERP row it was matched to.
 *
 * Deliberately a short list. Identity — name, title, city, province, postal —
 * stays with the ERP, which is what anyone reconciling the two records will
 * look the business up by; Google's shopfront label ("Toko Kaca Jaya") is not
 * the name on the invoice. What the scrape genuinely has is the point on the
 * map, and sometimes a contact the ERP never captured.
 *
 * Returns only what changes. An empty patch means the caller must not write at
 * all: `putCustomerEdit` with nothing in it would still mark an untouched ERP
 * row as hand-edited, and that badge is supposed to mean something.
 */
export function precisionPatch(
  customer: PrecisionCustomer, place: PrecisionPlace,
): PrecisionPatch {
  const patch: PrecisionPatch = {}

  // A place's coordinates come from Google's own record of the shopfront. The
  // customer's come from geocoding an ERP address, which lands on the building
  // only when it says 'exact' — 'approximate' and 'city_centroid' are the
  // geocoder admitting it guessed, and a null is no answer at all.
  const pinned = customer.lat !== null && customer.lng !== null
    && customer.geocodeStatus === 'exact'
  if (!pinned) {
    patch.lat = place.lat
    patch.lng = place.lng
  }

  // Filled, never replaced: the ERP number is the one somebody is accountable
  // for, and the same goes for the address lines.
  if (blank(customer.phone) && !blank(place.phone)) patch.phone = place.phone

  const noAddress = blank(customer.addr1) && blank(customer.addr2) && blank(customer.addr3)
  if (noAddress && !blank(place.address)) patch.addr1 = place.address

  return patch
}

/** A new customer as the register dialog first shows it. */
export interface CustomerDraft {
  code: string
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
  manual: boolean
}

/**
 * The place's data, laid out as the customer form reads it.
 *
 * A draft rather than a write: the operator sees it before it is saved,
 * because two fields need a human. `customers.city` is NOT NULL while
 * `places.city` is nullable, so a place Google gave no city for arrives here
 * blank — visibly unfilled and refused by `saveCustomer`, which is better than
 * a guess from the kabupaten the point happens to fall in. And the scraped
 * name is a shopfront label, which is usually the right starting point for the
 * customer name and sometimes needs the badan-usaha form typed in.
 *
 * `code` is empty on purpose: the `M-` code is minted server-side by
 * `createCustomer`, and a draft carrying one would send the save down its
 * update branch instead.
 */
export function customerDraftFromPlace(place: PrecisionPlace): CustomerDraft {
  return {
    code: '',
    title: null,
    name: place.name,
    addr1: place.address,
    addr2: null,
    addr3: null,
    city: place.city ?? '',
    provinceCode: place.provinceCode,
    postal: null,
    phone: place.phone,
    lat: place.lat,
    lng: place.lng,
    manual: true,
  }
}
