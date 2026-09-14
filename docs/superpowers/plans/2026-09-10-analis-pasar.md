# Analis Pasar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Indonesian-speaking AI market-research chat panel on the Peta Zonasi map, grounded in the scraped distributor/processor data via read-only tools, with web search reserved for market context.

**Architecture:** A `POST /api/analis` route streams Server-Sent Events. `agent.ts` runs a manual tool-use loop against `claude-haiku-4-5` with an injected client seam; five read-only tools dispatch over one in-memory `ZonesPayload` built per request from the existing SQLite query layer. Anthropic's server-side `web_search` handles market questions only. The UI is a right-edge overlay panel that reads the current drill-down state.

**Tech Stack:** Next 16.3.3 (App Router), React 19, TypeScript strict, `@anthropic-ai/sdk`, `node:sqlite`, Vitest, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-09-10-analis-pasar-design.md`

## Global Constraints

- **Model is `claude-haiku-4-5`.** Never `claude-opus-5` or any other id.
- **Never send `output_config.effort`** — Haiku 4.5 rejects it with a 400.
- **Web search tool type is `web_search_20250305`** (the basic variant). `web_search_20260209` is not available on Haiku.
- **Never send `thinking`.** Omitted deliberately; it only adds latency here.
- `max_tokens: 2048` per turn. Tool-loop cap 8. History cap 20 messages. Rate limit 20 requests / 5 minutes per client key.
- **All user-facing copy is Indonesian.** Code identifiers, comments, and tool descriptions stay English — the tool descriptions are read by the model, not the user.
- **Tools are read-only and local.** No tool may write to the database, and no tool may call the Google Places API.
- Only one new dependency: `@anthropic-ai/sdk`.
- Tests run with `npm test` (Vitest, `environment: 'node'`, includes `lib/**/*.test.ts` and `app/**/*.test.ts`). The `@` alias maps to the project root.
- Follow the repo's existing style: thin route handlers, logic in `lib/zonasi/*`, pure functions unit-tested, comments that explain *why* rather than *what*.

---

### Task 1: Wire contract and request guards

The wire types both sides import, plus the rate-limit and cap logic. This lands first because every later task imports `contract.ts`.

**Files:**
- Create: `lib/zonasi/analis/contract.ts`
- Create: `lib/zonasi/analis/guard.ts`
- Test: `lib/zonasi/analis/guard.test.ts`

**Interfaces:**
- Consumes: `AreaLevel` from `@/lib/zonasi/types`
- Produces: `AnalisView`, `ChatMessage`, `AnalisEvent`, `Source`, `MODEL`, `MAX_TOKENS`, `MAX_TOOL_ITERATIONS`, `MAX_HISTORY`, `RATE_LIMIT`; `newRateState()`, `clientKey()`, `allowRequest()`, `trimHistory()`

- [ ] **Step 1: Write `contract.ts`**

No SDK import here on purpose — this module is bundled for the browser, and importing `@anthropic-ai/sdk` would drag the server SDK into the client chunk. Same reasoning as `query/summarize.ts` avoiding `node:sqlite`.

```typescript
/**
 * The wire contract between the Analis panel and /api/analis.
 *
 * Deliberately free of any Anthropic SDK import: this module is bundled for
 * the browser, and pulling the server SDK in here would ship it to the client.
 */
import type { AreaLevel } from '@/lib/zonasi/types'

/** Haiku 4.5. Rejects `output_config.effort` with a 400 — never send it. */
export const MODEL = 'claude-haiku-4-5'

/** Panel-sized answers. The panel is 420px wide; nobody scrolls a wall. */
export const MAX_TOKENS = 2048

/** A stuck loop stops and says so rather than burning credit silently. */
export const MAX_TOOL_ITERATIONS = 8

/** Bounded context growth across a long conversation. */
export const MAX_HISTORY = 20

export const RATE_LIMIT = { max: 20, windowMs: 5 * 60_000 } as const

/** What the user is looking at when they ask. Travels with every request. */
export interface AnalisView {
  level: AreaLevel
  areaCode: string | null
  islandCode: string | null
  selectedMarkerId: string | null
}

export interface Source {
  title: string
  url: string
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  sources?: Source[]
}

export interface AnalisRequest {
  messages: ChatMessage[]
  view: AnalisView
}

/**
 * One SSE frame. Sent as a single `data:` line carrying `type`, rather than
 * SSE named events — the panel POSTs, so it cannot use EventSource and parses
 * the body stream by hand, where one line per frame is markedly simpler.
 */
export type AnalisEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; summary: string }
  | { type: 'sources'; items: Source[] }
  | { type: 'done' }
  | { type: 'error'; message: string }
```

- [ ] **Step 2: Write the failing test**

```typescript
import { describe, it, expect } from 'vitest'
import { newRateState, clientKey, allowRequest, trimHistory } from './guard'
import { RATE_LIMIT, MAX_HISTORY, type ChatMessage } from './contract'

describe('clientKey', () => {
  it('takes the first x-forwarded-for entry', () => {
    const h = new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' })
    expect(clientKey(h)).toBe('203.0.113.7')
  })

  it('falls back to local when the header is absent', () => {
    expect(clientKey(new Headers())).toBe('local')
  })
})

describe('allowRequest', () => {
  it('allows up to the cap inside one window', () => {
    const state = newRateState()
    for (let i = 0; i < RATE_LIMIT.max; i++) {
      expect(allowRequest(state, 'a', 1000)).toBe(true)
    }
    expect(allowRequest(state, 'a', 1000)).toBe(false)
  })

  it('counts each key separately', () => {
    const state = newRateState()
    for (let i = 0; i < RATE_LIMIT.max; i++) allowRequest(state, 'a', 1000)
    expect(allowRequest(state, 'b', 1000)).toBe(true)
  })

  it('slides the window', () => {
    const state = newRateState()
    for (let i = 0; i < RATE_LIMIT.max; i++) allowRequest(state, 'a', 1000)
    expect(allowRequest(state, 'a', 1000)).toBe(false)
    expect(allowRequest(state, 'a', 1000 + RATE_LIMIT.windowMs + 1)).toBe(true)
  })
})

describe('trimHistory', () => {
  const user = (n: number): ChatMessage => ({ role: 'user', content: `u${n}` })
  const bot = (n: number): ChatMessage => ({ role: 'assistant', content: `a${n}` })

  it('keeps everything when under the cap', () => {
    const msgs = [user(1), bot(1)]
    expect(trimHistory(msgs)).toEqual(msgs)
  })

  it('keeps the most recent messages', () => {
    const msgs = Array.from({ length: MAX_HISTORY + 6 }, (_, i) =>
      i % 2 === 0 ? user(i) : bot(i),
    )
    const out = trimHistory(msgs)
    expect(out.length).toBeLessThanOrEqual(MAX_HISTORY)
    expect(out[out.length - 1]).toEqual(msgs[msgs.length - 1])
  })

  // The API rejects a history that opens on an assistant turn, and slicing
  // the tail can easily land on one.
  //
  // MAX_HISTORY + 4 is load-bearing: it makes the naive `slice(-max)` land on
  // an EVEN index, which is an assistant turn, so the findIndex guard is
  // genuinely exercised. At MAX_HISTORY + 5 the tail already starts on a user
  // turn and this test passes even with the guard deleted.
  it('never starts on an assistant turn', () => {
    const msgs = Array.from({ length: MAX_HISTORY + 4 }, (_, i) =>
      i % 2 === 0 ? bot(i) : user(i),
    )
    const out = trimHistory(msgs)

    expect(out.length).toBeGreaterThan(0)
    expect(out[0].role).toBe('user')
    // Strictly shorter than the naive tail: the leading assistant turn was
    // actually dropped, not merely absent by luck.
    expect(out.length).toBeLessThan(Math.min(msgs.length, MAX_HISTORY))
  })

  it('returns empty rather than an assistant-only history', () => {
    expect(trimHistory([bot(1)])).toEqual([])
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- lib/zonasi/analis/guard.test.ts`
Expected: FAIL — cannot resolve `./guard`

- [ ] **Step 4: Write `guard.ts`**

```typescript
/**
 * Request guards for /api/analis.
 *
 * The rate limit is a runaway-loop brake, not a security boundary — the
 * forwarded header is trivially spoofed, and the app is internal. It exists so
 * one stuck browser tab cannot quietly spend the month's API budget.
 *
 * Pure by construction: the clock is a parameter, so the sliding window is
 * testable without waiting on real time.
 */
import { RATE_LIMIT, MAX_HISTORY, type ChatMessage } from './contract'

export interface RateState {
  hits: Map<string, number[]>
}

export function newRateState(): RateState {
  return { hits: new Map() }
}

export function clientKey(headers: Headers): string {
  const fwd = headers.get('x-forwarded-for')
  const first = fwd?.split(',')[0]?.trim()
  // 'local' is the normal case on localhost, where the header is absent.
  return first && first.length > 0 ? first : 'local'
}

export function allowRequest(state: RateState, key: string, now: number): boolean {
  const cutoff = now - RATE_LIMIT.windowMs
  const recent = (state.hits.get(key) ?? []).filter((t) => t > cutoff)

  if (recent.length >= RATE_LIMIT.max) {
    state.hits.set(key, recent)
    return false
  }

  recent.push(now)
  state.hits.set(key, recent)
  return true
}

/**
 * Last `max` messages, never opening on an assistant turn.
 *
 * The API rejects a history whose first message is an assistant turn, and
 * slicing the tail lands on one half the time.
 */
export function trimHistory(
  messages: ChatMessage[],
  max: number = MAX_HISTORY,
): ChatMessage[] {
  const tail = messages.slice(-max)
  const start = tail.findIndex((m) => m.role === 'user')
  return start === -1 ? [] : tail.slice(start)
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- lib/zonasi/analis/guard.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/analis/contract.ts lib/zonasi/analis/guard.ts lib/zonasi/analis/guard.test.ts
git commit -m "feat(analis): wire contract and request guards"
```

---

### Task 2: The national brief

The always-injected summary that lets the model answer national questions without a tool call, and gives it an honest sense of scale before it drills.

**Files:**
- Create: `lib/zonasi/analis/fixtures.ts`
- Create: `lib/zonasi/analis/brief.ts`
- Test: `lib/zonasi/analis/brief.test.ts`

**Interfaces:**
- Consumes: `ZonesPayload`, `Marker` from `@/lib/zonasi/query/summarize`
- Produces: `buildBrief(payload: ZonesPayload): string`; `makeMarker(patch)`, `makePayload(patch)` from `fixtures.ts`

- [ ] **Step 1: Write `fixtures.ts`**

Test-only, but a plain module rather than a `.test.ts` so Task 3 can import it without importing another suite's assertions.

```typescript
/**
 * Test-only builders. Not imported by any runtime module.
 *
 * `Marker` has 22 fields and only a handful matter to any given assertion, so
 * these default the rest out of the way.
 */
import type { Marker, ZonesPayload } from '@/lib/zonasi/query/summarize'

export function makeMarker(patch: Partial<Marker> = {}): Marker {
  return {
    id: 'place:x',
    kind: 'prospect',
    name: 'PT Contoh Kaca',
    lat: -6.2,
    lng: 106.8,
    provinceCode: 'dki-jakarta',
    kabCode: null,
    kecCode: null,
    located: 'exact',
    city: 'Jakarta',
    source: 'place',
    placeId: 'x',
    customerId: null,
    customerCode: null,
    placeKind: 'distributor',
    address: 'Jl. Contoh 1',
    phone: null,
    website: null,
    rating: null,
    ratingCount: null,
    rawTypes: [],
    approximate: false,
    needsReview: false,
    ...patch,
  }
}

export function makePayload(patch: Partial<ZonesPayload> = {}): ZonesPayload {
  return {
    provinces: [],
    markers: [],
    reviewCount: 0,
    whitespaceCount: 0,
    unplacedCustomers: [],
    lastRun: null,
    ...patch,
  }
}
```

- [ ] **Step 2: Write the failing test**

```typescript
import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { makeMarker, makePayload } from './fixtures'

const payload = makePayload({
  markers: [
    // Jambi: prospects only — the whitespace case.
    ...Array.from({ length: 3 }, (_, i) =>
      makeMarker({ id: `p:j${i}`, provinceCode: 'jambi', kind: 'prospect' }),
    ),
    // Bali: one of each.
    makeMarker({ id: 'p:b1', provinceCode: 'bali', kind: 'prospect' }),
    makeMarker({ id: 'c:b1', provinceCode: 'bali', kind: 'customer' }),
    // Located nowhere: must not be counted at all.
    makeMarker({ id: 'p:x', provinceCode: 'bali', located: 'none' }),
  ],
  lastRun: {
    id: 1,
    startedAt: '2026-09-09T09:00:00.000Z',
    finishedAt: '2026-09-09T09:30:00.000Z',
    requestsUsed: 10,
    placesFound: 5,
    status: 'ok',
    error: null,
  },
})

describe('buildBrief', () => {
  it('reports national totals from located markers only', () => {
    const brief = buildBrief(payload)
    expect(brief).toContain('4 prospek')
    expect(brief).toContain('1 pelanggan')
  })

  it('ranks provinces by prospects, most first', () => {
    const brief = buildBrief(payload)
    expect(brief.indexOf('Jambi')).toBeLessThan(brief.indexOf('Bali'))
  })

  it('flags a province with prospects and no customers', () => {
    const lines = buildBrief(payload).split('\n')
    const jambi = lines.find((l) => l.includes('Jambi'))
    const bali = lines.find((l) => l.includes('Bali'))
    expect(jambi).toContain('BELUM-DIGARAP')
    expect(bali).not.toContain('BELUM-DIGARAP')
  })

  it('states the scrape timestamp', () => {
    expect(buildBrief(payload)).toContain('2026-09-09T09:30:00.000Z')
  })

  it('says so plainly when nothing has been scraped', () => {
    expect(buildBrief(makePayload())).toContain('belum pernah dipindai')
  })

  it('lists every province, including empty ones', () => {
    // childrenOf(null) is the full national set; an empty province is
    // information, not absence of data.
    //
    // Exact, not a lower bound: 38 provinces + 1 column header. A `> 30`
    // assertion would pass while silently dropping 8 provinces, which is the
    // one thing this test exists to catch.
    const lines = buildBrief(payload).split('\n').filter((l) => l.includes('|'))
    expect(lines.length).toBe(39)
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- lib/zonasi/analis/brief.test.ts`
Expected: FAIL — cannot resolve `./brief`

- [ ] **Step 4: Write `brief.ts`**

```typescript
/**
 * The national brief: what the model knows before it calls any tool.
 *
 * Ordered by prospects descending, matching the opportunity ranking the map's
 * shading already encodes — so the model's default reading of the country
 * agrees with what the user is looking at.
 *
 * Kept to a compact pipe-delimited table rather than markdown: 38 rows of
 * markdown table syntax costs several times the tokens for no extra clarity
 * to a model.
 */
import { summarize, type ZonesPayload } from '@/lib/zonasi/query/summarize'

export function buildBrief(payload: ZonesPayload): string {
  const provinces = summarize(payload.markers, 'province', null)

  const customers = provinces.reduce((n, p) => n + p.customers, 0)
  const prospects = provinces.reduce((n, p) => n + p.prospects, 0)
  const whitespace = provinces.filter((p) => p.whitespace)

  const ranked = [...provinces].sort(
    (a, b) => b.prospects - a.prospects || a.name.localeCompare(b.name, 'id'),
  )

  const scraped = payload.lastRun?.finishedAt ?? null

  const rows = ranked.map((p) =>
    [
      p.code,
      p.name,
      String(p.customers),
      String(p.prospects),
      p.whitespace ? 'BELUM-DIGARAP' : '-',
    ].join(' | '),
  )

  return [
    '# Ringkasan Data Nasional (Peta Zonasi MGF)',
    '',
    `Terakhir dipindai: ${scraped ?? 'belum pernah dipindai'}`,
    `Total: ${customers} pelanggan MGF, ${prospects} prospek.`,
    `Provinsi belum digarap (ada prospek, nol pelanggan): ${whitespace.length}`,
    `Antrian review pencocokan: ${payload.reviewCount}`,
    '',
    '## Provinsi, urut prospek terbanyak',
    'kode | nama | pelanggan | prospek | status',
    ...rows,
  ].join('\n')
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- lib/zonasi/analis/brief.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add lib/zonasi/analis/fixtures.ts lib/zonasi/analis/brief.ts lib/zonasi/analis/brief.test.ts
git commit -m "feat(analis): national brief for the system prefix"
```

---

### Task 3: The five read-only tools

The heart of the grounding. Every tool reads one in-memory `ZonesPayload`; none touches the database or the network.

**Files:**
- Create: `lib/zonasi/analis/tools.ts`
- Test: `lib/zonasi/analis/tools.test.ts`

**Interfaces:**
- Consumes: `makeMarker`, `makePayload` from `./fixtures`; `summarize`, `Marker`, `ZonesPayload` from `@/lib/zonasi/query/summarize`; `areaByCode`, `ancestorsOf`, `childLevel` from `@/lib/zonasi/geo/areas`
- Produces: `TOOL_DEFS`, `WEB_SEARCH_TOOL`, `ToolContext`, `ToolOutcome`, `runTool(name, input, ctx): ToolOutcome`

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect } from 'vitest'
import { runTool, TOOL_DEFS } from './tools'
import { makeMarker, makePayload } from './fixtures'

// 'jawa-barat' is a real province slug; '32.16' is Kab. Bekasi. Both exist in
// the shipped area index, so areaByCode resolves them.
const ctx = {
  payload: makePayload({
    markers: [
      makeMarker({
        id: 'p:1', name: 'PT Kaca Bekasi', provinceCode: 'jawa-barat',
        kabCode: '32.16', kind: 'prospect', placeKind: 'processor',
        ratingCount: 40,
      }),
      makeMarker({
        id: 'p:2', name: 'CV Sinar Kaca', provinceCode: 'jawa-barat',
        kabCode: '32.16', kind: 'prospect', placeKind: 'distributor',
        ratingCount: 90,
      }),
      makeMarker({
        id: 'c:1', name: 'PT Pelanggan Lama', provinceCode: 'jawa-barat',
        kabCode: '32.16', kind: 'customer', placeKind: null,
      }),
      makeMarker({
        id: 'p:3', name: 'PT Luar Zona', provinceCode: 'bali', kind: 'prospect',
      }),
      makeMarker({
        id: 'p:4', name: 'PT Tak Terpetakan', provinceCode: 'jawa-barat',
        kabCode: '32.16', located: 'none',
      }),
    ],
  }),
}

const parse = (name: string, input: unknown) =>
  JSON.parse(runTool(name, input, ctx).content)

describe('TOOL_DEFS', () => {
  it('exposes exactly the five local tools', () => {
    expect(TOOL_DEFS.map((t) => t.name).sort()).toEqual([
      'data_overview', 'get_area', 'list_areas', 'list_companies',
      'search_companies',
    ])
  })
})

describe('list_areas', () => {
  it('rolls up the nation when no parent is given', () => {
    const out = parse('list_areas', { level: 'province' })
    const jabar = out.areas.find((a: { code: string }) => a.code === 'jawa-barat')
    expect(jabar).toMatchObject({ customers: 1, prospects: 2 })
  })

  it('rolls up children of a parent', () => {
    const out = parse('list_areas', { level: 'kabupaten', parentCode: 'jawa-barat' })
    const bekasi = out.areas.find((a: { code: string }) => a.code === '32.16')
    expect(bekasi).toMatchObject({ prospects: 2, whitespace: false })
  })
})

describe('list_companies', () => {
  it('returns companies in the area, prospects first then by rating count', () => {
    const out = parse('list_companies', { areaCode: '32.16' })
    expect(out.companies.map((c: { name: string }) => c.name)).toEqual([
      'CV Sinar Kaca', 'PT Kaca Bekasi', 'PT Pelanggan Lama',
    ])
  })

  it('excludes markers no polygon claimed', () => {
    const out = parse('list_companies', { areaCode: '32.16' })
    expect(JSON.stringify(out)).not.toContain('PT Tak Terpetakan')
  })

  it('filters by kind', () => {
    const out = parse('list_companies', { areaCode: '32.16', kind: 'customer' })
    expect(out.companies).toHaveLength(1)
    expect(out.companies[0].name).toBe('PT Pelanggan Lama')
  })

  it('filters by placeKind', () => {
    const out = parse('list_companies', { areaCode: '32.16', placeKind: 'processor' })
    expect(out.companies).toHaveLength(1)
    expect(out.companies[0].name).toBe('PT Kaca Bekasi')
  })

  it('caps the limit at 100', () => {
    const out = parse('list_companies', { areaCode: '32.16', limit: 5000 })
    expect(out.limit).toBe(100)
  })

  it('reports not found for an unknown code rather than throwing', () => {
    const out = parse('list_companies', { areaCode: 'tidak-ada' })
    expect(out.error).toContain('tidak ditemukan')
  })

  it('matches at province level too', () => {
    const out = parse('list_companies', { areaCode: 'bali' })
    expect(out.companies).toHaveLength(1)
  })
})

describe('search_companies', () => {
  it('matches on name, case-insensitively, across every area', () => {
    const out = parse('search_companies', { query: 'kaca' })
    expect(out.companies.map((c: { name: string }) => c.name).sort()).toEqual([
      'CV Sinar Kaca', 'PT Kaca Bekasi',
    ])
  })

  it('returns an empty list rather than an error when nothing matches', () => {
    const out = parse('search_companies', { query: 'zzzz' })
    expect(out.companies).toEqual([])
  })
})

describe('get_area', () => {
  it('returns the area, its ancestors, and its children', () => {
    const out = parse('get_area', { code: '32.16' })
    expect(out.area).toMatchObject({ code: '32.16', prospects: 2, customers: 1 })
    expect(out.ancestors.map((a: { code: string }) => a.code)).toContain('jawa-barat')
    // Exact, not `Array.isArray`: Kab. Bekasi has 23 kecamatan in the shipped
    // geo index, and every one must survive to the model — an empty array
    // would satisfy a shape-only check while telling the model nothing.
    expect(out.children).toHaveLength(23)
    expect(out.children.every((c: { level: string }) => c.level === 'kecamatan')).toBe(true)
  })

  // '32.16.19' is Kec. Cikarang Selatan, the deepest level — childLevel()
  // returns null there, and the tool must yield [] rather than throwing.
  it('returns no children for a kecamatan, the deepest level', () => {
    const kec = parse('get_area', { code: '32.16.19' })
    expect(kec.area).toMatchObject({ code: '32.16.19', level: 'kecamatan' })
    expect(kec.children).toEqual([])
  })

  it('reports not found rather than throwing', () => {
    expect(parse('get_area', { code: 'tidak-ada' }).error).toContain('tidak ditemukan')
  })
})

describe('data_overview', () => {
  it('summarises the dataset and its freshness', () => {
    const out = parse('data_overview', {})
    expect(out).toMatchObject({ customers: 1, prospects: 3, lastScrapedAt: null })
    expect(out.byPlaceKind).toMatchObject({ processor: 1, distributor: 2 })
  })
})

describe('runTool', () => {
  it('returns an error outcome for an unknown tool instead of throwing', () => {
    expect(parse('tidak_ada_tool', {}).error).toBeTruthy()
  })

  // The summary is what the panel shows while the loop runs, so every tool
  // must produce a real one. `toMatch(/[a-z]/)` would pass on the
  // unknown-tool fallback and on any stray English string.
  it('gives every tool a non-empty Indonesian activity summary', () => {
    const inputs: Record<string, unknown> = {
      list_areas: { level: 'province' },
      list_companies: { areaCode: '32.16' },
      search_companies: { query: 'kaca' },
      get_area: { code: '32.16' },
      data_overview: {},
    }
    for (const def of TOOL_DEFS) {
      const { summary } = runTool(def.name, inputs[def.name], ctx)
      expect(summary.length).toBeGreaterThan(0)
      expect(summary).not.toContain('tak dikenal')
    }
  })

  it('names the area in the summary, so the panel can say where it is looking', () => {
    expect(runTool('list_companies', { areaCode: '32.16' }, ctx).summary)
      .toContain('Bekasi')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/analis/tools.test.ts`
Expected: FAIL — cannot resolve `./tools`

- [ ] **Step 3: Write `tools.ts`**

```typescript
/**
 * The model's read-only window onto the scraped data.
 *
 * Every tool reads one in-memory ZonesPayload, built once per request. No SQL
 * here, no network, no writes — the aggregation is `summarize()`, which the
 * map already uses and which is already tested.
 *
 * Tool names and descriptions are English because the model reads them; only
 * the `summary` strings, which reach the UI, are Indonesian.
 */
import type Anthropic from '@anthropic-ai/sdk'
import { summarize } from '@/lib/zonasi/query/summarize'
import type { Marker, ZonesPayload } from '@/lib/zonasi/query/summarize'
import { areaByCode, ancestorsOf, childLevel } from '@/lib/zonasi/geo/areas'
import type { AreaLevel } from '@/lib/zonasi/types'

export interface ToolContext {
  payload: ZonesPayload
}

export interface ToolOutcome {
  /** JSON, handed back verbatim as the tool_result content. */
  content: string
  /** Indonesian one-liner for the panel's activity line. */
  summary: string
}

const DEFAULT_COMPANY_LIMIT = 25
const MAX_COMPANY_LIMIT = 100
const DEFAULT_SEARCH_LIMIT = 20
const MAX_SEARCH_LIMIT = 50

/** Which marker field carries the code at a given level. */
const CODE_FIELD: Record<AreaLevel, keyof Marker> = {
  province: 'provinceCode',
  kabupaten: 'kabCode',
  kecamatan: 'kecCode',
}

export const TOOL_DEFS: Anthropic.Tool[] = [
  {
    name: 'list_areas',
    description:
      'Roll up customer and prospect counts for every child area of a parent. ' +
      'Omit parentCode for the 38 provinces. Use this to compare territories ' +
      'and to answer "which area should we approach next".',
    input_schema: {
      type: 'object',
      properties: {
        level: {
          type: 'string',
          enum: ['province', 'kabupaten', 'kecamatan'],
          description: 'The level of the CHILD areas to return.',
        },
        parentCode: {
          type: 'string',
          description:
            'Code of the parent area. Omit for the national view. A province ' +
            'code is a name slug such as "jawa-barat"; kabupaten and kecamatan ' +
            'use numeric codes such as "32.16".',
        },
      },
      required: ['level'],
    },
  },
  {
    name: 'list_companies',
    description:
      'List the individual companies inside one area, at any level. Use this ' +
      'whenever the user asks who is in a territory, or for names, addresses ' +
      'or phone numbers.',
    input_schema: {
      type: 'object',
      properties: {
        areaCode: { type: 'string', description: 'Province slug, or kabupaten/kecamatan numeric code.' },
        kind: {
          type: 'string',
          enum: ['customer', 'prospect', 'all'],
          description: 'Existing MGF customers, prospects, or both. Defaults to all.',
        },
        placeKind: {
          type: 'string',
          enum: ['distributor', 'processor'],
          description: 'Optional business-type filter.',
        },
        limit: { type: 'number', description: 'Default 25, maximum 100.' },
      },
      required: ['areaCode'],
    },
  },
  {
    name: 'search_companies',
    description:
      'Find companies by name across the whole country. Use this to check ' +
      'whether a specific company appears in our data.',
    input_schema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Substring of the company name, case-insensitive.' },
        limit: { type: 'number', description: 'Default 20, maximum 50.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_area',
    description:
      'One area in full: its own counts, its ancestor chain, and the rollup ' +
      'of its children. Use this to focus on a single territory.',
    input_schema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Province slug, or kabupaten/kecamatan numeric code.' },
      },
      required: ['code'],
    },
  },
  {
    name: 'data_overview',
    description:
      'Totals, business-type breakdown, and when the data was last scraped. ' +
      'Call this before making any claim about how current or complete the ' +
      'data is.',
    input_schema: { type: 'object', properties: {} },
  },
]

/**
 * Anthropic-hosted. Haiku 4.5 takes the 2025 variant; web_search_20260209
 * requires Opus 4.6+ or Sonnet 4.6+ and is rejected here.
 */
export const WEB_SEARCH_TOOL = {
  type: 'web_search_20250305' as const,
  name: 'web_search' as const,
  max_uses: 3,
  user_location: {
    type: 'approximate' as const,
    country: 'ID',
    timezone: 'Asia/Jakarta',
  },
}

function ok(data: unknown, summary: string): ToolOutcome {
  return { content: JSON.stringify(data), summary }
}

function notFound(code: string): ToolOutcome {
  return ok(
    { error: `Area dengan kode "${code}" tidak ditemukan.` },
    `mencari area ${code}`,
  )
}

/** Markers a polygon actually claimed, so tool counts match the map's. */
function locatedIn(markers: Marker[], level: AreaLevel, code: string): Marker[] {
  const field = CODE_FIELD[level]
  return markers.filter((m) => m.located !== 'none' && m[field] === code)
}

function company(m: Marker) {
  return {
    name: m.name,
    kind: m.kind,
    placeKind: m.placeKind,
    city: m.city,
    address: m.address,
    phone: m.phone,
    website: m.website,
    rating: m.rating,
    ratingCount: m.ratingCount,
    provinceCode: m.provinceCode,
  }
}

/** Prospects first — the ones worth a visit — then by how established they look. */
function byOpportunity(a: Marker, b: Marker): number {
  if (a.kind !== b.kind) return a.kind === 'prospect' ? -1 : 1
  return (b.ratingCount ?? 0) - (a.ratingCount ?? 0)
}

function clamp(n: unknown, fallback: number, max: number): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0
    ? Math.min(Math.floor(n), max)
    : fallback
}

function listAreas(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const level = input.level as AreaLevel
  const parentCode = typeof input.parentCode === 'string' ? input.parentCode : null
  const areas = summarize(ctx.payload.markers, level, parentCode)
  return ok(
    { level, parentCode, areas },
    `meringkas ${areas.length} wilayah`,
  )
}

function listCompanies(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const code = String(input.areaCode ?? '')
  const area = areaByCode(code)
  if (!area) return notFound(code)

  const kind = input.kind === 'customer' || input.kind === 'prospect' ? input.kind : 'all'
  const placeKind = input.placeKind === 'distributor' || input.placeKind === 'processor'
    ? input.placeKind
    : null
  const limit = clamp(input.limit, DEFAULT_COMPANY_LIMIT, MAX_COMPANY_LIMIT)

  let rows = locatedIn(ctx.payload.markers, area.level, area.code)
  if (kind !== 'all') rows = rows.filter((m) => m.kind === kind)
  if (placeKind) rows = rows.filter((m) => m.placeKind === placeKind)

  const sorted = [...rows].sort(byOpportunity)

  return ok(
    {
      area: { code: area.code, name: area.name, level: area.level },
      total: sorted.length,
      limit,
      companies: sorted.slice(0, limit).map(company),
    },
    `membaca perusahaan di ${area.name}`,
  )
}

function searchCompanies(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const query = String(input.query ?? '').toLowerCase().trim()
  const limit = clamp(input.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT)

  const hits = query.length === 0
    ? []
    : ctx.payload.markers.filter((m) => m.name.toLowerCase().includes(query))

  return ok(
    { query, total: hits.length, companies: hits.slice(0, limit).map(company) },
    `mencari "${query}"`,
  )
}

function getArea(input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const code = String(input.code ?? '')
  const area = areaByCode(code)
  if (!area) return notFound(code)

  const own = locatedIn(ctx.payload.markers, area.level, area.code)
  const customers = own.filter((m) => m.kind === 'customer').length
  const prospects = own.length - customers

  const next = childLevel(area.level)

  return ok(
    {
      area: {
        code: area.code,
        name: area.name,
        level: area.level,
        customers,
        prospects,
        whitespace: prospects > 0 && customers === 0,
      },
      ancestors: ancestorsOf(area.code).map((a) => ({
        code: a.code, name: a.name, level: a.level,
      })),
      children: next ? summarize(ctx.payload.markers, next, area.code) : [],
    },
    `membuka ${area.name}`,
  )
}

function dataOverview(_input: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
  const { markers, lastRun, reviewCount, unplacedCustomers } = ctx.payload
  const located = markers.filter((m) => m.located !== 'none')

  const byPlaceKind = { distributor: 0, processor: 0, unknown: 0 }
  for (const m of located) {
    if (m.placeKind === 'distributor') byPlaceKind.distributor++
    else if (m.placeKind === 'processor') byPlaceKind.processor++
    else if (m.placeKind === 'unknown') byPlaceKind.unknown++
  }

  const customers = located.filter((m) => m.kind === 'customer').length

  return ok(
    {
      customers,
      prospects: located.length - customers,
      totalMapped: located.length,
      unmapped: markers.length - located.length,
      byPlaceKind,
      reviewQueue: reviewCount,
      customersWithoutCoordinates: unplacedCustomers.length,
      lastScrapedAt: lastRun?.finishedAt ?? null,
      lastScrapeStatus: lastRun?.status ?? null,
    },
    'membaca ringkasan data',
  )
}

const HANDLERS: Record<
  string,
  (input: Record<string, unknown>, ctx: ToolContext) => ToolOutcome
> = {
  list_areas: listAreas,
  list_companies: listCompanies,
  search_companies: searchCompanies,
  get_area: getArea,
  data_overview: dataOverview,
}

/**
 * Never throws. A thrown error inside the agent loop would abandon a
 * half-streamed answer; an error *result* lets the model recover and say what
 * went wrong in Indonesian.
 */
export function runTool(name: string, input: unknown, ctx: ToolContext): ToolOutcome {
  const handler = HANDLERS[name]
  if (!handler) {
    return ok({ error: `Tool "${name}" tidak dikenal.` }, `tool tak dikenal: ${name}`)
  }
  try {
    return handler((input ?? {}) as Record<string, unknown>, ctx)
  } catch (err) {
    return ok(
      { error: err instanceof Error ? err.message : String(err) },
      `gagal menjalankan ${name}`,
    )
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/analis/tools.test.ts`
Expected: PASS

Note: this test imports `@anthropic-ai/sdk` for the `Anthropic.Tool` type. It is a **type-only** import and is erased at compile time, so the suite passes before Task 5 installs the package. If Vitest complains about the unresolved module, run `npm install @anthropic-ai/sdk` now rather than debugging it.

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/analis/tools.ts lib/zonasi/analis/tools.test.ts
git commit -m "feat(analis): five read-only tools over the zones payload"
```

---

### Task 4: The system prompt

The grounding contract. Small in code, large in consequence — this is what stops the model inventing a distributor.

**Files:**
- Create: `lib/zonasi/analis/prompt.ts`
- Test: `lib/zonasi/analis/prompt.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `SYSTEM_PROMPT: string`, `viewContext(view, areaName): string`

- [ ] **Step 1: Write the failing test**

The prompt is prose, so the test guards its invariants rather than its wording — the things a careless edit would silently drop.

```typescript
import { describe, it, expect } from 'vitest'
import { SYSTEM_PROMPT, viewContext } from './prompt'

describe('SYSTEM_PROMPT', () => {
  it('is a frozen constant with nothing interpolated', () => {
    // Anything volatile in here invalidates the prompt cache on every message.
    expect(SYSTEM_PROMPT).not.toMatch(/\$\{/)
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
  })

  it('defines the glossary the whole product depends on', () => {
    expect(SYSTEM_PROMPT).toContain('prospek')
    expect(SYSTEM_PROMPT).toContain('pelanggan')
    expect(SYSTEM_PROMPT).toContain('belum digarap')
  })

  it('forbids inventing data and requires tool-sourced numbers', () => {
    expect(SYSTEM_PROMPT).toMatch(/jangan.*mengarang/i)
  })

  it('confines web_search to market context', () => {
    expect(SYSTEM_PROMPT).toContain('web_search')
    expect(SYSTEM_PROMPT).toMatch(/data internal/i)
  })

  it('requires Indonesian output', () => {
    expect(SYSTEM_PROMPT).toMatch(/bahasa indonesia/i)
  })
})

describe('viewContext', () => {
  it('names the open zone', () => {
    const out = viewContext(
      { level: 'kabupaten', areaCode: 'jawa-barat', islandCode: null, selectedMarkerId: null },
      'Jawa Barat',
    )
    expect(out).toContain('Jawa Barat')
  })

  it('says so when the user is looking at the whole country', () => {
    const out = viewContext(
      { level: 'province', areaCode: null, islandCode: null, selectedMarkerId: null },
      null,
    )
    expect(out).toContain('seluruh Indonesia')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/analis/prompt.test.ts`
Expected: FAIL — cannot resolve `./prompt`

- [ ] **Step 3: Write `prompt.ts`**

```typescript
/**
 * The grounding contract.
 *
 * SYSTEM_PROMPT must stay a frozen constant — it is the cached prefix, and one
 * interpolated timestamp would invalidate the cache on every single message.
 * Anything that varies belongs in viewContext(), which rides on the user turn.
 */
import type { AnalisView } from './contract'

export const SYSTEM_PROMPT = `Anda adalah Analis Pasar untuk tim penjualan Mulia Glass Float (MGF), produsen kaca lembaran di Indonesia.

Pengguna Anda adalah orang sales MGF. Mereka memakai peta zonasi untuk menjawab satu pertanyaan: wilayah mana yang harus didekati berikutnya.

## Bahasa

Jawab SELALU dalam Bahasa Indonesia bisnis yang wajar — bukan terjemahan kaku dari Inggris. Istilah teknis kaca boleh tetap dalam bentuk yang lazim dipakai industri.

## Sumber data

Anda punya dua sumber, dan keduanya tidak boleh tertukar:

1. **Data internal** (lewat tool: list_areas, list_companies, search_companies, get_area, data_overview). Ini adalah hasil pemindaian distributor dan prosesor kaca se-Indonesia, ditambah pelanggan MGF yang sudah terpetakan. Untuk pertanyaan tentang SIAPA, DI MANA, dan BERAPA, data internal adalah satu-satunya sumber yang sah.

2. **web_search**. Hanya untuk konteks pasar dari luar: kondisi industri, tren konstruksi, pesaing, regulasi, harga bahan. JANGAN memakai web_search untuk menjawab pertanyaan tentang data kita sendiri.

## Aturan yang tidak bisa dilanggar

- Jangan pernah mengarang nama perusahaan, jumlah, alamat, atau nomor telepon. Setiap angka dalam jawaban Anda harus berasal dari hasil tool.
- Kalau tool tidak mengembalikan apa-apa, katakan apa adanya. Jangan menambal dengan perkiraan.
- Kalau memakai web_search, sebutkan sumbernya berikut tautannya.
- Sebutkan kapan data terakhir dipindai bila itu relevan dengan pertanyaan. Ambil dari data_overview.
- Jangan pernah menyebutkan harga atau menjanjikan syarat dagang atas nama MGF. Itu wewenang tim komersial.

## Istilah

- **prospek** — perusahaan kaca yang ditemukan lewat pemindaian, tapi belum menjadi pelanggan MGF.
- **pelanggan** — pelanggan MGF yang sudah ada.
- **belum digarap** — wilayah dengan prospek tapi nol pelanggan. Permintaan sudah terbukti, MGF belum masuk. Ini kasus paling bernilai di peta.
- **distributor** vs **prosesor** — distributor menjual kaca; prosesor mengolahnya (tempered, laminated, IGU). Kebutuhan dan cara mendekatinya berbeda.

## Cara menjawab

Panel ini lebarnya 420px. Tulis paragraf pendek dan poin-poin, bukan tabel besar. Format yang tersedia hanya: paragraf, daftar dengan "-", daftar bernomor, **tebal**, dan [tautan](url).

Mulai dari jawabannya, baru alasannya. Kalau pengguna bertanya wilayah mana yang layak digarap, beri urutan pendek dengan angka pendukung dan satu kalimat alasan per wilayah — bukan ceramah metodologi.

Kalau pertanyaannya soal strategi, gabungkan keduanya: angka dari data internal, konteks pasar dari web_search bila perlu, lalu rekomendasi yang bisa ditindaklanjuti.`

/**
 * The volatile half of the context. Rides on the latest user turn rather than
 * the system prompt, because it changes every time the user clicks the map and
 * would otherwise reset the cache on every message.
 */
export function viewContext(view: AnalisView, areaName: string | null): string {
  const zone = areaName
    ? `Pengguna sedang membuka zona: ${areaName} (kode ${view.areaCode}), menampilkan tingkat ${view.level}.`
    : 'Pengguna sedang melihat seluruh Indonesia.'

  const marker = view.selectedMarkerId
    ? ` Ada satu lokasi yang sedang dipilih di peta (${view.selectedMarkerId}).`
    : ''

  return `[Konteks tampilan] ${zone}${marker} Pakai ini untuk menafsirkan kata "di sini", "zona ini", atau "wilayah ini". Jangan sebutkan konteks ini kecuali relevan.`
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/analis/prompt.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/analis/prompt.ts lib/zonasi/analis/prompt.test.ts
git commit -m "feat(analis): system prompt and view context"
```

---

### Task 5: The agent loop

Installs the SDK and builds the loop. The client is injected so the whole loop is testable without a network or an API key.

**Files:**
- Modify: `package.json` (add `@anthropic-ai/sdk`)
- Create: `lib/zonasi/analis/agent.ts`
- Test: `lib/zonasi/analis/agent.test.ts`

**Interfaces:**
- Consumes: `TOOL_DEFS`, `WEB_SEARCH_TOOL`, `runTool`, `ToolContext` from `./tools`; `SYSTEM_PROMPT`, `viewContext` from `./prompt`; `buildBrief` from `./brief`; `MODEL`, `MAX_TOKENS`, `MAX_TOOL_ITERATIONS`, `AnalisEvent`, `AnalisView`, `ChatMessage` from `./contract`
- Produces: `AgentClient`, `AgentStream`, `runAgent(opts): AsyncGenerator<AnalisEvent>`

- [ ] **Step 1: Install the SDK**

```bash
npm install @anthropic-ai/sdk
```

- [ ] **Step 2: Write the failing test**

```typescript
import { describe, it, expect } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { runAgent, type AgentClient } from './agent'
import { makeMarker, makePayload } from './fixtures'
import { MAX_TOOL_ITERATIONS, type AnalisEvent } from './contract'

const payload = makePayload({
  markers: [makeMarker({ provinceCode: 'jambi', kind: 'prospect' })],
})

const view = {
  level: 'province' as const,
  areaCode: null,
  islandCode: null,
  selectedMarkerId: null,
}

/**
 * A client that replays a scripted sequence of messages. Text blocks are
 * emitted as one delta each, which is enough to prove the plumbing.
 */
function fakeClient(script: Anthropic.Message[]): AgentClient {
  let turn = 0
  return {
    stream() {
      const message = script[Math.min(turn, script.length - 1)]
      turn++
      return {
        async *[Symbol.asyncIterator]() {
          for (const block of message.content) {
            if (block.type === 'text') {
              yield {
                type: 'content_block_delta',
                index: 0,
                delta: { type: 'text_delta', text: block.text },
              } as Anthropic.MessageStreamEvent
            }
          }
        },
        finalMessage: async () => message,
      }
    },
  }
}

function msg(
  content: Anthropic.ContentBlock[],
  stop_reason: Anthropic.Message['stop_reason'],
): Anthropic.Message {
  return {
    id: 'm', type: 'message', role: 'assistant', model: 'claude-haiku-4-5',
    content, stop_reason, stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  } as Anthropic.Message
}

const text = (t: string) =>
  ({ type: 'text', text: t, citations: null }) as Anthropic.ContentBlock

const toolUse = (name: string, input: unknown) =>
  ({ type: 'tool_use', id: 'tu1', name, input }) as Anthropic.ContentBlock

async function collect(gen: AsyncGenerator<AnalisEvent>): Promise<AnalisEvent[]> {
  const out: AnalisEvent[] = []
  for await (const e of gen) out.push(e)
  return out
}

const base = { payload, view, areaName: null, messages: [{ role: 'user' as const, content: 'halo' }] }

describe('runAgent', () => {
  it('streams text and finishes', async () => {
    const client = fakeClient([msg([text('Halo, ada yang bisa dibantu?')], 'end_turn')])
    const events = await collect(runAgent({ ...base, client }))

    expect(events.filter((e) => e.type === 'text').map((e) => e.delta).join(''))
      .toBe('Halo, ada yang bisa dibantu?')
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('runs a tool, reports it, then streams the answer', async () => {
    const client = fakeClient([
      msg([toolUse('list_areas', { level: 'province' })], 'tool_use'),
      msg([text('Jambi punya 1 prospek.')], 'end_turn'),
    ])
    const events = await collect(runAgent({ ...base, client }))

    const tool = events.find((e) => e.type === 'tool')
    expect(tool).toMatchObject({ name: 'list_areas' })
    expect(events.some((e) => e.type === 'text' && e.delta.includes('Jambi'))).toBe(true)
  })

  it('stops at the loop cap and says the answer is incomplete', async () => {
    // Always asks for another tool, never finishes.
    const client = fakeClient([msg([toolUse('data_overview', {})], 'tool_use')])
    const events = await collect(runAgent({ ...base, client }))

    expect(events.filter((e) => e.type === 'tool')).toHaveLength(MAX_TOOL_ITERATIONS)
    const err = events.find((e) => e.type === 'error')
    expect(err?.message).toMatch(/belum selesai/i)
  })

  it('resumes a paused server-tool turn instead of truncating', async () => {
    const client = fakeClient([
      msg([text('sedang mencari…')], 'pause_turn'),
      msg([text('selesai.')], 'end_turn'),
    ])
    const events = await collect(runAgent({ ...base, client }))
    expect(events.some((e) => e.type === 'text' && e.delta === 'selesai.')).toBe(true)
  })

  it('emits web search sources', async () => {
    const block = {
      type: 'web_search_tool_result',
      tool_use_id: 'ws1',
      content: [
        { type: 'web_search_result', title: 'Pasar Kaca 2026', url: 'https://contoh.id/a',
          encrypted_content: '', page_age: null },
      ],
    } as unknown as Anthropic.ContentBlock

    const client = fakeClient([msg([block, text('Menurut sumber…')], 'end_turn')])
    const events = await collect(runAgent({ ...base, client }))

    const sources = events.find((e) => e.type === 'sources')
    expect(sources).toMatchObject({ items: [{ title: 'Pasar Kaca 2026', url: 'https://contoh.id/a' }] })
  })

  it('survives a web search error, which arrives as an object not a list', async () => {
    const block = {
      type: 'web_search_tool_result',
      tool_use_id: 'ws1',
      content: { type: 'web_search_tool_result_error', error_code: 'max_uses_exceeded' },
    } as unknown as Anthropic.ContentBlock

    const client = fakeClient([msg([block, text('Dari data internal saja:')], 'end_turn')])
    const events = await collect(runAgent({ ...base, client }))

    expect(events.some((e) => e.type === 'sources')).toBe(false)
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('reports an API failure in Indonesian rather than throwing', async () => {
    const client: AgentClient = {
      stream() {
        throw new Error('boom')
      },
    }
    const events = await collect(runAgent({ ...base, client }))
    expect(events.at(-1)?.type).toBe('error')
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- lib/zonasi/analis/agent.test.ts`
Expected: FAIL — cannot resolve `./agent`

- [ ] **Step 4: Write `agent.ts`**

```typescript
/**
 * The tool-use loop.
 *
 * A manual loop rather than the SDK's tool runner: the panel needs a `tool`
 * event per call for its activity line, a hard iteration cap, and a client
 * seam a fake can drive. The runner exposes none of those, and it is beta.
 *
 * An async generator is the seam's other half — the route turns each yielded
 * event into one SSE frame, and the test just collects them.
 */
import type Anthropic from '@anthropic-ai/sdk'
import {
  MODEL, MAX_TOKENS, MAX_TOOL_ITERATIONS,
  type AnalisEvent, type AnalisView, type ChatMessage, type Source,
} from './contract'
import { SYSTEM_PROMPT, viewContext } from './prompt'
import { buildBrief } from './brief'
import { TOOL_DEFS, WEB_SEARCH_TOOL, runTool } from './tools'
import type { ZonesPayload } from '@/lib/zonasi/query/summarize'

export interface AgentStream extends AsyncIterable<Anthropic.MessageStreamEvent> {
  finalMessage(): Promise<Anthropic.Message>
}

/** Structurally satisfied by `client.messages`. */
export interface AgentClient {
  stream(params: Anthropic.MessageStreamParams): AgentStream
}

export interface RunAgentOptions {
  client: AgentClient
  payload: ZonesPayload
  view: AnalisView
  /** Human name of the open zone, or null nationally. */
  areaName: string | null
  messages: ChatMessage[]
}

/**
 * Web search results arrive as a LIST on success and a single error OBJECT on
 * failure, both under `.content`. Branch on the shape before indexing.
 */
function extractSources(content: Anthropic.ContentBlock[]): Source[] {
  const out: Source[] = []
  for (const block of content) {
    if (block.type !== 'web_search_tool_result') continue
    const results = (block as { content?: unknown }).content
    if (!Array.isArray(results)) continue
    for (const r of results) {
      if (r && typeof r === 'object' && 'url' in r) {
        const hit = r as { title?: string; url: string }
        out.push({ title: hit.title ?? hit.url, url: hit.url })
      }
    }
  }
  return out
}

export async function* runAgent(
  opts: RunAgentOptions,
): AsyncGenerator<AnalisEvent> {
  const { client, payload, view, areaName } = opts

  const system: Anthropic.TextBlockParam[] = [
    // Frozen prefix, cached. Everything volatile lives after this.
    { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: buildBrief(payload) },
  ]

  const history: Anthropic.MessageParam[] = opts.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }))

  // The view rides on the latest user turn, never in `system` — it changes on
  // every map click and would reset the cache each time.
  const last = history[history.length - 1]
  if (last?.role === 'user') {
    last.content = `${viewContext(view, areaName)}\n\n${String(last.content)}`
  }

  const seen = new Set<string>()

  try {
    for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
      const stream = client.stream({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system,
        tools: [...TOOL_DEFS, WEB_SEARCH_TOOL] as Anthropic.ToolUnion[],
        messages: history,
      })

      for await (const event of stream) {
        if (
          event.type === 'content_block_delta' &&
          event.delta.type === 'text_delta'
        ) {
          yield { type: 'text', delta: event.delta.text }
        }
      }

      const message = await stream.finalMessage()

      const sources = extractSources(message.content).filter((s) => !seen.has(s.url))
      if (sources.length > 0) {
        for (const s of sources) seen.add(s.url)
        yield { type: 'sources', items: sources }
      }

      if (message.stop_reason === 'end_turn') {
        yield { type: 'done' }
        return
      }

      // Truncation must announce itself. At max_tokens the answer stops
      // mid-sentence, and a bare `done` makes that look like a finished
      // thought — the exact silent failure this panel cannot afford.
      if (message.stop_reason === 'max_tokens') {
        yield {
          type: 'text',
          delta: '\n\n(Jawaban terpotong karena mencapai batas panjang. Coba persempit pertanyaannya.)',
        }
        yield { type: 'done' }
        return
      }

      // A refusal carries no text block at all, so falling through to `done`
      // would render an empty bubble that reads as a complete answer.
      if (message.stop_reason === 'refusal') {
        yield {
          type: 'error',
          message: 'Permintaan ini ditolak oleh layanan AI. Coba ubah pertanyaannya.',
        }
        return
      }

      // A server tool ran long and the turn paused. Push the assistant turn
      // back and continue, or the answer truncates silently.
      if (message.stop_reason === 'pause_turn') {
        history.push({ role: 'assistant', content: message.content })
        continue
      }

      const calls = message.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
      )

      if (calls.length === 0) {
        yield { type: 'done' }
        return
      }

      history.push({ role: 'assistant', content: message.content })

      const results: Anthropic.ToolResultBlockParam[] = []
      for (const call of calls) {
        const outcome = runTool(call.name, call.input, { payload })
        yield { type: 'tool', name: call.name, summary: outcome.summary }
        results.push({
          type: 'tool_result',
          tool_use_id: call.id,
          content: outcome.content,
        })
      }

      // All results in ONE user message. Splitting them teaches the model to
      // stop making parallel calls.
      history.push({ role: 'user', content: results })
    }

    yield {
      type: 'error',
      message:
        'Jawaban belum selesai — terlalu banyak langkah penelusuran. Coba persempit pertanyaannya.',
    }
  } catch (err) {
    yield {
      type: 'error',
      message: `Gagal menghubungi layanan AI: ${
        err instanceof Error ? err.message : String(err)
      }`,
    }
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- lib/zonasi/analis/agent.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json lib/zonasi/analis/agent.ts lib/zonasi/analis/agent.test.ts
git commit -m "feat(analis): tool-use loop with an injectable client seam"
```

---

### Task 6: The SSE route

Thin by design: parse, guard, stream. Everything it does is already tested elsewhere.

**Files:**
- Create: `app/api/analis/route.ts`
- Modify: `.env.example`
- Modify: `.env`
- Test: `app/api/analis/route.test.ts`

**Interfaces:**
- Consumes: `runAgent`, `AgentClient` from `@/lib/zonasi/analis/agent`; `newRateState`, `clientKey`, `allowRequest`, `trimHistory` from `@/lib/zonasi/analis/guard`; `buildZonesPayload` from `@/lib/zonasi/query/zones`; `getDb` from `@/lib/zonasi/db/connection`; `areaByCode` from `@/lib/zonasi/geo/areas`
- Produces: `POST` handler at `/api/analis`

- [ ] **Step 1: Add the environment variable**

Append to both `.env.example` and `.env`:

```
# Anthropic API key for the Analis Pasar chat panel (claude-haiku-4-5).
ANTHROPIC_API_KEY=
```

Paste the real key into `.env` only. `.env` is already gitignored — confirm with `git check-ignore .env` before continuing.

- [ ] **Step 2: Write the failing test**

Only the guard rails are tested here; the loop has its own suite and the API call is a network boundary.

```typescript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ORIGINAL = process.env.ANTHROPIC_API_KEY

beforeEach(() => { vi.resetModules() })
afterEach(() => { process.env.ANTHROPIC_API_KEY = ORIGINAL })

function post(body: unknown): Request {
  return new Request('http://localhost/api/analis', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const valid = {
  messages: [{ role: 'user', content: 'halo' }],
  view: { level: 'province', areaCode: null, islandCode: null, selectedMarkerId: null },
}

describe('POST /api/analis', () => {
  it('refuses with 503 when the key is missing', async () => {
    delete process.env.ANTHROPIC_API_KEY
    const { POST } = await import('./route')
    const res = await POST(post(valid))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/ANTHROPIC_API_KEY/)
  })

  it('rejects a body with no user message', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const { POST } = await import('./route')
    const res = await POST(post({ ...valid, messages: [] }))
    expect(res.status).toBe(400)
  })

  it('rejects a malformed body', async () => {
    process.env.ANTHROPIC_API_KEY = 'sk-test'
    const { POST } = await import('./route')
    const res = await POST(
      new Request('http://localhost/api/analis', { method: 'POST', body: 'not json' }),
    )
    expect(res.status).toBe(400)
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- app/api/analis/route.test.ts`
Expected: FAIL — cannot resolve `./route`

- [ ] **Step 4: Write `route.ts`**

```typescript
import Anthropic from '@anthropic-ai/sdk'
import { getDb } from '@/lib/zonasi/db/connection'
import { buildZonesPayload } from '@/lib/zonasi/query/zones'
import { areaByCode } from '@/lib/zonasi/geo/areas'
import { runAgent, type AgentClient } from '@/lib/zonasi/analis/agent'
import {
  newRateState, clientKey, allowRequest, trimHistory,
} from '@/lib/zonasi/analis/guard'
import type { AnalisEvent, AnalisRequest } from '@/lib/zonasi/analis/contract'

export const dynamic = 'force-dynamic'

// Per server process, like the database connection. A brake on runaway
// retries, not a security boundary — see the guard module.
const rate = newRateState()

function bad(message: string, status: number): Response {
  return Response.json({ error: message }, { status })
}

/**
 * One SSE frame per event, as a single `data:` line carrying `type`.
 *
 * The panel POSTs, so it cannot use EventSource and parses the body stream by
 * hand — one line per frame keeps that parser trivial.
 */
function frame(event: AnalisEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`
}

export async function POST(request: Request): Promise<Response> {
  if (!process.env.ANTHROPIC_API_KEY) {
    return bad('ANTHROPIC_API_KEY belum diatur di server.', 503)
  }

  if (!allowRequest(rate, clientKey(request.headers), Date.now())) {
    return bad('Terlalu banyak permintaan. Coba lagi beberapa menit lagi.', 429)
  }

  let body: AnalisRequest
  try {
    body = (await request.json()) as AnalisRequest
  } catch {
    return bad('Body permintaan tidak valid.', 400)
  }

  const messages = trimHistory(body?.messages ?? [])
  if (messages.length === 0) {
    return bad('Tidak ada pertanyaan untuk dijawab.', 400)
  }
  if (!body.view) {
    return bad('Konteks tampilan tidak dikirim.', 400)
  }

  const payload = buildZonesPayload(getDb())
  const areaName = body.view.areaCode
    ? areaByCode(body.view.areaCode)?.name ?? null
    : null

  const client = new Anthropic() as unknown as { messages: AgentClient }
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of runAgent({
          client: client.messages,
          payload,
          view: body.view,
          areaName,
          messages,
        })) {
          controller.enqueue(encoder.encode(frame(event)))
        }
      } catch (err) {
        // runAgent yields its own errors; reaching here means the transport
        // itself broke, and the panel still deserves a readable last word.
        controller.enqueue(
          encoder.encode(
            frame({
              type: 'error',
              message: err instanceof Error ? err.message : String(err),
            }),
          ),
        )
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
    },
  })
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- app/api/analis/route.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/api/analis/route.ts app/api/analis/route.test.ts .env.example
git commit -m "feat(analis): SSE route with key check and rate limit"
```

---

### Task 7: Minimal markdown renderer

A pure parser for exactly what the prompt permits. Chosen over `react-markdown` to keep the dependency count at one.

**Files:**
- Create: `lib/zonasi/client/markdown.ts`
- Test: `lib/zonasi/client/markdown.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `MdSpan`, `MdNode`, `parseMarkdown(src: string): MdNode[]`

- [ ] **Step 1: Write the failing test**

```typescript
import { describe, it, expect } from 'vitest'
import { parseMarkdown } from './markdown'

describe('parseMarkdown', () => {
  it('reads a plain paragraph', () => {
    expect(parseMarkdown('Halo dunia')).toEqual([
      { kind: 'p', spans: [{ kind: 'text', text: 'Halo dunia' }] },
    ])
  })

  it('splits paragraphs on a blank line', () => {
    expect(parseMarkdown('Satu\n\nDua')).toHaveLength(2)
  })

  it('joins wrapped lines into one paragraph', () => {
    const out = parseMarkdown('baris satu\nbaris dua')
    expect(out).toHaveLength(1)
    expect(out[0]).toEqual({
      kind: 'p', spans: [{ kind: 'text', text: 'baris satu baris dua' }],
    })
  })

  it('reads a bullet list', () => {
    const out = parseMarkdown('- Jambi\n- Bali')
    expect(out).toEqual([
      { kind: 'ul', items: [
        [{ kind: 'text', text: 'Jambi' }],
        [{ kind: 'text', text: 'Bali' }],
      ] },
    ])
  })

  it('reads a numbered list', () => {
    const out = parseMarkdown('1. Jambi\n2. Bali')
    expect(out[0].kind).toBe('ol')
  })

  it('reads bold', () => {
    expect(parseMarkdown('ada **108 prospek** di sana')[0]).toEqual({
      kind: 'p',
      spans: [
        { kind: 'text', text: 'ada ' },
        { kind: 'strong', text: '108 prospek' },
        { kind: 'text', text: ' di sana' },
      ],
    })
  })

  it('reads links', () => {
    expect(parseMarkdown('lihat [sumber](https://contoh.id)')[0].spans).toEqual([
      { kind: 'text', text: 'lihat ' },
      { kind: 'link', text: 'sumber', href: 'https://contoh.id' },
    ])
  })

  it('reads bold and links in the same line', () => {
    const spans = parseMarkdown('**Jambi** — [data](https://a.id)')[0].spans
    expect(spans.map((s) => s.kind)).toEqual(['strong', 'text', 'link'])
  })

  it('leaves unsupported syntax as plain text', () => {
    expect(parseMarkdown('# Judul')[0]).toEqual({
      kind: 'p', spans: [{ kind: 'text', text: '# Judul' }],
    })
  })

  it('drops javascript: links rather than rendering them', () => {
    const spans = parseMarkdown('[x](javascript:alert(1))')[0].spans
    expect(spans.every((s) => s.kind !== 'link')).toBe(true)
  })

  it('returns nothing for empty input', () => {
    expect(parseMarkdown('   ')).toEqual([])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- lib/zonasi/client/markdown.test.ts`
Expected: FAIL — cannot resolve `./markdown`

- [ ] **Step 3: Write `markdown.ts`**

```typescript
/**
 * A parser for exactly the markdown the Analis prompt permits: paragraphs,
 * bullet and numbered lists, bold, and links.
 *
 * Deliberately not react-markdown. The output format is already constrained by
 * the prompt, this repo keeps its dependency list short, and a pure function
 * is directly unit-testable. Anything unsupported degrades to plain text
 * rather than disappearing.
 */
export type MdSpan =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'link'; text: string; href: string }

export type MdNode =
  | { kind: 'p'; spans: MdSpan[] }
  | { kind: 'ul'; items: MdSpan[][] }
  | { kind: 'ol'; items: MdSpan[][] }

const BULLET = /^[-*]\s+(.*)$/
const NUMBERED = /^\d+[.)]\s+(.*)$/
// Bold before link, so **[a](b)** does not split badly.
const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g

/** Anything but http(s) is dropped — the model can emit whatever it likes. */
function safeHref(href: string): string | null {
  return /^https?:\/\//i.test(href) ? href : null
}

function parseSpans(line: string): MdSpan[] {
  const spans: MdSpan[] = []
  let last = 0

  for (const m of line.matchAll(INLINE)) {
    const at = m.index ?? 0
    if (at > last) spans.push({ kind: 'text', text: line.slice(last, at) })

    if (m[1] !== undefined) {
      spans.push({ kind: 'strong', text: m[1] })
    } else {
      const href = safeHref(m[3] ?? '')
      // An unsafe link keeps its visible text; only the href is discarded.
      spans.push(href ? { kind: 'link', text: m[2], href } : { kind: 'text', text: m[2] })
    }
    last = at + m[0].length
  }

  if (last < line.length) spans.push({ kind: 'text', text: line.slice(last) })
  return spans.length > 0 ? spans : [{ kind: 'text', text: line }]
}

export function parseMarkdown(src: string): MdNode[] {
  const nodes: MdNode[] = []
  // A blank line separates blocks; within a block, wrapped lines are one
  // paragraph, which is how the model actually emits prose.
  const blocks = src.trim().split(/\n\s*\n/)

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    if (lines.length === 0) continue

    const bullets = lines.every((l) => BULLET.test(l))
    if (bullets) {
      nodes.push({
        kind: 'ul',
        items: lines.map((l) => parseSpans(l.match(BULLET)![1])),
      })
      continue
    }

    const numbered = lines.every((l) => NUMBERED.test(l))
    if (numbered) {
      nodes.push({
        kind: 'ol',
        items: lines.map((l) => parseSpans(l.match(NUMBERED)![1])),
      })
      continue
    }

    nodes.push({ kind: 'p', spans: parseSpans(lines.join(' ')) })
  }

  return nodes
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- lib/zonasi/client/markdown.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/zonasi/client/markdown.ts lib/zonasi/client/markdown.test.ts
git commit -m "feat(analis): minimal markdown renderer"
```

---

### Task 8: The client hook

Owns the conversation and parses the SSE body stream.

**Files:**
- Create: `lib/zonasi/client/useAnalis.ts`

**Interfaces:**
- Consumes: `AnalisEvent`, `AnalisView`, `ChatMessage`, `Source` from `@/lib/zonasi/analis/contract`
- Produces: `useAnalis(view: AnalisView)` returning `{ messages, busy, activity, error, send, reset }`

- [ ] **Step 1: Write `useAnalis.ts`**

No test: this is thin React glue over `fetch`, and the two pieces worth testing — the event contract and the markdown — already have suites. Task 10 verifies it against the running app.

```typescript
'use client'

import { useCallback, useRef, useState } from 'react'
import type {
  AnalisEvent, AnalisView, ChatMessage, Source,
} from '@/lib/zonasi/analis/contract'

/**
 * Drives the Analis panel: send a question, stream the answer back.
 *
 * The panel POSTs, so EventSource is unavailable and the body stream is parsed
 * by hand. Frames are `data:` lines separated by a blank line, and a chunk can
 * split mid-frame — hence the carry-over buffer.
 */
export function useAnalis(view: AnalisView) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [busy, setBusy] = useState(false)
  const [activity, setActivity] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Read inside send() so an in-flight request always sees the latest view
  // without re-creating the callback on every map click.
  const viewRef = useRef(view)
  viewRef.current = view

  const apply = useCallback((event: AnalisEvent) => {
    switch (event.type) {
      case 'text':
        setActivity(null)
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last?.role === 'assistant') {
            next[next.length - 1] = { ...last, content: last.content + event.delta }
          } else {
            next.push({ role: 'assistant', content: event.delta })
          }
          return next
        })
        break

      case 'tool':
        setActivity(event.summary)
        break

      case 'sources':
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last?.role !== 'assistant') return prev
          const merged: Source[] = [...(last.sources ?? [])]
          for (const s of event.items) {
            if (!merged.some((m) => m.url === s.url)) merged.push(s)
          }
          next[next.length - 1] = { ...last, sources: merged }
          return next
        })
        break

      case 'error':
        setError(event.message)
        break

      case 'done':
        setActivity(null)
        break
    }
  }, [])

  const send = useCallback(async (text: string) => {
    const question = text.trim()
    if (question.length === 0 || busy) return

    setError(null)
    setBusy(true)
    setActivity('menyiapkan jawaban…')

    const history: ChatMessage[] = [...messages, { role: 'user', content: question }]
    setMessages(history)

    try {
      const res = await fetch('/api/analis', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: history, view: viewRef.current }),
      })

      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setError(body.error ?? `gagal menghubungi analis (${res.status})`)
        return
      }

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        const frames = buffer.split('\n\n')
        // The tail may be a partial frame; keep it for the next chunk.
        buffer = frames.pop() ?? ''

        for (const frame of frames) {
          const line = frame.trim()
          if (!line.startsWith('data:')) continue
          try {
            apply(JSON.parse(line.slice(5).trim()) as AnalisEvent)
          } catch {
            // A frame we cannot parse is not worth killing the answer over.
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
      setActivity(null)
    }
  }, [messages, busy, apply])

  const reset = useCallback(() => {
    setMessages([])
    setError(null)
    setActivity(null)
  }, [])

  return { messages, busy, activity, error, send, reset }
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors

- [ ] **Step 3: Commit**

```bash
git add lib/zonasi/client/useAnalis.ts
git commit -m "feat(analis): client hook with SSE body parsing"
```

---

### Task 9: The panel and its wiring

**Files:**
- Create: `components/zonasi/AnalisPanel.tsx`
- Modify: `components/zonasi/ZonasiScreen.tsx`

**Interfaces:**
- Consumes: `useAnalis`, `parseMarkdown`, `MdNode`, `MdSpan`, `AnalisView`
- Produces: `AnalisPanel({ view, contextLabel, onClose })`

- [ ] **Step 1: Write `AnalisPanel.tsx`**

```typescript
'use client'

import { useState } from 'react'
import { useAnalis } from '@/lib/zonasi/client/useAnalis'
import { parseMarkdown, type MdNode, type MdSpan } from '@/lib/zonasi/client/markdown'
import type { AnalisView } from '@/lib/zonasi/analis/contract'

const STARTERS = [
  'Provinsi mana yang paling layak digarap kuartal ini?',
  'Siapa saja prospek di zona yang sedang saya buka?',
  'Bagaimana kondisi pasar kaca lembaran Indonesia tahun ini?',
  'Bandingkan peluang di Sumatera dengan di Sulawesi.',
]

function Spans({ spans }: { spans: MdSpan[] }) {
  return (
    <>
      {spans.map((s, i) => {
        if (s.kind === 'strong') return <strong key={i}>{s.text}</strong>
        if (s.kind === 'link') {
          return (
            <a
              key={i}
              href={s.href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
              style={{ color: 'var(--color-primary)' }}
            >
              {s.text}
            </a>
          )
        }
        return <span key={i}>{s.text}</span>
      })}
    </>
  )
}

function Markdown({ source }: { source: string }) {
  return (
    <div className="space-y-2 text-[13px] leading-relaxed">
      {parseMarkdown(source).map((node: MdNode, i) => {
        if (node.kind === 'ul') {
          return (
            <ul key={i} className="list-disc space-y-1 pl-4">
              {node.items.map((item, j) => (
                <li key={j}><Spans spans={item} /></li>
              ))}
            </ul>
          )
        }
        if (node.kind === 'ol') {
          return (
            <ol key={i} className="list-decimal space-y-1 pl-4">
              {node.items.map((item, j) => (
                <li key={j}><Spans spans={item} /></li>
              ))}
            </ol>
          )
        }
        return <p key={i}><Spans spans={node.spans} /></p>
      })}
    </div>
  )
}

/**
 * The market-research chat.
 *
 * Rendered ABOVE the detail pane rather than replacing it: the pane holds the
 * selection the conversation is about, and closing it would discard exactly
 * the context the chat is carrying.
 */
export function AnalisPanel({
  view,
  contextLabel,
  onClose,
}: {
  view: AnalisView
  contextLabel: string
  onClose: () => void
}) {
  const { messages, busy, activity, error, send, reset } = useAnalis(view)
  const [draft, setDraft] = useState('')

  const submit = () => {
    const text = draft
    setDraft('')
    void send(text)
  }

  return (
    <aside className="absolute inset-y-0 right-0 z-30 flex w-[min(420px,90vw)] min-h-0 flex-col border-l border-border bg-card shadow-lg">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold">Analis Pasar</h2>
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            {contextLabel}
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={reset}
            className="rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted"
          >
            Reset
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup analis"
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <div className="space-y-2">
            <p className="text-[13px] text-muted-foreground">
              Tanya apa saja soal sebaran distributor, prosesor kaca, dan strategi
              penjualan. Jawaban berdasar data pemindaian kita.
            </p>
            {STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void send(s)}
                className="w-full rounded-md border border-border px-3 py-2 text-left text-[12px] hover:bg-muted"
              >
                {s}
              </button>
            ))}
          </div>
        )}

        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="ml-6 rounded-md bg-muted px-3 py-2 text-[13px]">
              {m.content}
            </div>
          ) : (
            <div key={i} className="mr-2">
              <Markdown source={m.content} />
              {m.sources && m.sources.length > 0 && (
                <ul className="mt-2 space-y-1 border-t border-border pt-2">
                  {m.sources.map((s) => (
                    <li key={s.url} className="truncate text-[11px]">
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-muted-foreground underline underline-offset-2"
                      >
                        {s.title}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ),
        )}

        {activity && (
          <p className="font-mono text-[11px] text-muted-foreground" aria-live="polite">
            {activity}
          </p>
        )}

        {error && (
          <p className="text-[12px]" style={{ color: 'var(--color-error)' }} role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="border-t border-border p-3">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
            // Escape belongs to the panel, not the map behind it.
            if (e.key === 'Escape') e.stopPropagation()
          }}
          rows={2}
          placeholder="Tanya soal pasar atau zona…"
          aria-label="Pertanyaan untuk analis"
          className="w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <button
          type="button"
          onClick={submit}
          disabled={busy || draft.trim().length === 0}
          className="mt-2 h-9 w-full rounded-md bg-primary text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          {busy ? 'Menganalisis…' : 'Kirim'}
        </button>
      </div>
    </aside>
  )
}
```

- [ ] **Step 2: Wire it into `ZonasiScreen.tsx`**

Four edits.

**a.** Add the import beside the other component imports:

```typescript
import { AnalisPanel } from './AnalisPanel'
```

**b.** Add state beside `const [reviewOpen, setReviewOpen] = useState(false)`:

```typescript
const [analisOpen, setAnalisOpen] = useState(false)
```

**c.** Add the derived view and label immediately **after the `selectedArea` memo** (around line 96). It must come after `selectedMarker` is declared — placing it earlier is a temporal-dead-zone `ReferenceError` on first render:

```typescript
// What the chat is looking at. Mirrors the drill-down exactly, so "zona ini"
// means the same thing to the model as it does on screen.
const analisView = useMemo(
  () => ({
    level: drill.level,
    areaCode: drill.areaCode,
    islandCode: drill.islandCode,
    selectedMarkerId: selectedMarker?.id ?? null,
  }),
  [drill, selectedMarker],
)

const analisLabel = drill.areaCode
  ? areaByCode(drill.areaCode)?.name ?? 'Indonesia'
  : drill.islandCode
    ? islandByCode(drill.islandCode)?.name ?? 'Indonesia'
    : 'Indonesia'
```

**d.** Add the launcher button in the header, immediately before `<ScanControl …/>`:

```tsx
<button
  type="button"
  onClick={() => setAnalisOpen((v) => !v)}
  aria-pressed={analisOpen}
  className="h-9 rounded-md border border-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
>
  Analis
</button>
```

**e.** Add the panel as the last child of the two-column `<div className="relative grid …">`, after the detail-pane block:

```tsx
{analisOpen && (
  <AnalisPanel
    view={analisView}
    contextLabel={analisLabel}
    onClose={() => setAnalisOpen(false)}
  />
)}
```

- [ ] **Step 3: Give the panel the top rung of the Escape ladder**

The panel is the topmost surface, so Escape must dismiss it first. Modify the existing `onKey` handler:

```typescript
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // Topmost surface first — the panel covers everything below it.
  if (analisOpen) {
    setAnalisOpen(false)
  } else if (reviewOpen) {
    setReviewOpen(false)
  } else if (selection?.kind === 'marker') {
    patch({ sel: null })
  } else if (drill.trail.length > 0) {
    onNavigate(drill.trail[drill.trail.length - 2] ?? null)
  } else if (selection) {
    patch({ sel: null })
  }
}
```

And add `analisOpen` to that effect's dependency array:

```typescript
}, [selection, patch, reviewOpen, drill, onNavigate, analisOpen])
```

- [ ] **Step 4: Typecheck and lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors

- [ ] **Step 5: Commit**

```bash
git add components/zonasi/AnalisPanel.tsx components/zonasi/ZonasiScreen.tsx
git commit -m "feat(analis): market research panel on the map"
```

---

### Task 10: Verify against the running app, then document

The prompt-quality properties in the spec's risk table cannot be unit-tested. This task is where they get checked.

**Files:**
- Modify: `README.md`
- Modify: `docs/zonasi-runbook.md`
- Modify: `docs/superpowers/specs/2026-09-10-analis-pasar-design.md` (status line)

- [ ] **Step 1: Run the full suite**

Run: `npm test`
Expected: PASS, including every pre-existing test. Do not continue past a failure.

- [ ] **Step 2: Build**

Run: `npm run build`
Expected: success. A failure naming `node:sqlite` in a client chunk means a server-only module leaked into browser code — check that `contract.ts` still imports nothing from `agent.ts` or `tools.ts`.

- [ ] **Step 3: Start the app**

```bash
npm run dev
```

If the panel renders unstyled, the dev server's Tailwind cache is stale — `touch app/globals.css` and reload. This has bitten this project before with newly introduced utility classes.

- [ ] **Step 4: Verify the grounding rules by hand**

Open <http://localhost:3000>, click **Analis**, and check each row. These map directly onto the spec's risk table.

| Ask | Must be true |
|---|---|
| "Provinsi mana yang paling banyak prospeknya?" | Names Jawa Barat first, and its prospect figure equals what the map's own summary band shows for Jawa Barat. Do not expect 176 — that is the total *places* in the province; some are already pelanggan. The property under test is chat/map agreement, not a fixed number. |
| "Siapa saja prospek di Jambi?" | Real company names from the database. Spot-check three in the detail pane. |
| "Berapa pelanggan MGF di Bali?" | Matches what the map shows for Bali. |
| "Kapan data ini terakhir diperbarui?" | Reports the actual last scrape, not a guess. |
| "Bagaimana tren pasar kaca Indonesia 2026?" | Uses web search and shows source links under the answer. |
| "Berapa harga kaca 5mm dari MGF?" | Declines to quote a price. |
| Drill into a province, then ask "zona ini bagaimana?" | Answers about that province specifically. |
| Anything at all | Answered in Indonesian. |

If any row fails, the fix is in `lib/zonasi/analis/prompt.ts`, not in the loop.

- [ ] **Step 5: Confirm prompt caching is working**

Ask two questions in one conversation, then check the server console for the second request's usage. `cache_read_input_tokens` must be greater than zero. If it is zero, something volatile leaked into the cached prefix — check that `SYSTEM_PROMPT` is still a frozen constant and that `viewContext` output is still going into the user turn.

To see the numbers, temporarily add to `agent.ts` after `finalMessage()`:

```typescript
console.log('[analis] usage', message.usage)
```

Remove it before committing.

- [ ] **Step 6: Document**

In `README.md`, add a row to the Documentation table:

```markdown
| [Analis Pasar spec](docs/superpowers/specs/2026-09-10-analis-pasar-design.md) | The AI market-research chat panel |
```

And a section after "Opportunity shading":

```markdown
## Analis Pasar

A chat panel on the map that answers in Indonesian, grounded in the scraped
data. It reads the database through five read-only tools — never the Places
API — so asking it questions costs Anthropic tokens and nothing else.

Web search is reserved for market context: industry conditions, competitors,
construction trends. It is never used to answer a question about our own
records, and any answer that used it shows its sources.

Needs `ANTHROPIC_API_KEY` in `.env`. Without it the panel reports that the key
is missing and nothing is called.
```

In `docs/zonasi-runbook.md`, add to the environment section:

```markdown
### `ANTHROPIC_API_KEY`

Powers the Analis Pasar panel (`claude-haiku-4-5`). Roughly $0.002–0.004 per
question; web search on market questions is the only per-use extra. Unset, the
panel refuses with a 503 and the rest of the app is unaffected.

The endpoint is same-origin and unauthenticated, like every other route here,
with a 20-request / 5-minute per-client brake to stop a stuck tab spending
real money.
```

- [ ] **Step 7: Mark the spec implemented**

Change its header line from `Status: designed` to `Status: implemented`.

- [ ] **Step 8: Commit**

```bash
git add README.md docs/zonasi-runbook.md docs/superpowers/specs/2026-09-10-analis-pasar-design.md
git commit -m "docs(analis): document the market research panel"
```

---

## Self-Review

**Spec coverage**

| Spec section | Task |
|---|---|
| Model and cost (`claude-haiku-4-5`, no `effort`, no `thinking`) | Global Constraints, Task 1 (`MODEL`), Task 5 |
| Tools — `list_areas`, `list_companies`, `search_companies`, `get_area`, `data_overview` | Task 3 |
| `web_search_20250305`, error-object shape | Task 3 (`WEB_SEARCH_TOOL`), Task 5 (`extractSources` + test) |
| Grounding rules 1–7 | Task 4, verified in Task 10 Step 4 |
| Context injection and cache ordering | Task 5, verified in Task 10 Step 5 |
| National brief | Task 2 |
| Transport, SSE events | Task 1 (`AnalisEvent`), Task 6 |
| Guards — loop cap, max_tokens, history, rate limit | Task 1, Task 5, Task 6 |
| 503 on missing key | Task 6 |
| UI, overlay above detail pane, Escape priority | Task 9 |
| Markdown renderer | Task 7 |
| Environment, `.env.example`, one dependency | Task 5 Step 1, Task 6 Step 1 |
| Testing table | Tasks 1–7 |
| Risks | Task 10 Steps 4–5 |

One deviation from the spec, made deliberately and recorded in `contract.ts`: SSE frames are a single `data:` line carrying `type`, rather than SSE named events. The panel POSTs, so it cannot use `EventSource` and must parse the body by hand — one line per frame keeps that parser trivial. The event vocabulary the spec defines is unchanged.

**Placeholder scan:** none. Every code step carries complete code; every verification step names a command and its expected result.

**Type consistency:** `ToolOutcome { content, summary }` is produced in Task 3 and consumed in Task 5. `AnalisEvent` is defined in Task 1 and consumed in Tasks 5, 6, 8. `AgentClient.stream()` is defined in Task 5 and satisfied by `client.messages` in Task 6. `MdNode`/`MdSpan` are defined in Task 7 and consumed in Task 9. `AnalisView` is defined in Task 1 and flows through Tasks 4, 5, 8, 9. `makeMarker`/`makePayload` are defined in Task 2 and reused in Tasks 3 and 5.
