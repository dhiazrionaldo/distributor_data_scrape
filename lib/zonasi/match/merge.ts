/**
 * Collapse two customer rows into one, destructively, in one transaction.
 *
 * The losing row is deleted, which cannot be undone — so its full contents go
 * into `customer_merges.loser_row` as JSON first. That column is the only way
 * back from a wrong merge, and it is why the merge requires a `mergeId`.
 *
 * `loser_row` holds `{ "customer": {...}, "edit": {...} | null }`: the raw
 * `customers` row AND the loser's `customer_edits` row, because the overlay
 * patch is up to eleven hand-typed fields that this transaction may delete and
 * that exist nowhere else. schema.sql states that a hand edit survives every
 * future ingest; destroying one without a record would break that, and "the
 * deleted row can be reconstructed" is the condition a hard merge rests on.
 *
 * The loser's code is also tombstoned. The row itself really goes, but a
 * machine-sourced code cannot be deleted by deletion alone — the next
 * `import:visits` or `seed` re-upserts it. `deleteCustomer` in
 * lib/zonasi/manage/records.ts already learned this; the tombstone is what
 * makes the hard delete stick rather than a softer alternative to it.
 */
import type { DatabaseSync } from 'node:sqlite'
// Pure statement helper on the caller's connection, so it joins the
// transaction opened below. repository.ts already imports this module, and
// every caller of mergeCustomers imports the repository, so nothing new
// enters the bundle.
import { putCustomerEdit } from '@/lib/zonasi/db/overlay'

export function mergeCustomers(db: DatabaseSync, args: {
  winnerCode: string
  loserCode: string
  mergeId: number
  reason?: string | null
}): { ok: true } | { ok: false; error: string } {
  const { winnerCode, loserCode, mergeId, reason = null } = args

  if (winnerCode === loserCode) {
    return { ok: false, error: 'Tidak bisa menggabungkan satu baris dengan dirinya sendiri.' }
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    const winner = db.prepare('SELECT id FROM customers WHERE code = ?').get(winnerCode) as
      { id: number } | undefined
    const loser = db.prepare('SELECT * FROM customers WHERE code = ?').get(loserCode) as
      Record<string, unknown> | undefined

    if (!winner || !loser) {
      db.exec('ROLLBACK')
      return { ok: false, error: 'Salah satu baris sudah tidak ada. Muat ulang halaman.' }
    }

    // Read before any branch decides this row's fate, so the log below records
    // it whichever way the merge goes.
    const loserEdit = db.prepare('SELECT * FROM customer_edits WHERE customer_code = ?')
      .get(loserCode) as Record<string, unknown> | undefined

    // A place maps to exactly one customer (matches.place_id is the primary
    // key), so repointing customer_id can never collide.
    db.prepare('UPDATE matches SET customer_id = ? WHERE customer_id = ?')
      .run(winner.id, Number(loser.id))

    // The winner's own hand edit outranks the loser's: it was made against the
    // row that survives. Only an unopposed, LIVE loser edit carries over.
    //
    // A tombstoned loser edit must never move: `deleted = 1` landing on the
    // winner's code would hide the surviving shop from the app and the map,
    // turning a merge into the disappearance of both rows. Discarding it is
    // safe rather than a loss — a tombstoned loser is already invisible, and
    // the patch is in `loser_row` either way.
    const winnerHasEdit = db.prepare('SELECT 1 FROM customer_edits WHERE customer_code = ?')
      .get(winnerCode)
    const loserEditIsLive = loserEdit !== undefined && Number(loserEdit.deleted) === 0
    if (winnerHasEdit || !loserEditIsLive) {
      db.prepare('DELETE FROM customer_edits WHERE customer_code = ?').run(loserCode)
    } else {
      db.prepare('UPDATE customer_edits SET customer_code = ? WHERE customer_code = ?')
        .run(winnerCode, loserCode)
    }

    // The DELETE below removes the row; this makes the removal stick. Both
    // routine imports re-upsert their whole source — applyVisits restores the
    // geocode and kecamatan too — so without a tombstone the next
    // `npm run import:visits` resurrects every loser, while `decidedMergePairs`
    // drops the pair whatever its status and never offers it again. The same
    // call `deleteCustomer` makes, for the same reason. An empty patch is
    // correct here: the loser's own patch has just been moved or discarded,
    // and it survives in `loser_row`.
    putCustomerEdit(db, loserCode, {}, { deleted: true })

    // The log write is neither optional nor best-effort. `loser_row` is the
    // only way back from the delete below, so a merge that cannot record what
    // it destroyed must not happen at all. Matching the pair as well as the id
    // makes `changes === 1` prove two things at once: that the queue row
    // exists, and that it is the row describing THIS pair rather than another.
    // Requiring 'pending' keeps a finished record from being overwritten: the
    // first deletion's loser_row must survive any later attempt on the same pair.
    const logged = db.prepare(`
      UPDATE customer_merges
         SET status = 'merged', decided_at = ?, reason = ?, loser_row = ?
       WHERE id = ? AND winner_code = ? AND loser_code = ? AND status = 'pending'
    `).run(
      new Date().toISOString(), reason,
      JSON.stringify({ customer: loser, edit: loserEdit ?? null }),
      mergeId, winnerCode, loserCode,
    )

    if (logged.changes !== 1) {
      db.exec('ROLLBACK')
      return { ok: false, error: 'Catatan penggabungan tidak ditemukan. Muat ulang halaman.' }
    }

    db.prepare('DELETE FROM customers WHERE code = ?').run(loserCode)

    db.exec('COMMIT')
    return { ok: true }
  } catch (error) {
    db.exec('ROLLBACK')
    return { ok: false, error: error instanceof Error ? error.message : 'Gagal menggabungkan.' }
  }
}
