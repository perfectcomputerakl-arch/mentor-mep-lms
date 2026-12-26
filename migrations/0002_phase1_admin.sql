-- Phase 1: admin panel support. Additive only; no existing table is dropped or rebuilt.

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Recording access window: 5 days counted from the upload date.
ALTER TABLE lessons ADD COLUMN uploaded_at TEXT;
ALTER TABLE lessons ADD COLUMN access_expires_at TEXT;

CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
