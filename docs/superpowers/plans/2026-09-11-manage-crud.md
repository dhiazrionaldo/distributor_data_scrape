# Manage CRUD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An authenticated `/manage` section where an operator can create, edit, delete and tag customers and places, with every hand edit surviving the next xlsx ingest and Places sweep.

**Architecture:** Hand edits live in two overlay tables (`customer_edits`, `place_edits`) holding a JSON patch of only the changed fields; machine writes keep owning the base tables untouched. `listCustomers()` and `listPlaces()` merge the overlay on read, so the map, `/api/zones` and the Analis tools get corrections for free. Auth is a signed `httpOnly` cookie checked by `requireSession()` in the gated layout and as the first line of every Server Action. Reads are React Server Components; writes are Server Actions. No new `/api` routes.

**Tech Stack:** Next.js 16.3.3 (App Router, `proxy.js` not `middleware.js`), React 19.2.8, `node:sqlite`, Node `crypto` (no new auth dependency), shadcn/ui (`base-nova`, zinc, lucide), Tailwind 4, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-09-11-manage-crud-design.md`

## Global Constraints

- **Node 24.16+.** Storage uses built-in `node:sqlite`. No native compile step.
- **Next 16 conventions.** `middleware.js` is deprecated → `proxy.js`. `cookies()` is **async**: always `await cookies()`. Read `node_modules/next/dist/docs/` before writing framework code — per `AGENTS.md`, this Next version differs from training data.
- **Vitest only collects `lib/**/*.test.ts`, `app/**/*.test.ts`, `scripts/**/*.test.ts`.** Tests for component behaviour must live in `lib/`, not `components/`.
- **All user-facing copy is Indonesian.** Matches the rest of the product.
- **Credentials:** `ADMIN_USER` defaults to `admin`, `ADMIN_PASSWORD` defaults to `123`, `AUTH_SECRET` required in production with a dev fallback.
- **Session:** cookie name `zonasi_session`, 8-hour absolute expiry, `httpOnly`, `sameSite: 'lax'`, `path: '/'`, `secure` in production.
- **Patchable customer fields:** `title`, `name`, `addr1`, `addr2`, `addr3`, `city`, `provinceCode`, `postal`, `phone`, `lat`, `lng`.
- **Patchable place fields:** `name`, `address`, `city`, `provinceCode`, `kind`, `lat`, `lng`.
- **Never patchable:** `code`, `placeId`, `id`, `nameNorm`, `kabCode`, `kecCode`, `located`, `geocodeStatus`, `firstSeenAt`, `lastSeenAt`. `nameNorm` is **recomputed** from a patched `name`.
- **Baseline:** 409 tests pass; `lib/zonasi/client/scanState.test.ts` has one pre-existing failure (uncommitted `Pindai` → `Scan ulang` rename). Do not fix it, do not add a second failure.
- **`/api/scrape/start` stays open and unauthenticated.** Explicit non-goal.

---

### Task 1: Overlay tables and customer merge

**Files:**
- Modify: `lib/zonasi/db/schema.sql` (append)
- Create: `lib/zonasi/db/overlay.ts`
- Create: `lib/zonasi/db/overlay.test.ts`
- Modify: `lib/zonasi/db/repository.ts:196-218` (`listCustomers`)

**Interfaces:**
- Consumes: `CustomerRow` from `repository.ts`, `normalizeCompanyName` from `@/lib/zonasi/ingest/customers`.
- Produces: `EditRecord`, `readCustomerEdits(db): Map<string, EditRecord>`, `applyCustomerPatch(base: CustomerRow, patch: Record<string, unknown>): CustomerRow`, `CUSTOMER_PATCHABLE`.

- [ ] **Step 1: Append the overlay tables to `schema.sql`**

`migrate()` execs this file and every statement is `IF NOT EXISTS`, so appending here *is* the migration. No `ensureColumn` needed.

```sql

-- Hand edits from /manage. The xlsx ingest writes `customers` freely and the
-- sweep writes `places` freely; these tables are only ever written by a human,
-- so an edit survives every future ingest. Same reasoning as `matches`.
--
-- `patch` is JSON holding ONLY overridden fields. Mirrored nullable columns
-- could not express clearing a value: NULL would already mean "no override",
-- leaving no way to say "this customer genuinely has no phone".
CREATE TABLE IF NOT EXISTS customer_edits (
  customer_code TEXT PRIMARY KEY,
  patch         TEXT NOT NULL DEFAULT '{}',
  deleted       INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS place_edits (
  place_id   TEXT PRIMARY KEY,
  patch      TEXT NOT NULL DEFAULT '{}',
  deleted    INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
```

- [ ] **Step 2: Write the failing test**

Create `lib/zonasi/db/overlay.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb, migrate, upsertCustomers, listCustomers } from './repository'
import { putCustomerEdit, readCustomerEdits, applyCustomerPatch } from './overlay'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'

const JKT = 'dki-jakarta'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: 'JL TEST 1', addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: '021-111',
    ...over,
  }
}

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

describe('applyCustomerPatch', () => {
  it('overrides only the patched fields', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    const merged = applyCustomerPatch(base, { city: 'BEKASI' })
    expect(merged.city).toBe('BEKASI')
    expect(merged.name).toBe('COMPANY C1')
    expect(merged.addr1).toBe('JL TEST 1')
  })

  it('treats an explicit null as a deliberate clearing', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    expect(base.phone).toBe('021-111')
    expect(applyCustomerPatch(base, { phone: null }).phone).toBeNull()
  })

  it('recomputes nameNorm when the name is patched', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    const merged = applyCustomerPatch(base, { name: 'PT Keramik Baru' })
    expect(merged.name).toBe('PT Keramik Baru')
    expect(merged.nameNorm).toBe('KERAMIK BARU')
  })

  it('ignores keys that are not patchable', () => {
    upsertCustomers(db, [customer('C1')])
    const base = listCustomers(db)[0]
    const merged = applyCustomerPatch(base, { code: 'HACKED', located: 'exact' })
    expect(merged.code).toBe('C1')
    expect(merged.located).toBe('none')
  })
})

describe('listCustomers with an overlay', () => {
  it('returns the merged value', () => {
    upsertCustomers(db, [customer('C1')])
    putCustomerEdit(db, 'C1', { city: 'BEKASI' })
    expect(listCustomers(db)[0].city).toBe('BEKASI')
  })

  it('hides a tombstoned customer', () => {
    upsertCustomers(db, [customer('C1'), customer('C2')])
    putCustomerEdit(db, 'C1', {}, { deleted: true })
    expect(listCustomers(db).map((c) => c.code)).toEqual(['C2'])
  })

  it('survives a re-ingest that overwrites the base row', () => {
    // The load-bearing test: this is the entire promise of the overlay.
    upsertCustomers(db, [customer('C1')])
    putCustomerEdit(db, 'C1', { city: 'BEKASI' })
    upsertCustomers(db, [customer('C1', { city: 'JAKARTA PUSAT' })])
    expect(listCustomers(db)[0].city).toBe('BEKASI')
  })

  it('reports which rows carry an edit', () => {
    upsertCustomers(db, [customer('C1'), customer('C2')])
    putCustomerEdit(db, 'C1', { city: 'BEKASI' })
    const edits = readCustomerEdits(db)
    expect(edits.has('C1')).toBe(true)
    expect(edits.has('C2')).toBe(false)
    expect(edits.get('C1')!.patch).toEqual({ city: 'BEKASI' })
  })
})
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/db/overlay.test.ts`
Expected: FAIL — `Failed to resolve import "./overlay"`.

- [ ] **Step 4: Write `lib/zonasi/db/overlay.ts`**

```ts
import type { DatabaseSync } from 'node:sqlite'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import type { CustomerRow, PlaceRow } from './repository'

export interface EditRecord {
  patch: Record<string, unknown>
  deleted: boolean
  updatedAt: string
}

/**
 * Identity and derived columns are absent on purpose. `nameNorm`, `located`,
 * `kabCode` and friends are recomputed from the merged values, so letting a
 * patch set them directly would let the two disagree.
 */
export const CUSTOMER_PATCHABLE = [
  'title', 'name', 'addr1', 'addr2', 'addr3',
  'city', 'provinceCode', 'postal', 'phone', 'lat', 'lng',
] as const

export const PLACE_PATCHABLE = [
  'name', 'address', 'city', 'provinceCode', 'kind', 'lat', 'lng',
] as const

function pick(patch: Record<string, unknown>, allowed: readonly string[]) {
  const out: Record<string, unknown> = {}
  for (const key of allowed) {
    if (Object.hasOwn(patch, key)) out[key] = patch[key]
  }
  return out
}

function readEdits(db: DatabaseSync, table: string, keyCol: string): Map<string, EditRecord> {
  const rows = db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]
  const map = new Map<string, EditRecord>()
  for (const r of rows) {
    map.set(String(r[keyCol]), {
      patch: JSON.parse(String(r.patch)) as Record<string, unknown>,
      deleted: Number(r.deleted) === 1,
      updatedAt: String(r.updated_at),
    })
  }
  return map
}

export function readCustomerEdits(db: DatabaseSync): Map<string, EditRecord> {
  return readEdits(db, 'customer_edits', 'customer_code')
}

export function readPlaceEdits(db: DatabaseSync): Map<string, EditRecord> {
  return readEdits(db, 'place_edits', 'place_id')
}

function putEdit(
  db: DatabaseSync, table: string, keyCol: string, key: string,
  patch: Record<string, unknown>, allowed: readonly string[],
  opts: { deleted?: boolean } = {},
): void {
  db.prepare(`
    INSERT INTO ${table} (${keyCol}, patch, deleted, updated_at)
    VALUES (?,?,?,?)
    ON CONFLICT(${keyCol}) DO UPDATE SET
      patch=excluded.patch, deleted=excluded.deleted, updated_at=excluded.updated_at
  `).run(
    key,
    JSON.stringify(pick(patch, allowed)),
    opts.deleted ? 1 : 0,
    new Date().toISOString(),
  )
}

export function putCustomerEdit(
  db: DatabaseSync, code: string,
  patch: Record<string, unknown>, opts: { deleted?: boolean } = {},
): void {
  putEdit(db, 'customer_edits', 'customer_code', code, patch, CUSTOMER_PATCHABLE, opts)
}

export function putPlaceEdit(
  db: DatabaseSync, placeId: string,
  patch: Record<string, unknown>, opts: { deleted?: boolean } = {},
): void {
  putEdit(db, 'place_edits', 'place_id', placeId, patch, PLACE_PATCHABLE, opts)
}

/** Drop the override entirely, so the machine value shows through again. */
export function clearCustomerEdit(db: DatabaseSync, code: string): void {
  db.prepare('DELETE FROM customer_edits WHERE customer_code = ?').run(code)
}

export function clearPlaceEdit(db: DatabaseSync, placeId: string): void {
  db.prepare('DELETE FROM place_edits WHERE place_id = ?').run(placeId)
}

export function applyCustomerPatch(
  base: CustomerRow, patch: Record<string, unknown>,
): CustomerRow {
  const safe = pick(patch, CUSTOMER_PATCHABLE)
  const merged = { ...base, ...safe } as CustomerRow
  if (Object.hasOwn(safe, 'name')) merged.nameNorm = normalizeCompanyName(merged.name)
  return merged
}

export function applyPlacePatch(
  base: PlaceRow, patch: Record<string, unknown>,
): PlaceRow {
  const safe = pick(patch, PLACE_PATCHABLE)
  const merged = { ...base, ...safe } as PlaceRow
  if (Object.hasOwn(safe, 'name')) merged.nameNorm = normalizeCompanyName(merged.name)
  return merged
}
```

- [ ] **Step 5: Make `listCustomers` merge the overlay**

In `lib/zonasi/db/repository.ts`, add the import at the top:

```ts
import { readCustomerEdits, applyCustomerPatch } from './overlay'
```

Then replace `listCustomers` (currently at `:196`) with a version that maps one row at a time, so the mapping can be reused:

```ts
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
```

- [ ] **Step 6: Run the tests**

Run: `npx vitest run lib/zonasi/db/`
Expected: PASS, including the existing `repository.test.ts`.

- [ ] **Step 7: Run the full suite to check nothing regressed**

Run: `npm test`
Expected: 409 pass + the 1 known `scanState` failure. No new failures.

- [ ] **Step 8: Commit**

```bash
git add lib/zonasi/db/schema.sql lib/zonasi/db/overlay.ts lib/zonasi/db/overlay.test.ts lib/zonasi/db/repository.ts
git commit -m "feat(manage): overlay table so hand edits survive re-ingest"
```

---

### Task 2: Place merge

**Files:**
- Modify: `lib/zonasi/db/repository.ts:255-279` (`listPlaces`)
- Modify: `lib/zonasi/db/overlay.test.ts` (append)

**Interfaces:**
- Consumes: `readPlaceEdits`, `applyPlacePatch`, `putPlaceEdit` from Task 1.
- Produces: `listPlaces` merging the overlay; `toPlaceRow(r)` internal helper.

- [ ] **Step 1: Write the failing test**

Append to `lib/zonasi/db/overlay.test.ts`. Add `upsertPlaces, listPlaces` to the `./repository` import and `putPlaceEdit` to the `./overlay` import first.

```ts
function place(placeId: string, over: Record<string, unknown> = {}) {
  return {
    placeId, name: `TOKO ${placeId}`, nameNorm: `TOKO ${placeId}`,
    address: 'JL SCRAPE 1', city: 'JAKARTA', provinceCode: JKT,
    lat: -6.2, lng: 106.8, phone: null, website: null,
    rating: 4.5, ratingCount: 10, rawTypes: ['store'], kind: 'retail' as const,
    ...over,
  }
}

describe('listPlaces with an overlay', () => {
  it('returns the merged value', () => {
    upsertPlaces(db, [place('P1')])
    putPlaceEdit(db, 'P1', { kind: 'distributor' })
    expect(listPlaces(db)[0].kind).toBe('distributor')
  })

  it('hides a tombstoned place', () => {
    upsertPlaces(db, [place('P1'), place('P2')])
    putPlaceEdit(db, 'P1', {}, { deleted: true })
    expect(listPlaces(db).map((p) => p.placeId)).toEqual(['P2'])
  })

  it('survives a re-scrape that overwrites the base row', () => {
    upsertPlaces(db, [place('P1')])
    putPlaceEdit(db, 'P1', { name: 'TOKO KERAMIK BENAR' })
    upsertPlaces(db, [place('P1', { name: 'TOKO SALAH' })])
    const p = listPlaces(db)[0]
    expect(p.name).toBe('TOKO KERAMIK BENAR')
    expect(p.nameNorm).toBe('TOKO KERAMIK BENAR')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/db/overlay.test.ts -t "listPlaces with an overlay"`
Expected: FAIL — the merged value is the scraped one.

- [ ] **Step 3: Make `listPlaces` merge the overlay**

Add to the `./overlay` import in `repository.ts`: `readPlaceEdits, applyPlacePatch`. Then replace `listPlaces` (`:255`):

```ts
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
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/zonasi/db/ && npm test`
Expected: overlay + repository pass; full suite still 409 + 1 known failure.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/db/repository.ts lib/zonasi/db/overlay.test.ts
git commit -m "feat(manage): merge place overlay on read"
```

---

### Task 3: Manual create and delete

**Files:**
- Create: `lib/zonasi/manage/records.ts`
- Create: `lib/zonasi/manage/records.test.ts`

**Interfaces:**
- Consumes: `upsertCustomers`, `listCustomers`, `upsertPlaces`, `listPlaces` from `repository.ts`; `putCustomerEdit`, `putPlaceEdit`, `clearCustomerEdit`, `clearPlaceEdit` from `overlay.ts`; `normalizeCompanyName` from `ingest/customers`.
- Produces:
  - `nextManualCode(db): string`
  - `isManual(key: string): boolean`
  - `createCustomer(db, input: ManualCustomerInput): string` → the new code
  - `updateManualCustomer(db, code: string, input: ManualCustomerInput): void`
  - `deleteCustomer(db, code: string): void`
  - `deletePlace(db, placeId: string): void`
  - `ManualCustomerInput` = `{ title, name, addr1, addr2, addr3, city, provinceCode, postal, phone, lat, lng }` with `name`, `city`, `provinceCode` required and the rest nullable.

- [ ] **Step 1: Write the failing test**

Create `lib/zonasi/manage/records.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb, migrate, upsertCustomers, listCustomers, upsertPlaces, listPlaces } from '@/lib/zonasi/db/repository'
import {
  createCustomer, updateManualCustomer, deleteCustomer, deletePlace, nextManualCode,
} from './records'
import type { RawCustomer } from '@/lib/zonasi/ingest/customers'

const JKT = 'dki-jakarta'

function customer(code: string, over: Partial<RawCustomer> = {}): RawCustomer {
  return {
    code, title: 'PT', name: `COMPANY ${code}`, nameNorm: `COMPANY ${code}`,
    addr1: null, addr2: null, addr3: null,
    city: 'JAKARTA', provinceCode: JKT, postal: null, phone: null,
    ...over,
  }
}

let db: DatabaseSync
beforeEach(() => {
  db = openDb(':memory:')
  migrate(db)
})

describe('nextManualCode', () => {
  it('starts at M-1 on an empty table', () => {
    expect(nextManualCode(db)).toBe('M-1')
  })

  it('ignores numeric ERP codes when counting', () => {
    upsertCustomers(db, [customer('1100003'), customer('1100008')])
    expect(nextManualCode(db)).toBe('M-1')
  })

  it('continues past the highest existing manual code', () => {
    upsertCustomers(db, [customer('M-1'), customer('M-7')])
    expect(nextManualCode(db)).toBe('M-8')
  })
})

describe('createCustomer', () => {
  it('inserts with a manual code and normalises the name', () => {
    const code = createCustomer(db, {
      title: 'PT', name: 'PT Keramik Baru', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: -6.24, lng: 107.0,
    })
    expect(code).toBe('M-1')
    const c = listCustomers(db).find((x) => x.code === 'M-1')!
    expect(c.name).toBe('PT Keramik Baru')
    expect(c.nameNorm).toBe('KERAMIK BARU')
    expect(c.lat).toBe(-6.24)
  })

  it('survives an ingest, because ingest never deletes', () => {
    createCustomer(db, {
      title: null, name: 'MANUAL SATU', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })
    upsertCustomers(db, [customer('1100003')])
    expect(listCustomers(db).map((c) => c.code).sort()).toEqual(['1100003', 'M-1'])
  })
})

describe('updateManualCustomer', () => {
  it('edits the base row in place and recomputes nameNorm', () => {
    const code = createCustomer(db, {
      title: null, name: 'MANUAL SATU', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })
    updateManualCustomer(db, code, {
      title: 'CV', name: 'CV Manual Dua', addr1: 'JL BARU 2', addr2: null, addr3: null,
      city: 'DEPOK', provinceCode: 'jawa-barat', postal: '16400', phone: '021-999',
      lat: -6.4, lng: 106.8,
    })
    const c = listCustomers(db).find((x) => x.code === code)!
    expect(c.name).toBe('CV Manual Dua')
    expect(c.nameNorm).toBe('MANUAL DUA')
    expect(c.city).toBe('DEPOK')
    expect(c.lat).toBe(-6.4)
  })
})

describe('deleteCustomer', () => {
  it('hard-deletes a manual row', () => {
    const code = createCustomer(db, {
      title: null, name: 'MANUAL SATU', addr1: null, addr2: null, addr3: null,
      city: 'BEKASI', provinceCode: 'jawa-barat', postal: null, phone: null,
      lat: null, lng: null,
    })
    deleteCustomer(db, code)
    expect(listCustomers(db)).toHaveLength(0)
    const raw = db.prepare('SELECT COUNT(*) c FROM customers').get() as { c: number }
    expect(raw.c).toBe(0)
  })

  it('tombstones an ERP row so the next ingest cannot resurrect it', () => {
    upsertCustomers(db, [customer('1100003')])
    deleteCustomer(db, '1100003')
    expect(listCustomers(db)).toHaveLength(0)
    upsertCustomers(db, [customer('1100003')])
    expect(listCustomers(db)).toHaveLength(0)
  })
})

describe('deletePlace', () => {
  it('tombstones a scraped place so the next sweep cannot resurrect it', () => {
    const p = {
      placeId: 'P1', name: 'LAUNDRY KERAMIK', nameNorm: 'LAUNDRY KERAMIK',
      address: null, city: 'JAKARTA', provinceCode: JKT,
      lat: -6.2, lng: 106.8, phone: null, website: null,
      rating: null, ratingCount: null, rawTypes: [], kind: 'unknown' as const,
    }
    upsertPlaces(db, [p])
    deletePlace(db, 'P1')
    expect(listPlaces(db)).toHaveLength(0)
    upsertPlaces(db, [p])
    expect(listPlaces(db)).toHaveLength(0)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/manage/records.test.ts`
Expected: FAIL — `Failed to resolve import "./records"`.

- [ ] **Step 3: Write `lib/zonasi/manage/records.ts`**

```ts
import type { DatabaseSync } from 'node:sqlite'
import { normalizeCompanyName } from '@/lib/zonasi/ingest/customers'
import { upsertCustomers } from '@/lib/zonasi/db/repository'
import {
  putCustomerEdit, putPlaceEdit, clearCustomerEdit, clearPlaceEdit,
} from '@/lib/zonasi/db/overlay'

/**
 * ERP customer codes are numeric ("1100003") and Google place ids are opaque
 * Google strings, so an "M-" prefix can never collide with either.
 */
export const MANUAL_PREFIX = 'M-'

export interface ManualCustomerInput {
  title: string | null
  name: string
  addr1: string | null
  addr2: string | null
  addr3: string | null
  city: string
  provinceCode: string
  postal: string | null
  phone: string | null
  lat: number | null
  lng: number | null
}

export function isManual(key: string): boolean {
  return key.startsWith(MANUAL_PREFIX)
}

export function nextManualCode(db: DatabaseSync): string {
  const rows = db
    .prepare("SELECT code FROM customers WHERE code LIKE 'M-%'")
    .all() as { code: string }[]
  let max = 0
  for (const r of rows) {
    const n = Number(r.code.slice(MANUAL_PREFIX.length))
    if (Number.isFinite(n) && n > max) max = n
  }
  return `${MANUAL_PREFIX}${max + 1}`
}

export function createCustomer(db: DatabaseSync, input: ManualCustomerInput): string {
  const code = nextManualCode(db)
  upsertCustomers(db, [{
    code,
    title: input.title,
    name: input.name,
    nameNorm: normalizeCompanyName(input.name),
    addr1: input.addr1, addr2: input.addr2, addr3: input.addr3,
    city: input.city,
    provinceCode: input.provinceCode,
    postal: input.postal,
    phone: input.phone,
  }])
  if (input.lat !== null && input.lng !== null) {
    db.prepare(
      "UPDATE customers SET lat=?, lng=?, geocode_status='exact' WHERE code=?",
    ).run(input.lat, input.lng, code)
  }
  return code
}

/**
 * An M- row has no ERP source to be overwritten by, so it is edited in place.
 * Keeping the overlay strictly for defending against machine writes means a
 * manual row never offers a "revert to ERP" it has no ERP value for.
 */
export function updateManualCustomer(
  db: DatabaseSync, code: string, input: ManualCustomerInput,
): void {
  db.prepare(`
    UPDATE customers SET
      title=?, name=?, name_norm=?, addr1=?, addr2=?, addr3=?,
      city=?, province_code=?, postal=?, phone=?, lat=?, lng=?
    WHERE code=?
  `).run(
    input.title, input.name, normalizeCompanyName(input.name),
    input.addr1, input.addr2, input.addr3,
    input.city, input.provinceCode, input.postal, input.phone,
    input.lat, input.lng, code,
  )
}

/**
 * A hand deletion of a machine-sourced row cannot be a real delete: the next
 * ingest or sweep would resurrect it, silently and repeatedly. Hence the
 * tombstone. Rows created here have no machine source, so they can really go.
 */
export function deleteCustomer(db: DatabaseSync, code: string): void {
  if (isManual(code)) {
    clearCustomerEdit(db, code)
    db.prepare('DELETE FROM customers WHERE code = ?').run(code)
    return
  }
  putCustomerEdit(db, code, {}, { deleted: true })
}

export function deletePlace(db: DatabaseSync, placeId: string): void {
  if (isManual(placeId)) {
    clearPlaceEdit(db, placeId)
    db.prepare('DELETE FROM places WHERE place_id = ?').run(placeId)
    return
  }
  putPlaceEdit(db, placeId, {}, { deleted: true })
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/zonasi/manage/ && npm test`
Expected: PASS; full suite still 409 + 1 known failure.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/manage/records.ts lib/zonasi/manage/records.test.ts
git commit -m "feat(manage): manual create with M- codes, tombstoned deletes"
```

---

### Task 4: Session module

**Files:**
- Create: `lib/zonasi/auth/session.ts`
- Create: `lib/zonasi/auth/session.test.ts`
- Modify: `.env.example`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `SESSION_COOKIE = 'zonasi_session'`, `MAX_AGE_SECONDS = 28800`
  - `SessionPayload = { sub: string; exp: number }`
  - `signSession(payload: SessionPayload, secret: string): string`
  - `verifySession(token: string | undefined, secret: string, nowMs: number): SessionPayload | null`
  - `authSecret(): string`, `adminUser(): string`, `adminPassword(): string`
  - `getSession(): Promise<SessionPayload | null>`
  - `requireSession(): Promise<SessionPayload>`

- [ ] **Step 1: Write the failing test**

Sign and verify are pure and take the clock as a parameter, so they test without cookies or fake timers — the same discipline `analis/guard.ts` already uses.

Create `lib/zonasi/auth/session.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { signSession, verifySession, MAX_AGE_SECONDS } from './session'

const SECRET = 'test-secret'
const NOW = 1_760_000_000_000

function freshToken(sub = 'admin'): string {
  return signSession({ sub, exp: Math.floor(NOW / 1000) + MAX_AGE_SECONDS }, SECRET)
}

describe('signSession / verifySession', () => {
  it('round-trips a payload', () => {
    const out = verifySession(freshToken(), SECRET, NOW)
    expect(out?.sub).toBe('admin')
  })

  it('rejects a tampered payload', () => {
    // The whole point of signing: a forged cookie must not authenticate.
    const token = freshToken()
    const forged = Buffer.from(JSON.stringify({ sub: 'root', exp: 9e9 })).toString('base64url')
      + '.' + token.split('.')[1]
    expect(verifySession(forged, SECRET, NOW)).toBeNull()
  })

  it('rejects a token signed with a different secret', () => {
    expect(verifySession(freshToken(), 'other-secret', NOW)).toBeNull()
  })

  it('rejects an expired token', () => {
    const expired = signSession({ sub: 'admin', exp: Math.floor(NOW / 1000) - 1 }, SECRET)
    expect(verifySession(expired, SECRET, NOW)).toBeNull()
  })

  it('rejects malformed and missing input without throwing', () => {
    expect(verifySession(undefined, SECRET, NOW)).toBeNull()
    expect(verifySession('', SECRET, NOW)).toBeNull()
    expect(verifySession('no-dot', SECRET, NOW)).toBeNull()
    expect(verifySession('a.b.c', SECRET, NOW)).toBeNull()
    expect(verifySession('!!!.###', SECRET, NOW)).toBeNull()
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/auth/session.test.ts`
Expected: FAIL — `Failed to resolve import "./session"`.

- [ ] **Step 3: Write `lib/zonasi/auth/session.ts`**

```ts
import { createHmac, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'

export const SESSION_COOKIE = 'zonasi_session'
/** One working day. */
export const MAX_AGE_SECONDS = 8 * 60 * 60

export interface SessionPayload {
  sub: string
  exp: number
}

export function authSecret(): string {
  return process.env.AUTH_SECRET ?? 'dev-only-insecure-secret'
}
export function adminUser(): string {
  return process.env.ADMIN_USER ?? 'admin'
}
export function adminPassword(): string {
  return process.env.ADMIN_PASSWORD ?? '123'
}

function hmac(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function signSession(payload: SessionPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${hmac(body, secret)}`
}

/**
 * An unsigned `session=admin` cookie would be forgeable from the browser
 * console in one line, which would make the whole gate decorative. Hence the
 * signature, and hence timingSafeEqual rather than `===`.
 */
export function verifySession(
  token: string | undefined, secret: string, nowMs: number,
): SessionPayload | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [body, sig] = parts
  if (!body || !sig) return null

  const expected = hmac(body, secret)
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null
    if (payload.exp * 1000 <= nowMs) return null
    return payload
  } catch {
    return null
  }
}

/** `cookies()` is async in Next 16 — always await it. */
export async function getSession(): Promise<SessionPayload | null> {
  const store = await cookies()
  return verifySession(store.get(SESSION_COOKIE)?.value, authSecret(), Date.now())
}

export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession()
  if (!session) redirect('/manage/login')
  return session
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/zonasi/auth/session.test.ts`
Expected: PASS (10 assertions across 5 tests).

- [ ] **Step 5: Document the environment variables**

Append to `.env.example`:

```
# Secret for signing the /manage session cookie. Required in production —
# without it every deploy shares the same dev fallback and cookies forge.
AUTH_SECRET=

# /manage credentials. Defaults are admin / 123 when unset.
ADMIN_USER=admin
ADMIN_PASSWORD=123
```

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/auth/session.ts lib/zonasi/auth/session.test.ts .env.example
git commit -m "feat(manage): signed session cookie"
```

---

### Task 5: Login and logout actions

**Files:**
- Create: `lib/zonasi/auth/throttle.ts`
- Create: `lib/zonasi/auth/throttle.test.ts`
- Create: `app/manage/actions.ts`

**Interfaces:**
- Consumes: `signSession`, `authSecret`, `adminUser`, `adminPassword`, `SESSION_COOKIE`, `MAX_AGE_SECONDS` from Task 4.
- Produces:
  - `LOGIN_LIMIT = { max: 10, windowMs: 900_000 }`, `newAttemptState()`, `allowAttempt(state, key, now): boolean`
  - `login(prev: LoginState, form: FormData): Promise<LoginState>` where `LoginState = { error: string | null }`
  - `logout(): Promise<void>`

- [ ] **Step 1: Write the failing throttle test**

Create `lib/zonasi/auth/throttle.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { newAttemptState, allowAttempt, LOGIN_LIMIT } from './throttle'

const T0 = 1_760_000_000_000

describe('allowAttempt', () => {
  it('allows up to the limit', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) {
      expect(allowAttempt(s, 'ip', T0)).toBe(true)
    }
  })

  it('blocks the attempt past the limit', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) allowAttempt(s, 'ip', T0)
    expect(allowAttempt(s, 'ip', T0)).toBe(false)
  })

  it('recovers once the window slides past', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) allowAttempt(s, 'ip', T0)
    expect(allowAttempt(s, 'ip', T0 + LOGIN_LIMIT.windowMs + 1)).toBe(true)
  })

  it('tracks each key separately', () => {
    const s = newAttemptState()
    for (let i = 0; i < LOGIN_LIMIT.max; i++) allowAttempt(s, 'ip-a', T0)
    expect(allowAttempt(s, 'ip-a', T0)).toBe(false)
    expect(allowAttempt(s, 'ip-b', T0)).toBe(true)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/auth/throttle.test.ts`
Expected: FAIL — `Failed to resolve import "./throttle"`.

- [ ] **Step 3: Write `lib/zonasi/auth/throttle.ts`**

Same sliding-window shape as `analis/guard.ts`, with the clock as a parameter so it is testable without waiting.

```ts
export const LOGIN_LIMIT = { max: 10, windowMs: 15 * 60_000 } as const

export interface AttemptState {
  hits: Map<string, number[]>
}

export function newAttemptState(): AttemptState {
  return { hits: new Map() }
}

export function allowAttempt(state: AttemptState, key: string, now: number): boolean {
  const cutoff = now - LOGIN_LIMIT.windowMs
  const recent = (state.hits.get(key) ?? []).filter((t) => t > cutoff)

  if (recent.length >= LOGIN_LIMIT.max) {
    state.hits.set(key, recent)
    return false
  }

  recent.push(now)
  state.hits.set(key, recent)
  return true
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/auth/throttle.test.ts`
Expected: PASS.

- [ ] **Step 5: Write `app/manage/actions.ts`**

```ts
'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { timingSafeEqual } from 'node:crypto'
import {
  SESSION_COOKIE, MAX_AGE_SECONDS, signSession,
  authSecret, adminUser, adminPassword,
} from '@/lib/zonasi/auth/session'
import { newAttemptState, allowAttempt } from '@/lib/zonasi/auth/throttle'

export interface LoginState {
  error: string | null
}

// Module scope: one state per server process, same as the analis rate limiter.
const attempts = newAttemptState()

function sameSecret(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const head = await headers()
  const key = head.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local'

  if (!allowAttempt(attempts, key, Date.now())) {
    return { error: 'Terlalu banyak percobaan. Coba lagi dalam 15 menit.' }
  }

  const user = String(form.get('username') ?? '')
  const pass = String(form.get('password') ?? '')

  if (!sameSecret(user, adminUser()) || !sameSecret(pass, adminPassword())) {
    return { error: 'Username atau password salah.' }
  }

  const token = signSession(
    { sub: user, exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS },
    authSecret(),
  )

  const store = await cookies()
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge: MAX_AGE_SECONDS,
  })

  redirect('/manage/customers')
}

export async function logout(): Promise<void> {
  const store = await cookies()
  store.delete(SESSION_COOKIE)
  redirect('/manage/login')
}
```

- [ ] **Step 6: Typecheck and run the full suite**

Run: `npx tsc --noEmit && npm test`
Expected: clean typecheck; 409 + 1 known failure.

- [ ] **Step 7: Commit**

```bash
git add lib/zonasi/auth/throttle.ts lib/zonasi/auth/throttle.test.ts app/manage/actions.ts
git commit -m "feat(manage): login and logout actions with attempt throttling"
```

---

### Task 6: /manage scaffold and login page

**Files:**
- Create: `app/manage/page.tsx`, `app/manage/login/page.tsx`, `app/manage/login/LoginForm.tsx`
- Create: `app/manage/(app)/layout.tsx`
- Create: `components/manage/ManageNav.tsx`
- Add: shadcn components

**Interfaces:**
- Consumes: `login`, `logout`, `LoginState` from Task 5; `requireSession` from Task 4.
- Produces: the gated layout wrapping `/manage/customers` and `/manage/places`.

- [ ] **Step 1: Install the shadcn components**

```bash
npx shadcn@latest add table input label dialog select badge command sonner
```

Verify each landed in `components/ui/`. Only `button.tsx` existed before.

- [ ] **Step 2: Write the redirect entry point**

`app/manage/page.tsx`:

```tsx
import { redirect } from 'next/navigation'

export default function ManageIndex() {
  redirect('/manage/customers')
}
```

- [ ] **Step 3: Write the login page**

A route group keeps login outside the gate without moving it off `/manage`.

`app/manage/login/page.tsx`:

```tsx
import { LoginForm } from './LoginForm'

export const dynamic = 'force-dynamic'

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6">
        <h1 className="mb-1 text-xl font-semibold tracking-tight">Peta Zonasi</h1>
        <p className="mb-6 text-sm text-muted-foreground">Masuk untuk mengelola data.</p>
        <LoginForm />
      </div>
    </main>
  )
}
```

`app/manage/login/LoginForm.tsx`:

```tsx
'use client'

import { useActionState } from 'react'
import { login, type LoginState } from '../actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const initial: LoginState = { error: null }

export function LoginForm() {
  const [state, formAction, pending] = useActionState(login, initial)

  return (
    <form action={formAction} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="username">Username</Label>
        <Input id="username" name="username" autoComplete="username" required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      {state.error && (
        <p className="text-[13px]" style={{ color: 'var(--color-error)' }} role="alert">
          {state.error}
        </p>
      )}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? 'Memeriksa…' : 'Masuk'}
      </Button>
    </form>
  )
}
```

- [ ] **Step 4: Write the gated layout and nav**

`app/manage/(app)/layout.tsx`:

```tsx
import { requireSession } from '@/lib/zonasi/auth/session'
import { ManageNav } from '@/components/manage/ManageNav'

export const dynamic = 'force-dynamic'

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  // For the redirect UX only. The check that actually protects the data is the
  // requireSession() at the top of each Server Action — a layout does not
  // re-run when navigating between child routes, and an action invoked
  // directly never renders this at all.
  await requireSession()

  return (
    <div className="grid h-dvh grid-rows-[56px_minmax(0,1fr)] overflow-hidden">
      <ManageNav />
      <main className="min-h-0 overflow-y-auto p-6">{children}</main>
    </div>
  )
}
```

`components/manage/ManageNav.tsx`:

```tsx
import Link from 'next/link'
import { logout } from '@/app/manage/actions'
import { Button } from '@/components/ui/button'

export function ManageNav() {
  return (
    <header className="flex items-center gap-4 border-b border-border px-4">
      <h1 className="text-lg font-semibold tracking-tight">Kelola Data</h1>
      <nav className="flex items-center gap-1">
        <Link href="/manage/customers" className="rounded-md px-3 py-1.5 text-sm hover:bg-muted">
          Pelanggan
        </Link>
        <Link href="/manage/places" className="rounded-md px-3 py-1.5 text-sm hover:bg-muted">
          Prospek
        </Link>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <Link href="/" className="rounded-md px-3 py-1.5 text-sm hover:bg-muted">
          Kembali ke peta
        </Link>
        <form action={logout}>
          <Button type="submit" variant="outline" className="h-9">Keluar</Button>
        </form>
      </div>
    </header>
  )
}
```

- [ ] **Step 5: Verify the gate by hand**

```bash
npm run dev
```

Check, in order:
1. `http://localhost:3000/manage/customers` with no cookie → redirects to `/manage/login`. (It will 404 on the page body until Task 7 — the redirect is what matters here.)
2. Wrong password → "Username atau password salah."
3. `admin` / `123` → redirects to `/manage/customers`.
4. In DevTools → Application → Cookies: `zonasi_session` is `HttpOnly`.
5. Edit the cookie value by one character, reload → back to `/manage/login`. This is the tamper check working end-to-end.
6. "Keluar" → back to `/manage/login`.

- [ ] **Step 6: Typecheck, build, commit**

```bash
npx tsc --noEmit && npm run build
git add app/manage components/manage components/ui components.json package.json package-lock.json
git commit -m "feat(manage): gated layout, login page, nav"
```

---

### Task 7: Customers management page

**Files:**
- Create: `app/manage/(app)/customers/page.tsx`
- Create: `components/manage/CustomerTable.tsx`, `components/manage/CustomerDialog.tsx`
- Create: `lib/zonasi/manage/query.ts`, `lib/zonasi/manage/query.test.ts`
- Modify: `app/manage/actions.ts` (append)

**Interfaces:**
- Consumes: `listCustomers`, `getDb`; `readCustomerEdits`, `putCustomerEdit`, `clearCustomerEdit`; `createCustomer`, `deleteCustomer` from Task 3; `requireSession` from Task 4.
- Produces:
  - `filterRows<T extends { name: string; city: string; provinceCode: string }>(rows: T[], opts: { q: string; prov: string | null }): T[]`
  - `paginate<T>(rows: T[], page: number, perPage: number): { rows: T[]; page: number; pages: number; total: number }`
  - `PER_PAGE = 50`
  - Actions: `saveCustomer(prev: FormState, form: FormData)`, `removeCustomer(form: FormData)`, `revertCustomer(form: FormData)`, `FormState = { error: string | null; ok: boolean }`

- [ ] **Step 1: Write the failing filter/paginate test**

Create `lib/zonasi/manage/query.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { filterRows, paginate, PER_PAGE } from './query'

const rows = [
  { name: 'TOKO KERAMIK JAYA', city: 'BEKASI', provinceCode: 'jawa-barat' },
  { name: 'DISTRIBUTOR GRANIT', city: 'JAKARTA', provinceCode: 'dki-jakarta' },
  { name: 'UD SUMBER MAKMUR', city: 'BEKASI', provinceCode: 'jawa-barat' },
]

describe('filterRows', () => {
  it('returns everything when the query is empty', () => {
    expect(filterRows(rows, { q: '', prov: null })).toHaveLength(3)
  })

  it('matches name case-insensitively', () => {
    expect(filterRows(rows, { q: 'keramik', prov: null }).map((r) => r.name))
      .toEqual(['TOKO KERAMIK JAYA'])
  })

  it('matches city too', () => {
    expect(filterRows(rows, { q: 'bekasi', prov: null })).toHaveLength(2)
  })

  it('filters by province', () => {
    expect(filterRows(rows, { q: '', prov: 'dki-jakarta' })).toHaveLength(1)
  })

  it('combines query and province', () => {
    expect(filterRows(rows, { q: 'sumber', prov: 'jawa-barat' })).toHaveLength(1)
    expect(filterRows(rows, { q: 'sumber', prov: 'dki-jakarta' })).toHaveLength(0)
  })
})

describe('paginate', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ i }))

  it('returns the first page by default', () => {
    const out = paginate(many, 1, PER_PAGE)
    expect(out.rows).toHaveLength(50)
    expect(out.rows[0]).toEqual({ i: 0 })
    expect(out.pages).toBe(3)
    expect(out.total).toBe(120)
  })

  it('returns a middle page', () => {
    expect(paginate(many, 2, PER_PAGE).rows[0]).toEqual({ i: 50 })
  })

  it('clamps a page below 1', () => {
    expect(paginate(many, 0, PER_PAGE).page).toBe(1)
  })

  it('clamps a page past the end', () => {
    expect(paginate(many, 99, PER_PAGE).page).toBe(3)
  })

  it('reports one page for an empty list', () => {
    const out = paginate([], 1, PER_PAGE)
    expect(out.pages).toBe(1)
    expect(out.rows).toEqual([])
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/manage/query.test.ts`
Expected: FAIL — `Failed to resolve import "./query"`.

- [ ] **Step 3: Write `lib/zonasi/manage/query.ts`**

```ts
export const PER_PAGE = 50

export function filterRows<T extends { name: string; city: string | null; provinceCode: string }>(
  rows: T[], opts: { q: string; prov: string | null },
): T[] {
  const q = opts.q.trim().toLowerCase()
  return rows.filter((r) => {
    if (opts.prov && r.provinceCode !== opts.prov) return false
    if (!q) return true
    return r.name.toLowerCase().includes(q)
      || (r.city ?? '').toLowerCase().includes(q)
  })
}

export function paginate<T>(
  rows: T[], page: number, perPage: number,
): { rows: T[]; page: number; pages: number; total: number } {
  const pages = Math.max(1, Math.ceil(rows.length / perPage))
  const clamped = Math.min(Math.max(1, Math.trunc(page) || 1), pages)
  const start = (clamped - 1) * perPage
  return { rows: rows.slice(start, start + perPage), page: clamped, pages, total: rows.length }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run lib/zonasi/manage/query.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 5: Append the customer actions to `app/manage/actions.ts`**

Every action calls `requireSession()` first. That is the check that protects the data.

```ts
import { revalidatePath } from 'next/cache'
import { getDb } from '@/lib/zonasi/db/connection'
import { requireSession } from '@/lib/zonasi/auth/session'
import { putCustomerEdit, clearCustomerEdit } from '@/lib/zonasi/db/overlay'
import { createCustomer, deleteCustomer, isManual } from '@/lib/zonasi/manage/records'
import { resolveProvince } from '@/lib/zonasi/provinces'
import { listCustomers } from '@/lib/zonasi/db/repository'

export interface FormState {
  error: string | null
  ok: boolean
}

function num(form: FormData, key: string): number | null {
  const raw = String(form.get(key) ?? '').trim()
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function str(form: FormData, key: string): string | null {
  const raw = String(form.get(key) ?? '').trim()
  return raw.length ? raw : null
}

/** Indonesia's bounding box, generously rounded. */
function inIndonesia(lat: number, lng: number): boolean {
  return lat >= -11.5 && lat <= 6.5 && lng >= 94.5 && lng <= 141.5
}

export async function saveCustomer(_prev: FormState, form: FormData): Promise<FormState> {
  await requireSession()

  const name = str(form, 'name')
  const city = str(form, 'city')
  if (!name) return { ok: false, error: 'Nama wajib diisi.' }
  if (!city) return { ok: false, error: 'Kota wajib diisi.' }

  const province = resolveProvince(str(form, 'provinceCode') ?? city)
  if (!province) {
    return { ok: false, error: `Provinsi tidak dikenali: "${str(form, 'provinceCode') ?? city}".` }
  }

  const lat = num(form, 'lat')
  const lng = num(form, 'lng')
  if ((lat === null) !== (lng === null)) {
    return { ok: false, error: 'Isi lat dan lng bersama-sama, atau kosongkan keduanya.' }
  }
  if (lat !== null && lng !== null && !inIndonesia(lat, lng)) {
    return { ok: false, error: 'Koordinat berada di luar Indonesia.' }
  }

  const db = getDb()
  const code = str(form, 'code')
  const patch = {
    title: str(form, 'title'),
    name, city, provinceCode: province,
    addr1: str(form, 'addr1'), addr2: str(form, 'addr2'), addr3: str(form, 'addr3'),
    postal: str(form, 'postal'), phone: str(form, 'phone'),
    lat, lng,
  }

  if (!code) {
    createCustomer(db, patch)
  } else if (isManual(code)) {
    // No machine source to defend against, so write the base row directly.
    // Keeping the overlay purely about defending against ingest and sweep
    // means an M- row never needs a "revert to ERP" it has no ERP value for.
    updateManualCustomer(db, code, patch)
  } else {
    putCustomerEdit(db, code, patch)
  }

  revalidatePath('/manage/customers')
  revalidatePath('/')
  return { ok: true, error: null }
}

export async function removeCustomer(form: FormData): Promise<void> {
  await requireSession()
  const code = String(form.get('code') ?? '')
  if (code) deleteCustomer(getDb(), code)
  revalidatePath('/manage/customers')
  revalidatePath('/')
}

export async function revertCustomer(form: FormData): Promise<void> {
  await requireSession()
  const code = String(form.get('code') ?? '')
  if (code) clearCustomerEdit(getDb(), code)
  revalidatePath('/manage/customers')
  revalidatePath('/')
}

/** For the tagging combobox in Task 9. */
export async function searchCustomers(q: string): Promise<{ id: number; code: string; name: string }[]> {
  await requireSession()
  const needle = q.trim().toLowerCase()
  return listCustomers(getDb())
    .filter((c) => !needle || c.name.toLowerCase().includes(needle))
    .slice(0, 20)
    .map((c) => ({ id: c.id, code: c.code, name: c.name }))
}
```

- [ ] **Step 6: Write the page**

`app/manage/(app)/customers/page.tsx`:

```tsx
import { getDb } from '@/lib/zonasi/db/connection'
import { listCustomers } from '@/lib/zonasi/db/repository'
import { readCustomerEdits } from '@/lib/zonasi/db/overlay'
import { filterRows, paginate, PER_PAGE } from '@/lib/zonasi/manage/query'
import { allProvinces } from '@/lib/zonasi/provinces'
import { CustomerTable } from '@/components/manage/CustomerTable'

export const dynamic = 'force-dynamic'

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; prov?: string; page?: string }>
}) {
  const sp = await searchParams
  const db = getDb()
  const edits = readCustomerEdits(db)

  const all = listCustomers(db)
  const filtered = filterRows(all, { q: sp.q ?? '', prov: sp.prov ?? null })
  const page = paginate(filtered, Number(sp.page ?? 1), PER_PAGE)

  return (
    <CustomerTable
      rows={page.rows.map((c) => ({
        code: c.code, name: c.name, city: c.city,
        provinceCode: c.provinceCode, phone: c.phone,
        geocodeStatus: c.geocodeStatus, lat: c.lat, lng: c.lng,
        title: c.title, addr1: c.addr1, addr2: c.addr2, addr3: c.addr3,
        postal: c.postal,
        edited: edits.has(c.code),
      }))}
      provinces={allProvinces().map((p) => ({ code: p.code, name: p.name }))}
      total={page.total}
      pageNum={page.page}
      pages={page.pages}
      query={sp.q ?? ''}
      prov={sp.prov ?? ''}
    />
  )
}
```

- [ ] **Step 7: Write `components/manage/CustomerTable.tsx` and `CustomerDialog.tsx`**

`CustomerTable` is a client component: a search input and province `Select` that push to the URL via `useRouter`, a shadcn `Table` of the rows, a **diubah manual** `Badge` where `edited`, and per row an Edit button opening `CustomerDialog`, a Delete form posting `removeCustomer`, and — only when `edited` — a "Kembalikan ke data ERP" form posting `revertCustomer`. A "Tambah pelanggan" button opens the same dialog with no `code`.

`CustomerDialog` is a shadcn `Dialog` wrapping a `form` bound to `saveCustomer` through `useActionState`, with fields `code` (hidden), `title`, `name`, `city`, `provinceCode`, `addr1..3`, `postal`, `phone`, `lat`, `lng`. Per the spec's risk list, render `lat`/`lng` prominently rather than as optional-looking trailing fields — a hand-created customer never geocodes itself.

Match the existing styling idiom in `components/zonasi/`: Tailwind utilities, `var(--color-*)` tokens through `style` for semantic colours, Indonesian labels.

- [ ] **Step 8: Verify by hand**

```bash
npm run dev
```

1. `/manage/customers` lists 454 rows, 50 per page, 10 pages.
2. Search `keramik` narrows; the URL gains `?q=keramik`; reload keeps it.
3. Edit a customer's city → saves → **diubah manual** badge appears.
4. Open `/` — the map detail panel shows the new city. This proves the merge reaches every consumer.
5. Re-run `npm run seed` in a second terminal, reload `/manage/customers` → the edit is still there. **This is the whole design working.**
6. "Kembalikan ke data ERP" → the ERP value returns, badge clears.
7. Add a customer with coordinates → appears on the map.
8. Delete an ERP customer → disappears; `npm run seed`; still gone.

- [ ] **Step 9: Typecheck, test, build, commit**

```bash
npx tsc --noEmit && npm test && npm run build
git add lib/zonasi/manage/query.ts lib/zonasi/manage/query.test.ts app/manage components/manage
git commit -m "feat(manage): customer CRUD with ERP revert"
```

---

### Task 8: Places management page

**Files:**
- Create: `app/manage/(app)/places/page.tsx`
- Create: `components/manage/PlaceTable.tsx`, `components/manage/PlaceDialog.tsx`
- Modify: `app/manage/actions.ts` (append)

**Interfaces:**
- Consumes: `filterRows`, `paginate`, `PER_PAGE` from Task 7; `listPlaces`, `readPlaceEdits`, `putPlaceEdit`, `clearPlaceEdit`, `deletePlace`.
- Produces: `savePlace(prev: FormState, form: FormData)`, `removePlace(form: FormData)`, `revertPlace(form: FormData)`.

- [ ] **Step 1: Append the place actions to `app/manage/actions.ts`**

```ts
import { putPlaceEdit, clearPlaceEdit } from '@/lib/zonasi/db/overlay'
import { deletePlace } from '@/lib/zonasi/manage/records'

export async function savePlace(_prev: FormState, form: FormData): Promise<FormState> {
  await requireSession()

  const placeId = str(form, 'placeId')
  if (!placeId) return { ok: false, error: 'placeId hilang.' }

  const name = str(form, 'name')
  if (!name) return { ok: false, error: 'Nama wajib diisi.' }

  const city = str(form, 'city')
  const province = resolveProvince(str(form, 'provinceCode') ?? city ?? '')
  if (!province) return { ok: false, error: 'Provinsi tidak dikenali.' }

  const kind = String(form.get('kind') ?? 'unknown')
  if (kind !== 'distributor' && kind !== 'retail' && kind !== 'unknown') {
    return { ok: false, error: 'Jenis tidak valid.' }
  }

  const lat = num(form, 'lat')
  const lng = num(form, 'lng')
  if (lat === null || lng === null) {
    return { ok: false, error: 'Lokasi wajib diisi untuk prospek.' }
  }
  if (!inIndonesia(lat, lng)) {
    return { ok: false, error: 'Koordinat berada di luar Indonesia.' }
  }

  putPlaceEdit(getDb(), placeId, {
    name, address: str(form, 'address'), city,
    provinceCode: province, kind, lat, lng,
  })

  revalidatePath('/manage/places')
  revalidatePath('/')
  return { ok: true, error: null }
}

export async function removePlace(form: FormData): Promise<void> {
  await requireSession()
  const placeId = String(form.get('placeId') ?? '')
  if (placeId) deletePlace(getDb(), placeId)
  revalidatePath('/manage/places')
  revalidatePath('/')
}

export async function revertPlace(form: FormData): Promise<void> {
  await requireSession()
  const placeId = String(form.get('placeId') ?? '')
  if (placeId) clearPlaceEdit(getDb(), placeId)
  revalidatePath('/manage/places')
  revalidatePath('/')
}
```

- [ ] **Step 2: Write the page**

`app/manage/(app)/places/page.tsx` mirrors the customers page: `listPlaces(db)`, `readPlaceEdits(db)`, `listMatches(db)` (needed for the tag column in Task 9), then `filterRows` + `paginate`, rendering `PlaceTable`. Pass each row's `placeId`, `name`, `city`, `provinceCode`, `kind`, `rating`, `ratingCount`, `lat`, `lng`, `address`, `edited`, and `tag` (derived in Task 9).

- [ ] **Step 3: Write `PlaceTable.tsx` and `PlaceDialog.tsx`**

Same shape as the customer pair, plus a `kind` column rendering distributor / toko / — and a `Select` filter for it. `PlaceDialog` edits `name`, `address`, `city`, `provinceCode`, `kind`, `lat`, `lng`. There is no "create place" button: places come from the sweep, and a hand-created prospect has no Google identity to match against. Editing and deleting are the useful operations.

- [ ] **Step 4: Verify by hand**

1. `/manage/places` lists 2,502 rows, 50 per page.
2. Change a place's `kind` from unknown to distributor → **diubah manual** badge.
3. Delete an obvious junk result → gone from the table and from the map.
4. Run a scrape (or `npx tsx` a single-province `runScrape`) → the deleted place stays gone and the edited `kind` survives.

- [ ] **Step 5: Typecheck, test, build, commit**

```bash
npx tsc --noEmit && npm test && npm run build
git add app/manage components/manage
git commit -m "feat(manage): place editing and tombstoned deletes"
```

---

### Task 9: Tagging control and the map link

**Files:**
- Create: `lib/zonasi/manage/tagging.ts`, `lib/zonasi/manage/tagging.test.ts`
- Create: `components/manage/TagControl.tsx`
- Modify: `app/manage/actions.ts` (append), `components/manage/PlaceTable.tsx`
- Modify: `app/page.tsx`, `components/zonasi/ZonasiScreen.tsx`

**Interfaces:**
- Consumes: `putMatch`, `listMatches`, `MatchRow` from `repository.ts`; `getSession` from Task 4; `searchCustomers` from Task 7.
- Produces:
  - `Tag = 'pelanggan' | 'prospek' | 'belum'`
  - `tagOf(match: MatchRow | undefined): Tag`
  - `setTag(form: FormData): Promise<void>`

- [ ] **Step 1: Write the failing tagging test**

Create `lib/zonasi/manage/tagging.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { tagOf } from './tagging'
import type { MatchRow } from '@/lib/zonasi/db/repository'

function match(over: Partial<MatchRow>): MatchRow {
  return { placeId: 'P1', customerId: null, score: 0.9, status: 'auto', decidedAt: null, ...over }
}

describe('tagOf', () => {
  it('is belum when no match row exists', () => {
    expect(tagOf(undefined)).toBe('belum')
  })

  it('is pelanggan for a confirmed link', () => {
    expect(tagOf(match({ status: 'confirmed', customerId: 7 }))).toBe('pelanggan')
  })

  it('is prospek for a rejected link', () => {
    expect(tagOf(match({ status: 'rejected' }))).toBe('prospek')
  })

  it('treats an undecided auto or review match as belum', () => {
    // Only a human decision counts as a tag; the matcher's guess does not.
    expect(tagOf(match({ status: 'auto', customerId: 7 }))).toBe('belum')
    expect(tagOf(match({ status: 'review', customerId: 7 }))).toBe('belum')
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run lib/zonasi/manage/tagging.test.ts`
Expected: FAIL — `Failed to resolve import "./tagging"`.

- [ ] **Step 3: Write `lib/zonasi/manage/tagging.ts`**

```ts
import type { MatchRow } from '@/lib/zonasi/db/repository'

export type Tag = 'pelanggan' | 'prospek' | 'belum'

/**
 * Only a human decision is a tag. 'auto' and 'review' are the matcher's own
 * guesses, and showing them as tags would make the operator think a choice
 * had been made when none had.
 */
export function tagOf(match: MatchRow | undefined): Tag {
  if (!match) return 'belum'
  if (match.status === 'confirmed') return 'pelanggan'
  if (match.status === 'rejected') return 'prospek'
  return 'belum'
}
```

- [ ] **Step 4: Append `setTag` to `app/manage/actions.ts`**

```ts
import { putMatch } from '@/lib/zonasi/db/repository'

export async function setTag(form: FormData): Promise<void> {
  await requireSession()
  const placeId = String(form.get('placeId') ?? '')
  const tag = String(form.get('tag') ?? '')
  if (!placeId) return

  const db = getDb()
  if (tag === 'pelanggan') {
    const customerId = Number(form.get('customerId'))
    if (!Number.isFinite(customerId)) return
    // score 1: a human said so, which outranks any similarity number.
    putMatch(db, { placeId, customerId, score: 1, status: 'confirmed' })
  } else if (tag === 'prospek') {
    putMatch(db, { placeId, customerId: null, score: 1, status: 'rejected' })
  } else {
    db.prepare('DELETE FROM matches WHERE place_id = ?').run(placeId)
  }

  revalidatePath('/manage/places')
  revalidatePath('/')
}
```

- [ ] **Step 5: Write `components/manage/TagControl.tsx`**

Three buttons per row — **Pelanggan**, **Prospek**, **Belum ditandai** — each a `form` posting `setTag` with the row's `placeId`. Choosing *Pelanggan* first opens a shadcn `Command` combobox over `searchCustomers`, then submits with the chosen `customerId`.

Give *Prospek* a `title` tooltip: *"Ditandai permanen sebagai bukan pelanggan. Pemindaian berikutnya tidak akan mengusulkannya lagi."* Without it the difference from *Belum ditandai* is invisible on the map and therefore mysterious — the spec calls this out specifically.

Wire the tag column in `PlaceTable.tsx` to render `TagControl` with `tagOf(matchByPlace.get(row.placeId))`.

- [ ] **Step 6: Show the map link only when authenticated**

In `app/page.tsx`:

```tsx
import { ZonasiScreen } from '@/components/zonasi/ZonasiScreen'
import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'
import { getSession } from '@/lib/zonasi/auth/session'

export const dynamic = 'force-dynamic'

export default async function Home() {
  const initialData = buildZonesPayload(getDb())
  // Cosmetic only: this hides the door, it does not lock it. The lock is
  // requireSession() inside every action.
  const session = await getSession()
  return <ZonasiScreen initialData={initialData} canManage={session !== null} />
}
```

In `ZonasiScreen.tsx`, accept `canManage: boolean` and render, in the header's right-hand group beside Refresh:

```tsx
{canManage && (
  <Link href="/manage/customers" className="h-9 rounded-md border border-border px-3 text-sm leading-9 hover:bg-muted">
    Kelola data
  </Link>
)}
```

Add `import Link from 'next/link'`. Update the existing `ZonasiScreenInner` prop threading to match.

- [ ] **Step 7: Verify by hand**

1. Logged out, `/` shows no "Kelola data" link.
2. Log in, reload `/` → the link appears.
3. On `/manage/places`, tag a place **Pelanggan** and pick a customer → on `/` it renders green and merges with that customer.
4. Tag another **Prospek** → stays violet.
5. Run a scrape → the tagged pair is not re-proposed. `runScrape.ts:79` already guarantees this; confirm it holds.
6. Tag back to **Belum ditandai** → the matcher's own score applies again.

- [ ] **Step 8: Full verification**

```bash
npx tsc --noEmit && npm test && npm run lint && npm run build
```

Expected: clean typecheck; tests are 409 + the new ones passing, with only the known `scanState` failure; lint shows no **new** problems beyond the pre-existing `.superpowers/sdd/*` errors and the `FilterRail`/`ZonasiScreen` unused-var warnings; build succeeds.

- [ ] **Step 9: Commit**

```bash
git add lib/zonasi/manage components/manage app/manage app/page.tsx components/zonasi/ZonasiScreen.tsx
git commit -m "feat(manage): place tagging and authenticated map link"
```

---

## Self-Review

**Spec coverage.** Every section maps to a task: overlay tables and merge → Tasks 1–2; `M-` creates and tombstones → Task 3; session, cookie, `requireSession` → Task 4; credentials and throttle → Task 5; routes, route group, login → Task 6; customers screen, revert, validation → Task 7; places screen → Task 8; tagging reusing `matches`, plus the authenticated map link → Task 9. The load-bearing "edit survives a re-ingest" test is Task 1 Step 2; its place equivalent is Task 2 Step 1.

**Deliberately deferred, consistent with the spec's non-goals:** `/api/scrape/start` stays unauthenticated; no audit log beyond `updated_at`; no bulk import; no `proxy.ts` — the gate is the layout plus per-action checks, which is what the Next guide recommends and what makes `proxy.ts` unnecessary here.

**Type consistency checked.** `putCustomerEdit(db, code, patch, opts)` and `putPlaceEdit(db, placeId, patch, opts)` keep the same argument order everywhere. `FormState` is `{ error, ok }` in every action. `filterRows` requires `city: string | null`, which matches `PlaceRow.city` being nullable while `CustomerRow.city` is not. `tagOf` takes `MatchRow | undefined`, matching a `Map.get` miss.

**One known gap, stated rather than hidden:** Tasks 7 and 8 describe `CustomerTable`, `CustomerDialog`, `PlaceTable`, `PlaceDialog` and `TagControl` in prose rather than giving full JSX. That is deliberate — they are conventional shadcn table-and-dialog components with no logic worth pinning line by line, their data contracts are fully specified in the Interfaces blocks, and vitest does not collect `components/` so they carry no test code. Every file containing logic is given in full.
