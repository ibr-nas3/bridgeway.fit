import type { PlanActivity } from "../domain/caseload.ts";
import type { Annotation, AnnotationKind, CheckIn, CheckInMethod, Exercise, RehabPlan } from "../domain/types.ts";
import type { AnnotationInput, CheckInInput, RehabPlanInput } from "../domain/validation.ts";

interface RehabRow {
  id: string; pt_id: string; client_label: string; title: string; goal: string; start_date: string;
  sessions_per_week: number; pain_cap: number; check_in_every_days: number; feedback_methods: string;
  is_example: number; created_at: string; archived_at: string | null;
}
const toRehab = (r: RehabRow): RehabPlan => ({
  id: r.id, ptId: r.pt_id, clientLabel: r.client_label, title: r.title, goal: r.goal, startDate: r.start_date,
  sessionsPerWeek: r.sessions_per_week, painCap: r.pain_cap, checkInEveryDays: r.check_in_every_days,
  methods: JSON.parse(r.feedback_methods) as CheckInMethod[], isExample: r.is_example === 1,
  createdAt: r.created_at, archivedAt: r.archived_at,
});

export async function listRehabPlans(db: D1Database, ptId: string): Promise<RehabPlan[]> {
  const { results } = await db.prepare("SELECT * FROM rehab_plans WHERE pt_id = ? ORDER BY archived_at IS NOT NULL, client_label, id").bind(ptId).all<RehabRow>();
  return results.map(toRehab);
}

/** When work was logged on each of a PT's rehab plans. Edits do not count as new activity. */
export async function listActivity(db: D1Database, ptId: string): Promise<PlanActivity[]> {
  const { results } = await db.prepare(
    `SELECT r.id, r.archived_at, l.logged_at FROM rehab_plans r
     LEFT JOIN (SELECT rehab_plan_id, logged_at FROM weekly_annotations UNION ALL SELECT rehab_plan_id, logged_at FROM check_ins) l
       ON l.rehab_plan_id = r.id
     WHERE r.pt_id = ?`,
  ).bind(ptId).all<{ id: string; archived_at: string | null; logged_at: string | null }>();
  const byId = new Map<string, PlanActivity>();
  for (const r of results) {
    const plan = byId.get(r.id) ?? { id: r.id, archivedAt: r.archived_at, activityAt: [] };
    if (r.logged_at) plan.activityAt.push(r.logged_at);
    byId.set(r.id, plan);
  }
  return [...byId.values()];
}

export interface RehabDetail { plan: RehabPlan; exercises: Exercise[]; annotations: Annotation[]; checkIns: CheckIn[] }

export async function getRehabDetail(db: D1Database, id: string): Promise<RehabDetail | null> {
  const [plan, exercises, annotations, checkIns] = await db.batch([
    db.prepare("SELECT * FROM rehab_plans WHERE id = ?").bind(id),
    db.prepare("SELECT id, name, sets, reps, tempo FROM rehab_exercises WHERE rehab_plan_id = ? ORDER BY position, id").bind(id),
    db.prepare("SELECT * FROM weekly_annotations WHERE rehab_plan_id = ? ORDER BY week_number DESC, logged_at DESC").bind(id),
    db.prepare("SELECT * FROM check_ins WHERE rehab_plan_id = ? ORDER BY logged_at DESC").bind(id),
  ]);
  const row = plan!.results[0] as RehabRow | undefined;
  if (!row) return null;
  return {
    plan: toRehab(row),
    exercises: exercises!.results as Exercise[],
    annotations: (annotations!.results as { id: string; week_number: number; kind: AnnotationKind; exercise_id: string | null; body: string; logged_at: string; edited_at: string | null }[])
      .map((a) => ({ id: a.id, week: a.week_number, kind: a.kind, exerciseId: a.exercise_id, body: a.body, loggedAt: a.logged_at, editedAt: a.edited_at })),
    checkIns: (checkIns!.results as { id: string; method: CheckInMethod; answers: string; note: string; logged_at: string }[])
      .map((c) => ({ id: c.id, method: c.method, answers: JSON.parse(c.answers) as Record<string, unknown>, note: c.note, loggedAt: c.logged_at })),
  };
}

/** Newest first by when it was written, as a PT may already have written a note for a later week. */
export const newestNotes = (annotations: readonly Annotation[]) => [...annotations].sort((a, b) => b.loggedAt.localeCompare(a.loggedAt));

export async function createRehabPlan(db: D1Database, ptId: string, i: RehabPlanInput, now: Date): Promise<string> {
  const id = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO rehab_plans (id, pt_id, client_label, title, goal, start_date, sessions_per_week, pain_cap, check_in_every_days, feedback_methods, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, ptId, i.clientLabel, i.title, i.goal, i.startDate, i.sessionsPerWeek, i.painCap, i.checkInEveryDays, JSON.stringify(i.methods), now.toISOString()).run();
  return id;
}
export async function updateRehabPlan(db: D1Database, id: string, i: RehabPlanInput) {
  await db.prepare(
    `UPDATE rehab_plans SET client_label = ?, title = ?, goal = ?, start_date = ?, sessions_per_week = ?, pain_cap = ?, check_in_every_days = ?, feedback_methods = ?
     WHERE id = ? AND archived_at IS NULL`,
  ).bind(i.clientLabel, i.title, i.goal, i.startDate, i.sessionsPerWeek, i.painCap, i.checkInEveryDays, JSON.stringify(i.methods), id).run();
}
export async function archiveRehabPlan(db: D1Database, id: string, now: Date) {
  await db.prepare("UPDATE rehab_plans SET archived_at = ? WHERE id = ? AND archived_at IS NULL").bind(now.toISOString(), id).run();
}
export async function saveExercise(db: D1Database, planId: string, exerciseId: string | null, x: Omit<Exercise, "id">) {
  await (exerciseId
    ? db.prepare("UPDATE rehab_exercises SET name = ?, sets = ?, reps = ?, tempo = ? WHERE id = ? AND rehab_plan_id = ?").bind(x.name, x.sets, x.reps, x.tempo, exerciseId, planId)
    : db.prepare(
        `INSERT INTO rehab_exercises (id, rehab_plan_id, position, name, sets, reps, tempo)
         VALUES (?1, ?2, (SELECT COALESCE(MAX(position), -1) + 1 FROM rehab_exercises WHERE rehab_plan_id = ?2), ?3, ?4, ?5, ?6)`,
      ).bind(crypto.randomUUID(), planId, x.name, x.sets, x.reps, x.tempo)
  ).run();
}
export async function saveAnnotation(db: D1Database, planId: string, annotationId: string | null, a: AnnotationInput, now: Date) {
  await (annotationId
    ? db.prepare("UPDATE weekly_annotations SET week_number = ?, kind = ?, exercise_id = ?, body = ?, edited_at = ? WHERE id = ? AND rehab_plan_id = ?")
        .bind(a.week, a.kind, a.exerciseId, a.body, now.toISOString(), annotationId, planId)
    : db.prepare("INSERT INTO weekly_annotations (id, rehab_plan_id, week_number, kind, exercise_id, body, logged_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), planId, a.week, a.kind, a.exerciseId, a.body, now.toISOString())
  ).run();
}
export async function addCheckIn(db: D1Database, planId: string, method: CheckInMethod, input: CheckInInput, now: Date) {
  await db.prepare("INSERT INTO check_ins (id, rehab_plan_id, method, answers, note, logged_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), planId, method, JSON.stringify(input.answers), input.note, now.toISOString()).run();
}
