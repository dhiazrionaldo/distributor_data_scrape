/**
 * Re-check every scraped place against the glass-buyer rule in
 * lib/zonasi/scrape/relevance.ts, for data stored before that rule existed.
 *
 *   npm run recheck                        report only, changes nothing
 *   npm run recheck -- --apply             hide what fails, re-derive kinds
 *   npm run recheck -- --apply --ceramic-run 3
 *                                          also hide bare-named places that only
 *                                          the ceramic-term sweep (run 3) found
 *
 * Nothing is deleted. A failing place gets a tombstone in place_edits, the same
 * record a hand delete in /manage writes, so it stays hidden across re-scrapes
 * and "Kembalikan" in /manage brings any single one back. --apply also writes a
 * full snapshot of the database first.
 *
 * Places a human has decided on, or that the matcher linked to a customer, are
 * never hidden: they are reported instead, for a person to look at.
 */
import fs from 'node:fs'
import path from 'node:path'
import { openDb, migrate } from '@/lib/zonasi/db/repository'
import { readPlaceEdits, putPlaceEdit } from '@/lib/zonasi/db/overlay'
import { glassRelevance, type Relevance } from '@/lib/zonasi/scrape/relevance'
import { inferKind } from '@/lib/zonasi/scrape/queryPlan'
import type { PlaceKind } from '@/lib/zonasi/types'

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const runArg = args.indexOf('--ceramic-run')
const ceramicRun = runArg >= 0 ? Number(args[runArg + 1]) : null

const nf = new Intl.NumberFormat('id-ID')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')

interface Row {
  place_id: string
  name: string
  address: string | null
  raw_types: string
  kind: PlaceKind
  first_seen_at: string
  match_status: string | null
}

function main(): void {
  const db = openDb()
  migrate(db)

  let ceramicSince: string | null = null
  if (ceramicRun !== null) {
    const run = db.prepare('SELECT started_at FROM scrape_runs WHERE id = ?').get(ceramicRun) as
      { started_at: string } | undefined
    if (!run) throw new Error(`no scrape run with id ${ceramicRun}`)
    ceramicSince = run.started_at
  }

  const edits = readPlaceEdits(db)
  const rows = db.prepare(`
    SELECT p.place_id, p.name, p.address, p.raw_types, p.kind, p.first_seen_at,
           m.status AS match_status
    FROM places p LEFT JOIN matches m ON m.place_id = p.place_id
    ORDER BY p.name
  `).all() as unknown as Row[]

  const report: string[][] = []
  const toHide: string[] = []
  const kindChanges: [string, PlaceKind][] = []
  const protectedRows: string[] = []
  const tally = new Map<string, number>()

  for (const r of rows) {
    if (edits.get(r.place_id)?.deleted) continue
    const types = JSON.parse(r.raw_types) as string[]

    let rel: Relevance = glassRelevance(r.name, types)
    if (
      ceramicSince && rel.verdict === 'review' && rel.reason === 'no-product-in-name'
      && r.first_seen_at >= ceramicSince
    ) {
      rel = { verdict: 'drop', reason: 'unrelated', detail: `found only by ceramic run ${ceramicRun}` }
    }

    const decided = r.match_status === 'confirmed' || r.match_status === 'rejected'
      || r.match_status === 'auto'
    let action: string = rel.verdict
    if (rel.verdict === 'drop' && decided) {
      action = 'drop-protected'
      protectedRows.push(`${r.name} (match ${r.match_status}, ${rel.reason})`)
    } else if (rel.verdict === 'drop') {
      toHide.push(r.place_id)
    }

    let newKind = r.kind
    if (action !== 'drop') {
      const inferred = inferKind(r.name, '', types)
      // The search term that found a place is not stored, so an old
      // distributor/processor reading from the term is kept over 'unknown'.
      newKind = inferred === 'unknown' && (r.kind === 'distributor' || r.kind === 'processor')
        ? r.kind
        : inferred
      if (newKind !== r.kind) kindChanges.push([r.place_id, newKind])
    }

    const key = `${action} / ${rel.reason}`
    tally.set(key, (tally.get(key) ?? 0) + 1)
    report.push([
      action, rel.reason, rel.detail ?? '', r.name, r.address ?? '', newKind,
      types.join(' '), r.first_seen_at.slice(0, 10), r.match_status ?? '', r.place_id,
    ])
  }

  console.log(`${nf.format(report.length)} lokasi diperiksa${ceramicSince ? ` (run keramik #${ceramicRun} sejak ${ceramicSince})` : ''}.`)
  for (const [k, n] of [...tally].sort()) console.log(`  ${k.padEnd(38)} ${nf.format(n)}`)
  console.log(`Disembunyikan: ${nf.format(toHide.length)} · jenis diperbarui: ${nf.format(kindChanges.length)}`)
  if (protectedRows.length) {
    console.log(`Tidak disentuh karena sudah ada keputusan/tautan pelanggan (${protectedRows.length}):`)
    for (const p of protectedRows) console.log(`  - ${p}`)
  }

  const outDir = path.resolve(process.cwd(), 'data')
  fs.mkdirSync(outDir, { recursive: true })
  const csvPath = path.join(outDir, `recheck-${stamp}.csv`)
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
  const header = ['action', 'reason', 'detail', 'name', 'address', 'kind', 'types', 'first_seen', 'match', 'place_id']
  fs.writeFileSync(csvPath, '﻿' + [header, ...report].map((r) => r.map(esc).join(',')).join('\n'))
  console.log(`Laporan: ${csvPath}`)

  if (!apply) {
    console.log('Mode laporan saja. Jalankan dengan --apply untuk menerapkan.')
    return
  }

  const backup = path.join(outDir, `zonasi.backup-${stamp}.db`)
  // VACUUM INTO, not a file copy: the dev server keeps writes in the WAL file,
  // which a copy of zonasi.db alone would silently leave behind.
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`)
  console.log(`Cadangan: ${backup}`)

  db.exec('BEGIN')
  try {
    for (const id of toHide) {
      // Keep any hand edit already on the place, so restoring it restores that too.
      putPlaceEdit(db, id, edits.get(id)?.patch ?? {}, { deleted: true })
    }
    const setKind = db.prepare('UPDATE places SET kind = ? WHERE place_id = ?')
    for (const [id, kind] of kindChanges) setKind.run(kind, id)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  console.log('Selesai.')
}

main()
