import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { allProvinces } from '@/lib/zonasi/provinces'
import { allAreas } from '@/lib/zonasi/geo/areas'
import type {
  Area, GeocodeStatus, LocatedKind, MatchStatus, PlaceKind, ProvinceCode,
} from '@/lib/zonasi/types'
import type { Located } from '@/lib/zonasi/geo/locate'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'
import type { PlaceScoreRow, BusinessType } from '@/lib/zonasi/score/contract'
import type { VisitVerdict } from '@/lib/zonasi/visit/verdict'
import { readCustomerEdits, applyCustomerPatch, readPlaceEdits, applyPlacePatch } from './overlay'

export class ScrapeInProgressError extends Error {
  constructor() {
    super('a scrape run is already in progress')
    this.name = 'ScrapeInProgressError'
  }
}

export interface CustomerRow extends RawCustomer {
  id: number
  lat: number | null
  lng: number | null
  geocodeStatus: GeocodeStatus
  kabCode: string | null
  kecCode: string | null
  located: LocatedKind
}

export interface PlaceInput {
  placeId: string
  name: string
  nameNorm: string
  address: string | null
  city: string | null
  provinceCode: ProvinceCode
  lat: number
  lng: number
  phone: string | null
  website: string | null
  rating: number | null
  ratingCount: number | null
  rawTypes: string[]
  kind: PlaceKind
}

/**
 * The stored shape. The three location fields are absent from PlaceInput on
 * purpose: they are computed from geometry, never supplied by the scraper.
 */
export interface PlaceRow extends PlaceInput {
  id: number
  firstSeenAt: string
  lastSeenAt: string
  kabCode: string | null
  kecCode: string | null
  located: LocatedKind
}

export interface MatchInput {
  placeId: string
  customerId: number | null
  score: number
  status: MatchStatus
  /**
   * Why a human decided this, in their own words. Optional because the matcher
   * and the visit import write rows too, and neither has anything to say: a
   * machine link is explained by its score and its distance.
   */
  reason?: string | null
}

export interface MatchRow extends MatchInput {
  decidedAt: string | null
  reason: string | null
}

export interface RunRow {
  id: number
  startedAt: string
  finishedAt: string | null
  requestsUsed: number
  placesFound: number
  status: 'running' | 'ok' | 'partial' | 'failed'
  error: string | null
}

/**
 * Where the database lives when the caller does not say.
 *
 * `ZONASI_DB_PATH` exists so the app can be pointed at a copy. Without it the
 * only database a page can open is the live one, which left the merge queue
 * at `/manage/customers` unverifiable: the choice was to render a review
 * screen against production data or never to render it at all. Unset, this
 * resolves exactly as it always did.
 *
 * `DEFAULT_DB_PATH` reads the variable once at import, like the constant it
 * replaces, so setting it after the module loads changes nothing: it belongs
 * in the environment of the process, not in code. The resolution itself is a
 * pure function so it can be tested without touching `process.env`, which is
 * shared between test files in a worker and is not ours to disturb.
 */
export function resolveDbPath(
  env: Readonly<Record<string, string | undefined>> = process.env,
  cwd: string = process.cwd(),
): string {
  const override = env.ZONASI_DB_PATH?.trim()
  return path.resolve(cwd, override || 'data/zonasi.db')
}

export const DEFAULT_DB_PATH = resolveDbPath()

export function openDb(dbPath: string = DEFAULT_DB_PATH): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA foreign_keys = ON')

  if (dbPath !== ':memory:') {
    // The dev server holds a connection for the whole of its lifetime, so
    // `npm run seed` is a second process writing the same file. Under the
    // default rollback journal that fails outright with SQLITE_BUSY; WAL lets
    // one writer and many readers coexist, which is exactly this shape.
    db.exec('PRAGMA journal_mode = WAL')
    // And if two writers do collide, wait for the other to finish rather than
    // failing on the first attempt.
    db.exec('PRAGMA busy_timeout = 5000')
  }

  return db
}

export function migrate(db: DatabaseSync): void {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'lib/zonasi/db/schema.sql'),
    'utf-8',
  )
  db.exec(sql)
  migrateLocationColumns(db)
  migrateMatchReason(db)
}

/** node:sqlite has no ADD COLUMN IF NOT EXISTS; check the table info first. */
function ensureColumn(
  db: DatabaseSync, table: string, column: string, ddl: string,
): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Record<string, unknown>[]
  if (cols.some((c) => String(c.name) === column)) return
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
}

export function migrateLocationColumns(db: DatabaseSync): void {
  for (const table of ['customers', 'places']) {
    ensureColumn(db, table, 'kab_code', 'TEXT')
    ensureColumn(db, table, 'kec_code', 'TEXT')
    ensureColumn(db, table, 'located', "TEXT NOT NULL DEFAULT 'none'")
  }
}

/**
 * `matches` predates the reason column, and schema.sql's CREATE TABLE IF NOT
 * EXISTS leaves an existing table exactly as it found it. Same shape as
 * migrateLocationColumns, and the reason is nullable for the same reason: the
 * decisions taken before the column existed genuinely have no reason to show.
 */
export function migrateMatchReason(db: DatabaseSync): void {
  ensureColumn(db, 'matches', 'reason', 'TEXT')
}

export function syncAreas(db: DatabaseSync): number {
  const stmt = db.prepare(`
    INSERT INTO areas (code, level, name, parent_code, bbox_w, bbox_s, bbox_e, bbox_n)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET
      level=excluded.level, name=excluded.name, parent_code=excluded.parent_code,
      bbox_w=excluded.bbox_w, bbox_s=excluded.bbox_s,
      bbox_e=excluded.bbox_e, bbox_n=excluded.bbox_n
  `)
  let n = 0
  for (const a of allAreas()) {
    stmt.run(a.code, a.level, a.name, a.parentCode,
             a.bbox[0], a.bbox[1], a.bbox[2], a.bbox[3])
    n++
  }
  return n
}

export function listAreas(db: DatabaseSync): Area[] {
  const rows = db.prepare('SELECT * FROM areas').all() as Record<string, unknown>[]
  return rows.map((r) => ({
    code: String(r.code),
    level: String(r.level) as Area['level'],
    name: String(r.name),
    parentCode: (r.parent_code as string) ?? null,
    bbox: [Number(r.bbox_w), Number(r.bbox_s), Number(r.bbox_e), Number(r.bbox_n)],
  }))
}

export function setCustomerLocation(
  db: DatabaseSync, code: string, loc: Located,
): void {
  db.prepare(`
    UPDATE customers SET province_code=COALESCE(?, province_code),
           kab_code=?, kec_code=?, located=? WHERE code=?
  `).run(loc.provinceCode, loc.kabCode, loc.kecCode, loc.located, code)
}

export function setPlaceLocation(
  db: DatabaseSync, placeId: string, loc: Located,
): void {
  db.prepare(`
    UPDATE places SET province_code=COALESCE(?, province_code),
           kab_code=?, kec_code=?, located=? WHERE place_id=?
  `).run(loc.provinceCode, loc.kabCode, loc.kecCode, loc.located, placeId)
}

export function upsertCustomers(db: DatabaseSync, rows: RawCustomer[]): number {
  const stmt = db.prepare(`
    INSERT INTO customers
      (code, title, name, name_norm, addr1, addr2, addr3, city, province_code, postal, phone)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(code) DO UPDATE SET
      title=excluded.title, name=excluded.name, name_norm=excluded.name_norm,
      addr1=excluded.addr1, addr2=excluded.addr2, addr3=excluded.addr3,
      city=excluded.city, province_code=excluded.province_code,
      postal=excluded.postal, phone=excluded.phone
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.code, r.title, r.name, r.nameNorm, r.addr1, r.addr2, r.addr3,
             r.city, r.provinceCode, r.postal, r.phone)
    n++
  }
  return n
}

function toCustomerRow(r: Record<string, unknown>): CustomerRow {
  return {
    id: Number(r.id),
    code: String(r.code),
    title: (r.title as string) ?? null,
    name: String(r.name),
    nameNorm: String(r.name_norm),
    addr1: (r.addr1 as string) ?? null,
    addr2: (r.addr2 as string) ?? null,
    addr3: (r.addr3 as string) ?? null,
    city: String(r.city),
    provinceCode: String(r.province_code),
    postal: (r.postal as string) ?? null,
    phone: (r.phone as string) ?? null,
    lat: r.lat === null ? null : Number(r.lat),
    lng: r.lng === null ? null : Number(r.lng),
    geocodeStatus: String(r.geocode_status) as GeocodeStatus,
    kabCode: (r.kab_code as string) ?? null,
    kecCode: (r.kec_code as string) ?? null,
    located: String(r.located ?? 'none') as LocatedKind,
  }
}

/**
 * Every read in this codebase funnels through here, so merging the overlay at
 * this level means the map, /api/zones, the Analis tools and the national
 * brief all see hand corrections with no caller changes.
 */
export function listCustomers(db: DatabaseSync): CustomerRow[] {
  const edits = readCustomerEdits(db)
  const rows = db.prepare('SELECT * FROM customers ORDER BY id').all() as Record<string, unknown>[]
  const out: CustomerRow[] = []
  for (const r of rows) {
    const edit = edits.get(String(r.code))
    if (edit?.deleted) continue
    const base = toCustomerRow(r)
    out.push(edit ? applyCustomerPatch(base, edit.patch) : base)
  }
  return out
}

export function setCustomerGeocode(
  db: DatabaseSync,
  code: string,
  v: { lat: number | null; lng: number | null; status: GeocodeStatus },
): void {
  db.prepare('UPDATE customers SET lat=?, lng=?, geocode_status=? WHERE code=?')
    .run(v.lat, v.lng, v.status, code)
}

export function upsertPlaces(db: DatabaseSync, rows: PlaceInput[]): number {
  const now = new Date().toISOString()
  const stmt = db.prepare(`
    INSERT INTO places
      (place_id, name, name_norm, address, city, province_code, lat, lng,
       phone, website, rating, rating_count, raw_types, kind,
       first_seen_at, last_seen_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(place_id) DO UPDATE SET
      name=excluded.name, name_norm=excluded.name_norm, address=excluded.address,
      city=excluded.city, province_code=excluded.province_code,
      lat=excluded.lat, lng=excluded.lng, phone=excluded.phone,
      website=excluded.website, rating=excluded.rating,
      rating_count=excluded.rating_count, raw_types=excluded.raw_types,
      kind=excluded.kind, last_seen_at=excluded.last_seen_at
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.placeId, r.name, r.nameNorm, r.address, r.city, r.provinceCode,
             r.lat, r.lng, r.phone, r.website, r.rating, r.ratingCount,
             JSON.stringify(r.rawTypes), r.kind, now, now)
    n++
  }
  return n
}

function toPlaceRow(r: Record<string, unknown>): PlaceRow {
  return {
    id: Number(r.id),
    placeId: String(r.place_id),
    name: String(r.name),
    nameNorm: String(r.name_norm),
    address: (r.address as string) ?? null,
    city: (r.city as string) ?? null,
    provinceCode: String(r.province_code),
    lat: Number(r.lat),
    lng: Number(r.lng),
    phone: (r.phone as string) ?? null,
    website: (r.website as string) ?? null,
    rating: r.rating === null ? null : Number(r.rating),
    ratingCount: r.rating_count === null ? null : Number(r.rating_count),
    rawTypes: JSON.parse(String(r.raw_types)) as string[],
    kind: String(r.kind) as PlaceKind,
    firstSeenAt: String(r.first_seen_at),
    lastSeenAt: String(r.last_seen_at),
    kabCode: (r.kab_code as string) ?? null,
    kecCode: (r.kec_code as string) ?? null,
    located: String(r.located ?? 'none') as LocatedKind,
  }
}

export function listPlaces(db: DatabaseSync): PlaceRow[] {
  const edits = readPlaceEdits(db)
  const rows = db.prepare('SELECT * FROM places ORDER BY id').all() as Record<string, unknown>[]
  const out: PlaceRow[] = []
  for (const r of rows) {
    const edit = edits.get(String(r.place_id))
    if (edit?.deleted) continue
    const base = toPlaceRow(r)
    out.push(edit ? applyPlacePatch(base, edit.patch) : base)
  }
  return out
}

export function putMatch(db: DatabaseSync, m: MatchInput): void {
  const decided = m.status === 'confirmed' || m.status === 'rejected'
    ? new Date().toISOString()
    : null
  db.prepare(`
    INSERT INTO matches (place_id, customer_id, score, status, decided_at, reason)
    VALUES (?,?,?,?,?,?)
    ON CONFLICT(place_id) DO UPDATE SET
      customer_id=excluded.customer_id, score=excluded.score,
      status=excluded.status, decided_at=excluded.decided_at,
      reason=excluded.reason
  `).run(m.placeId, m.customerId, m.score, m.status, decided, m.reason ?? null)
}

function toMatchRow(r: Record<string, unknown>): MatchRow {
  return {
    placeId: String(r.place_id),
    customerId: r.customer_id === null ? null : Number(r.customer_id),
    score: Number(r.score),
    status: String(r.status) as MatchStatus,
    decidedAt: (r.decided_at as string) ?? null,
    reason: (r.reason as string) ?? null,
  }
}

/** One place's match. `setTag` needs the previous decision, not all of them. */
export function getMatch(db: DatabaseSync, placeId: string): MatchRow | undefined {
  const row = db.prepare('SELECT * FROM matches WHERE place_id = ?')
    .get(placeId) as Record<string, unknown> | undefined
  return row === undefined ? undefined : toMatchRow(row)
}

export function listMatches(db: DatabaseSync): MatchRow[] {
  const rows = db.prepare('SELECT * FROM matches').all() as Record<string, unknown>[]
  return rows.map(toMatchRow)
}

export function listPlaceScores(db: DatabaseSync): Map<string, PlaceScoreRow> {
  const rows = db.prepare('SELECT * FROM place_scores').all() as Record<string, unknown>[]
  const out = new Map<string, PlaceScoreRow>()
  for (const r of rows) {
    out.set(String(r.place_id), {
      placeId: String(r.place_id),
      businessType: String(r.business_type) as BusinessType,
      typeConfidence: Number(r.type_confidence),
      visitScore: Number(r.visit_score),
      reason: String(r.reason),
      model: String(r.model),
      promptVersion: Number(r.prompt_version),
      inputHash: String(r.input_hash),
      scoredAt: String(r.scored_at),
    })
  }
  return out
}

export function putPlaceScores(db: DatabaseSync, rows: PlaceScoreRow[]): number {
  const stmt = db.prepare(`
    INSERT INTO place_scores
      (place_id, business_type, type_confidence, visit_score, reason,
       model, prompt_version, input_hash, scored_at)
    VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(place_id) DO UPDATE SET
      business_type=excluded.business_type,
      type_confidence=excluded.type_confidence,
      visit_score=excluded.visit_score, reason=excluded.reason,
      model=excluded.model, prompt_version=excluded.prompt_version,
      input_hash=excluded.input_hash, scored_at=excluded.scored_at
  `)
  let n = 0
  for (const r of rows) {
    stmt.run(r.placeId, r.businessType, r.typeConfidence, r.visitScore, r.reason,
             r.model, r.promptVersion, r.inputHash, r.scoredAt)
    n++
  }
  return n
}

export interface VisitRulingInput {
  placeId: string
  verdict: VisitVerdict
  reason: string
  decidedAt: string
}

export interface VisitRulingRow extends VisitRulingInput {
  id: number
}

function toVisitRuling(r: Record<string, unknown>): VisitRulingRow {
  return {
    id: Number(r.id),
    placeId: String(r.place_id),
    verdict: String(r.verdict) as VisitVerdict,
    reason: String(r.reason),
    decidedAt: String(r.decided_at),
  }
}

/**
 * The ruling in force per place: the highest id, which is the latest write.
 *
 * MAX(id) rather than MAX(decided_at): a bulk decision gives every row in it
 * the same timestamp, so ordering by time alone has ties this cannot afford.
 */
export function latestVisitRulings(db: DatabaseSync): Map<string, VisitRulingRow> {
  const rows = db.prepare(`
    SELECT * FROM visit_rulings
    WHERE id IN (SELECT MAX(id) FROM visit_rulings GROUP BY place_id)
  `).all() as Record<string, unknown>[]
  const out = new Map<string, VisitRulingRow>()
  for (const r of rows) {
    const row = toVisitRuling(r)
    out.set(row.placeId, row)
  }
  return out
}

/** Every ruling ever written for one place, newest first. Read on demand by
 *  the history dialog, never for a whole page of rows. */
export function listVisitRulingHistory(db: DatabaseSync, placeId: string): VisitRulingRow[] {
  const rows = db.prepare(
    'SELECT * FROM visit_rulings WHERE place_id = ? ORDER BY id DESC',
  ).all(placeId) as Record<string, unknown>[]
  return rows.map(toVisitRuling)
}

/**
 * Appends rulings, all or none.
 *
 * One transaction because a bulk decision is one decision: a half-applied
 * batch would hide part of the operator's selection and leave the rest, with
 * nothing on screen to say which half. The CHECK constraint and the foreign
 * key are what make a bad row throw in here rather than land.
 */
export function putVisitRulings(db: DatabaseSync, rows: VisitRulingInput[]): number {
  if (rows.length === 0) return 0
  const stmt = db.prepare(`
    INSERT INTO visit_rulings (place_id, verdict, reason, decided_at)
    VALUES (?,?,?,?)
  `)
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const r of rows) {
      stmt.run(r.placeId, r.verdict, r.reason, r.decidedAt)
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return rows.length
}

export function startRun(db: DatabaseSync): number {
  const running = db.prepare(
    "SELECT id FROM scrape_runs WHERE status='running' LIMIT 1",
  ).get()
  if (running) throw new ScrapeInProgressError()

  const info = db.prepare(
    "INSERT INTO scrape_runs (started_at, status) VALUES (?, 'running')",
  ).run(new Date().toISOString())
  return Number(info.lastInsertRowid)
}

export function finishRun(
  db: DatabaseSync,
  id: number,
  v: { status: RunRow['status']; requestsUsed: number; placesFound: number; error?: string },
): void {
  db.prepare(`
    UPDATE scrape_runs
       SET finished_at=?, status=?, requests_used=?, places_found=?, error=?
     WHERE id=?
  `).run(new Date().toISOString(), v.status, v.requestsUsed, v.placesFound,
         v.error ?? null, id)
}

export function latestRun(db: DatabaseSync): RunRow | null {
  const r = db.prepare('SELECT * FROM scrape_runs ORDER BY id DESC LIMIT 1')
    .get() as Record<string, unknown> | undefined
  if (!r) return null
  return {
    id: Number(r.id),
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string) ?? null,
    requestsUsed: Number(r.requests_used),
    placesFound: Number(r.places_found),
    status: String(r.status) as RunRow['status'],
    error: (r.error as string) ?? null,
  }
}

export function markProvinceScraped(db: DatabaseSync, code: ProvinceCode, at: string): void {
  db.prepare(`
    INSERT INTO province_state (province_code, last_scraped_at) VALUES (?,?)
    ON CONFLICT(province_code) DO UPDATE SET last_scraped_at=excluded.last_scraped_at
  `).run(code, at)
}

/** Provinces never scraped, or last scraped longer ago than the window. */
export function staleProvinces(db: DatabaseSync, staleAfterDays: number): ProvinceCode[] {
  const cutoff = new Date(Date.now() - staleAfterDays * 864e5).toISOString()
  const fresh = new Set(
    (db.prepare('SELECT province_code FROM province_state WHERE last_scraped_at > ?')
      .all(cutoff) as Record<string, unknown>[]).map((r) => String(r.province_code)),
  )
  return allProvinces().map((p) => p.code).filter((c) => !fresh.has(c))
}

export interface CustomerMergeRow {
  id: number
  winnerCode: string
  loserCode: string
  status: 'pending' | 'merged' | 'rejected'
  nameScore: number
  addressScore: number | null
  metres: number | null
  reason: string | null
  decidedAt: string | null
  loserRow: string | null
}

function toCustomerMergeRow(r: Record<string, unknown>): CustomerMergeRow {
  return {
    id: Number(r.id),
    winnerCode: String(r.winner_code),
    loserCode: String(r.loser_code),
    status: String(r.status) as CustomerMergeRow['status'],
    nameScore: Number(r.name_score),
    addressScore: r.address_score === null ? null : Number(r.address_score),
    metres: r.metres === null ? null : Number(r.metres),
    reason: r.reason === null ? null : String(r.reason),
    decidedAt: r.decided_at === null ? null : String(r.decided_at),
    loserRow: r.loser_row === null ? null : String(r.loser_row),
  }
}

/** Order-independent identity of a pair, so a decision holds whichever way it is offered. */
export function mergePairKey(a: string, b: string): string {
  return a <= b ? `${a}|${b}` : `${b}|${a}`
}

export function listCustomerMerges(
  db: DatabaseSync, status?: CustomerMergeRow['status'],
): CustomerMergeRow[] {
  const rows = (status
    ? db.prepare('SELECT * FROM customer_merges WHERE status = ? ORDER BY name_score DESC, id').all(status)
    : db.prepare('SELECT * FROM customer_merges ORDER BY name_score DESC, id').all()
  ) as Record<string, unknown>[]
  return rows.map(toCustomerMergeRow)
}

export function getCustomerMerge(db: DatabaseSync, id: number): CustomerMergeRow | null {
  const row = db.prepare('SELECT * FROM customer_merges WHERE id = ?').get(id)
  return row ? toCustomerMergeRow(row as Record<string, unknown>) : null
}

/**
 * `DO NOTHING` rather than an upsert: a row that is already here has either
 * been decided or is already waiting, and re-offering it would overwrite a
 * person's verdict with a machine's opinion.
 */
export function insertPendingMerge(db: DatabaseSync, row: {
  winnerCode: string; loserCode: string
  nameScore: number; addressScore: number | null; metres: number | null
}): void {
  db.prepare(`
    INSERT INTO customer_merges
      (winner_code, loser_code, status, name_score, address_score, metres)
    VALUES (?,?,'pending',?,?,?)
    ON CONFLICT(winner_code, loser_code) DO NOTHING
  `).run(row.winnerCode, row.loserCode, row.nameScore, row.addressScore, row.metres)
}

/** Every pair already recorded, in both orders, whatever its status. */
export function decidedMergePairs(db: DatabaseSync): Set<string> {
  const rows = db.prepare('SELECT winner_code, loser_code FROM customer_merges')
    .all() as Record<string, unknown>[]
  const out = new Set<string>()
  for (const r of rows) {
    out.add(mergePairKey(String(r.winner_code), String(r.loser_code)))
  }
  return out
}
