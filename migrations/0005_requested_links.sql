-- 1 for a link someone asked for on the sign-in page. It replaces only other links asked for that way,
-- so asking cannot cancel a link from a PT or the owner.
ALTER TABLE invites ADD COLUMN requested INTEGER NOT NULL DEFAULT 0 CHECK (requested IN (0, 1));
