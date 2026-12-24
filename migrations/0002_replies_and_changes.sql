-- Check-ins keep the pain cap they were judged against, and stay open until a PT deals with them.
ALTER TABLE check_ins ADD COLUMN pain_cap INTEGER;
ALTER TABLE check_ins ADD COLUMN looked_at TEXT;
ALTER TABLE check_ins ADD COLUMN answered_by TEXT REFERENCES weekly_annotations (id);
-- 0 for routine check-ins. Existing rows stay 1, so nothing already logged can be missed.
ALTER TABLE check_ins ADD COLUMN needs_look INTEGER NOT NULL DEFAULT 1 CHECK (needs_look IN (0, 1));
UPDATE check_ins SET pain_cap = (SELECT pain_cap FROM rehab_plans WHERE id = check_ins.rehab_plan_id);
CREATE INDEX check_ins_open ON check_ins (rehab_plan_id) WHERE looked_at IS NULL AND needs_look = 1;

-- What changed is written by the app; the body is the PT's own words and may now be empty.
-- `kind` is no longer shown or chosen. New rows are 'general'.
ALTER TABLE weekly_annotations ADD COLUMN change TEXT NOT NULL DEFAULT '';
ALTER TABLE weekly_annotations ADD COLUMN exercise_name TEXT;
ALTER TABLE weekly_annotations ADD COLUMN removed_at TEXT;
UPDATE weekly_annotations SET exercise_name = (SELECT name FROM rehab_exercises WHERE id = weekly_annotations.exercise_id);

ALTER TABLE rehab_exercises ADD COLUMN how TEXT NOT NULL DEFAULT '';
ALTER TABLE rehab_exercises ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'removed'));
ALTER TABLE rehab_exercises ADD COLUMN changed_at TEXT;

ALTER TABLE rehab_plans ADD COLUMN above_cap TEXT NOT NULL DEFAULT '';
ALTER TABLE rehab_plans ADD COLUMN above_cap_at TEXT;
