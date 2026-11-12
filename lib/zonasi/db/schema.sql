CREATE TABLE IF NOT EXISTS customers (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  title         TEXT,
  name          TEXT NOT NULL,
  name_norm     TEXT NOT NULL,
  addr1         TEXT, addr2 TEXT, addr3 TEXT,
  city          TEXT NOT NULL,
  province_code TEXT NOT NULL,
  postal        TEXT,
  phone         TEXT,
  lat           REAL,
  lng           REAL,
  geocode_status TEXT NOT NULL DEFAULT 'failed'
);
CREATE INDEX IF NOT EXISTS idx_customers_province ON customers(province_code);

CREATE TABLE IF NOT EXISTS places (
  id            INTEGER PRIMARY KEY,
  place_id      TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  name_norm     TEXT NOT NULL,
  address       TEXT,
  city          TEXT,
  province_code TEXT NOT NULL,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  phone         TEXT,
  website       TEXT,
  rating        REAL,
  rating_count  INTEGER,
  raw_types     TEXT NOT NULL DEFAULT '[]',
  kind          TEXT NOT NULL DEFAULT 'unknown',
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_places_province ON places(province_code);

-- Deliberately a separate table. The scraper only ever writes `places`, so a
-- human decision recorded here survives every future re-scrape.
-- `reason` is the operator's own sentence, and only a human decision has one:
-- the matcher and the visit import leave it NULL, as do the decisions taken
-- before the column existed (see migrateMatchReason). On a `rejected` row
-- `customer_id` is kept rather than blanked, so the reason can be read against
-- the customer it was decided about; markerStateOf answers 'rejected' before
-- it looks at the customer, so keeping it changes no status anywhere.
CREATE TABLE IF NOT EXISTS matches (
  place_id    TEXT PRIMARY KEY REFERENCES places(place_id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id),
  score       REAL NOT NULL,
  status      TEXT NOT NULL,
  decided_at  TEXT,
  reason      TEXT
);

CREATE TABLE IF NOT EXISTS scrape_runs (
  id            INTEGER PRIMARY KEY,
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  requests_used INTEGER NOT NULL DEFAULT 0,
  places_found  INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL,
  error         TEXT
);

CREATE TABLE IF NOT EXISTS province_state (
  province_code   TEXT PRIMARY KEY,
  last_scraped_at TEXT
);

-- Administrative vocabulary, synced from public/geo/index.json by syncAreas().
-- Province codes are name slugs; kabupaten/kecamatan use the official numeric
-- codes, which are unique. See lib/zonasi/provinces.ts for why the province
-- level cannot use KODE_PROV.
CREATE TABLE IF NOT EXISTS areas (
  code        TEXT PRIMARY KEY,
  level       TEXT NOT NULL,
  name        TEXT NOT NULL,
  parent_code TEXT,
  bbox_w REAL NOT NULL, bbox_s REAL NOT NULL,
  bbox_e REAL NOT NULL, bbox_n REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_areas_parent ON areas(parent_code);
CREATE INDEX IF NOT EXISTS idx_areas_level  ON areas(level);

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

-- Written only by lib/zonasi/score, never by the scraper, for the same reason
-- `matches` is its own table: a sweep rewrites `places` wholesale, and a
-- judgement must outlive that.
--
-- `input_hash` is a hash of exactly the fields sent to the model, and
-- `prompt_version` of the rubric that produced the numbers. Together they
-- define staleness, which is what keeps a re-run from paying for work already
-- done.
CREATE TABLE IF NOT EXISTS place_scores (
  place_id        TEXT PRIMARY KEY REFERENCES places(place_id) ON DELETE CASCADE,
  business_type   TEXT NOT NULL,
  type_confidence INTEGER NOT NULL,
  visit_score     INTEGER NOT NULL,
  reason          TEXT NOT NULL,
  model           TEXT NOT NULL,
  prompt_version  INTEGER NOT NULL,
  input_hash      TEXT NOT NULL,
  scored_at       TEXT NOT NULL
);

-- A human's answer to "is this place worth a visit at all", which is a
-- different question from `matches` ("is this the same business as a customer")
-- and from `place_scores` (the AI's guess at both).
--
-- Append-only: a change of mind inserts a new row, so the history is a
-- consequence of the write path rather than a feature bolted onto it. The
-- ruling in force for a place is its highest id.
--
-- `reason` is NOT NULL with no default, unlike `matches.reason`: every row
-- here is written by a dialog that refuses to save without one, so a blank
-- reason could only mean a bug.
CREATE TABLE IF NOT EXISTS visit_rulings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  place_id   TEXT NOT NULL REFERENCES places(place_id) ON DELETE CASCADE,
  verdict    TEXT NOT NULL CHECK (verdict IN ('layak', 'tidak_layak')),
  reason     TEXT NOT NULL,
  decided_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS visit_rulings_place ON visit_rulings(place_id, id DESC);

-- Duplicate customer pairs: the queue awaiting a human decision, and the
-- record of what a merge destroyed. `loser_row` holds the deleted row as JSON
-- — `{ "customer": {...}, "edit": {...} | null }`, the `customers` row plus the
-- loser's `customer_edits` row — which is the only way back from a hard merge.
-- See docs/superpowers/specs/2026-11-11-customer-dedupe-design.md.
--
-- `status` is constrained for the same reason `visit_rulings.verdict` is: the
-- queue filter, the merge guard and the reject guard all compare against these
-- three strings, so a fourth value would make a row invisible to every one of
-- them instead of loudly wrong.
CREATE TABLE IF NOT EXISTS customer_merges (
  id            INTEGER PRIMARY KEY,
  winner_code   TEXT NOT NULL,
  loser_code    TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('pending', 'merged', 'rejected')),
  name_score    REAL NOT NULL,
  address_score REAL,
  metres        REAL,
  reason        TEXT,
  decided_at    TEXT,
  loser_row     TEXT,
  UNIQUE(winner_code, loser_code)
);
