CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY,
  time INTEGER NOT NULL,
  visitor TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('pageview','generate')),
  path TEXT NOT NULL,
  region TEXT NOT NULL,
  mode TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_time ON events(time);
CREATE INDEX IF NOT EXISTS events_visitor_time ON events(visitor,time);
CREATE TABLE IF NOT EXISTS login_limits (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL);
