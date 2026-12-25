-- Accounts, invites, consent and app feedback. See docs/adr/0004.
-- Nothing here is used unless ACCOUNTS is "on", but the public preview needs the tables to exist.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('owner', 'pt', 'client')),
  -- For a PT, themselves. For a client, the PT they work with.
  pt_id TEXT REFERENCES pts (id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK ((role = 'owner') = (pt_id IS NULL))
);
CREATE INDEX accounts_by_pt ON accounts (pt_id, role);

-- Only a hash is kept, so reading this table does not let anyone sign in.
CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX invites_by_account ON invites (account_id);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX sessions_by_account ON sessions (account_id);

-- One row each time a client agrees, with the words they saw.
CREATE TABLE consents (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  version TEXT NOT NULL,
  wording TEXT NOT NULL,
  given_at TEXT NOT NULL,
  withdrawn_at TEXT
);
CREATE UNIQUE INDEX one_consent_at_a_time ON consents (account_id) WHERE withdrawn_at IS NULL;

CREATE TABLE app_feedback (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  kind TEXT NOT NULL CHECK (kind IN ('good', 'bad', 'idea')),
  body TEXT NOT NULL,
  path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- NULL until the PT invites the client. A client can have several rehab plans.
ALTER TABLE rehab_plans ADD COLUMN client_account_id TEXT REFERENCES accounts (id);
CREATE INDEX rehab_plans_by_client ON rehab_plans (client_account_id);

-- Rehab plans whose client has withdrawn consent, and when. Their check-ins are not shown to the PT.
CREATE VIEW withdrawn_plans AS
  SELECT r.id AS rehab_plan_id, MAX(k.withdrawn_at) AS withdrawn_at
  FROM rehab_plans r JOIN consents k ON k.account_id = r.client_account_id
  GROUP BY r.id HAVING COUNT(*) = COUNT(k.withdrawn_at);
