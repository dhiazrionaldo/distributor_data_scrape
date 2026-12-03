/**
 * Geocode the customers that have no usable point, then derive their
 * kabupaten and kecamatan from it.
 *
 *   npm run geocode:missing              report only, spends nothing
 *   npm run geocode:missing -- --apply   make the API calls and write
 *   npm run geocode:missing -- --apply --via-places
 *                                        use Places Text Search instead of
 *                                        Geocoding (far more expensive)
 *   npm run geocode:missing -- --apply --from-city
 *                                        spend nothing: copy a point from
 *                                        another row describing the same
 *                                        business, else place at the centre of
 *                                        the kabupaten the city names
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
import { buildKabIndex } from '@/lib/zonasi/ingest/kota'
import { planOfflinePlacement, type TwinSource } from '@/lib/zonasi/ingest/offlinePoint'
import { canonicalNameKey } from '@/lib/zonasi/match/duplicates'

/** Google Geocoding list price, USD per 1000 requests. Verify before relying on it. */
const GEOCODING_USD_PER_1000 = 5

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const viaPlaces = args.includes('--via-places')
const fromCity = args.includes('--from-city')
const resetCentroid = args.includes('--reset-centroid')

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
    const index = buildKabIndex(listAreas(db))

    // Rows that already hold a point are the only ones able to lend one.
    const twinsByName = new Map<string, TwinSource[]>()
    for (const c of before) {
      if (c.lat === null || c.lng === null) continue
      const k = canonicalNameKey(c.nameNorm)
      twinsByName.set(k, [...(twinsByName.get(k) ?? []), {
        code: c.code, lat: c.lat, lng: c.lng,
        geocodeStatus: c.geocodeStatus, kabCode: c.kabCode,
      }])
    }

    const tally = { twin: 0, centroid: 0, kabupaten: 0, province: 0 }
    const unresolved: string[] = []
    for (const c of pending) {
      const plan = planOfflinePlacement(
        c, index, twinsByName.get(canonicalNameKey(c.nameNorm)) ?? [])

      if (plan.kind === 'twin') {
        // A copied point is a real coordinate but not an independent one, so
        // it is recorded as 'approximate': good enough for the kecamatan gate
        // at 250 m, never mistaken for a geocoder finding the building.
        setCustomerGeocode(db, c.code, { lat: plan.lat, lng: plan.lng, status: 'approximate' })
        setCustomerLocation(db, c.code, locate(plan.lng, plan.lat))
        tally.twin++
      } else if (plan.kind === 'centroid') {
        setCustomerGeocode(db, c.code, { lat: plan.lat, lng: plan.lng, status: 'city_centroid' })
        setCustomerLocation(db, c.code, locate(plan.lng, plan.lat))
        tally.centroid++
      } else if (plan.kind === 'kabupaten') {
        // No honest point, but the regency itself is real information and the
        // prospect matcher's kabupaten gate asks for nothing more. The null
        // province keeps the one the ingest established.
        setCustomerLocation(db, c.code, {
          provinceCode: null, kabCode: plan.kabCode, kecCode: null, located: 'none',
        })
        tally.kabupaten++
      } else {
        tally.province++
        unresolved.push(`${c.code} (${c.city})`)
      }
    }

    const after = listCustomers(db).filter((c) => pending.some((p) => p.code === c.code))
    console.log(`\ntitik disalin dari baris kembar=${tally.twin}  (geocode_status='approximate')`)
    console.log(`ditempatkan di pusat kabupaten=${tally.centroid}  (geocode_status='city_centroid')`)
    console.log(`dapat kabupaten tanpa titik=${tally.kabupaten}  (kena gate kabupaten, tidak muncul di peta)`)
    console.log(`cuma dapat provinsi=${tally.province}`)
    console.log(`kabupaten terisi=${after.filter((c) => c.kabCode !== null).length} dari ${pending.length}`)
    console.log(`  kec_code dari sebuah centroid itu artefak penempatan, bukan lokasi`)
    if (unresolved.length) {
      console.log(`tidak terselesaikan=${unresolved.length}: ${unresolved.slice(0, 20).join(', ')}${
        unresolved.length > 20 ? ` ... (+${unresolved.length - 20})` : ''}`)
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
