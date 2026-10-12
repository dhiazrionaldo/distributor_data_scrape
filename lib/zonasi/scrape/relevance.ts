import { excludeReason } from './exclude'

/**
 * keep   — plainly a glass business that buys flat glass.
 * review — might be; the name alone cannot say. Stays on the map.
 * drop   — not a buyer: our own site, a rival producer, or not glass at all.
 */
export type Verdict = 'keep' | 'review' | 'drop'

export type RelevanceReason =
  | 'glass'
  | 'aluminium'
  | 'auto-glass'
  | 'no-product-in-name'
  | 'own'
  | 'float-producer'
  | 'not-flat-glass'
  | 'ceramic'
  | 'unrelated'

export interface Relevance {
  verdict: Verdict
  reason: RelevanceReason
  detail?: string
}

/** Upper-case, punctuation to spaces, padded so every word has a boundary. */
function norm(name: string): string {
  return ` ${name.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()} `
}

/**
 * Names that contain "kaca" without meaning glass. Gatotkaca is a wayang hero
 * and a common business name; stripped before any glass word is looked for.
 */
const FALSE_GLASS = / GATOT ?KACA /g // replace only, never .test()

/**
 * Substrings, not words: the trade closes names up — Alamkaca, Indoglas,
 * Glassindo. KACANG is peanuts. Engraving (gravier, grafir) is done on flat
 * glass and nothing else.
 */
const GLASS = /KACA(?!NG)|GLASS|GLAS |TEMPERED| CERMIN | MIRROR |GRAVIER|GRAFIR|GRAVIR/

/**
 * Glass that a float line does not sell into. Each wins over the glass word
 * unless something else in the name shows the place also works flat glass —
 * a glazier that fits window film is still a glazier.
 */
const NOT_FLAT: [RegExp, string][] = [
  [/ KACA ?MATA | OPTIK | OPTICAL | EYEWEAR | SOFTLENS | GLASSES | SUNGLASS/, 'eyewear'],
  [/KACA ?FILM|FILM ?KACA| V ?KOOL | SOLAR ?GARD | LLUMAR | STI[C]?KER /, 'window film'],
  [/ BOTOL | TOPLES | JAR | GELAS | GLASSWARE | TABLEWARE | PIRING /, 'bottles and tableware'],
  [/ K[E]?RIPIK /, 'food'],
]

/**
 * Fitting windshields is not processing float, but Mulia's safety-glass
 * division does sell into that trade. A human decides.
 */
const AUTO_GLASS = / KACA MOBIL | AUTO ?GLASS | KACA SPION | WINDSHIELD /

/** Evidence the place cuts or fabricates flat glass. */
export const PROCESSOR_WORDS =
  /TEMPER| LAMINA| SAFETY GLASS | INSULAT| IGU | DOUBLE GLAZ| BEVEL| GRAFIR | GRAVIR | GRAVER | PATRI | CERMIN | MIRROR | SHOWER ?BOX | PARTISI | FRAMELESS | PROCESSOR | PABRIK | FACTORY | KACA HIAS /

/**
 * Work only done on flat glass — what rescues a name that also mentions film
 * or eyewear. Narrower than PROCESSOR_WORDS on purpose: "Pabrik Kacamata" is
 * a factory, of spectacles.
 */
const FLAT_WORK = /TEMPER| LAMINA| BEVEL| CERMIN | MIRROR | SHOWER ?BOX | PARTISI | PATRI /

/** Kusen aluminium workshops, spelled every way the trade spells them. */
export const ALUMINIUM_WORDS = / AL+[UM]+[IU]*N+[IU]*UM | ALMANIUM | ALUMINUM | KUSEN | UPVC | JENDELA /

const CERAMIC = / KERAMIK | GRANIT | CERAMIC | TILE | MARMER | MARBLE | SANITARY | TEGEL /

const UNRELATED_NAMES = new RegExp([
  // Chains and shop types that do not cut glass.
  ' MR ?D ?I ?Y ', ' MITRA ?10 ', ' AZKO ', ' ACE HARDWARE ', ' INFORMA ', ' MEBEL ', ' FURNITURE ',
  ' WARUNG ', ' KUE ', ' SEPATU ', ' SAFETY ', ' ELECTRONICS? ', ' ELEKTRONIK ',
  // Institutions and places, not businesses.
  ' KAWASAN ', ' KANTOR ', ' BPJS ', ' BANK ', ' SEKOLAH ', ' MASJID ', ' GEREJA ', ' RUMAH SAKIT ',
  ' HOTEL ', ' DESA ', ' DUSUN ',
].join('|'))

/** Google types that no glass buyer carries. */
const UNRELATED_TYPES = new Set([
  'health', 'medical_clinic', 'shoe_store', 'food', 'food_store', 'grocery_store',
  'supermarket', 'shopping_mall', 'atm', 'finance', 'tourist_attraction', 'restaurant',
  'cafe', 'lodging', 'school', 'jewelry_store', 'department_store', 'gift_shop',
  'housing_complex', 'electronics_store',
])

/**
 * Whether a scraped place is somewhere to sell flat glass.
 *
 * Name first, types second. The name is what the owner chose to say about
 * the business; Google's types are coarse and often wrong (a kaca-film shop
 * is `car_repair`, a tempering plant is `manufacturer` alongside every
 * sticker printer). So a type only ever decides a place whose name is silent.
 *
 * When in doubt the answer is review, not drop: a dropped place is invisible,
 * where a doubtful one left on the map costs a phone call. So drop needs
 * positive evidence — a word or a type — never mere silence.
 */
export function glassRelevance(name: string, types: string[]): Relevance {
  const excluded = excludeReason(name)
  if (excluded) return { verdict: 'drop', reason: excluded }

  const n = norm(name).replace(FALSE_GLASS, ' ')

  for (const [re, detail] of NOT_FLAT) {
    if (!re.test(n)) continue
    // Global only for the replace; a /g regex carries lastIndex between .test() calls.
    const rest = n.replace(new RegExp(re.source, 'g'), ' ')
    if (FLAT_WORK.test(rest) || ALUMINIUM_WORDS.test(rest)) break
    return { verdict: 'drop', reason: 'not-flat-glass', detail }
  }

  const glass = GLASS.test(n)
  if (AUTO_GLASS.test(n)) return { verdict: 'review', reason: 'auto-glass' }
  if (glass) return { verdict: 'keep', reason: 'glass' }

  if (ALUMINIUM_WORDS.test(n)) return { verdict: 'review', reason: 'aluminium' }
  if (CERAMIC.test(n)) return { verdict: 'drop', reason: 'ceramic' }
  if (UNRELATED_NAMES.test(n)) return { verdict: 'drop', reason: 'unrelated' }

  const badType = types.find((t) => UNRELATED_TYPES.has(t))
  if (badType) return { verdict: 'drop', reason: 'unrelated', detail: badType }

  // A glass query returned it and nothing says otherwise. Plenty of real
  // stockists trade under a bare family name.
  return { verdict: 'review', reason: 'no-product-in-name' }
}
