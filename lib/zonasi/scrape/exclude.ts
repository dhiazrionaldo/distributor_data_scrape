/** Why a place is not a prospect. */
export type ExcludeReason = 'own' | 'tile-producer'

/**
 * Normalize a company name for matching.
 * Upper-case, replace non-alphanumeric with space, collapse whitespace.
 */
function normalizeCompanyName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * MKR and its group. These are our own sites: showing them as untapped demand
 * is the map arguing we should sell to ourselves.
 *
 * The glass affiliates stay on the list. They are the same corporate group and
 * they carry the Mulia name, so a Muliaglass plant can surface in a ceramics
 * sweep on the name alone — and a factory of ours rendered as a floor-tile
 * prospect is the exact error this list exists to prevent.
 *
 * "Mulia" is an ordinary Indonesian business word — auspicious, and everywhere.
 * So the separated forms carry a PT anchor and only the closed-up legal names
 * stand alone: "UD Mulia Keramik Bangunan Sejahtera" is a shop in Bekasi that
 * has nothing to do with us, and it must survive this list.
 */
const OWN = [
  'MULIAKERAMIK',
  'PT MULIA KERAMIK',
  'MULIA INDUSTRINDO',
  'MULIAGLASS',
  'PT MULIA GLASS',
]

/**
 * Ceramic and porcelain tile manufacturers — the people we compete with for
 * the same buyers, never buyers themselves.
 *
 * Entity names, not brands. A shop called "Toko Keramik Roman" stocks the
 * brand and is a prospect; "PT Satyaraya Keramindo" presses the tile and is
 * not. That distinction is the whole reason this list is phrases rather than
 * single words, and it is guarded by tests.
 *
 * House brands are deliberately absent — Roman, Asia Tile, Niro Granite,
 * Essenza, Indogress, KIA. Tile shops name themselves after the brands they
 * stock far more than glass shops ever did, so "Toko Roman Granit Jaya" and
 * "Gudang Granit Asia Tile Murah" are real shopfronts. Matching a brand here
 * would delete live prospects, and a deleted prospect is invisible where a
 * competitor left on the map is merely one wasted visit. When in doubt, the
 * entry does not go in.
 */
const TILE_PRODUCERS = [
  'ARWANA CITRAMULIA',
  'ARWANA ANUGERAH KERAMIK',
  'SATYARAYA KERAMINDO',
  'PLATINUM CERAMICS INDUSTRY',
  'KERAMIKA INDONESIA ASSOSIASI',
  'JUI SHIN INDONESIA',
  'INTIKERAMIK ALAMASRI',
  'SURYA SIAM KERAMIK',
  'ANGSA DAYA',
]

/**
 * Whether this place is something other than a prospect, and why.
 *
 * Name-only on purpose. Google's `manufacturer` type covers every small
 * fabricator and workshop in the country, and its `hardware_store` type covers
 * the toko bangunan that are the target market — neither separates a tile
 * press from a tile shop, so the type field cannot do this job.
 */
export function excludeReason(name: string): ExcludeReason | null {
  const norm = normalizeCompanyName(name)
  if (!norm) return null

  if (OWN.some((entity) => norm.includes(entity))) return 'own'
  if (TILE_PRODUCERS.some((entity) => norm.includes(entity))) return 'tile-producer'
  return null
}
