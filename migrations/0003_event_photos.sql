-- Event details shown on the last slide of the reveal. One row; id is always 1.
CREATE TABLE event (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  venue TEXT,
  event_date TEXT,   -- YYYY-MM-DD
  event_time TEXT,   -- HH:MM, optional
  min_price INTEGER
);

-- One JPEG per participant, base64 text (D1 hands BLOBs back as number arrays). Kept out of
-- participants so listing them never loads image data.
CREATE TABLE photos (
  participant_id INTEGER PRIMARY KEY REFERENCES participants(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
