-- A send claims its rows first, so two simultaneous sends can never email the same person twice.
-- A claim older than a few minutes is treated as abandoned (the Worker died mid-send).
ALTER TABLE assignments ADD COLUMN sending_by TEXT;
ALTER TABLE assignments ADD COLUMN sending_at TEXT;
