import { KEEP, plusDays, plusMonths } from "../domain/retention.ts";
import { SESSION_DAYS } from "../domain/accounts.ts";
import { EVENT_ACCOUNT } from "./service.ts";

/** Everything that belongs to the rehab plans chosen by `which`, then the plans. Notes go before the exercises they mention. */
const plansGone = (db: D1Database, which: string, ...values: string[]) =>
  ["check_ins WHERE rehab_plan_id IN", "weekly_annotations WHERE rehab_plan_id IN", "rehab_exercises WHERE rehab_plan_id IN", "saved_copies WHERE rehab_plan_id IN", "rehab_plans WHERE id IN"]
    .map((from) => db.prepare(`DELETE FROM ${from} (${which})`).bind(...values));
/** Everything that belongs to the accounts chosen by `which`, then the accounts. Rehab plans must already be free of them. */
const accountsGone = (db: D1Database, which: string, value: string) =>
  [`events WHERE ${EVENT_ACCOUNT} IN`, "app_feedback WHERE account_id IN", "sessions WHERE account_id IN", "invites WHERE account_id IN", "consents WHERE account_id IN", "accounts WHERE id IN"]
    .map((from) => db.prepare(`DELETE FROM ${from} (${which})`).bind(value));
/** Keeps the proof of what was agreed before the account it belongs to goes. */
const keepProof = (db: D1Database, which: string, value: string, now: Date) =>
  db.prepare(`INSERT INTO past_consents (id, name, pt_name, version, wording, given_at, ended_at)
    SELECT k.id, a.name, t.display_name, k.version, k.wording, k.given_at, COALESCE(k.withdrawn_at, ?2)
    FROM consents k JOIN accounts a ON a.id = k.account_id JOIN pts t ON t.id = a.pt_id WHERE a.id IN (${which})`).bind(value, now.toISOString());

/**
 * Deletes a client's account in one go. Their sign-ins and check-ins are gone at once. The PT's own plan and
 * notes close, no longer belong to anyone, and are deleted 30 days later by `cleanUp`. False if there is no such client.
 */
export async function deleteClient(db: D1Database, accountId: string, now: Date): Promise<boolean> {
  const one = "SELECT id FROM accounts WHERE id = ?1 AND role = 'client'";
  const results = await db.batch([
    keepProof(db, one, accountId, now),
    db.prepare(`DELETE FROM check_ins WHERE rehab_plan_id IN (SELECT id FROM rehab_plans WHERE client_account_id IN (${one}))`).bind(accountId),
    db.prepare(`UPDATE rehab_plans SET archived_at = COALESCE(archived_at, ?2), client_left_at = ?2, kept_until = ?3, client_account_id = NULL WHERE client_account_id IN (${one})`).bind(accountId, now.toISOString(), plusDays(now.toISOString(), KEEP.leftDays)),
    ...accountsGone(db, one, accountId),
  ]);
  return results.at(-1)!.meta.changes > 0;
}

/** Deletes a PT, their clients' accounts and everything any of them wrote, at once. Only proof of consent stays. */
export async function deletePt(db: D1Database, ptId: string, now: Date) {
  const theirs = "SELECT id FROM accounts WHERE pt_id = ?1";
  await db.batch([
    keepProof(db, theirs, ptId, now),
    ...plansGone(db, "SELECT id FROM rehab_plans WHERE pt_id = ?1", ptId),
    ...accountsGone(db, theirs, ptId),
    ...["events WHERE kind = 'copies:' ||", "client_plans WHERE pt_id =", "pt_entitlements WHERE pt_id =", "pts WHERE id ="].map((from) => db.prepare(`DELETE FROM ${from} ?1`).bind(ptId)),
  ]);
}

/** Runs once a day. Nothing goes while Bridgeway is switched off, so whoever looks into it can see everything. */
export async function cleanUp(db: D1Database, now: Date) {
  if ((await db.prepare("SELECT closed_at FROM service").first<{ closed_at: string | null }>())?.closed_at) return;
  const at = now.toISOString();
  const days = (n: number) => plusDays(at, -n);
  const months = (n: number) => plusMonths(at, -n);
  const old = "SELECT id FROM rehab_plans WHERE archived_at <= ?1 OR kept_until <= ?2";
  const years = months(KEEP.consentYears * 12);
  await db.batch([
    db.prepare("DELETE FROM check_ins WHERE rehab_plan_id IN (SELECT rehab_plan_id FROM withdrawn_plans WHERE withdrawn_at <= ?)").bind(days(KEEP.withdrawnDays)),
    ...plansGone(db, old, months(KEEP.archivedMonths), at),
    db.prepare("DELETE FROM app_feedback WHERE created_at <= ?").bind(months(KEEP.feedbackMonths)),
    // A sign-in stops working SESSION_DAYS after its last use, so it goes that long after, plus the time dead ones are kept.
    db.prepare("DELETE FROM sessions WHERE last_used_at <= ?").bind(days(SESSION_DAYS + KEEP.deadLinkDays)),
    db.prepare("DELETE FROM invites WHERE used_at <= ?1 OR expires_at <= ?1").bind(days(KEEP.deadLinkDays)),
    db.prepare("DELETE FROM events WHERE at <= ?").bind(days(KEEP.deadLinkDays)),
    db.prepare("DELETE FROM past_consents WHERE ended_at <= ?").bind(years),
    db.prepare("DELETE FROM consents WHERE withdrawn_at <= ?").bind(years),
  ]);
}
