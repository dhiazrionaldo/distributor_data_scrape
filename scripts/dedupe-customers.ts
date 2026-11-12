/**
 * Find and collapse duplicate customer rows.
 *
 *   npm run dedupe:customers                   report only, no customer rows touched
 *   npm run dedupe:customers -- --apply        merge the auto class, queue the rest
 *   npm run dedupe:customers -- --db path.db   operate on another database
 *   npm run dedupe:customers -- --apply --ignore-tripwire
 *
 * Reporting is the default, the opposite way round from import-visits. That
 * script writes rows; this one deletes them, and the safe default for deleting
 * is to do nothing.
 *
 * A report run is not read-only, though: it runs `migrate()` on whichever
 * database it opens and it writes the CSV. What it does not do is change or
 * delete a customer row — that is what `--apply` is for.
 */
import fs from 'node:fs'
import path from 'node:path'
import { openDb, migrate, listCustomers, listMatches, listPlaces,
  insertPendingMerge, listCustomerMerges, decidedMergePairs,
  mergePairKey } from '@/lib/zonasi/db/repository'
import { buildIdf } from '@/lib/zonasi/match/nameScore'
import { findDuplicates, customerAddress } from '@/lib/zonasi/match/duplicates'
import { mergeCustomers } from '@/lib/zonasi/match/merge'
import { csvField } from './lib/csv'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const ignoreTripwire = args.includes('--ignore-tripwire')

/**
 * The failure this guards against is a scorer bug that makes every name
 * resemble every other, which would merge the customer table down to nothing.
 * Five per cent is far above the 11 groups measured and far below a runaway.
 */
const TRIPWIRE_SHARE = 0.05

function dbPath(): string | undefined {  // undefined => openDb's own default
  const i = args.indexOf('--db')
  if (i === -1) return undefined
  const value = args[i + 1]
  if (!value || value.startsWith('--')) throw new Error('--db requires a local database path')
  return value
}

function main(): void {
  // openDb's parameter is optional and defaults to the project database, so
  // an absent --db needs no branch here.
  const db = openDb(dbPath())
  migrate(db)

  const customers = listCustomers(db)
  const places = listPlaces(db)
  const linked = new Set(
    listMatches(db).flatMap((m) => (m.customerId === null ? [] : [m.customerId])),
  )

  // The corpus is both tables: a token is boilerplate in this trade whether it
  // shows up in an ERP name or a Google one.
  const idf = buildIdf([
    ...customers.map((c) => c.nameNorm),
    ...places.map((p) => p.nameNorm),
  ])

  const already = decidedMergePairs(db)
  const pairs = findDuplicates(customers, idf, linked)
    .filter((p) => !already.has(mergePairKey(p.winner.code, p.loser.code)))

  const auto = pairs.filter((p) => p.klass === 'auto')
  const confirm = pairs.filter((p) => p.klass === 'confirm')
  const skipped = customers.filter((c) => !c.kecCode).length

  console.log(`customer=${customers.length}  otomatis=${auto.length}  perlu konfirmasi=${confirm.length}`)
  console.log(`dilewati (tanpa kecamatan)=${skipped}  sudah diputuskan=${already.size}`)

  const rows = [
    'class,name_score,address_score,metres,winner_code,winner_name,winner_address,loser_code,loser_name,loser_address',
    ...pairs.map((p) => [
      p.klass, p.nameScore.toFixed(3),
      p.addressScore === null ? '' : p.addressScore.toFixed(3),
      p.metres === null ? '' : Math.round(p.metres),
      p.winner.code, csvField(p.winner.name), csvField(customerAddress(p.winner)),
      p.loser.code, csvField(p.loser.name), csvField(customerAddress(p.loser)),
    ].join(',')),
  ].join('\n')

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const report = path.resolve(process.cwd(), 'data', `dedupe-${stamp}.csv`)
  fs.writeFileSync(report, rows, 'utf-8')
  console.log(`laporan: ${report}`)

  for (const p of auto) {
    console.log(`  OTOMATIS  ${p.winner.code} <- ${p.loser.code}  "${p.winner.name.trim()}"`)
  }

  if (!apply) {
    console.log('\nLaporan saja. Jalankan dengan --apply untuk menggabungkan.')
    return
  }

  if (auto.length > customers.length * TRIPWIRE_SHARE && !ignoreTripwire) {
    console.error(
      `\nTripwire: ${auto.length} penggabungan otomatis melebihi ` +
      `${(TRIPWIRE_SHARE * 100).toFixed(0)}% dari ${customers.length} customer.`,
    )
    console.error('Kalau memang disengaja: npm run dedupe:customers -- --apply --ignore-tripwire')
    process.exitCode = 1
    return
  }

  // Every merge must be logged, so an auto pair gets its queue row first and
  // is merged by that row's id. `mergeCustomers` requires the id for exactly
  // that reason: the record of what a merge destroyed cannot be optional, and
  // this loop is the path that runs with nobody watching.
  for (const p of auto) {
    insertPendingMerge(db, {
      winnerCode: p.winner.code, loserCode: p.loser.code,
      nameScore: p.nameScore, addressScore: p.addressScore, metres: p.metres,
    })
  }
  const idByPair = new Map(
    listCustomerMerges(db, 'pending')
      .map((m) => [mergePairKey(m.winnerCode, m.loserCode), m.id] as const),
  )

  let merged = 0
  for (const p of auto) {
    const mergeId = idByPair.get(mergePairKey(p.winner.code, p.loser.code))
    if (mergeId === undefined) {
      console.error(`  gagal ${p.winner.code} <- ${p.loser.code}: baris antrean tidak ditemukan`)
      continue
    }
    const result = mergeCustomers(db, {
      winnerCode: p.winner.code, loserCode: p.loser.code, mergeId,
    })
    if (result.ok) merged++
    else console.error(`  gagal ${p.winner.code} <- ${p.loser.code}: ${result.error}`)
  }

  for (const p of confirm) {
    insertPendingMerge(db, {
      winnerCode: p.winner.code, loserCode: p.loser.code,
      nameScore: p.nameScore, addressScore: p.addressScore, metres: p.metres,
    })
  }

  console.log(`\ndigabung=${merged}  masuk antrean konfirmasi=${confirm.length}`)
}

main()
