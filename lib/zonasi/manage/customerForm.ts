import { resolveProvince } from '@/lib/zonasi/provinces'
import type { ManualCustomerInput } from './records'

/**
 * Reads one customer form, or says why it cannot be saved.
 *
 * Lifted out of `saveCustomer` because registering a prospect as a customer
 * asks for the same five things — a name, a city, a province it can resolve,
 * both coordinates or neither, and a point inside Indonesia. Two copies of
 * those checks is how the two screens would end up disagreeing about whether a
 * place with no city is saveable, which is precisely the field a scraped
 * prospect arrives with empty.
 *
 * Takes `FormData` rather than an object so both server actions hand it
 * exactly what the browser sent, and returns the shape `createCustomer` and
 * `updateManualCustomer` already take.
 */
export type CustomerInputResult =
  | { ok: true; input: ManualCustomerInput }
  | { ok: false; error: string }

function str(form: FormData, key: string): string | null {
  const raw = String(form.get(key) ?? '').trim()
  return raw.length ? raw : null
}

function num(form: FormData, key: string): number | null {
  const raw = String(form.get(key) ?? '').trim()
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

/** Indonesia's bounding box, generously rounded. */
export function inIndonesia(lat: number, lng: number): boolean {
  return lat >= -11.5 && lat <= 6.5 && lng >= 94.5 && lng <= 141.5
}

export function readCustomerInput(form: FormData): CustomerInputResult {
  const name = str(form, 'name')
  const city = str(form, 'city')
  if (!name) return { ok: false, error: 'Nama wajib diisi.' }
  if (!city) return { ok: false, error: 'Kota wajib diisi.' }

  // The city is the fallback because a hand-typed city name resolves to a
  // province often enough to be worth trying before refusing the form.
  const province = resolveProvince(str(form, 'provinceCode') ?? city)
  if (!province) return { ok: false, error: 'Provinsi wajib diisi.' }

  const lat = num(form, 'lat')
  const lng = num(form, 'lng')
  // Half a coordinate places a marker nowhere, and a coordinate that is not a
  // number arrives here as null — so "utara" and an empty box are the same
  // answer, and both are refused when the other half is filled in.
  if ((lat === null) !== (lng === null)) {
    return { ok: false, error: 'Isi latitude dan longitude, atau kosongkan keduanya.' }
  }
  if (lat !== null && lng !== null && !inIndonesia(lat, lng)) {
    return { ok: false, error: 'Koordinat di luar wilayah Indonesia.' }
  }

  return {
    ok: true,
    input: {
      title: str(form, 'title'),
      name,
      addr1: str(form, 'addr1'),
      addr2: str(form, 'addr2'),
      addr3: str(form, 'addr3'),
      city,
      provinceCode: province,
      postal: str(form, 'postal'),
      phone: str(form, 'phone'),
      lat,
      lng,
    },
  }
}
