import { samplePt } from "../config.ts";
import { VERSION } from "../version.ts";
import { consentWording, CONSENT, hashToken, INVITE_DAYS, isToken, newToken, SESSION_DAYS, type Account, type FeedbackKind, type Role } from "../domain/accounts.ts";
import { slugify } from "../domain/validation.ts";
import { rehabPlanStatements } from "./seed.ts";
import { EVENT_ACCOUNT, LIMITS } from "./service.ts";

const DAY = 86_400_000;
const later = (now: Date, ms: number) => new Date(now.getTime() + ms).toISOString();

interface AccountRow { id: string; role: Role; pt_id: string | null; name: string; email: string | null; joined_at: string | null }
const toAccount = (r: AccountRow): Account => ({ id: r.id, role: r.role, ptId: r.pt_id, name: r.name, email: r.email, joinedAt: r.joined_at });
/** Always read a role through this. The person who covers is stored as an owner with a mark, and must never be taken for one. */
const ROLE = "CASE WHEN a.is_cover = 1 THEN 'cover' ELSE a.role END AS role";
const COLUMNS = `a.id, ${ROLE}, a.pt_id, a.name, a.email, a.joined_at`;

/**
 * Makes a link's secret part. Only its hash is stored. Older links that were never used stop working, except that a
 * link someone asked for replaces only other links asked for. A link that will be emailed is made only if `email` is
 * still the account's address, so it returns null, and changes nothing, if the address has just been changed.
 */
export function createInvite(db: D1Database, accountId: string, now: Date, minutes?: number): Promise<string>;
export function createInvite(db: D1Database, accountId: string, now: Date, minutes: number, to: { email: string; isRequested?: boolean }): Promise<string | null>;
export async function createInvite(db: D1Database, accountId: string, now: Date, minutes = INVITE_DAYS * 24 * 60, to?: { email: string; isRequested?: boolean }): Promise<string | null> {
  const token = newToken();
  const email = to?.email ?? null, requested = to?.isRequested ? 1 : 0;
  const [, made] = await db.batch([
    db.prepare(`DELETE FROM invites WHERE account_id = ?1 AND used_at IS NULL AND (?3 = 0 OR requested = 1)
      AND (?2 IS NULL OR EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND email = ?2))`).bind(accountId, email, requested),
    db.prepare(`INSERT INTO invites (token_hash, account_id, created_at, expires_at, requested)
      SELECT ?1, id, ?3, ?4, ?6 FROM accounts WHERE id = ?2 AND (?5 IS NULL OR email = ?5)`)
      .bind(await hashToken(token), accountId, now.toISOString(), later(now, minutes * 60_000), email, requested),
  ]);
  if (made!.meta.changes > 0) return token;
  if (!to) throw new Error("No such account");
  return null;
}
/** Who an invite is for, without using it. Null if it is unknown, used, replaced or out of date. */
export async function findInvite(db: D1Database, token: string, now: Date): Promise<Account | null> {
  if (!isToken(token)) return null;
  const r = await db.prepare(`SELECT ${COLUMNS} FROM invites i JOIN accounts a ON a.id = i.account_id WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ?`)
    .bind(await hashToken(token), now.toISOString()).first<AccountRow>();
  return r && toAccount(r);
}
/**
 * Uses an invite once, however many times the button is pressed, and returns the new session's secret. It all happens
 * in one step, so signing out everywhere cannot miss a sign-in that is under way.
 */
export async function useInvite(db: D1Database, token: string, now: Date): Promise<string | null> {
  if (!isToken(token)) return null;
  const at = now.toISOString(), hash = await hashToken(token), session = newToken();
  const usable = "token_hash = ?1 AND used_at IS NULL AND expires_at > ?2";
  const theirs = `(SELECT account_id FROM invites WHERE ${usable})`;
  const [signedIn] = await db.batch([
    // Someone who presses the button just as Bridgeway is switched off must not be signed in when it reopens.
    db.prepare(`INSERT INTO sessions (token_hash, account_id, created_at, last_used_at) SELECT ?3, id, ?2, ?2 FROM accounts
      WHERE id = ${theirs} AND (role = 'owner' OR (SELECT closed_at FROM service) IS NULL)`).bind(hash, at, await hashToken(session)),
    db.prepare(`UPDATE accounts SET joined_at = ?2 WHERE id = ${theirs} AND joined_at IS NULL`).bind(hash, at),
    // Any other link they were sent stops working too.
    db.prepare(`DELETE FROM invites WHERE used_at IS NULL AND token_hash <> ?1 AND account_id = ${theirs}`).bind(hash, at),
    db.prepare(`UPDATE invites SET used_at = ?2 WHERE ${usable}`).bind(hash, at),
  ]);
  return signedIn!.meta.changes > 0 ? session : null;
}

/** `isRenewed` means the browser's cookie should be given a fresh 30 days as well. */
export async function findSession(db: D1Database, token: string, now: Date): Promise<{ account: Account; isRenewed: boolean } | null> {
  if (!isToken(token)) return null;
  const hash = await hashToken(token);
  const r = await db.prepare(`SELECT ${COLUMNS}, s.last_used_at FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.last_used_at > ?`)
    .bind(hash, later(now, -SESSION_DAYS * DAY)).first<AccountRow & { last_used_at: string }>();
  if (!r) return null;
  const isRenewed = r.last_used_at < later(now, -DAY);
  if (isRenewed) await db.prepare("UPDATE sessions SET last_used_at = ? WHERE token_hash = ?").bind(now.toISOString(), hash).run();
  return { account: toAccount(r), isRenewed };
}
export async function endSession(db: D1Database, token: string) {
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hashToken(token)).run();
}
/** Signs an account out of every device and stops any link that has not been used. */
export async function endAllSessions(db: D1Database, accountId: string) {
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE account_id = ?").bind(accountId),
    db.prepare("DELETE FROM invites WHERE account_id = ? AND used_at IS NULL").bind(accountId),
  ]);
}

export interface Access { account: Account; /** When a link that has not been used stops working. */ inviteUntil: string | null; lastUsedAt: string | null; consentedAt: string | null }
const ACCESS = `SELECT ${COLUMNS},
    (SELECT MAX(expires_at) FROM invites WHERE account_id = a.id AND used_at IS NULL AND expires_at > ?1) AS invite_until,
    (SELECT MAX(last_used_at) FROM sessions WHERE account_id = a.id) AS last_used_at,
    (SELECT given_at FROM consents WHERE account_id = a.id AND withdrawn_at IS NULL) AS consented_at
  FROM accounts a`;
type AccessRow = AccountRow & { invite_until: string | null; last_used_at: string | null; consented_at: string | null };
const toAccess = (r: AccessRow): Access => ({ account: toAccount(r), inviteUntil: r.invite_until, lastUsedAt: r.last_used_at, consentedAt: r.consented_at });

export async function listPtAccess(db: D1Database, now: Date): Promise<Access[]> {
  const { results } = await db.prepare(`${ACCESS} WHERE a.role = 'pt' ORDER BY a.name, a.id`).bind(now.toISOString()).all<AccessRow>();
  return results.map(toAccess);
}
/** Everyone with this address. One person can be a client of a PT and a PT themselves. */
export async function findByEmail(db: D1Database, email: string): Promise<Account[]> {
  const { results } = await db.prepare(`SELECT ${COLUMNS} FROM accounts a WHERE a.email = ? ORDER BY a.created_at LIMIT 5`).bind(email).all<AccountRow>();
  return results.map(toAccount);
}
/**
 * Only before they first sign in. After that, changing the address would let someone else have their links. A link
 * already sent to the old address stops in the same step, because the wrong person may have it.
 */
export async function setEmail(db: D1Database, accountId: string, email: string): Promise<boolean> {
  const notJoined = "joined_at IS NULL AND NOT EXISTS (SELECT 1 FROM invites WHERE account_id = accounts.id AND used_at IS NOT NULL)";
  const [changed] = await db.batch([
    db.prepare(`UPDATE accounts SET email = ? WHERE id = ? AND ${notJoined}`).bind(email, accountId),
    db.prepare(`DELETE FROM invites WHERE used_at IS NULL AND account_id IN (SELECT id FROM accounts WHERE id = ? AND ${notJoined})`).bind(accountId),
  ]);
  return changed!.meta.changes > 0;
}

export const COVER_ID = "cover";
export async function getCover(db: D1Database, now: Date): Promise<Access | null> {
  const r = await db.prepare(`${ACCESS} WHERE a.id = ?2 AND a.is_cover = 1`).bind(now.toISOString(), COVER_ID).first<AccessRow>();
  return r && toAccess(r);
}
export async function addCover(db: D1Database, name: string, email: string | null, now: Date) {
  await db.prepare("INSERT INTO accounts (id, role, is_cover, name, email, created_at) VALUES (?, 'owner', 1, ?, ?, ?) ON CONFLICT (id) DO NOTHING").bind(COVER_ID, name, email, now.toISOString()).run();
}
export async function removeCover(db: D1Database) {
  // The next person to cover gets the same id, so their counts go too.
  await db.batch([`events WHERE ${EVENT_ACCOUNT}`, "app_feedback WHERE account_id", "sessions WHERE account_id", "invites WHERE account_id", "accounts WHERE is_cover = 1 AND id"].map((from) => db.prepare(`DELETE FROM ${from} = ?`).bind(COVER_ID)));
}

/** Only this PT's own clients. */
export async function listClientAccess(db: D1Database, ptId: string, now: Date): Promise<Access[]> {
  const { results } = await db.prepare(`${ACCESS} WHERE a.role = 'client' AND a.pt_id = ?2 ORDER BY a.name, a.id`).bind(now.toISOString(), ptId).all<AccessRow>();
  return results.map(toAccess);
}

/** A new PT starts with one invented client who has a few weeks behind them and something waiting. */
export async function createPt(db: D1Database, name: string, now: Date, email: string | null = null): Promise<string> {
  const { results } = await db.prepare("SELECT slug FROM pts").all<{ slug: string }>();
  const taken = new Set(results.map((r) => r.slug));
  const base = slugify(name) || "pt";
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  const ptId = crypto.randomUUID(), accountId = crypto.randomUUID(), at = now.toISOString();
  const e = samplePt.entitlement;
  const example = samplePt.rehabPlans.find((r) => r.id === "example-c")!;
  await db.batch([
    db.prepare("INSERT INTO pts (id, slug, display_name) VALUES (?, ?, ?)").bind(ptId, slug, name),
    db.prepare("INSERT INTO pt_entitlements (pt_id, tier_key, seats, overage_blocks, billing_cadence, effective_from) VALUES (?, ?, ?, ?, ?, ?)").bind(ptId, e.tierKey, e.seats, e.overageBlocks, e.billingCadence, at),
    db.prepare("INSERT INTO accounts (id, role, pt_id, name, created_at, email) VALUES (?, 'pt', ?, ?, ?, ?)").bind(accountId, ptId, name, at, email),
    ...rehabPlanStatements({ ...example, id: crypto.randomUUID(), clientLabel: "Example client" }, ptId, now).map((sql) => db.prepare(sql)),
  ]);
  return accountId;
}

/**
 * Gives a rehab plan a client account, once. A plan never moves to another client, who would see the first one's
 * history. Returns null unless this call made the account.
 */
export async function addClientAccount(db: D1Database, ptId: string, planId: string, name: string, now: Date): Promise<string | null> {
  const id = crypto.randomUUID();
  const free = "SELECT 1 FROM rehab_plans WHERE id = ?2 AND pt_id = ?3 AND client_account_id IS NULL AND archived_at IS NULL";
  const [made] = await db.batch([
    db.prepare(`INSERT INTO accounts (id, role, pt_id, name, created_at) SELECT ?1, 'client', ?3, ?4, ?5 WHERE EXISTS (${free})`).bind(id, planId, ptId, name, now.toISOString()),
    db.prepare("UPDATE rehab_plans SET client_account_id = ?1 WHERE id = ?2 AND pt_id = ?3 AND client_account_id IS NULL AND archived_at IS NULL").bind(id, planId, ptId),
  ]);
  return made!.meta.changes > 0 ? id : null;
}
/** For a client who already has an account with the same PT. */
export async function linkClient(db: D1Database, ptId: string, planId: string, accountId: string): Promise<boolean> {
  const { meta } = await db.prepare(
    `UPDATE rehab_plans SET client_account_id = ?1 WHERE id = ?2 AND pt_id = ?3 AND client_account_id IS NULL AND archived_at IS NULL
       AND EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND role = 'client' AND pt_id = ?3)`,
  ).bind(accountId, planId, ptId).run();
  return meta.changes > 0;
}

export interface ConsentState {
  givenAt: string | null; /** Set only when nothing is agreed now. */ withdrawnAt: string | null;
  /** They agreed to older wording, so they are asked again before they can send anything else. */ isOutdated: boolean;
}
export async function getConsent(db: D1Database, accountId: string): Promise<ConsentState> {
  const r = await db.prepare("SELECT given_at, withdrawn_at, version FROM consents WHERE account_id = ? ORDER BY withdrawn_at IS NULL DESC, withdrawn_at DESC LIMIT 1").bind(accountId).first<{ given_at: string; withdrawn_at: string | null; version: string }>();
  return r?.withdrawn_at === null ? { givenAt: r.given_at, withdrawnAt: null, isOutdated: r.version !== CONSENT.version } : { givenAt: null, withdrawnAt: r?.withdrawn_at ?? null, isOutdated: false };
}
/** Agreeing to new wording ends the agreement to the old one in the same step, so nothing is hidden in between. */
export async function giveConsent(db: D1Database, accountId: string, now: Date) {
  await db.batch([
    db.prepare("UPDATE consents SET withdrawn_at = ? WHERE account_id = ? AND withdrawn_at IS NULL AND version <> ?").bind(now.toISOString(), accountId, CONSENT.version),
    db.prepare("INSERT INTO consents (id, account_id, version, wording, given_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM consents WHERE account_id = ?2 AND withdrawn_at IS NULL)")
      .bind(crypto.randomUUID(), accountId, CONSENT.version, consentWording(), now.toISOString()),
  ]);
}
export async function withdrawConsent(db: D1Database, accountId: string, now: Date) {
  await db.prepare("UPDATE consents SET withdrawn_at = ? WHERE account_id = ? AND withdrawn_at IS NULL").bind(now.toISOString(), accountId).run();
}

export interface AppFeedback { id: string; kind: FeedbackKind; body: string; path: string; createdAt: string; name: string; role: Role; /** Empty for anything written before versions were kept. */ version: string }
export async function addFeedback(db: D1Database, accountId: string, f: Pick<AppFeedback, "kind" | "body" | "path">, now: Date): Promise<"stored" | "repeat" | "refused"> {
  // A second tap within ten minutes is the same feedback.
  const same = "SELECT 1 FROM app_feedback WHERE account_id = ?1 AND kind = ?2 AND body = ?3 AND created_at > ?4";
  const tenMinutesAgo = later(now, -10 * 60_000);
  const [added, repeat] = await db.batch([
    db.prepare(`INSERT INTO app_feedback (id, account_id, kind, body, path, created_at, version) SELECT ?5, ?1, ?2, ?3, ?6, ?7, ?8
      WHERE NOT EXISTS (${same}) AND (SELECT COUNT(*) FROM app_feedback WHERE account_id = ?1 AND created_at > ?9) < ?10`)
      .bind(accountId, f.kind, f.body, tenMinutesAgo, crypto.randomUUID(), f.path, now.toISOString(), VERSION, later(now, -DAY), LIMITS.feedbackADay),
    db.prepare(same).bind(accountId, f.kind, f.body, tenMinutesAgo),
  ]);
  return added!.meta.changes > 0 ? "stored" : repeat!.results.length ? "repeat" : "refused";
}
export async function listFeedback(db: D1Database): Promise<AppFeedback[]> {
  const { results } = await db.prepare(`SELECT f.id, f.kind, f.body, f.path, f.created_at, f.version, a.name, ${ROLE} FROM app_feedback f JOIN accounts a ON a.id = f.account_id ORDER BY f.created_at DESC, f.rowid DESC LIMIT 200`)
    .all<Omit<AppFeedback, "createdAt"> & { created_at: string }>();
  return results.map(({ created_at, ...f }) => ({ ...f, createdAt: created_at }));
}
