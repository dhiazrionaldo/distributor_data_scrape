/**
 * Geocode the customers that have no usable point, then derive their
 * kabupaten and kecamatan from it.
 *
 *   npm run geocode:missing              report only, spends nothing
 *   npm run geocode:missing -- --apply   make the API calls and write
 *   npm run geocode:missing -- --apply --via-places
 *                                        use Places Text Search instead of
 *                                        Geocoding (far more expensive)
 *
 * Reporting is the default because this command spends real money, the same
 * reasoning `dedupe:customers` uses for deleting rows: the safe default for an
 * irreversible side effect is to do nothing.
 *
 * Why this exists next to `seed -- --geocode`: that path re-reads the ERP
 * spreadsheet and re-upserts every row in it, which would resurrect customers
 * a dedupe merge has just removed. This one touches only the rows that lack a
 * point, whatever source they came from.
 *
 * A row whose address cannot be resolved falls back to its city centre and is
 * recorded as `geocode_status = 'city_centroid'`. Its kecamatan is then a
 * guess, and that status is the marker to read before trusting it — nothing
 * else needs to record the distinction, and `relocateAll`/`setCustomerLocation`
 * leave `geocode_status` alone.
 */
import {
  openDb, migrate, listCustomers, listAreas, setCustomerLocation, setCustomerGeocode,
} from '@/lib/zonasi/db/repository'
import { geocodeCustomers, GeocodeConfigError } from '@/lib/zonasi/ingest/geocode'
import { locate } from '@/lib/zonasi/geo/locate'

/** Google Geocoding list price, USD per 1000 requests. Verify before relying on it. */
const GEOCODING_USD_PER_1000 = 5

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const viaPlaces = args.includes('--via-places')
const fromCity = args.includes('--from-city')
const resetCentroid = args.includes('--reset-centroid')

/**
 * Strip the administrative prefix so an ERP/visit `city` can meet the area
 * vocabulary's own spelling. Measured against the 85 rows that needed it:
 * exact matching alone resolved 51, and this normalisation takes it to 83.
 * `KOTA JAKARTA TIMUR` has to reach `KOTA ADMINISTRASI JAKARTA TIMUR`, and
 * `KABUPATEN BOGOR` has to reach `BOGOR` without colliding with `KOTA BOGOR`
 * — which is why callers try the exact name first and only then this.
 */
function bareAreaName(raw: string): string {
  return raw
    .trim().toUpperCase()
    .replace(/^(KOTA ADMINISTRASI|KOTA ADM\.?|KOTA|KABUPATEN|KAB\.?)\s+/, '')
    .replace(/\bDAN\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Place a row at the centre of the kabupaten its `city` names, with no API call.
 *
 * The honesty cost is specific and worth stating: `kab_code` afterwards is real
 * information, taken from `city`, but `kec_code` is a placement artifact — every
 * row in one kabupaten lands in whichever kecamatan contains that kabupaten's
 * centre. The row is marked `geocode_status = 'city_centroid'` so anything that
 * cares can tell, and prospect matching must not treat such a kecamatan as a
 * location. It is the same trade `geocodeCustomers` already makes when an
 * address will not resolve: a centroid is honest imprecision, and dropping the
 * customer off the map is not.
 */
function cityCentre(
  city: string, byExact: Map<string, { name: string; bbox: readonly number[] }[]>,
  byBare: Map<string, { name: string; bbox: readonly number[] }[]>,
): { lat: number; lng: number } | null {
  const exact = byExact.get(city.trim().toUpperCase())
  if (exact?.length === 1) {
    const [w, s, e, n] = exact[0].bbox
    return { lng: (w + e) / 2, lat: (s + n) / 2 }
  }

  let bare = byBare.get(bareAreaName(city)) ?? []
  // The administrative prefix is information, so use it instead of discarding
  // it and then refusing the ambiguity that discarding created: `KABUPATEN
  // BOGOR` and `KOTA BOGOR` both reduce to `BOGOR`, and they are two different
  // places. A source that says KABUPATEN cannot mean the KOTA candidate.
  const isKota = /^KOTA\b/.test(city.trim().toUpperCase())
  if (bare.length > 1) {
    const sameKind = bare.filter((a) => /^KOTA\b/.test(a.name.trim().toUpperCase()) === isKota)
    if (sameKind.length === 1) bare = sameKind
  }
  // Still ambiguous: refuse rather than pick one.
  if (bare.length !== 1) return null
  const [w, s, e, n] = bare[0].bbox
  return { lng: (w + e) / 2, lat: (s + n) / 2 }
}

function dbPath(): string | undefined {
  const i = args.indexOf('--db')
  if (i === -1) return undefined
  const value = args[i + 1]
  if (!value || value.startsWith('--')) throw new Error('--db requires a local database path')
  return value
}

/** The rows `geocodeCustomers({ onlyMissing: true })` will act on. */
function needsPoint(c: { lat: number | null; geocodeStatus: string }): boolean {
  return c.lat === null || c.geocodeStatus === 'failed'
}

async function main(): Promise<void> {
  const db = openDb(dbPath())
  migrate(db)

  const before = listCustomers(db)
  const pending = before.filter(needsPoint)
  const usdPer1000 = viaPlaces
    ? Number(process.env.PLACES_USD_PER_1000 ?? 32)
    : GEOCODING_USD_PER_1000

  console.log(`customer=${before.length}  tanpa titik=${pending.length}`)
  console.log(`tanpa kecamatan=${before.filter((c) => c.kecCode === null).length}`)
  console.log(
    `perkiraan biaya=${pending.length} panggilan x $${usdPer1000}/1000 = ` +
    `$${((pending.length * usdPer1000) / 1000).toFixed(2)}` +
    `  (${viaPlaces ? 'Places Text Search' : 'Geocoding'})`,
  )

  if (resetCentroid) {
    const centroids = before.filter((c) => c.geocodeStatus === 'city_centroid')
    console.log(`\nber-status city_centroid=${centroids.length}`)
    if (!apply) {
      console.log('Laporan saja. Tambahkan --apply untuk membuka kembali baris ini.')
      return
    }
    // Re-open them for a real geocode: `onlyMissing` skips any row that has a
    // point and is not 'failed', so a centroid placement would otherwise block
    // the better answer forever.
    for (const c of centroids) {
      setCustomerGeocode(db, c.code, { lat: null, lng: null, status: 'failed' })
    }
    console.log(`dibuka kembali=${centroids.length}. Jalankan geocode:missing -- --apply setelah billing aktif.`)
    return
  }

  if (!apply) {
    console.log(
      fromCity
        ? '\nLaporan saja. Jalankan dengan --apply --from-city untuk menempatkan di pusat kabupaten.'
        : '\nLaporan saja, tidak ada panggilan API. Jalankan dengan --apply untuk mengisi.',
    )
    return
  }
  if (pending.length === 0) {
    console.log('\nTidak ada yang perlu di-geocode.')
    return
  }

  if (fromCity) {
    const kab = listAreas(db).filter((a) => a.level === 'kabupaten')
    const byExact = new Map<string, typeof kab>()
    const byBare = new Map<string, typeof kab>()
    for (const a of kab) {
      const e = a.name.trim().toUpperCase()
      const b = bareAreaName(a.name)
      byExact.set(e, [...(byExact.get(e) ?? []), a])
      byBare.set(b, [...(byBare.get(b) ?? []), a])
    }

    let placed = 0
    const unresolved: string[] = []
    for (const c of pending) {
      const centre = cityCentre(c.city, byExact, byBare)
      if (!centre) { unresolved.push(`${c.code} (${c.city})`); continue }
      setCustomerGeocode(db, c.code, { ...centre, status: 'city_centroid' })
      setCustomerLocation(db, c.code, locate(centre.lng, centre.lat))
      placed++
    }

    const after = listCustomers(db).filter((c) => pending.some((p) => p.code === c.code))
    console.log(`\nditempatkan di pusat kabupaten=${placed} dari ${pending.length}`)
    console.log(`kecamatan terisi=${after.filter((c) => c.kecCode !== null).length}`)
    console.log(`  semuanya bertanda geocode_status='city_centroid' — kab_code benar, kec_code artefak penempatan`)
    if (unresolved.length) {
      console.log(`tidak terselesaikan=${unresolved.length}: ${unresolved.join(', ')}`)
    }
    console.log(
      '\nUntuk mengganti dengan geocode sungguhan nanti:' +
      '\n  npm run geocode:missing -- --reset-centroid --apply' +
      '\n  npm run geocode:missing -- --apply',
    )
    return
  }

  const key = process.env.GOOGLE_MAPS_API_KEY
  if (!key) {
    console.error('\nGOOGLE_MAPS_API_KEY belum diisi di .env. Tidak ada yang dikerjakan.')
    process.exitCode = 1
    return
  }

  const codes = new Set(pending.map((c) => c.code))

  let tally
  try {
    tally = await geocodeCustomers(db, key, {
      onlyMissing: true,
      provider: viaPlaces ? 'places' : 'geocoding',
    })
  } catch (error) {
    if (error instanceof GeocodeConfigError) {
      console.error(`\n${error.message}`)
      process.exitCode = 1
      return
    }
    throw error
  }

  console.log(
    `\nhasil geocode: tepat=${tally.exact}  perkiraan=${tally.approximate}` +
    `  pusat-kota=${tally.cityCentroid}  gagal=${tally.failed}`,
  )

  // Targeted relocation, not relocateAll(): that sweeps every place and every
  // geocoded customer in the database and would rewrite province assignments
  // for rows this command has no business touching.
  let located = 0
  for (const c of listCustomers(db)) {
    if (!codes.has(c.code) || c.lat === null || c.lng === null) continue
    setCustomerLocation(db, c.code, locate(c.lng, c.lat))
    located++
  }

  const after = listCustomers(db).filter((c) => codes.has(c.code))
  const filled = after.filter((c) => c.kecCode !== null)
  const guessed = filled.filter((c) => c.geocodeStatus === 'city_centroid')

  console.log(`direlokasi=${located}`)
  console.log(`kecamatan terisi=${filled.length} dari ${codes.size}`)
  console.log(`  di antaranya terkaan pusat-kota=${guessed.length}  (geocode_status='city_centroid')`)
  console.log(`masih tanpa kecamatan=${codes.size - filled.length}`)
  console.log(`\nsisa customer tanpa kecamatan di seluruh tabel=${
    listCustomers(db).filter((c) => c.kecCode === null).length}`)
}

main()
