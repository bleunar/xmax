CREATE TABLE participants (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE
);

CREATE TABLE themes (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL
);

-- Pairs who must not draw each other, in either direction. Stored with a < b.
CREATE TABLE exclusions (
  a INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  b INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  PRIMARY KEY (a, b),
  CHECK (a < b)
);

-- One row per giver. Staged until sent_at is set; any sent row locks the event until reset.
CREATE TABLE assignments (
  giver_id INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  theme_id INTEGER NOT NULL REFERENCES themes(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  sent_at TEXT,
  send_error TEXT,
  opened_at TEXT
);
