import type { Cadence, ClientPlan } from "./types.ts";

export interface LineItem {
  kind: "plan" | "joining_fee";
  label: string;
  unitPence: number;
  quantity: number;
  totalPence: number;
}
export interface Quote {
  quantity: number;
  lineItems: LineItem[];
  firstPaymentPence: number;
  /** null when the plan does not renew. */
  renewal: { amountPence: number; cadence: Exclude<Cadence, "payg"> } | null;
  totalSessions: number;
  /** Excludes the joining fee. `isExact` is false when the figure is rounded to a penny. */
  perSession: { pence: number; isExact: boolean };
  saving: { pence: number; comparedWith: string; period: "year" | "month"; /** This plan has the higher joining fee, so the saving must say so. */ isBeforeFee: boolean } | null;
}
export type QuoteResult = { ok: true; quote: Quote } | { ok: false; error: "quantity" };

/**
 * The only place client prices are worked out. `siblings` are the same PT's
 * active plans, used to find a like-for-like saving.
 */
export function quotePlan(plan: ClientPlan, quantity: number, siblings: readonly ClientPlan[] = []): QuoteResult {
  if (!Number.isSafeInteger(quantity) || quantity < plan.minQuantity || quantity > plan.maxQuantity) {
    return { ok: false, error: "quantity" };
  }
  const planTotal = plan.pricePence * quantity;
  const lineItems: LineItem[] = [
    { kind: "plan", label: plan.name, unitPence: plan.pricePence, quantity, totalPence: planTotal },
  ];
  if (plan.joiningFeePence > 0) {
    lineItems.push({ kind: "joining_fee", label: "One-off joining fee", unitPence: plan.joiningFeePence, quantity: 1, totalPence: plan.joiningFeePence });
  }
  const totalSessions = plan.sessionsPerUnit * quantity;
  return {
    ok: true,
    quote: {
      quantity,
      lineItems,
      firstPaymentPence: lineItems.reduce((sum, item) => sum + item.totalPence, 0),
      renewal: plan.cadence === "payg" ? null : { amountPence: planTotal, cadence: plan.cadence },
      totalSessions,
      perSession: { pence: Math.round(planTotal / totalSessions), isExact: planTotal % totalSessions === 0 },
      saving: likeForLikeSaving(plan, siblings),
    },
  };
}

/** Compares only plans giving the same number and length of sessions, against the cheapest alternative. */
function likeForLikeSaving(plan: ClientPlan, siblings: readonly ClientPlan[]): Quote["saving"] {
  if (plan.cadence === "payg") return null;
  const yearly = plan.cadence === "yearly";
  const best = siblings
    .filter((other) => other.ptId === plan.ptId && !other.archivedAt && other.sessionMinutes === plan.sessionMinutes)
    .filter((other) => (yearly ? other.cadence === "monthly" && other.sessionsPerUnit * 12 === plan.sessionsPerUnit : other.cadence === "payg"))
    .map((other) => ({ name: other.name, cost: other.pricePence * (yearly ? 12 : plan.sessionsPerUnit), fee: other.joiningFeePence }))
    .sort((a, b) => a.cost - b.cost)[0];
  if (!best || best.cost <= plan.pricePence) return null;
  const pence = best.cost - plan.pricePence;
  const extraFee = plan.joiningFeePence - best.fee;
  // No claim at all if the joining fee swallows the first year's saving.
  if (extraFee >= pence * (yearly ? 1 : 12)) return null;
  return { pence, comparedWith: best.name, period: yearly ? "year" : "month", isBeforeFee: extraFee > 0 };
}
