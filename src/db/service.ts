import type { Role } from "../domain/accounts.ts";

const HOUR = 3_600_000;

export interface Service { closedAt: string | null; closedBy: string | null; /** The owner's own notes for whoever covers. */ coverNotes: string }
export async function getService(db: D1Database): Promise<Service> {
  const r = await db.prepare("SELECT closed_at, closed_by, cover_notes FROM service").first<{ closed_at: string | null; closed_by: string | null; cover_notes: string }>();
  return { closedAt: r?.closed_at ?? null, closedBy: r?.closed_by ?? null, coverNotes: r?.cover_notes ?? "" };
}
/**
 * Closes Bridgeway to everyone and ends every sign-in and unused link, except the sign-in that pressed the button.
 * False if it was already off.
 */
export async function switchOff(db: D1Database, by: Role, keepSessionHash: string, now: Date): Promise<boolean> {
  const [closed] = await db.batch([
    db.prepare("UPDATE service SET closed_at = ?, closed_by = ? WHERE closed_at IS NULL").bind(now.toISOString(), by),
    db.prepare("DELETE FROM sessions WHERE token_hash <> ?").bind(keepSessionHash),
    db.prepare("DELETE FROM invites WHERE used_at IS NULL"),
  ]);
  return closed!.meta.changes > 0;
}
/** A PT whose client has left could not save anything while Bridgeway was off, so that time is given back. */
export async function switchOn(db: D1Database, now: Date): Promise<boolean> {
  const [, opened] = await db.batch([
    db.prepare(`UPDATE rehab_plans SET kept_until = strftime('%Y-%m-%dT%H:%M:%fZ', julianday(kept_until) + julianday(?) - (SELECT julianday(closed_at) FROM service))
      WHERE kept_until IS NOT NULL AND (SELECT closed_at FROM service) IS NOT NULL`).bind(now.toISOString()),
    db.prepare("UPDATE service SET closed_at = NULL, closed_by = NULL WHERE closed_at IS NOT NULL"),
  ]);
  return opened!.meta.changes > 0;
}
export async function setCoverNotes(db: D1Database, notes: string) {
  await db.prepare("UPDATE service SET cover_notes = ?").bind(notes).run();
}

/** How often each thing has to happen in an hour before both people are warned. */
export const WARN_AT = { "bad-link": 20, "link-request": 30, copies: 15 } as const;
export type Watched = keyof typeof WARN_AT;

/** Counts one, and says whether this is the moment to warn. It warns once a day at most, and stops counting once it has enough. */
export async function count(db: D1Database, watched: Watched, about: string, now: Date): Promise<boolean> {
  const kind = about ? `${watched}:${about}` : watched;
  const at = now.toISOString(), hourAgo = new Date(now.getTime() - HOUR).toISOString(), dayAgo = new Date(now.getTime() - 24 * HOUR).toISOString();
  const recent = "(SELECT COUNT(*) FROM events WHERE kind = ?1 AND at > ?3)";
  const [, warned] = await db.batch([
    db.prepare(`INSERT INTO events (kind, at) SELECT ?1, ?2 WHERE ${recent} < ?4`).bind(kind, at, hourAgo, WARN_AT[watched]),
    db.prepare(`INSERT INTO events (kind, at) SELECT 'warned:' || ?1, ?2 WHERE ${recent} >= ?4 AND NOT EXISTS (SELECT 1 FROM events WHERE kind = 'warned:' || ?1 AND at > ?5)`)
      .bind(kind, at, hourAgo, WARN_AT[watched], dayAgo),
  ]);
  return warned!.meta.changes > 0;
}

/** Whether this account may be emailed another link now: one every two minutes, and six a day. Counts it if so. */
export async function mayEmailLink(db: D1Database, accountId: string, now: Date): Promise<boolean> {
  const kind = `link:${accountId}`;
  const { meta } = await db.prepare(
    `INSERT INTO events (kind, at) SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM events WHERE kind = ?1 AND at > ?3)
       AND (SELECT COUNT(*) FROM events WHERE kind = ?1 AND at > ?4) < 6`,
  ).bind(kind, now.toISOString(), new Date(now.getTime() - 2 * 60_000).toISOString(), new Date(now.getTime() - 24 * HOUR).toISOString()).run();
  return meta.changes > 0;
}
