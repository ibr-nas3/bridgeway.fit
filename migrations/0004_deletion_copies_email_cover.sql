-- Deletion, saved copies, emailed links and the off switch. See docs/adr/0005 and 0006.

-- Links are sent here by Bridgeway, so the person who invited someone never sees them.
ALTER TABLE accounts ADD COLUMN email TEXT;
-- When they first signed in. The address cannot be changed by anyone else after that.
ALTER TABLE accounts ADD COLUMN joined_at TEXT;
-- The person who covers for the owner. Read through the account queries, which report the role as 'cover', never 'owner'.
ALTER TABLE accounts ADD COLUMN is_cover INTEGER NOT NULL DEFAULT 0 CHECK (is_cover IN (0, 1));
CREATE INDEX accounts_by_email ON accounts (email);
UPDATE accounts SET joined_at = (SELECT MIN(used_at) FROM invites WHERE account_id = accounts.id);

-- Set when the client deletes their account. The PT keeps their own plan and notes for 30 days after it.
ALTER TABLE rehab_plans ADD COLUMN client_left_at TEXT;
-- When those go. It moves on by however long Bridgeway was switched off, so the PT always gets their full 30 days.
ALTER TABLE rehab_plans ADD COLUMN kept_until TEXT;

-- What is kept once an account is gone: proof of what was agreed, with nothing about anyone's health.
CREATE TABLE past_consents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pt_name TEXT NOT NULL,
  version TEXT NOT NULL,
  wording TEXT NOT NULL,
  given_at TEXT NOT NULL,
  ended_at TEXT NOT NULL
);

-- Each time a PT asked for a file. It cannot prove that the file was kept.
CREATE TABLE saved_copies (
  id TEXT PRIMARY KEY,
  rehab_plan_id TEXT NOT NULL REFERENCES rehab_plans (id),
  kind TEXT NOT NULL CHECK (kind IN ('plan', 'check_ins')),
  saved_at TEXT NOT NULL
);
CREATE INDEX saved_copies_by_plan ON saved_copies (rehab_plan_id, kind, saved_at);

-- One row while Bridgeway is switched off, and the owner's notes for whoever covers.
CREATE TABLE service (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  closed_at TEXT,
  closed_by TEXT,
  cover_notes TEXT NOT NULL DEFAULT ''
);
INSERT INTO service (id) VALUES (1);

-- Counts of things worth a warning, such as links that do not work. Never a link, an address or anyone's words.
CREATE TABLE events (
  kind TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX events_by_kind ON events (kind, at);

-- Which version someone was using when they wrote it.
ALTER TABLE app_feedback ADD COLUMN version TEXT NOT NULL DEFAULT '';
