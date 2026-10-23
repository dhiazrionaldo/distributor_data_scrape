# AI Prospect Scoring — Design

Date: 2026-10-22
Status: designed

## Problem

The map carries 2,315 scraped prospects. A field team cannot visit 2,315 pins,
and nothing on the map says which ones deserve the trip.

What exists today is `places.kind`, guessed by the keyword rules in
`lib/zonasi/scrape/relevance.ts` — `distributor`, `processor`, `retail`,
`unknown`. Those rules are good at what names say outright ("Sinar Tempered
Glass") and silent on what they don't ("CV Sinar Abadi"), which is why the
scraper keeps a `review` verdict at all. The detail card prints the guess as
"Perkiraan: distributor" with no confidence attached, so a rule that fired on
one word reads exactly like a certainty.

Two questions go unanswered per prospect:

1. Is this really a flat-glass distributor or processor — or not a glass
   business at all?
2. Is it worth a visit?

They are different questions. A small `toko kaca` is certainly in the trade and
a modest visit; a large fabricator with an uninformative name is the opposite.
Collapsing them into one number makes 40% unreadable — nobody can tell whether
it means "unsure what this is" or "sure, and small".

## Decisions taken with the user

| Decision | Chosen | Rejected |
|---|---|---|
| When scoring runs | Batch; the card only reads stored results | On-demand per card open |
| What the model sees | Scraped fields only | Web search; fetching each website |
| What the percentages mean | Two numbers: business-type confidence, and visit worthiness | One combined number |
| What triggers a run | Tail of a scrape run, plus the green Refresh button | A CLI-only run; a button on the map |
| Model | `claude-opus-5-5` | `claude-haiku-5-5` (≈$0.10 per full pass, but weaker on ambiguous Indonesian trade names) |

Two things the user did not pick, added here with reasons:

- **A bounded top-up, not a full pass, behind Refresh.** Refresh is free today —
  it re-reads the database. Scoring every unscored prospect on every click would
  turn a cheap, frequently-used button into one that hangs for minutes on first
  use. The endpoint scores at most `TOP_UP_LIMIT` prospects per click and
  reports how many remain. `TOP_UP_LIMIT` is **25 — exactly one request**,
  revised down from 100 while writing the implementation plan: 100 is four
  sequential Opus calls, 20–40 seconds of a spinner on a button people press
  casually. Topping up the handful of prospects a sweep added is all this path
  is for; the backfill script carries the bulk.
- **A one-off backfill script.** Without it the 2,315 prospects already in the
  database fill in 100 at a time, 23 clicks. The script reuses the same module;
  it is about twenty lines.

## Data model

A new table, not new columns on `places`:

```sql
CREATE TABLE IF NOT EXISTS place_scores (
  place_id        TEXT PRIMARY KEY REFERENCES places(place_id) ON DELETE CASCADE,
  business_type   TEXT NOT NULL,         -- distributor | processor | retail | not_glass
  type_confidence INTEGER NOT NULL,      -- 0-100
  visit_score     INTEGER NOT NULL,      -- 0-100
  reason          TEXT NOT NULL,         -- one sentence, Indonesian
  model           TEXT NOT NULL,
  prompt_version  INTEGER NOT NULL,
  input_hash      TEXT NOT NULL,
  scored_at       TEXT NOT NULL
);
```

Same reasoning as `matches` and `place_edits`, which the schema already states:
the scraper only ever writes `places`, so anything written elsewhere survives
every future sweep. Columns on `places` would be erased by the next re-scrape,
and there would be nowhere to record which prompt produced a number.

`input_hash` is a SHA-256 of exactly the fields sent to the model — name, sorted
`raw_types`, rating, rating count, city, address, whether a website exists,
whether a phone exists. Hashing what is sent, rather than the whole row, means a
change to a field the model never sees does not force a re-score.

`prompt_version` is a constant in the module, bumped by hand when the rubric
changes. Together the two fields define *stale*: no row, a different hash, or a
lower prompt version. Everything else is skipped, which is what makes the second
Refresh click free.

## Module layout

```
lib/zonasi/score/
  contract.ts   MODEL, PROMPT_VERSION, BATCH_SIZE, TOP_UP_LIMIT, types
  input.ts      toScoreInput(PlaceRow) -> ScoreInput; hashInput(ScoreInput)
  select.ts     selectStale(places, scores, limit) -> ScoreInput[]
  prompt.ts     RUBRIC, buildMessage(inputs)
  parse.ts      parseScores(text, inputs) -> PlaceScore[]
  run.ts        scorePlaces({ client, db, limit }) -> { scored, failed, remaining }
```

Plus `readPlaceScores` / `putPlaceScores` in `lib/zonasi/db/repository.ts`, and
the `place_scores` DDL in `schema.sql` (picked up by the existing `migrate()`).

`run.ts` takes a client seam, structurally satisfied by `client.messages`, the
same shape `AgentClient` uses in `lib/zonasi/analis/agent.ts`:

```ts
export interface ScoreClient {
  create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message>
}
```

Everything except `run.ts` is pure, so the selection, prompt and parsing are
tested without a network or a database.

## The model call

One call per 25 prospects — about 93 calls for the whole corpus.

- `model: 'claude-opus-5-5'`.
- **No `thinking` parameter.** On Opus 5.5 thinking is always on;
  `{type: 'disabled'}` and `budget_tokens` are both rejected with a 400.
- `output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } }`.
  Effort `low` is the right level for bulk classification; the model's default
  is `medium`, so it is set explicitly. The JSON schema is what keeps the reply
  parseable — forced `tool_choice` is a 400 on this model, and structured
  outputs are the documented replacement.
- `max_tokens: 8000` — 25 items of roughly 80 tokens, with headroom for
  thinking.
- Non-streaming. A single call returns in seconds; streaming buys nothing here.
- `system: [{ type: 'text', text: RUBRIC, cache_control: { type: 'ephemeral' } }]`
  so the rubric is cached across the ~93 calls. Verified by
  `usage.cache_read_input_tokens` being non-zero after the first call; if the
  rubric lands under the model's minimum cacheable prefix it simply will not
  cache, which costs money but breaks nothing.

Schema:

```ts
{
  type: 'object',
  additionalProperties: false,
  required: ['scores'],
  properties: {
    scores: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'business_type', 'type_confidence', 'visit_score', 'reason'],
        properties: {
          id: { type: 'string' },
          business_type: { type: 'string', enum: ['distributor', 'processor', 'retail', 'not_glass'] },
          type_confidence: { type: 'integer', minimum: 0, maximum: 100 },
          visit_score: { type: 'integer', minimum: 0, maximum: 100 },
          reason: { type: 'string' },
        },
      },
    },
  },
}
```

Estimated cost at $4/$20 per MTok: roughly $4–5 for a full pass over 2,315
prospects. Top-ups afterwards are a fraction of that, because only stale rows
are sent.

## What the two numbers mean

The rubric states both, in these terms, and the UI repeats them:

- **`business_type` + `type_confidence`** — identity only. What kind of business
  this is, judged from the name, the Google categories and the address.
  `not_glass` is a real answer and the rubric says so: a prospect the sweep kept
  on a `review` verdict may simply not be in the trade.
- **`visit_score`** — how worth a sales visit this prospect is, judged from the
  business type plus the size and reachability signals in the row: review count
  as a rough proxy for how established it is, whether it has a website and a
  phone. The rubric explicitly says the model does **not** know which areas
  already have customers — whitespace is the map's job, not the model's, and a
  model guessing at it would double-count what the shading already shows.
- **`reason`** — one sentence of Indonesian naming the evidence it used, so a
  salesperson can disagree with it.

## Triggers

1. **Tail of `runScrape`.** After the province loop, score the places this run
   upserted. Wrapped so a scoring failure cannot fail or roll back the sweep —
   the same stance the function already takes on partial results, which it keeps
   deliberately.
2. **`POST /api/score/top-up`.** Scores up to `TOP_UP_LIMIT` stale prospects and
   returns `{ scored, failed, remaining }`. Guards mirror `/api/analis`:
   `ANTHROPIC_API_KEY` missing is a 503, and the same rate-limit helper from
   `lib/zonasi/analis/guard.ts` applies. The Refresh button in `ZonasiScreen`
   calls it, then refetches zones — and **ignores every failure**, including the
   503, so an unconfigured key or a rate limit never breaks a button whose main
   job is free.
3. **`npm run score`.** `scripts/score-places.ts`, following
   `recheck-places.ts`: `--province=<code>` to narrow, `--force` to re-score
   rows that are not stale, progress to the terminal.

## UI — the prospect detail card

Prospect markers only; a customer has no scrape row to judge. A block under the
"Prospek" chip in `MarkerDetail`, above the address:

- A chip for the business type with its confidence: `Prosesor kaca · 82% yakin`.
  `not_glass` reads `Kemungkinan bukan usaha kaca` — the actionable one, so it
  is not softened.
- The visit score as a 0–100 meter with a worded band beside the number:
  `≥70 Prioritas tinggi`, `40–69 Prioritas sedang`, `<40 Prioritas rendah`.
  Word plus number, never colour alone.
- The model's one-line reason.
- A muted line: `Penilaian AI · <tanggal>`, plus the fact that it is not a
  verified judgement. The existing keyword guess stays where it is, labelled
  "Perkiraan sistem" — two sources, kept apart, as the codebase does everywhere
  else.
- Not yet scored: one muted line, `Belum dinilai AI.` No spinner, because
  nothing is running on the user's behalf at that moment.

## Error handling

| Case | Behaviour |
|---|---|
| No `ANTHROPIC_API_KEY` | Nothing scores. Cards say "Belum dinilai AI." The script exits with that message; the endpoint 503s and Refresh carries on. |
| One batch fails (5xx, rate limit after SDK retries) | Logged, counted in `failed`, skipped. The rows stay stale and are retried on the next pass. Progress already written is kept. |
| Reply has unknown or missing ids | Dropped by `parseScores`, counted as `failed`. A reply is never trusted to be about the places we asked for. |
| Numbers out of range | Clamped to 0–100 in `parseScores`, so a bad number cannot reach the UI. |

## Testing

Mirrors `lib/zonasi/analis/*.test.ts`: fakes, never the real API.

- `input.test.ts` — which fields are sent; hash stable across key order and
  `raw_types` order; hash changes when a sent field changes.
- `select.test.ts` — stale when missing, when the hash differs, when
  `prompt_version` is older; fresh rows skipped; limit respected.
- `prompt.test.ts` — 25 per batch, every id present, rubric in the cached block.
- `parse.test.ts` — good reply, clamping, unknown id, malformed JSON.
- `run.test.ts` — fake client: happy path, one batch failing mid-run, nothing
  stale to do.
- `repository.test.ts` — round-trip of `place_scores`, cascade on place delete.
- `app/api/score/top-up/route.test.ts` — missing key 503, rate limit 429, happy
  path with a fake client.

## Out of scope

Deliberately not built, to keep this one feature:

- Sorting, filtering or shading the map by score, and a score column in the
  Excel export. The user asked for the detail card.
- Web search or website fetching per prospect.
- Scheduled re-scoring.
- Editing a score by hand. `place_edits` already exists if that is wanted later.
