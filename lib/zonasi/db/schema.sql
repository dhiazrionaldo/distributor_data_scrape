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
CREATE TABLE IF NOT EXISTS matches (
  place_id    TEXT PRIMARY KEY REFERENCES places(place_id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id),
  score       REAL NOT NULL,
  status      TEXT NOT NULL,
  decided_at  TEXT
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
