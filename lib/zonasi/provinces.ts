import geo from '@/public/geo/indonesia-provinces.json'
import type { Province, ProvinceCode } from './types'

interface RawFeature {
  properties: { KODE_PROV: string; PROVINSI: string }
}

const FEATURES = (geo as unknown as { features: RawFeature[] }).features

/**
 * Canonical province key.
 *
 * NOT `KODE_PROV`. The shipped GeoJSON assigns code "91" to all four Papua
 * provinces (Papua, Papua Tengah, Papua Selatan, Papua Pegunungan) and "92"
 * to both Papua Barat and Papua Barat Daya — the author split the geometries
 * in the 2022 reorganisation but never renumbered them. 38 features carry
 * only 34 distinct codes, so `KODE_PROV` cannot be a join key.
 *
 * The province names are all distinct and yield 38 unique slugs, so the slug
 * is the key. It is derived entirely from shipped data, requires asserting no
 * external numbering scheme, and reads well in a URL (?prov=jawa-barat).
 */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

const PROVINCES: Province[] = FEATURES.map((f) => ({
  code: slugify(f.properties.PROVINSI),
  name: f.properties.PROVINSI,
  bpsCode: String(f.properties.KODE_PROV),
}))

/** Uppercase, strip everything that is not a letter or digit. */
function norm(s: string): string {
  return s
    .toUpperCase()
    .normalize('NFKD')
    .replace(/[^A-Z0-9]/g, '')
}

const BY_CODE = new Map(PROVINCES.map((p) => [p.code, p]))

// Built from the canonical names, then extended with the spellings that
// actually occur in the customer file and in Places results.
const BY_NAME = new Map<string, ProvinceCode>()
for (const p of PROVINCES) BY_NAME.set(norm(p.name), p.code)

function alias(from: string, canonical: string): void {
  const code = BY_NAME.get(norm(canonical))
  if (!code) throw new Error(`alias target not in GeoJSON: ${canonical}`)
  BY_NAME.set(norm(from), code)
}

alias('Bangka Belitung', 'Kepulauan Bangka Belitung')
alias('Babel', 'Kepulauan Bangka Belitung')
alias('Kepri', 'Kepulauan Riau')
alias('Jakarta', 'DKI Jakarta')
alias('Jakarta Raya', 'DKI Jakarta')
alias('DKI Jakarta Raya', 'DKI Jakarta')
alias('DI Yogyakarta', 'Daerah Istimewa Yogyakarta')
alias('DIY', 'Daerah Istimewa Yogyakarta')
alias('Yogyakarta', 'Daerah Istimewa Yogyakarta')
alias('NAD', 'Aceh')
alias('Nanggroe Aceh Darussalam', 'Aceh')
alias('NTB', 'Nusa Tenggara Barat')
alias('NTT', 'Nusa Tenggara Timur')
// Pre-2002 name, still used by the ERP region list. It covered everything that
// is now six provinces, so this maps to the induk and is a guess for any row
// outside it — the MGF file's four Irian Jaya rows are all Jayapura, which is
// Papua. Geometry overrides this at relocate time once a row is geocoded.
alias('Irian Jaya', 'Papua')

/** Longest canonical names first, so "Sumatera Utara" wins over "Utara". */
const SUFFIX_KEYS = [...BY_NAME.keys()].sort((a, b) => b.length - a.length)

export function allProvinces(): Province[] {
  return PROVINCES
}

export function provinceName(code: ProvinceCode): string | null {
  return BY_CODE.get(code)?.name ?? null
}

/**
 * Resolve any raw region or city string to a province code.
 *
 * Handles three shapes seen in the real data:
 *   "Jawa Barat"                  exact province name
 *   "Bangka Belitung"             known alias
 *   "KOTA BANDUNG, JAWA BARAT"    city string carrying a province suffix
 */
export function resolveProvince(
  raw: string | null | undefined,
): ProvinceCode | null {
  if (!raw) return null
  const key = norm(raw)
  if (!key) return null

  const exact = BY_NAME.get(key)
  if (exact) return exact

  // A city value may embed the province name. Match the longest known name
  // that the string contains.
  for (const candidate of SUFFIX_KEYS) {
    if (candidate.length >= 4 && key.includes(candidate)) {
      return BY_NAME.get(candidate)!
    }
  }

  return null
}
