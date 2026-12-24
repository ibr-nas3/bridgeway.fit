import type { Cadence, ClientPlan, Entitlement, Pt } from "../domain/types.ts";
import { slugify, type PlanInput } from "../domain/validation.ts";

interface PlanRow {
  id: string; pt_id: string; pt_slug: string; slug: string; name: string; suits: string; cadence: Cadence;
  sessions_per_unit: number; session_minutes: number; price_pence: number; joining_fee_pence: number;
  min_quantity: number; max_quantity: number; is_example: number; archived_at: string | null;
}
const toPlan = (r: PlanRow): ClientPlan => ({
  id: r.id, ptId: r.pt_id, ptSlug: r.pt_slug, slug: r.slug, name: r.name, suits: r.suits, cadence: r.cadence,
  sessionsPerUnit: r.sessions_per_unit, sessionMinutes: r.session_minutes, pricePence: r.price_pence,
  joiningFeePence: r.joining_fee_pence, minQuantity: r.min_quantity, maxQuantity: r.max_quantity,
  isExample: r.is_example === 1, archivedAt: r.archived_at,
});
const SELECT = "SELECT p.*, t.slug AS pt_slug FROM client_plans p JOIN pts t ON t.id = p.pt_id";

export async function listPts(db: D1Database): Promise<Pt[]> {
  const { results } = await db.prepare("SELECT * FROM pts ORDER BY display_name, id").all<{ id: string; slug: string; display_name: string; is_example: number }>();
  return results.map((r) => ({ id: r.id, slug: r.slug, displayName: r.display_name, isExample: r.is_example === 1 }));
}
export async function listPlans(db: D1Database, ptId: string): Promise<ClientPlan[]> {
  const { results } = await db.prepare(`${SELECT} WHERE p.pt_id = ? ORDER BY p.created_at, p.id`).bind(ptId).all<PlanRow>();
  return results.map(toPlan);
}
/** The plan plus the PT's other active plans, or null if it is unknown or archived. */
export async function findActivePlan(db: D1Database, ptSlug: string, planSlug: string) {
  const { results } = await db.prepare(`${SELECT} WHERE t.slug = ? AND p.archived_at IS NULL ORDER BY p.created_at, p.id`).bind(ptSlug).all<PlanRow>();
  const siblings = results.map(toPlan);
  const plan = siblings.find((p) => p.slug === planSlug);
  return plan ? { plan, siblings } : null;
}
export async function createPlan(db: D1Database, ptId: string, input: PlanInput, now: Date) {
  const base = slugify(input.name) || "plan";
  const { results } = await db.prepare("SELECT slug FROM client_plans WHERE pt_id = ?").bind(ptId).all<{ slug: string }>();
  const taken = new Set(results.map((r) => r.slug));
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  const at = now.toISOString();
  await db.prepare(
    `INSERT INTO client_plans (id, pt_id, slug, name, suits, cadence, sessions_per_unit, session_minutes, price_pence, joining_fee_pence, min_quantity, max_quantity, created_at, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14
     WHERE NOT EXISTS (SELECT 1 FROM client_plans WHERE pt_id = ?2 AND name = ?4 AND suits = ?5 AND cadence = ?6 AND sessions_per_unit = ?7 AND session_minutes = ?8
       AND price_pence = ?9 AND joining_fee_pence = ?10 AND min_quantity = ?11 AND max_quantity = ?12 AND created_at > ?15)`,
  ).bind(crypto.randomUUID(), ptId, slug, input.name, input.suits, input.cadence, input.sessionsPerUnit, input.sessionMinutes, input.pricePence, input.joiningFeePence, input.minQuantity, input.maxQuantity, at, at,
    new Date(now.getTime() - 10 * 60_000).toISOString()).run(); // a second tap within ten minutes is the same plan
}
/** The slug never changes, so links and saved selections keep working. */
export async function updatePlan(db: D1Database, ptId: string, id: string, input: PlanInput, now: Date) {
  await db.prepare(
    `UPDATE client_plans SET name = ?, suits = ?, cadence = ?, sessions_per_unit = ?, session_minutes = ?, price_pence = ?,
     joining_fee_pence = ?, min_quantity = ?, max_quantity = ?, updated_at = ? WHERE id = ? AND pt_id = ?`,
  ).bind(input.name, input.suits, input.cadence, input.sessionsPerUnit, input.sessionMinutes, input.pricePence, input.joiningFeePence, input.minQuantity, input.maxQuantity, now.toISOString(), id, ptId).run();
}
export async function setPlanArchived(db: D1Database, ptId: string, id: string, archivedAt: string | null) {
  await db.prepare("UPDATE client_plans SET archived_at = ? WHERE id = ? AND pt_id = ?").bind(archivedAt, id, ptId).run();
}
export async function getEntitlement(db: D1Database, ptId: string): Promise<Entitlement | null> {
  const r = await db.prepare("SELECT * FROM pt_entitlements WHERE pt_id = ?").bind(ptId)
    .first<{ tier_key: string; seats: number; overage_blocks: number; billing_cadence: "monthly" | "annual"; effective_from: string }>();
  return r && { tierKey: r.tier_key, seats: r.seats, overageBlocks: r.overage_blocks, billingCadence: r.billing_cadence, effectiveFrom: r.effective_from };
}
