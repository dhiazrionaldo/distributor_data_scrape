/**
 * Rebuild data/zonasi.db from the Excel source.
 *
 *   npm run seed              ingest customers only (no API calls, free)
 *   npm run seed -- --geocode also geocode (costs money, needs an API key)
 */
import path from 'node:path'
import { openDb, migrate, syncAreas, upsertCustomers, listCustomers } from '@/lib/zonasi/db/repository'
import { readCustomers } from '@/lib/zonasi/ingest/customers'
import { geocodeCustomers } from '@/lib/zonasi/ingest/geocode'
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
    const t = await geocodeCustomers(db, key)
    console.log(
      `Geocoded: ${t.exact} exact, ${t.approximate} approximate, ` +
      `${t.cityCentroid} city centroid, ${t.failed} failed.`,
    )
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
