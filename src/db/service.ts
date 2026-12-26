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

/** How much email and app feedback one account can cause, so nobody can flood an inbox or use up the day's sending. */
export const LIMITS = { linkWaitMinutes: 2, linksADay: 6, ptLinksADay: 20, feedbackADay: 20, withdrawalEmailWaitMinutes: 60 } as const;
/** For event kinds that end in an account's id, such as `link:` and that id. It gives back the id. */
export const EVENT_ACCOUNT = "substr(kind, instr(kind, ':') + 1)";

/** Links people ask for themselves are counted apart, so a stranger asking cannot stop a PT or the owner sending one. */
const linkKind = (accountId: string, isRequested: boolean) => `${isRequested ? "asked" : "link"}:${accountId}`;
const ptKind = (ptAccountId: string) => `sends:${ptAccountId}`;
const before = (now: Date, ms: number) => new Date(now.getTime() - ms).toISOString();

/**
 * Whether this account may be emailed another link now: one every two minutes, and six a day. `sentBy` is the PT's
 * account when a PT is sending, who also has a daily limit across all their clients. Counts it for both, or neither.
 */
export async function mayEmailLink(db: D1Database, accountId: string, now: Date, isRequested = false, sentBy?: string): Promise<boolean> {
  const { meta } = await db.prepare(
    `INSERT INTO events (kind, at) SELECT column1, ?2 FROM (VALUES (?1), (?5)) WHERE column1 IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM events WHERE kind = ?1 AND at > ?3)
       AND (SELECT COUNT(*) FROM events WHERE kind = ?1 AND at > ?4) < ?6
       AND (SELECT COUNT(*) FROM events WHERE kind = ?5 AND at > ?4) < ?7`,
  ).bind(linkKind(accountId, isRequested), now.toISOString(), before(now, LIMITS.linkWaitMinutes * 60_000), before(now, 24 * HOUR), sentBy ? ptKind(sentBy) : null, LIMITS.linksADay, LIMITS.ptLinksADay).run();
  return meta.changes > 0;
}
/** After a refusal, to tell the PT whether it was their own daily limit. */
export async function hasSentAllLinks(db: D1Database, ptAccountId: string, now: Date): Promise<boolean> {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = ? AND at > ?").bind(ptKind(ptAccountId), before(now, 24 * HOUR)).first<{ n: number }>();
  return r!.n >= LIMITS.ptLinksADay;
}
/** For a link that was counted and then not made, so it can be asked for again at once. */
export async function uncountLink(db: D1Database, accountId: string, now: Date, isRequested = false, sentBy?: string) {
  // One row of each only: a PT can have two links counted in the same instant.
  const one = db.prepare("DELETE FROM events WHERE rowid = (SELECT rowid FROM events WHERE kind = ? AND at = ? LIMIT 1)");
  const kinds = [linkKind(accountId, isRequested), ...(sentBy ? [ptKind(sentBy)] : [])];
  await db.batch(kinds.map((kind) => one.bind(kind, now.toISOString())));
}

/** Whether a PT may be emailed that this client has withdrawn consent: once an hour. Counts it if so. */
export async function mayTellOfWithdrawal(db: D1Database, clientAccountId: string, now: Date): Promise<boolean> {
  const { meta } = await db.prepare("INSERT INTO events (kind, at) SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM events WHERE kind = ?1 AND at > ?3)")
    .bind(`told:${clientAccountId}`, now.toISOString(), before(now, LIMITS.withdrawalEmailWaitMinutes * 60_000)).run();
  return meta.changes > 0;
}
