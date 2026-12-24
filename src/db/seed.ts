import { samplePt } from "../config.ts";
import { ukDay } from "../domain/dates.ts";

const q = (value: string | number | null) =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replaceAll("'", "''")}'`;
const row = (...values: (string | number | null)[]) => `(${values.map(q).join(", ")})`;

/** SQL that resets the example PT's rows and leaves every other PT alone. Safe to run again. */
export function seedStatements(now: Date): string[] {
  const pt = samplePt;
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const mine = `(SELECT id FROM rehab_plans WHERE pt_id = ${q(pt.id)})`;
  const e = pt.entitlement;
  const out = [
    `DELETE FROM check_ins WHERE rehab_plan_id IN ${mine}`,
    `DELETE FROM weekly_annotations WHERE rehab_plan_id IN ${mine}`,
    `DELETE FROM rehab_exercises WHERE rehab_plan_id IN ${mine}`,
    `DELETE FROM rehab_plans WHERE pt_id = ${q(pt.id)}`,
    `DELETE FROM client_plans WHERE pt_id = ${q(pt.id)}`,
    `DELETE FROM pt_entitlements WHERE pt_id = ${q(pt.id)}`,
    `DELETE FROM pts WHERE id = ${q(pt.id)}`,
    `INSERT INTO pts (id, slug, display_name, is_example) VALUES ${row(pt.id, pt.slug, pt.displayName, 1)}`,
    `INSERT INTO pt_entitlements (pt_id, tier_key, seats, overage_blocks, billing_cadence, effective_from) VALUES ${row(pt.id, e.tierKey, e.seats, e.overageBlocks, e.billingCadence, ago(90))}`,
  ];
  pt.plans.forEach((p, i) => {
    // Staggered times keep the config order on the page.
    const at = new Date(now.getTime() + i).toISOString();
    out.push(`INSERT INTO client_plans (id, pt_id, slug, name, suits, cadence, sessions_per_unit, session_minutes, price_pence, joining_fee_pence, min_quantity, max_quantity, is_example, created_at, updated_at) VALUES ${row(`${pt.id}_${p.slug}`, pt.id, p.slug, p.name, p.suits, p.cadence, p.sessionsPerUnit, p.sessionMinutes, p.pricePence, p.joiningFeePence, p.minQuantity, p.maxQuantity, 1, at, at)}`);
  });
  for (const r of pt.rehabPlans) {
    const start = ago(r.startedDaysAgo);
    out.push(`INSERT INTO rehab_plans (id, pt_id, client_label, title, goal, start_date, sessions_per_week, pain_cap, check_in_every_days, feedback_methods, is_example, created_at) VALUES ${row(r.id, pt.id, r.clientLabel, r.title, r.goal, ukDay(new Date(start)), r.sessionsPerWeek, r.painCap, r.checkInEveryDays, JSON.stringify(r.methods), 1, start)}`);
    r.exercises.forEach((x, i) => out.push(`INSERT INTO rehab_exercises (id, rehab_plan_id, position, name, sets, reps, tempo) VALUES ${row(`${r.id}-x${i}`, r.id, i, x.name, x.sets, x.reps, x.tempo)}`));
    r.annotations.forEach((a, i) => out.push(`INSERT INTO weekly_annotations (id, rehab_plan_id, week_number, kind, exercise_id, body, logged_at) VALUES ${row(`${r.id}-a${i}`, r.id, a.week, a.kind, a.exercise === null ? null : `${r.id}-x${a.exercise}`, a.body, ago(a.daysAgo))}`));
    r.checkIns.forEach((c, i) => out.push(`INSERT INTO check_ins (id, rehab_plan_id, method, answers, note, logged_at) VALUES ${row(`${r.id}-c${i}`, r.id, c.method, JSON.stringify(c.answers), c.note, ago(c.daysAgo))}`));
  }
  return out;
}
