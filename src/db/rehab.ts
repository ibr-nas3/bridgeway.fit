import type { PlanActivity } from "../domain/caseload.ts";
import { dose, exerciseChange, planChange } from "../domain/changes.ts";
import { CHECK_INS_A_DAY, needsLook } from "../domain/review.ts";
import { CONSENT } from "../domain/accounts.ts";
import { KEEP } from "../domain/retention.ts";
import type { Annotation, CheckIn, CheckInMethod, Copies, CopyKind, Exercise, ExerciseStatus, RehabPlan } from "../domain/types.ts";
import type { CheckInInput, ExerciseInput, RehabPlanInput } from "../domain/validation.ts";

interface RehabRow {
  id: string; pt_id: string; client_label: string; title: string; goal: string; start_date: string;
  sessions_per_week: number; pain_cap: number; check_in_every_days: number; feedback_methods: string;
  is_example: number; created_at: string; archived_at: string | null; above_cap: string; above_cap_at: string | null;
  client_account_id: string | null; withdrawn_at: string | null; client_left_at: string | null; kept_until: string | null; can_save_check_ins: number;
}
const toRehab = (r: RehabRow): RehabPlan => {
  const methods = JSON.parse(r.feedback_methods) as CheckInMethod[];
  return {
    id: r.id, ptId: r.pt_id, clientLabel: r.client_label, title: r.title, goal: r.goal, startDate: r.start_date,
    sessionsPerWeek: r.sessions_per_week, painCap: r.pain_cap, checkInEveryDays: r.check_in_every_days,
    // A client can always say something is worse, whatever an older plan was saved with.
    methods: methods.includes("flare_up") ? methods : [...methods, "flare_up"],
    isExample: r.is_example === 1, createdAt: r.created_at, archivedAt: r.archived_at, aboveCap: r.above_cap, aboveCapAt: r.above_cap_at,
    clientAccountId: r.client_account_id, withdrawnAt: r.withdrawn_at, clientLeftAt: r.client_left_at, keptUntil: r.kept_until, canSaveCheckIns: r.can_save_check_ins === 1,
  };
};
interface CheckInRow {
  id: string; rehab_plan_id: string; method: CheckInMethod; answers: string; note: string; logged_at: string;
  pain_cap: number | null; looked_at: string | null; answered_by: string | null;
}
const toCheckIn = (c: CheckInRow, plan: RehabPlan): CheckIn => ({
  id: c.id, method: c.method, answers: JSON.parse(c.answers) as Record<string, unknown>, note: c.note, loggedAt: c.logged_at,
  painCap: c.pain_cap ?? plan.painCap, lookedAt: c.looked_at, answeredBy: c.answered_by,
});

const PLAN = `r.*, (SELECT withdrawn_at FROM withdrawn_plans WHERE rehab_plan_id = r.id) AS withdrawn_at,
  ((r.is_example = 1 AND r.client_account_id IS NULL AND r.client_left_at IS NULL)
    OR EXISTS (SELECT 1 FROM consents WHERE account_id = r.client_account_id AND withdrawn_at IS NULL AND version = '${CONSENT.version}')) AS can_save_check_ins`;
/** Added to every check-in query a PT's page uses. The client still sees their own until they are deleted. */
const VISIBLE = "rehab_plan_id NOT IN (SELECT rehab_plan_id FROM withdrawn_plans)";

interface CopyRow { kind: CopyKind; saved_at: string }
const toCopies = (rows: CopyRow[]): Copies => ({ plan: null, check_ins: null, ...Object.fromEntries(rows.map((r) => [r.kind, r.saved_at])) });

const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

export interface ClientRecord { plan: RehabPlan; checkIns: CheckIn[]; lastHeardAt: string | null; hasExercises: boolean }
/** Every rehab plan a PT has, with the last 60 days of check-ins and anything older still waiting for the PT. */
export async function listClients(db: D1Database, ptId: string, now: Date): Promise<ClientRecord[]> {
  const since = daysBefore(now, 60);
  const mine = "rehab_plan_id IN (SELECT id FROM rehab_plans WHERE pt_id = ? AND archived_at IS NULL)";
  const [plans, recent, waiting] = await db.batch([
    db.prepare(`SELECT ${PLAN}, (SELECT MAX(logged_at) FROM check_ins WHERE rehab_plan_id = r.id AND ${VISIBLE}) AS last_heard_at,
        EXISTS (SELECT 1 FROM rehab_exercises WHERE rehab_plan_id = r.id AND status <> 'removed') AS has_exercises
      FROM rehab_plans r WHERE pt_id = ?`).bind(ptId),
    db.prepare(`SELECT * FROM check_ins WHERE ${mine} AND ${VISIBLE} AND logged_at > ?`).bind(ptId, since),
    db.prepare(`SELECT * FROM check_ins WHERE ${mine} AND ${VISIBLE} AND looked_at IS NULL AND needs_look = 1 AND logged_at <= ?`).bind(ptId, since),
  ]);
  const byPlan = Map.groupBy([...recent!.results, ...waiting!.results] as CheckInRow[], (c) => c.rehab_plan_id);
  return (plans!.results as (RehabRow & { last_heard_at: string | null; has_exercises: number })[])
    .map((r) => ({ plan: toRehab(r), lastHeardAt: r.last_heard_at, hasExercises: r.has_exercises === 1 }))
    .map(({ plan, ...rest }) => ({ plan, ...rest, checkIns: (byPlan.get(plan.id) ?? []).map((c) => toCheckIn(c, plan)) }))
    .sort((a, b) => a.plan.clientLabel.localeCompare(b.plan.clientLabel, "en-GB", { numeric: true }) || a.plan.id.localeCompare(b.plan.id));
}

/**
 * When work was logged on each of a PT's rehab plans. Edits do not count as new activity. The 30-day window
 * plus the 14-day buffer never look further back than 45 days.
 */
export async function listActivity(db: D1Database, ptId: string, now: Date): Promise<PlanActivity[]> {
  const logged = (table: string) =>
    `SELECT r.id, r.archived_at, l.logged_at FROM rehab_plans r JOIN ${table} l ON l.rehab_plan_id = r.id WHERE r.pt_id = ?1 AND l.logged_at > ?2`;
  const { results } = await db.prepare(
    `SELECT id, archived_at, NULL AS logged_at FROM rehab_plans WHERE pt_id = ?1 UNION ALL ${logged("weekly_annotations")} UNION ALL ${logged("check_ins")}`,
  ).bind(ptId, daysBefore(now, 45)).all<{ id: string; archived_at: string | null; logged_at: string | null }>();
  const byId = new Map<string, PlanActivity>();
  for (const r of results) {
    const plan = byId.get(r.id) ?? { id: r.id, archivedAt: r.archived_at, activityAt: [] };
    if (r.logged_at) plan.activityAt.push(r.logged_at);
    byId.set(r.id, plan);
  }
  return [...byId.values()];
}

export interface RehabDetail { plan: RehabPlan; exercises: Exercise[]; annotations: Annotation[]; checkIns: CheckIn[]; copies: Copies }

/** Whose plan it has to be. "preview" is only for the public site, and never opens a plan that has a client account. */
export type Scope = { ptId: string } | { clientAccountId: string } | "preview";

/** Null unless the plan belongs to whoever is asking. Annotations and check-ins come newest first. Removed annotations are left out. */
export async function getRehabDetail(db: D1Database, id: string, scope: Scope): Promise<RehabDetail | null> {
  const [owned, who] = scope === "preview" ? ["r.client_account_id IS NULL AND r.client_left_at IS NULL AND ?2 = 1", 1] : "ptId" in scope ? ["r.pt_id = ?2", scope.ptId] : ["r.client_account_id = ?2", scope.clientAccountId];
  const visible = typeof scope === "object" && "ptId" in scope ? ` AND ${VISIBLE}` : "";
  const [plans, exercises, annotations, checkIns, copies] = await db.batch([
    db.prepare(`SELECT ${PLAN} FROM rehab_plans r WHERE r.id = ?1 AND (${owned})`).bind(id, who),
    db.prepare("SELECT id, name, sets, reps, tempo, how, status, changed_at FROM rehab_exercises WHERE rehab_plan_id = ? ORDER BY position, id").bind(id),
    db.prepare("SELECT * FROM weekly_annotations WHERE rehab_plan_id = ? AND removed_at IS NULL ORDER BY logged_at DESC, rowid DESC").bind(id),
    db.prepare(`SELECT * FROM check_ins WHERE rehab_plan_id = ?${visible} ORDER BY logged_at DESC, rowid DESC`).bind(id),
    db.prepare("SELECT kind, MAX(saved_at) AS saved_at FROM saved_copies WHERE rehab_plan_id = ? GROUP BY kind").bind(id),
  ]);
  const row = plans!.results[0] as RehabRow | undefined;
  if (!row) return null;
  const plan = toRehab(row);
  return {
    plan,
    exercises: (exercises!.results as { id: string; name: string; sets: number; reps: string; tempo: string; how: string; status: ExerciseStatus; changed_at: string | null }[])
      .map(({ changed_at, ...x }) => ({ ...x, changedAt: changed_at })),
    annotations: (annotations!.results as { id: string; week_number: number; exercise_id: string | null; exercise_name: string | null; change: string; body: string; logged_at: string; edited_at: string | null }[])
      .map((a) => ({ id: a.id, week: a.week_number, exerciseId: a.exercise_id, exerciseName: a.exercise_name, change: a.change, body: a.body, loggedAt: a.logged_at, editedAt: a.edited_at })),
    checkIns: (checkIns!.results as CheckInRow[]).map((c) => toCheckIn(c, plan)),
    copies: toCopies(copies!.results as CopyRow[]),
  };
}

/** Notes that a PT asked for a file, so the client can be told and the PT can be reminded to delete it. */
export async function recordCopy(db: D1Database, planId: string, kind: CopyKind, now: Date) {
  await db.prepare("INSERT INTO saved_copies (id, rehab_plan_id, kind, saved_at) VALUES (?, ?, ?, ?)").bind(crypto.randomUUID(), planId, kind, now.toISOString()).run();
}
/** When this client's PT last saved each kind of file, across all of their plans. */
export async function listCopiesOf(db: D1Database, clientAccountId: string): Promise<Copies> {
  const { results } = await db.prepare("SELECT s.kind, MAX(s.saved_at) AS saved_at FROM saved_copies s JOIN rehab_plans r ON r.id = s.rehab_plan_id WHERE r.client_account_id = ? GROUP BY s.kind").bind(clientAccountId).all<CopyRow>();
  return toCopies(results);
}
export interface Leaver { id: string; clientLabel: string; keptUntil: string; archivedAt: string; /** They have to be told to delete it. */ hasSavedCheckIns: boolean }
/** Clients of this PT who deleted their account, whose plan the PT has not saved since. */
export async function listLeavers(db: D1Database, ptId: string): Promise<Leaver[]> {
  const { results } = await db.prepare(
    `SELECT id, client_label, kept_until, archived_at, EXISTS (SELECT 1 FROM saved_copies WHERE rehab_plan_id = r.id AND kind = 'check_ins') AS has_check_ins FROM rehab_plans r
     WHERE pt_id = ? AND client_left_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM saved_copies WHERE rehab_plan_id = r.id AND kind = 'plan' AND saved_at >= r.client_left_at) ORDER BY client_left_at, id`,
  ).bind(ptId).all<{ id: string; client_label: string; kept_until: string; archived_at: string; has_check_ins: number }>();
  return results.map((r) => ({ id: r.id, clientLabel: r.client_label, keptUntil: r.kept_until, archivedAt: r.archived_at, hasSavedCheckIns: r.has_check_ins === 1 }));
}

/** Archived plans whose client withdrew in the last 30 days, after the PT had saved their check-ins. Today has no other sign of them. */
export async function listFilesToDelete(db: D1Database, ptId: string, now: Date): Promise<{ id: string; clientLabel: string }[]> {
  const { results } = await db.prepare(
    `SELECT r.id, r.client_label AS clientLabel FROM rehab_plans r JOIN withdrawn_plans w ON w.rehab_plan_id = r.id
     WHERE r.pt_id = ? AND r.archived_at IS NOT NULL AND w.withdrawn_at > ? AND EXISTS (SELECT 1 FROM saved_copies WHERE rehab_plan_id = r.id AND kind = 'check_ins') ORDER BY w.withdrawn_at, r.id`,
  ).bind(ptId, daysBefore(now, KEEP.withdrawnDays)).all<{ id: string; clientLabel: string }>();
  return results;
}

/** Every rehab plan one client has, newest first. */
export async function listOwnPlans(db: D1Database, clientAccountId: string): Promise<RehabPlan[]> {
  const { results } = await db.prepare(`SELECT ${PLAN} FROM rehab_plans r WHERE r.client_account_id = ? ORDER BY r.archived_at IS NOT NULL, r.start_date DESC, r.id`).bind(clientAccountId).all<RehabRow>();
  return results.map(toRehab);
}

/** A second tap, or Back and send again, within this time is kept once. */
const REPEAT_MINUTES = 10;
const repeatSince = (now: Date) => new Date(now.getTime() - REPEAT_MINUTES * 60_000).toISOString();

export async function createRehabPlan(db: D1Database, ptId: string, i: RehabPlanInput, now: Date): Promise<string> {
  const same = "pt_id = ?2 AND client_label = ?3 AND title = ?4 AND goal = ?5 AND start_date = ?6 AND archived_at IS NULL AND created_at > ?14";
  const values = [crypto.randomUUID(), ptId, i.clientLabel, i.title, i.goal, i.startDate, i.sessionsPerWeek, i.painCap, i.checkInEveryDays, JSON.stringify(i.methods), now.toISOString(), i.aboveCap, i.aboveCap ? now.toISOString() : null, repeatSince(now)];
  const [, found] = await db.batch([
    db.prepare(
      `INSERT INTO rehab_plans (id, pt_id, client_label, title, goal, start_date, sessions_per_week, pain_cap, check_in_every_days, feedback_methods, created_at, above_cap, above_cap_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13 WHERE NOT EXISTS (SELECT 1 FROM rehab_plans WHERE ${same})`,
    ).bind(...values),
    db.prepare("SELECT id FROM rehab_plans WHERE pt_id = ? AND client_label = ? AND title = ? AND goal = ? AND start_date = ? AND archived_at IS NULL ORDER BY created_at DESC LIMIT 1")
      .bind(ptId, i.clientLabel, i.title, i.goal, i.startDate),
  ]);
  return (found!.results[0] as { id: string }).id;
}
export async function archiveRehabPlan(db: D1Database, id: string, now: Date) {
  await db.prepare("UPDATE rehab_plans SET archived_at = ? WHERE id = ? AND archived_at IS NULL").bind(now.toISOString(), id).run();
}

/** `answered` are the check-ins a note replies to. `shown` are others the PT had on screen at the time. */
export interface Reply { answered: string[]; shown: string[] }
export interface NewNote { week: number; exercise: Exercise | null; change: string; body: string }

const lookedAt = (db: D1Database, planId: string, ids: readonly string[], now: Date) =>
  db.prepare("UPDATE check_ins SET looked_at = ? WHERE rehab_plan_id = ? AND looked_at IS NULL AND id IN (SELECT value FROM json_each(?))").bind(now.toISOString(), planId, JSON.stringify(ids));

/**
 * Statements for one note, and for the check-ins it replies to. Run them in one batch with whatever changed.
 * Only the plan's newest note can make this one a repeat, so pausing, resuming and pausing again is told three
 * times. With no change to report, the same words again repeat the note that reported it. A note is never a
 * repeat if it answers something the client sent since.
 */
function noteStatements(db: D1Database, planId: string, note: NewNote, now: Date, reply: Reply | null): D1PreparedStatement[] {
  const newest = "SELECT * FROM weekly_annotations WHERE rehab_plan_id = ?1 AND removed_at IS NULL ORDER BY logged_at DESC, rowid DESC LIMIT 1";
  const answered = JSON.stringify(reply?.answered ?? []);
  const statements = [
    db.prepare(
      `INSERT INTO weekly_annotations (id, rehab_plan_id, week_number, kind, exercise_id, exercise_name, change, body, logged_at)
       SELECT ?2, ?1, ?3, 'general', ?4, ?5, ?6, ?7, ?8 WHERE NOT EXISTS (
         SELECT 1 FROM (${newest}) WHERE body = ?7 AND exercise_id IS ?4 AND (change = ?6 OR ?6 = '') AND logged_at > ?9
           AND logged_at > COALESCE((SELECT MAX(logged_at) FROM check_ins WHERE rehab_plan_id = ?1 AND id IN (SELECT value FROM json_each(?10))), ''))`,
    ).bind(planId, crypto.randomUUID(), note.week, note.exercise?.id ?? null, note.exercise?.name ?? null, note.change, note.body, now.toISOString(), repeatSince(now), answered),
  ];
  if (reply) {
    statements.push(
      lookedAt(db, planId, [...reply.answered, ...reply.shown], now),
      db.prepare(
        `UPDATE check_ins SET answered_by = (SELECT id FROM (${newest}))
         WHERE rehab_plan_id = ?1 AND answered_by IS NULL AND id IN (SELECT value FROM json_each(?2))`,
      ).bind(planId, answered),
    );
  }
  return statements;
}
export async function addNote(db: D1Database, planId: string, note: NewNote, now: Date, reply: Reply | null) {
  await db.batch(noteStatements(db, planId, note, now, reply));
}
export async function editNote(db: D1Database, planId: string, id: string, note: Omit<NewNote, "change">, now: Date) {
  await db.prepare("UPDATE weekly_annotations SET week_number = ?, exercise_id = ?, exercise_name = ?, body = ?, edited_at = ? WHERE id = ? AND rehab_plan_id = ?")
    .bind(note.week, note.exercise?.id ?? null, note.exercise?.name ?? null, note.body, now.toISOString(), id, planId).run();
}
/** Hides a note from everyone. The check-ins it replied to stay looked at, but no longer say they were replied to. */
export async function removeNote(db: D1Database, planId: string, id: string, now: Date) {
  await db.batch([
    db.prepare("UPDATE check_ins SET answered_by = NULL WHERE rehab_plan_id = ? AND answered_by = ?").bind(planId, id),
    db.prepare("UPDATE weekly_annotations SET removed_at = ? WHERE id = ? AND rehab_plan_id = ?").bind(now.toISOString(), id, planId),
  ]);
}
export async function markLookedAt(db: D1Database, planId: string, ids: readonly string[], now: Date) {
  await lookedAt(db, planId, ids, now).run();
}

/** Saves the plan. Once it is under way, a change the client needs to know about is always written down as a note. */
export async function updateRehabPlan(db: D1Database, plan: RehabPlan, i: RehabPlanInput, isUnderWay: boolean, week: number, now: Date) {
  const change = isUnderWay ? planChange(plan, i) : "";
  await db.batch([
    db.prepare(
      `UPDATE rehab_plans SET client_label = ?1, title = ?2, goal = ?3, start_date = ?4, sessions_per_week = ?5, pain_cap = ?6, check_in_every_days = ?7, feedback_methods = ?8,
         above_cap_at = CASE WHEN ?9 = '' THEN NULL WHEN above_cap = ?9 THEN above_cap_at ELSE ?10 END, above_cap = ?9
       WHERE id = ?11 AND archived_at IS NULL`,
    ).bind(i.clientLabel, i.title, i.goal, i.startDate, i.sessionsPerWeek, i.painCap, i.checkInEveryDays, JSON.stringify(i.methods), i.aboveCap, now.toISOString(), plan.id),
    ...(change || i.why ? noteStatements(db, plan.id, { week, exercise: null, change, body: i.why }, now, null) : []),
  ]);
}

/** Adds an exercise. Once the plan is under way the client is told, in the given week. */
export async function addExercise(db: D1Database, planId: string, x: ExerciseInput, tellInWeek: number | null, now: Date) {
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare(
      `INSERT INTO rehab_exercises (id, rehab_plan_id, position, name, sets, reps, tempo, how)
       SELECT ?1, ?2, (SELECT COALESCE(MAX(position), -1) + 1 FROM rehab_exercises WHERE rehab_plan_id = ?2), ?3, ?4, ?5, ?6, ?7
       WHERE NOT EXISTS (SELECT 1 FROM rehab_exercises WHERE rehab_plan_id = ?2 AND name = ?3 AND sets = ?4 AND reps = ?5 AND tempo = ?6 AND how = ?7 AND status <> 'removed')`,
    ).bind(id, planId, x.name, x.sets, x.reps, x.tempo, x.how),
    ...(tellInWeek === null ? [] : [db.prepare(
      `INSERT INTO weekly_annotations (id, rehab_plan_id, week_number, kind, exercise_id, exercise_name, change, body, logged_at)
       SELECT ?1, ?2, ?3, 'general', ?4, ?5, ?6, '', ?7 WHERE EXISTS (SELECT 1 FROM rehab_exercises WHERE id = ?4)`,
    ).bind(crypto.randomUUID(), planId, tellInWeek, id, x.name, `Added to your plan: ${dose(x)}.`, now.toISOString())]),
  ]);
}
/** Saves the exercise and tells the client what changed, together. */
export async function changeExercise(db: D1Database, planId: string, before: Exercise, x: ExerciseInput, week: number, now: Date, reply: Reply | null) {
  const change = exerciseChange(before, x);
  await db.batch([
    db.prepare("UPDATE rehab_exercises SET name = ?, sets = ?, reps = ?, tempo = ?, how = ?, status = ?, changed_at = ? WHERE id = ? AND rehab_plan_id = ?")
      .bind(x.name, x.sets, x.reps, x.tempo, x.how, x.status, change ? now.toISOString() : before.changedAt, before.id, planId),
    ...(change || x.why ? noteStatements(db, planId, { week, exercise: { ...before, name: x.name }, change, body: x.why }, now, reply)
      : reply ? [lookedAt(db, planId, [...reply.answered, ...reply.shown], now)] : []),
  ]);
}

export type CheckInOutcome = "stored" | "repeat" | "limit" | "archived" | "withdrawn";

/**
 * Only the client's newest check-in can make this a repeat, and not once the PT has looked: the same again after
 * that is news. The batch is one transaction, so the second statement sees what stopped the first.
 */
export async function addCheckIn(db: D1Database, plan: RehabPlan, method: CheckInMethod, input: CheckInInput, now: Date, needsConsent: boolean): Promise<CheckInOutcome> {
  const answers = JSON.stringify(input.answers);
  const isRepeat = `EXISTS (
    SELECT 1 FROM (SELECT * FROM check_ins WHERE rehab_plan_id = ?2 ORDER BY logged_at DESC, rowid DESC LIMIT 1)
    WHERE method = ?3 AND answers = ?4 AND note = ?5 AND logged_at > ?9 AND looked_at IS NULL)`;
  const hasConsent = "(?10 = 0 OR EXISTS (SELECT 1 FROM consents k JOIN rehab_plans r ON r.client_account_id = k.account_id WHERE r.id = ?2 AND k.withdrawn_at IS NULL))";
  const isOpen = "EXISTS (SELECT 1 FROM rehab_plans WHERE id = ?2 AND archived_at IS NULL)";
  // The second statement takes the first ten of these, so add anything only the INSERT needs at the end.
  const values = [crypto.randomUUID(), plan.id, method, answers, input.note, now.toISOString(), plan.painCap,
    needsLook({ method, answers: input.answers, note: input.note, painCap: plan.painCap }) ? 1 : 0, repeatSince(now), needsConsent ? 1 : 0];
  const [added, why] = await db.batch([
    db.prepare(
      `INSERT INTO check_ins (id, rehab_plan_id, method, answers, note, logged_at, pain_cap, needs_look) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8
       WHERE NOT ${isRepeat} AND ${hasConsent} AND ${isOpen}
         AND (SELECT COUNT(*) FROM check_ins WHERE rehab_plan_id = ?2 AND logged_at > ?11) < ?12
       RETURNING id`,
    ).bind(...values, daysBefore(now, 1), CHECK_INS_A_DAY),
    db.prepare(`SELECT ${isOpen} AS is_open, ${hasConsent} AS has_consent, ${isRepeat} AS is_repeat`).bind(...values),
  ]);
  if (added!.results.length) return "stored";
  const { is_open, has_consent, is_repeat } = why!.results[0] as { is_open: number; has_consent: number; is_repeat: number };
  // A closed plan or withdrawn consent comes first, so neither is ever reported as sent.
  if (!is_open) return "archived";
  if (!has_consent) return "withdrawn";
  return is_repeat ? "repeat" : "limit";
}
