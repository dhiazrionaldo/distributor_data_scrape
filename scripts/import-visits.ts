/**
 * Import marketing-visit customers from MySQL into data/zonasi.db.
 *
 *   npm run import:visits -- --dry-run     classify and report, write nothing
 *   npm run import:visits                  save to the local map database
 *
 * Either way the CSV report is written first. Read-only against MySQL. See
 * docs/superpowers/specs/2026-10-07-marketing-visit-import-design.md
 */
import fs from 'node:fs'
import path from 'node:path'
import mysql from 'mysql2/promise'
import { DatabaseSync } from 'node:sqlite'
import { applyVisits } from '@/lib/zonasi/ingest/applyVisits'
import { openDb, migrate, listCustomers, listPlaces, listAreas } from '@/lib/zonasi/db/repository'
import { locate } from '@/lib/zonasi/geo/locate'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import { tokenSetScore } from '@/lib/zonasi/match/link'
import {
  readCoord, buildRegencyIndex, provinceOfRegency, classifyVisit,
  nearestPlace, linkStatusFor, findErpDuplicate,
  type VisitRow, type VisitVerdict, type ErpCandidate,
} from '@/lib/zonasi/ingest/visits'

/** Above this share of regency conflicts something changed upstream, and
 *  importing through it is worse than stopping. 11.1% on 2026-10-07. */
const MAX_CONFLICT_RATE = 0.20

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const ignoreTripwire = args.includes('--ignore-tripwire')

const nf = new Intl.NumberFormat('id-ID')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = path.resolve(process.cwd(), 'data')

function env(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set. Add it to .env — see .env.example.`)
  return v
}

const SQL = `
  SELECT emt.ext_id, emt.no_toko, emt.nama_outlet, emt.nama_pemilik,
         emt.alamat, emt.no_tlp, emt.jenis_usaha, emt.lat, emt.\`long\` AS lng,
         ear.name AS kota_name
    FROM \`mionetrans_prod\`.\`ext_marketingsur_toko\` emt
    LEFT JOIN mioneext_prod.ext_addr_regencies ear ON emt.kota = ear.id
   WHERE emt.isDeleted = 0 OR emt.isDeleted IS NULL
   ORDER BY emt.ext_id
`

async function readVisits(): Promise<VisitRow[]> {
  const port = Number(process.env.MYSQL_PORT ?? 3306)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`MYSQL_PORT must be an integer between 1 and 65535, got "${process.env.MYSQL_PORT}".`)
  }
  const conn = await mysql.createConnection({
    host: env('MYSQL_HOST'),
    port,
    user: env('MYSQL_USER'),
    password: env('MYSQL_PASSWORD'),
    connectTimeout: 15000,
  })
  try {
    // SELECT only. Read-only permissions are enforced by the MySQL account.
    const [rows] = await conn.query(SQL)
    return (rows as Record<string, unknown>[]).map((r) => ({
      extId: Number(r.ext_id),
      noToko: String(r.no_toko ?? ''),
      namaOutlet: String(r.nama_outlet ?? ''),
      namaPemilik: r.nama_pemilik === null ? null : String(r.nama_pemilik),
      alamat: r.alamat === null ? null : String(r.alamat),
      noTlp: r.no_tlp === null ? null : String(r.no_tlp),
      jenisUsaha: r.jenis_usaha === null ? null : String(r.jenis_usaha),
      lat: r.lat === null ? null : String(r.lat),
      lng: r.lng === null ? null : String(r.lng),
      kotaName: r.kota_name === null ? null : String(r.kota_name),
    }))
  } finally {
    // A failure to close must not replace the original error.
    await conn.end().catch(() => {})
  }
}

export interface Decided {
  row: VisitRow
  verdict: VisitVerdict
  /** Only for a clean row that sits near a scraped place. */
  link: { placeId: string; metres: number; status: 'auto' | 'review'; score: number } | null
  erpHit: { code: string; name: string; score: number } | null
  /** Regency name did not resolve, yet GPS supplied a province: imported, but
   *  nothing cross-checked the coordinate against a stated regency. */
  unverified: boolean
}

async function main(): Promise<void> {
  const dbArg = args.indexOf('--db')
  if (dbArg !== -1 && (!args[dbArg + 1] || args[dbArg + 1].startsWith('--'))) {
    throw new Error('--db requires a local database path')
  }
  const dbPath = path.resolve(args[dbArg + 1] && dbArg !== -1 ? args[dbArg + 1] : 'data/zonasi.db')
  const db = dryRun ? new DatabaseSync(dbPath, { readOnly: true }) : openDb(dbPath)
  try {
  if (!dryRun) migrate(db)

  const areas = listAreas(db)
  const regencyIndex = buildRegencyIndex(
    areas.map((a) => ({ name: a.name, level: a.level, parentCode: a.parentCode })),
  )

  const places = listPlaces(db)
  const placeCandidates = places.map((p) => ({ placeId: p.placeId, lat: p.lat, lng: p.lng }))
  const placeNameNorm = new Map(places.map((p) => [p.placeId, p.nameNorm]))

  const existing = listCustomers(db)
  // Only SAP-coded rows are duplicate candidates; MT rows are this import's own
  // output and must not match themselves on a re-run.
  const erp: ErpCandidate[] = existing
    .filter((c) => /^[0-9]/.test(c.code))
    .map((c) => ({ code: c.code, name: c.name, nameNorm: c.nameNorm }))

  const visits = await readVisits()
  console.log(`Terbaca ${nf.format(visits.length)} kunjungan dari MySQL.`)

  const decided: Decided[] = []
  const unresolvedRegency: string[] = []
  for (const row of visits) {
    const statedProvince = provinceOfRegency(regencyIndex, row.kotaName)

    // readCoord, never Number(): "-6.188951," is real production data and
    // Number() turns it into NaN. It also applies the bounding box, so locate()
    // is only ever asked about a plausible point.
    const coord = readCoord(row.lat, row.lng)
    const probe = typeof coord === 'string'
      ? null
      : locate(coord.lng, coord.lat)
    const located = probe && probe.provinceCode !== null ? probe : null
    // Only a risk when the coordinate cannot supply a province either: then the
    // regency name is the sole source and an unresolved name is an unimportable shop.
    if (statedProvince === null && located === null) {
      unresolvedRegency.push(row.kotaName ?? '(kosong)')
    }
    const geoRegencyName = located?.kabCode
      ? areaByCode(located.kabCode)?.name ?? null
      : null

    const nameNorm = normalizeCompanyName(row.namaOutlet ?? '')
    // No province gate: see findErpDuplicate. A gate catches none of the four
    // real duplicates, which all sit across a provincial boundary.
    const erpHit = findErpDuplicate(nameNorm, erp)

    const verdict = classifyVisit({
      row, located, statedProvince, geoRegencyName, erpDuplicate: erpHit !== null,
    })

    let link: Decided['link'] = null
    if (verdict.kind === 'clean') {
      const hit = nearestPlace(verdict.lat, verdict.lng, placeCandidates)
      const status = hit ? linkStatusFor(hit.metres) : null
      if (hit && status) {
        link = {
          placeId: hit.placeId, metres: hit.metres, status,
          // The column means name similarity, so the real score is stored even
          // when it is low. ReviewQueue shows the distance beside it.
          score: tokenSetScore(nameNorm, placeNameNorm.get(hit.placeId) ?? ''),
        }
      }
    }

    const unverified = verdict.kind === 'clean' && statedProvince === null && located !== null
    decided.push({ row, verdict, link, erpHit, unverified })
  }

  const tripped = report(decided, unresolvedRegency)
  // The CSV goes out before any exit: the tripwire message tells the operator
  // to read it.
  writeCsv(decided)

  if (tripped) {
    console.error(
      `
BERHENTI: tingkat bentrok melewati batas ${(MAX_CONFLICT_RATE * 100).toFixed(0)}%.`)
    console.error('Ada yang berubah di hulu. Periksa CSV dulu.')
    console.error('Kalau memang disengaja: npm run import:visits -- --ignore-tripwire')
    throw new Error('Visit import stopped by coordinate conflict tripwire')
  }

  if (dryRun) {
    console.log('\n--dry-run: tidak ada perubahan yang ditulis ke database.')
    return
  }
  const result = applyVisits(db, decided)
  console.log(`\nDisimpan lokal: ${nf.format(result.imported)} kunjungan, ${nf.format(result.linked)} tautan, ${nf.format(result.unplaced)} belum punya koordinat.`)
  } finally {
    db.close()
  }
}

/** Prints the summary. Returns true when the conflict-rate tripwire fired. */
function report(decided: Decided[], unresolvedRegency: string[]): boolean {
  const clean = decided.filter((d) => d.verdict.kind === 'clean')
  const addressOnly = decided.filter((d) => d.verdict.kind === 'address-only')
  const blocked = decided.filter((d) => d.verdict.kind === 'blocked')
  const unverified = decided.filter((d) => d.unverified)

  const issue = (name: string) =>
    decided.filter((d) => d.verdict.kind !== 'clean' && d.verdict.issue === name).length

  console.log('\nPutusan per baris:')
  console.log(`  bersih (GPS terverifikasi)      ${nf.format(clean.length)}`)
  console.log(`  hanya alamat (GPS dibuang)      ${nf.format(addressOnly.length)}`)
  console.log(`  ditahan total                   ${nf.format(blocked.length)}`)
  console.log('\nRincian masalah:')
  for (const name of [
    'bentrok-kota', 'wilayah-tidak-ditemukan', 'luar-kotak-indonesia',
    'koordinat-tidak-terbaca', 'provinsi-tidak-bisa-ditentukan', 'dugaan-duplikat-erp',
  ]) {
    console.log(`  ${name.padEnd(32)}${nf.format(issue(name))}`)
  }

  // Beyond the brief, by request: customers.province_code is NOT NULL, so a
  // regency name that does not resolve is a shop that silently cannot import.
  const distinctUnresolved = [...new Set(unresolvedRegency)].sort()
  console.log(`  kota tak terbaca & tanpa GPS    ${nf.format(unresolvedRegency.length)}`)
  if (distinctUnresolved.length > 0) {
    console.log(`  nama yang gagal: ${distinctUnresolved.join('; ')}`)
  }

  console.log(`  diimpor, GPS tak terverifikasi  ${nf.format(unverified.length)}  (kota MySQL tak terbaca, koordinat tidak diperiksa silang)`)

  const auto = decided.filter((d) => d.link?.status === 'auto').length
  const review = decided.filter((d) => d.link?.status === 'review').length
  console.log('\nTautan ke places:')
  console.log(`  <=50m  -> auto                  ${nf.format(auto)}`)
  console.log(`  50-120m -> review               ${nf.format(review)}`)
  console.log(`  berdiri sendiri                 ${nf.format(clean.length - auto - review)}`)
  // Two visits within range of one place collapse to one link on the write path
  // (upsert on place_id), so row counts can overstate what will be written.
  const distinctPlaces = new Set(
    decided.flatMap((d) => (d.link ? [d.link.placeId] : [])),
  ).size
  console.log(`  place_id berbeda di semua tautan ${nf.format(distinctPlaces)}`)
  if (distinctPlaces < auto + review) {
    console.warn(`  PERINGATAN: ${nf.format(auto + review)} tautan tetapi hanya ${nf.format(distinctPlaces)} place berbeda — `
      + 'beberapa kunjungan berebut place yang sama; hanya satu yang akan bertahan.')
  }

  const verifiable = clean.length - unverified.length + issue('bentrok-kota')
  const rate = verifiable === 0 ? 0 : issue('bentrok-kota') / verifiable
  console.log(`\nTingkat bentrok koordinat: ${(rate * 100).toFixed(1)}% `
    + `(${nf.format(issue('bentrok-kota'))} dari ${nf.format(verifiable)} yang bisa dicek)`)

  return rate > MAX_CONFLICT_RATE && !ignoreTripwire
}

function writeCsv(decided: Decided[]): void {
  const header = [
    'no_toko', 'ext_id', 'nama_outlet', 'jenis_usaha', 'alamat',
    'kota_mysql', 'kota_locate', 'lat_mentah', 'long_mentah',
    'masalah', 'tindakan', 'dugaan_duplikat_erp',
  ]
  const rows = decided
    .filter((d) => d.verdict.kind !== 'clean' || d.unverified)
    .map((d) => {
      if (d.verdict.kind === 'clean') {
        return [
          d.row.noToko, String(d.row.extId), d.row.namaOutlet, d.row.jenisUsaha ?? '',
          d.row.alamat ?? '', d.row.kotaName ?? '', '',
          d.row.lat ?? '', d.row.lng ?? '', 'kota-mysql-tidak-terbaca',
          'diimpor, GPS tak terverifikasi',
          d.erpHit ? `${d.erpHit.code} ${d.erpHit.name} (${d.erpHit.score.toFixed(2)})` : '',
        ]
      }
      const v = d.verdict
      return [
        d.row.noToko, String(d.row.extId), d.row.namaOutlet, d.row.jenisUsaha ?? '',
        d.row.alamat ?? '', d.row.kotaName ?? '', v.geoRegency ?? '',
        d.row.lat ?? '', d.row.lng ?? '', v.issue,
        v.kind === 'address-only' ? 'diimpor tanpa koordinat' : 'tidak diimpor',
        d.erpHit ? `${d.erpHit.code} ${d.erpHit.name} (${d.erpHit.score.toFixed(2)})` : '',
      ]
    })

  fs.mkdirSync(outDir, { recursive: true })
  const csvPath = path.join(outDir, `visit-import-${stamp}.csv`)
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
  // BOM so Excel opens it as UTF-8, same as recheck-places.ts.
  fs.writeFileSync(
    csvPath,
    '﻿' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\n'),
  )
  console.log(`\nLaporan: ${csvPath} (${nf.format(rows.length)} baris)`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
