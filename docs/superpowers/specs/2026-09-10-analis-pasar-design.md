# Analis Pasar — Design

Date: 2026-09-10
Status: implemented

## Problem

The map answers *where*. It cannot answer *why*, *so what*, or *what now*.

A sales person looking at Jambi — 108 prospects, no MGF customers — can read
the shading and the summary band, but every follow-up question dies there:
which of those 108 are processors rather than distributors, how Jambi compares
with NTB, what is happening to construction demand in Sumatera this year, and
which of the two is the better trip next month.

Answering any of that today means clicking through 38 provinces, exporting to a
spreadsheet, and searching the web separately. The data for the first half is
already on disk; nothing joins it to the second half.

## Goal

A chat panel on the map — **Analis Pasar** — that behaves like a market
researcher on the sales team: fluent in Indonesian, grounded in the scraped
data for anything factual about companies and territories, and able to search
the web for market context when the question is about strategy rather than
about our own records.

The target user is an Indonesian sales person for Mulia Glass Float (MGF).
Every word the panel emits is Indonesian.

## Non-goals

- **No new data collection.** The panel reads `data/zonasi.db` as it stands. It
  never triggers a Places scrape and never spends Google API budget.
- **No chat persistence.** Conversation lives in React state and dies with the
  tab. No `conversations` table, no history sidebar.
- **No chat-driven map navigation.** The panel answers; it does not move the
  map. Clickable area chips are a later idea, not this one.
- **No authentication.** The app is internal, and this route carries the same
  exposure as every other route here.
- **No change** to zones, shading, bins, scraping, or the detail pane.

## Model and cost

`claude-haiku-4-5` — 200K context, $1 / $5 per MTok.

Two constraints follow from that choice and are load-bearing:

- **No `output_config.effort`.** Haiku 4.5 rejects it with a 400.
- **Web search is `web_search_20250305`**, the basic variant. The
  `web_search_20260209` variant requires Opus 4.6+ or Sonnet 4.6+ and is not
  available on Haiku.

`thinking` is omitted entirely. It would add latency to a chat panel for no
gain on this class of question.

Expected cost is roughly $0.002–0.004 per question: a ~1.5K-token system prefix
read from cache at 0.1x, plus only the rows a tool actually returned. Web
search is the sole per-use extra and fires only on market questions.

## Why tools rather than a stuffed prompt

The full dataset, stripped to bare fields, measures ~99,000 tokens:

| Approach | Sent per message | Haiku input cost |
|---|---|---|
| Whole dataset in the prompt | ~99,000 tokens | ~$0.10, half the context window |
| National brief + tools | ~1,500 tokens + rows requested | ~$0.002 |

Tools are the cheap path precisely *because* the data is already local. The
model asks for the 12 rows in Cikarang Selatan and gets them off disk, instead
of every message shipping 2,074 rows to Anthropic on the chance one matters.

Answer quality points the same way: a model handed a 38-row rollup ranks
provinces better than one wading through 2,000 company records.

## Architecture

```
Browser
  AnalisPanel ──▶ useAnalis ──POST /api/analis (SSE)──▶ route.ts
                                                          │
                                              guard.ts ───┤  rate limit, caps
                                                          │
                                              agent.ts ───┤  the loop
                                                       ┌──┴───────────────┐
                                                       ▼                  ▼
                                            Anthropic Messages API   tools.ts
                                            (+ server-side           dispatch over
                                             web_search)             ZonesPayload
                                                                          │
                                                          buildZonesPayload(getDb())
                                                                          │
                                                                   data/zonasi.db
```

One `buildZonesPayload(getDb())` per request. Every tool reads that in-memory
payload — no new SQL, no database access inside tool code, and the aggregation
is `summarize()`, which is already tested.

### Module layout

| Module | Purpose | Pure? |
|---|---|---|
| `lib/zonasi/analis/prompt.ts` | Frozen system prompt: persona, rules, glossary | yes |
| `lib/zonasi/analis/brief.ts` | National brief from a `ZonesPayload` | yes |
| `lib/zonasi/analis/tools.ts` | Tool definitions + dispatch | yes |
| `lib/zonasi/analis/agent.ts` | The loop; client injected as a seam | seam |
| `lib/zonasi/analis/guard.ts` | Rate limit, turn cap, history cap | yes |
| `lib/zonasi/client/useAnalis.ts` | Message state, SSE parsing | React |
| `lib/zonasi/client/markdown.ts` | Minimal renderer | yes |
| `app/api/analis/route.ts` | Thin: parse, guard, stream | no |
| `components/zonasi/AnalisPanel.tsx` | The panel | React |

This matches how `scrape/` and `query/` already split: thin route, logic in
`lib`, pure parts unit-tested.

## Tools

All read-only, all local. Names and descriptions are English — they are read by
the model, not the user; only output is Indonesian.

### `list_areas`

`{ level: 'province' | 'kabupaten' | 'kecamatan', parentCode?: string }`

Rollup rows for every child of `parentCode` at `level`: code, name, customers,
prospects, whitespace, bin. `parentCode` omitted means the 38 provinces.
Delegates to `summarize()`.

Answers *"provinsi mana yang paling layak digarap?"* and *"kabupaten mana di
Jawa Barat yang masih kosong?"*

### `list_companies`

`{ areaCode: string, kind?: 'customer' | 'prospect' | 'all', placeKind?: 'distributor' | 'processor', limit?: number }`

Companies inside one area at any level: name, city, address, phone, website,
rating, ratingCount, kind, placeKind. `kind` defaults to `'all'`; `limit`
defaults to 25 and is capped at 100. Results are ordered prospects first, then
by rating count descending — the ordering a sales person wants.

`areaCode` resolves through `areaByCode(code)`, and the resulting `level`
selects which marker field to match: `province` → `provinceCode`, `kabupaten` →
`kabCode`, `kecamatan` → `kecCode`. An unknown code returns the same explicit
not-found result as `get_area`. Markers with `located: 'none'` are excluded, so
the tool's counts agree with `summarize()` rather than quietly exceeding it.

Answers *"siapa saja prospek di Cikarang Selatan?"*

### `search_companies`

`{ query: string, limit?: number }`

Case-insensitive substring match on name across all markers, any area. `limit`
defaults to 20, capped at 50.

Answers *"PT Asahimas ada di data kita?"*

### `get_area`

`{ code: string }`

One area in full: its own summary, its ancestor chain, and the rollup of its
children. Returns an explicit not-found result for an unknown code rather than
throwing.

Answers *"ceritakan soal Kab. Bekasi"*

### `data_overview`

No arguments. Totals, counts by `placeKind`, coverage, whitespace count,
review-queue count, unplaced customers, and `lastRun` with its timestamp.

Answers *"data ini isinya apa?"* and lets the model state freshness honestly
instead of guessing.

### `web_search` (server-side)

`{ type: 'web_search_20250305', name: 'web_search', max_uses: 3, user_location: <Indonesia> }`

Anthropic-hosted. Results arrive as content blocks in the same response; there
is no client-side execution.

**Server-tool errors do not raise.** A failed search returns HTTP 200 with a
`web_search_tool_result` block whose `content` is an error *object* rather than
a *list*. `agent.ts` branches on that shape before indexing, and a failed
search degrades to an answer from internal data with a note, never a crash.

## Grounding rules

Encoded in `prompt.ts`. These are the contract that makes the panel safe to
trust:

1. **Internal data is authoritative** for who, where, and how many. Never
   invent a company name, a count, or a phone number. Every number in an answer
   comes from a tool result.
2. **`web_search` is for market context only** — conditions, competitors,
   harga, construction trends, regulation. Never to answer a question about our
   own records. When used, cite the links.
3. **State freshness** when it is material: the scrape date comes from
   `data_overview`.
4. **Fixed glossary.** *Prospek* = ditemukan lewat pemindaian, belum jadi
   pelanggan MGF. *Pelanggan* = pelanggan MGF yang sudah ada. *Belum digarap* =
   ada prospek, nol pelanggan — permintaan terbukti, kita belum masuk.
5. **Indonesian, always** — natural business Indonesian, not translated
   English. Short paragraphs and bullets; the panel is 420px wide.
6. **Never quote prices or promise commercial terms** on MGF's behalf.
7. **Admit gaps.** If a tool returns nothing, say so rather than filling in.

## Context injection and caching

Caching is a prefix match, so ordering is deliberate. Render order is
`tools` → `system` → `messages`:

1. **tools** — static, deterministic order
2. **system block 1** — persona + rules + glossary, frozen string,
   `cache_control: { type: 'ephemeral' }`
3. **system block 2** — the national brief, ~1.5K tokens; changes only when the
   underlying data changes. Also carries `cache_control`: Haiku 4.5 will not
   cache a prefix under 4096 tokens, and blocks 1–2 alone fall short — found
   when verifying against the live API, where nothing cached until this
   breakpoint was added
4. **messages** — history, with the current view context prepended to the
   **latest user turn**

The view context (`level`, `areaCode`, `islandCode`, selected marker) belongs in
the user turn, not in `system`. It changes every time the user clicks the map;
in `system` it would invalidate the cache on every single message.

### The national brief

Built by `brief.ts` from a `ZonesPayload`. One line per province — name,
customers, prospects, whitespace flag — plus national totals and the last
scrape timestamp. Provinces are ordered by prospects descending, matching the
opportunity ranking the map itself encodes, so the model's default reading
agrees with the shading.

## Transport

`POST /api/analis`

Request:

```ts
{
  messages: { role: 'user' | 'assistant', content: string }[]
  view: {
    level: AreaLevel
    areaCode: string | null
    islandCode: string | null
    selectedMarkerId: string | null
  }
}
```

Response: `text/event-stream`. Each frame is a single `data:` line whose JSON
carries the event name in a `type` field, rather than an SSE `event:` line. The
panel POSTs, so it cannot use `EventSource` and parses the body stream by hand —
one line per frame keeps that parser trivial.

| Event | Payload | Purpose |
|---|---|---|
| `text` | `{ delta: string }` | Streamed answer text |
| `tool` | `{ name, summary }` | Panel shows *"menelusuri data Jawa Barat…"* |
| `sources` | `{ items: { title, url }[] }` | Web search citations |
| `done` | `{ usage }` | Final token usage |
| `error` | `{ message }` | Indonesian, user-facing |

### Guards

| Guard | Value | Reason |
|---|---|---|
| Tool-loop iterations | 8 max | A stuck loop stops and says so |
| `max_tokens` per turn | 2048 | Panel-sized answers |
| History sent | last 20 messages | Bounded context growth |
| Per-IP rate | 20 requests / 5 min | In-memory `Map`, no dependency |

The client key comes from `x-forwarded-for` (first entry) and falls back to the
literal `'local'` when the header is absent, which is the normal case on
localhost. This is a runaway-loop brake, not a security boundary — the header is
trivially spoofed, and per the internal-only decision above that is acceptable.
`guard.ts` takes the key and a clock as arguments so the window is testable
without waiting on real time.

Exceeding the loop cap ends the turn with an Indonesian message explaining the
answer is incomplete — never a silent truncation.

If `ANTHROPIC_API_KEY` is unset the route returns 503 with an Indonesian
message, the same shape as the `GOOGLE_MAPS_API_KEY` check in
`app/api/scrape/start/route.ts`.

## UI

A launcher button in the header beside Refresh, and a right-edge overlay panel:
`w-[min(420px,90vw)]`, `z-30`, matching the detail pane's border and shadow
treatment.

**The panel renders over the detail pane rather than closing it.** The detail
pane stays mounted underneath, so the user's selection survives the
conversation — and that selection is exactly what the chat's view context
carries. Closing it would discard the thing being asked about.

Panel contents, top to bottom:

- Title, a context chip naming the zone the chat is scoped to, and a close
  button
- Message list; assistant turns render through `markdown.ts`
- A tool-activity line while the loop is running
- Sources list under any answer that used web search
- Textarea and send button; Enter sends, Shift+Enter inserts a newline

The empty state offers four Indonesian starter prompts, e.g. *"Provinsi mana
yang paling layak digarap kuartal ini?"*

Escape closes the panel. It takes priority over the existing Escape ladder in
`ZonasiScreen` — the panel is the topmost surface, so it is the first thing
Escape should dismiss.

### Markdown rendering

`lib/zonasi/client/markdown.ts`, a pure function, roughly 60 lines, handling
exactly what the prompt constrains output to: paragraphs, `-` bullets, numbered
lists, `**bold**`, and `[text](url)` links. Anything else renders as plain text.

Chosen over `react-markdown` deliberately. This repo is dependency-light and
test-heavy; a pure, unit-tested renderer fits it better than a dependency tree,
and the output format is already constrained by the prompt. Links open in a new
tab with `rel="noopener noreferrer"`.

## Environment

`.env` and `.env.example` gain:

```
# Anthropic API key for the Analis Pasar chat panel (claude-haiku-4-5).
ANTHROPIC_API_KEY=
```

New dependency: `@anthropic-ai/sdk`. It is the only one added.

## Testing

Vitest, matching the existing pattern — pure functions against fixtures, no
network:

| Test | Covers |
|---|---|
| `brief.test.ts` | Brief text from a fixture payload: ordering, totals, freshness |
| `tools.test.ts` | Each tool's dispatch against a fixture `ZonesPayload`, including limits, caps, unknown codes |
| `guard.test.ts` | Rate-limit window, turn cap, history truncation |
| `markdown.test.ts` | Each supported construct; unsupported input degrades to text |
| `agent.test.ts` | A fake client drives `tool_use → tool_result → text`; loop cap; web-search error-object shape |

`agent.ts` takes its client as an injected seam, so `agent.test.ts` needs no
network and no API key. The loop is the part most likely to break, so it gets a
real test rather than being left to manual checking.

The Anthropic call itself is not tested — that is a network boundary, and the
seam is where the value is.

## Risks

| Risk | Mitigation |
|---|---|
| Model invents a company or a count | Rule 1 in the prompt; every number must come from a tool. `agent.test.ts` covers the tool path, but this is a prompt-quality property — verify by hand against known data before calling it done. |
| Web search returns nothing useful for Indonesian glass-market queries | Degrades to internal data with a note; never blocks the answer. |
| Runaway loop burns credit | Loop cap 8, `max_tokens` 2048, per-IP rate limit. |
| Cache silently not hitting | Verify `usage.cache_read_input_tokens` is non-zero across repeated messages; zero across turns means a volatile value leaked into the prefix. |
