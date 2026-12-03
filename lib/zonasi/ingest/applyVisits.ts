import type { DatabaseSync } from 'node:sqlite'
import { listCustomers, listMatches, putMatch, setCustomerGeocode, setCustomerLocation, upsertCustomers } from '@/lib/zonasi/db/repository'
import { readCustomerEdits } from '@/lib/zonasi/db/overlay'
import { toRawCustomer, type VisitRow, type VisitVerdict } from './visits'

export interface VisitDecision {
  row: VisitRow
  verdict: VisitVerdict
  link: { placeId: string; metres: number; status: 'auto' | 'review'; score: number } | null
}

/** Atomic local import. MySQL is never written to. */
export function applyVisits(db: DatabaseSync, decisions: VisitDecision[]) {
  const codes = new Set<string>()
  for (const { row } of decisions) {
    if (!/^MT\d+$/.test(row.noToko) || codes.has(row.noToko)) {
      throw new Error(`Invalid or duplicate visit code: ${row.noToko}`)
    }
    codes.add(row.noToko)
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const edits = readCustomerEdits(db)
    const imported = decisions.filter(d => d.verdict.kind !== 'blocked' && !edits.get(d.row.noToko)?.deleted)
    for (const { row, verdict } of imported) {
      if (verdict.kind === 'blocked') continue
      upsertCustomers(db, [toRawCustomer(row, verdict.provinceCode, null)])
      const clean = verdict.kind === 'clean'
      setCustomerGeocode(db, row.noToko, {
        lat: clean ? verdict.lat : null, lng: clean ? verdict.lng : null,
        status: clean ? 'exact' : 'failed',
      })
      setCustomerLocation(db, row.noToko, {
        provinceCode: verdict.provinceCode,
        kabCode: clean ? verdict.kabCode : null,
        kecCode: clean ? verdict.kecCode : null,
        located: clean ? verdict.located : 'none',
      })
    }
    const customers = listCustomers(db)
    const byCode = new Map(customers.map(c => [c.code, c]))
    const byId = new Map(customers.map(c => [c.id, c]))
    const existing = new Map(listMatches(db).map(m => [m.placeId, m]))
    // Rebuild only this batch's machine links; preserve ERP and human decisions.
    for (const match of existing.values()) {
      const code = match.customerId === null ? null : byId.get(match.customerId)?.code
      if (code && codes.has(code) && (match.status === 'auto' || match.status === 'review')) {
        db.prepare('DELETE FROM matches WHERE place_id=?').run(match.placeId)
        existing.delete(match.placeId)
      }
    }
    const winners = new Map<string, VisitDecision>()
    for (const d of imported) {
      if (d.verdict.kind !== 'clean' || !d.link || !byCode.has(d.row.noToko)) continue
      const old = existing.get(d.link.placeId)
      if (old) continue
      const winner = winners.get(d.link.placeId)
      if (!winner || d.link.metres < winner.link!.metres ||
          (d.link.metres === winner.link!.metres && d.row.noToko < winner.row.noToko)) {
        winners.set(d.link.placeId, d)
      }
    }
    for (const d of winners.values()) {
      putMatch(db, { placeId: d.link!.placeId, customerId: byCode.get(d.row.noToko)!.id,
        score: d.link!.score, status: d.link!.status })
    }
    db.exec('COMMIT')
    return { imported: imported.length, linked: winners.size,
      unplaced: imported.filter(d => d.verdict.kind === 'address-only').length }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
