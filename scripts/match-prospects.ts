/**
 * Offer unmatched Google prospects to a person as a review queue.
 *
 *   npm run match:prospects              report only: writes the CSV, no match rows
 *   npm run match:prospects -- --apply   write the queue as `review` rows
 *   npm run match:prospects -- --db p    operate on another database
 *
 * Reports by default, like `dedupe:customers` and for a related reason: a row
 * written here makes a prospect stop looking like an opportunity, and the safe
 * default for that is to do nothing.
 *
 * Nothing is auto-linked. Every row written has `status = 'review'`; the
 * decision is a person's, through the map's review queue, and confirming one
 * runs `confirmMatch`, which also copies the place's precise coordinates onto
 * the customer unless the customer's geocode is already `exact`.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  openDb, migrate, listCustomers, listPlaces, listMatches, putMatch,
} from '@/lib/zonasi/db/repository'
import { buildIdf } from '@/lib/zonasi/match/nameScore'
import { findProspectCandidates, type ExistingLink } from '@/lib/zonasi/match/prospect'
import { csvField } from './lib/csv'

/** A scoring change that suddenly matches everything is the failure this catches. */
const TRIPWIRE_SHARE = 0.05

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const ignoreTripwire = args.includes('--ignore-tripwire')

function dbPath(): string | undefined {
  const i = args.indexOf('--db')
  if (i === -1) return undefined
  const value = args[i + 1]
  if (!value || value.startsWith('--')) throw new Error('--db requires a local database path')
  return value
}

function main(): void {
  const db = openDb(dbPath())
  migrate(db)

  const customers = listCustomers(db)
  const places = listPlaces(db)
  const allMatches = listMatches(db)
  const matched = new Set(allMatches.map((m) => m.placeId))
  const placeNameById = new Map(places.map((p) => [p.placeId, p.name]))
  const codeById = new Map(customers.map((c) => [c.id, c.code]))

  // A rejection says this place is not that customer; it does not make the
  // customer taken, so it must not seed a claim. Only rows that assert a live
  // link do. A row whose customer no longer exists claims nothing either —
  // its claim died with the row it pointed at.
  const existingLinks: ExistingLink[] = []
  for (const m of allMatches) {
    if (m.customerId === null || m.status === 'rejected') continue
    const customerCode = codeById.get(m.customerId)
    if (customerCode === undefined) continue
    existingLinks.push({
      customerCode,
      placeId: m.placeId,
      placeName: placeNameById.get(m.placeId) ?? m.placeId,
    })
  }
  const idf = buildIdf([
    ...customers.map((c) => c.nameNorm),
    ...places.map((p) => p.nameNorm),
  ])

  const result = findProspectCandidates(places, customers, idf, matched, existingLinks)
  const unmatched = places.length - matched.size

  console.log(`prospek=${places.length}  sudah ter-match=${matched.size}  belum=${unmatched}`)
  console.log(`customer=${customers.length}  dilewati (tanpa kecamatan dan kabupaten)=${result.skippedCustomers}`)
  console.log(`siap antrean=${result.queued.length}  perlu dilihat manual=${result.ambiguous.length}`)

  const rows = [
    'kelas,alasan,gate,skor_nama,skor_alamat,meter,place_id,nama_prospek,alamat_prospek,kode_customer,nama_customer,alamat_customer,saingan',
    ...result.queued.map((c) => [
      'antrean', '', c.gate, c.nameScore.toFixed(3), c.addressScore.toFixed(3),
      c.metres === null ? '' : Math.round(c.metres),
      csvField(c.placeId), csvField(c.placeName), csvField(c.placeAddress ?? ''),
      csvField(c.customerCode), csvField(c.customerName), csvField(c.customerAddress ?? ''),
      '',
    ].join(',')),
    ...result.ambiguous.flatMap((g) => g.candidates.map((c) => [
      'ambigu', g.reason, c.gate, c.nameScore.toFixed(3), c.addressScore.toFixed(3),
      c.metres === null ? '' : Math.round(c.metres),
      csvField(c.placeId), csvField(c.placeName), csvField(c.placeAddress ?? ''),
      csvField(c.customerCode), csvField(c.customerName), csvField(c.customerAddress ?? ''),
      csvField((g.claimedBy ?? []).join(' | ')),
    ].join(','))),
  ].join('\n') + '\n'

  const dir = path.resolve(process.cwd(), 'data')
  fs.mkdirSync(dir, { recursive: true })
  const report = path.join(dir, `match-prospects-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`)
  fs.writeFileSync(report, rows, 'utf-8')
  console.log(`laporan: ${report}`)

  for (const c of result.queued) {
    console.log(
      `  ANTREAN  nama ${c.nameScore.toFixed(2)} alamat ${c.addressScore.toFixed(2)}` +
      ` ${c.metres === null ? 'tanpa-titik' : Math.round(c.metres) + 'm'} [${c.gate}]` +
      ` | ${c.placeName} -> ${c.customerName} [${c.customerCode}]`,
    )
  }

  console.log('Catatan: skor nama rendah itu wajar di sini; yang menentukan adalah alamat dan jarak.')

  if (!apply) {
    console.log('\nLaporan saja. Jalankan dengan --apply untuk mengisi antrean review.')
    return
  }

  if (unmatched > 0 && result.queued.length > unmatched * TRIPWIRE_SHARE && !ignoreTripwire) {
    console.error(
      `\nTripwire: ${result.queued.length} kandidat melebihi ` +
      `${(TRIPWIRE_SHARE * 100).toFixed(0)}% dari ${unmatched} prospek yang belum ter-match.`,
    )
    console.error('Kalau memang disengaja: npm run match:prospects -- --apply --ignore-tripwire')
    process.exitCode = 1
    return
  }

  // `putMatch` upserts — `ON CONFLICT(place_id) DO UPDATE` — so it will not
  // refuse on your behalf. The protection against overwriting a human verdict
  // is this filter plus `findProspectCandidates` skipping already-matched
  // places; the guard below is the second of the two and must stay.
  const byCode = new Map(customers.map((c) => [c.code, c.id]))
  let written = 0
  for (const c of result.queued) {
    if (matched.has(c.placeId)) continue
    const customerId = byCode.get(c.customerCode)
    if (customerId === undefined) continue
    putMatch(db, {
      placeId: c.placeId, customerId, score: c.nameScore, status: 'review',
    })
    written++
  }

  console.log(`\nditulis sebagai review=${written}`)
  console.log('Putuskan di antrean review pada peta. Konfirmasi juga memperbaiki koordinat customer yang geocode-nya belum exact.')
}

main()
