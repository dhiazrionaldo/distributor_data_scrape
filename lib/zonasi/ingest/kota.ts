/**
 * Resolve an ERP `Kota` or `Region Name` string to a regency, offline.
 *
 * The ERP address fields name a city, a town, a kecamatan or a sales region,
 * while `areas` names regencies. Closing that gap with text is what makes the
 * Google Geocoding API optional: a regency is all the prospect matcher's
 * kabupaten gate needs (`lib/zonasi/match/prospect.ts`), and the gate carries
 * no distance, so it never pretends a text guess is a coordinate.
 *
 * Measured on the 613 customers the 2026-11 export added: 251 values match a
 * regency name outright, 198 more once the KOTA tier is tried, and the rest
 * are the shapes handled below.
 *
 * `kabKey` is shared with the marketing-visit import, so a spelling fixed for
 * one source is fixed for both.
 */
import { resolveProvince } from '@/lib/zonasi/provinces'
import type { Area, ProvinceCode } from '@/lib/zonasi/types'

/**
 * A comparison key for an Indonesian regency name.
 *
 * MySQL writes "KABUPATEN PANGKAJENE DAN KEPULAUAN" where `areas` writes
 * "Pangkajene Kepulauan", and "KABUPATEN MUKOMUKO" where `areas` writes
 * "Muko Muko". Dropping the tier prefix, the connective DAN and all spacing
 * makes both pairs agree.
 *
 * KABUPATEN and KAB prefixes are stripped entirely. KOTA is preserved because
 * a city and its surrounding kabupaten are different regencies (e.g., "KOTA
 * BEKASI" and "KABUPATEN BEKASI" must remain distinct). KOTA ADMINISTRASI is
 * normalized to KOTA so DKI cities match (MySQL: "KOTA JAKARTA TIMUR", areas:
 * "Kota Administrasi Jakarta Timur").
 */
export function kabKey(raw: string): string {
  const upper = String(raw).toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
  const withoutTier = upper
    .replace(/^KABUPATEN\s+/, '')
    .replace(/^KAB\s+/, '')
    .replace(/^KOTA\s+ADMINISTRASI\s+/, 'KOTA ')
  return withoutTier
    .split(' ')
    .filter((tok) => tok !== 'DAN' && tok.length > 0)
    .join('')
}

export type KabIndex = Map<string, Area>

/**
 * Town, district and sales-region names the ERP writes where `areas` has a
 * regency. Each entry is a value measured in the customer file, not a
 * precaution: an unused alias is a guess nobody has checked.
 *
 * The targets are regency names, resolved through the same index as any other
 * value, and a test asserts every one of them still exists in the shipped
 * boundaries.
 */
export const KOTA_ALIASES = new Map<string, string>([
  // Capitals the ERP writes instead of the regency around them.
  ['CURUP', 'Rejang Lebong'],
  ['MUARABUNGO', 'Bungo'],
  ['MASAMBA', 'Luwu Utara'],
  ['LUWUK', 'Banggai'],            // Luwuk, Banggai, Sulawesi Tengah
  ['SIDRAP', 'Sidenreng Rappang'],
  ['PANGKAJENE', 'Pangkajene Kepulauan'],
  ['SOLO', 'Kota Surakarta'],
  ['PURWOKERTO', 'Banyumas'],
  ['SLAWI', 'Tegal'],
  // Industrial estates and districts that trade as place names.
  ['CIKARANG', 'Bekasi'],
  ['CIBITUNG', 'Bekasi'],
  ['PADALARANG', 'Bandung Barat'],
  ['RANCAEKEK', 'Bandung'],
  ['UJUNGBERUNG', 'Kota Bandung'],
  ['CENGKARENG', 'Kota Administrasi Jakarta Barat'],
  ['SEMARANGBARAT', 'Kota Semarang'],
  ['BANJARMASINSELATAN', 'Kota Banjarmasin'],
])

export function buildKabIndex(areas: readonly Area[]): KabIndex {
  const index: KabIndex = new Map()
  for (const a of areas) {
    if (a.level !== 'kabupaten' || a.parentCode === null) continue
    index.set(kabKey(a.name), a)
  }
  return index
}

/**
 * Every spelling worth trying for one raw value, strongest first.
 *
 * The whole string is tried before any part of it, because a part can name a
 * different real place: "Semarang Barat" is a kecamatan of Kota Semarang,
 * while "Semarang" alone is the surrounding regency.
 */
function candidates(raw: string): string[] {
  const forms: string[] = []
  const push = (s: string) => {
    const t = s.trim()
    if (t.length >= 4 && !forms.includes(t)) forms.push(t)
  }

  push(raw)
  // "BAYONGBONG, GARUT" and "JURUMUDI - TANGERANG" put the regency last.
  const parts = raw.split(/[,\-/]/).map((p) => p.trim()).filter(Boolean)
  if (parts.length > 1) push(parts[parts.length - 1])
  // "PANGKAJENE MAKASAR" and "NGAWI JATIM" carry a stray word; a single word
  // is the last resort, after every whole-value form has missed.
  const words = raw.replace(/[,\-/]/g, ' ').split(/\s+/).filter((w) => w.length >= 4)
  if (words.length > 1) for (const w of words) push(w)

  return forms
}

/**
 * The regency a raw city or region string names, or null when it names none.
 *
 * `province`, when given, is the province the row already belongs to, and a
 * regency outside it is rejected rather than preferred: "KUNINGAN, KUNINGAN"
 * is both a Jakarta business district and a West Java regency, and the ERP's
 * own Region Name is the better authority on which of the two it means.
 *
 * A bare province name resolves to nothing, by construction — only regency
 * rows are indexed — so "JAKARTA" and "LAMPUNG" stay unplaced instead of
 * being assigned one arbitrary regency out of five or six.
 */
export function resolveKabupaten(
  index: KabIndex, kota: string | null | undefined, province?: string | null,
): Area | null {
  if (!kota) return null

  for (const form of candidates(kota)) {
    const key = kabKey(form)
    const alias = KOTA_ALIASES.get(key)
    const hit = index.get(key)
      // The KOTA tier is tried second: a plain "BANDUNG" means the regency,
      // and only a city with no regency twin falls through to "KOTA BANDUNG".
      ?? index.get(kabKey('KOTA ' + form))
      ?? (alias ? index.get(kabKey(alias)) : undefined)
    if (!hit) continue
    if (province && hit.parentCode !== province) continue
    return hit
  }

  return null
}

/**
 * The province a customer row belongs to, from its two ERP location fields.
 *
 * Order is authority, not convenience: Region Name is the ERP's own statement
 * about the province, so it is read first, and only a row where neither field
 * names a province falls through to the regency index. Those are the rows that
 * used to stop the ingest dead — a town in both fields and no province
 * anywhere.
 *
 * Geometry still overrides all of this at relocate time once a row has a
 * point, the same way it overrides the `Irian Jaya` alias in `provinces.ts`.
 */
export function provinceOf(
  index: KabIndex, region: string | null | undefined, city: string | null | undefined,
): ProvinceCode | null {
  const fromRegency = resolveKabupaten(index, region) ?? resolveKabupaten(index, city)
  return resolveProvince(region)
    ?? resolveProvince(city)
    ?? (fromRegency?.parentCode as ProvinceCode | undefined)
    ?? null
}
