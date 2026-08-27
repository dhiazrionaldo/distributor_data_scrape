/**
 * Rebuild data/zonasi.db from the Excel source.
 *
 *   npm run seed                       ingest customers only (no API calls, free)
 *   npm run seed -- --geocode          also geocode (costs money, needs an API key)
 *   npm run seed -- --geocode --via-places
 *                                      geocode through Places Text Search instead,
 *                                      for a project where the Geocoding API is not
 *                                      enabled. Roughly six times the cost per lookup.
 */
import path from 'node:path'
import { openDb, migrate, syncAreas, upsertCustomers, listCustomers } from '@/lib/zonasi/db/repository'
import { readCustomers } from '@/lib/zonasi/ingest/customers'
import { geocodeCustomers, GeocodeConfigError } from '@/lib/zonasi/ingest/geocode'
import { relocateAll } from '@/lib/zonasi/geo/relocate'

const XLSX = path.resolve(process.cwd(), 'lib/data_ref/Data Customer Lokal MGF.xlsx')

const nf = new Intl.NumberFormat('id-ID')

async function main(): Promise<void> {
  const db = openDb()
  migrate(db)

  const areaCount = syncAreas(db)
  console.log(`Sinkron ${nf.format(areaCount)} wilayah administratif.`)

  const rows = await readCustomers(XLSX)
  upsertCustomers(db, rows)
  console.log(`Ingested ${nf.format(rows.length)} pelanggan.`)

  const byProvince = new Map<string, number>()
  for (const r of rows) {
    byProvince.set(r.provinceCode, (byProvince.get(r.provinceCode) ?? 0) + 1)
  }
  console.log(`Tersebar di ${nf.format(byProvince.size)} provinsi.`)

  if (process.argv.includes('--geocode')) {
    const key = process.env.GOOGLE_MAPS_API_KEY
    if (!key) {
      console.error('GOOGLE_MAPS_API_KEY is not set; skipping geocode.')
      process.exit(1)
    }
    const provider = process.argv.includes('--via-places') ? 'places' : 'geocoding'
    if (provider === 'places') {
      console.log('Geocoding via Places Text Search (~6x the per-lookup cost).')
    }

    try {
      const t = await geocodeCustomers(db, key, { provider })
      console.log(
        `Geocoded: ${t.exact} exact, ${t.approximate} approximate, ` +
        `${t.cityCentroid} city centroid, ${t.failed} failed.`,
      )
    } catch (err) {
      if (!(err instanceof GeocodeConfigError)) throw err
      console.error(`\nGeocode aborted on the first request: ${err.message}\n`)
      console.error('The key reached Google, so this is a project setting, not a typo.')
      console.error('Check, in the Google Cloud console:')
      console.error('  1. Geocoding API is enabled')
      console.error('  2. Billing is enabled on the project')
      console.error('  3. If the key is restricted, it allows server-side use')
      console.error('     (IP addresses or none — an HTTP-referrer restriction blocks this)')
      if (provider === 'geocoding') {
        console.error('\nIf Places API (New) is already enabled, you can use it instead:')
        console.error('  npm run seed -- --geocode --via-places')
        console.error('It costs roughly six times as much per lookup (~$3.90 for 121')
        console.error('customers rather than ~$0.60), so it is opt-in.')
      }
      process.exit(1)
    }
  }

  // Geometry, not text, decides which province a point belongs to. Running
  // this after the geocode means newly geocoded customers are located too.
  const rel = relocateAll(db)
  console.log(
    `Pemetaan wilayah: ${nf.format(rel.places)} lokasi, ` +
    `${nf.format(rel.customers)} pelanggan · ` +
    `${nf.format(rel.exact)} tepat, ${nf.format(rel.nearest)} terdekat, ` +
    `${nf.format(rel.none)} di luar wilayah.`,
  )
  if (rel.provinceChanged > 0) {
    console.log(
      `${nf.format(rel.provinceChanged)} titik pindah provinsi ` +
      `(koreksi dari tebakan teks ke geometri).`,
    )
  }

  const unplaced = listCustomers(db).filter((c) => c.lat === null)
  if (unplaced.length) {
    console.log(`${nf.format(unplaced.length)} pelanggan belum punya koordinat.`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
