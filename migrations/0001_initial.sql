CREATE TABLE pts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0, 1))
);

-- Plans a PT sells to clients. Prices belong to the PT, never to Bridgeway.
CREATE TABLE client_plans (
  id TEXT PRIMARY KEY,
  pt_id TEXT NOT NULL REFERENCES pts (id),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  suits TEXT NOT NULL,
  cadence TEXT NOT NULL CHECK (cadence IN ('monthly', 'yearly', 'payg')),
  sessions_per_unit INTEGER NOT NULL CHECK (sessions_per_unit >= 1),
  session_minutes INTEGER NOT NULL CHECK (session_minutes >= 1),
  price_pence INTEGER NOT NULL CHECK (typeof(price_pence) = 'integer' AND price_pence > 0),
  joining_fee_pence INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(joining_fee_pence) = 'integer' AND joining_fee_pence >= 0),
  min_quantity INTEGER NOT NULL DEFAULT 1 CHECK (min_quantity >= 1),
  max_quantity INTEGER NOT NULL DEFAULT 1,
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  UNIQUE (pt_id, slug),
  CHECK (max_quantity >= min_quantity),
  CHECK (cadence = 'payg' OR (min_quantity = 1 AND max_quantity = 1)),
  CHECK (cadence <> 'payg' OR sessions_per_unit = 1)
);

CREATE TABLE rehab_plans (
  id TEXT PRIMARY KEY,
  pt_id TEXT NOT NULL REFERENCES pts (id),
  client_label TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  start_date TEXT NOT NULL,
  sessions_per_week INTEGER NOT NULL CHECK (sessions_per_week BETWEEN 1 AND 14),
  pain_cap INTEGER NOT NULL CHECK (pain_cap BETWEEN 0 AND 10),
  check_in_every_days INTEGER NOT NULL CHECK (check_in_every_days BETWEEN 1 AND 31),
  feedback_methods TEXT NOT NULL CHECK (json_valid(feedback_methods)),
  is_example INTEGER NOT NULL DEFAULT 0 CHECK (is_example IN (0, 1)),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX rehab_plans_by_pt ON rehab_plans (pt_id);

CREATE TABLE rehab_exercises (
  id TEXT PRIMARY KEY,
  rehab_plan_id TEXT NOT NULL REFERENCES rehab_plans (id),
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  sets INTEGER NOT NULL CHECK (sets BETWEEN 1 AND 20),
  reps TEXT NOT NULL,
  tempo TEXT NOT NULL DEFAULT ''
);
CREATE INDEX rehab_exercises_by_plan ON rehab_exercises (rehab_plan_id, position);

CREATE TABLE weekly_annotations (
  id TEXT PRIMARY KEY,
  rehab_plan_id TEXT NOT NULL REFERENCES rehab_plans (id),
  week_number INTEGER NOT NULL CHECK (week_number BETWEEN 1 AND 104),
  kind TEXT NOT NULL CHECK (kind IN ('pain_cap', 'tempo', 'swap', 'schedule', 'flare_up', 'general')),
  exercise_id TEXT REFERENCES rehab_exercises (id),
  body TEXT NOT NULL,
  logged_at TEXT NOT NULL,
  edited_at TEXT
);
CREATE INDEX weekly_annotations_by_plan ON weekly_annotations (rehab_plan_id, logged_at);

CREATE TABLE check_ins (
  id TEXT PRIMARY KEY,
  rehab_plan_id TEXT NOT NULL REFERENCES rehab_plans (id),
  method TEXT NOT NULL CHECK (method IN ('questionnaire', 'pulse', 'symptoms', 'flare_up')),
  answers TEXT NOT NULL CHECK (json_valid(answers)),
  note TEXT NOT NULL DEFAULT '',
  logged_at TEXT NOT NULL
);
CREATE INDEX check_ins_by_plan ON check_ins (rehab_plan_id, logged_at);

-- What a PT has from Bridgeway. Kept apart from client_plans on purpose.
CREATE TABLE pt_entitlements (
  pt_id TEXT PRIMARY KEY REFERENCES pts (id),
  tier_key TEXT NOT NULL,
  seats INTEGER NOT NULL CHECK (seats >= 1),
  overage_blocks INTEGER NOT NULL DEFAULT 0 CHECK (overage_blocks >= 0),
  billing_cadence TEXT NOT NULL CHECK (billing_cadence IN ('monthly', 'annual')),
  effective_from TEXT NOT NULL
);
