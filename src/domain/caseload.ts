import { platformBilling } from "../config.ts";
import type { Entitlement } from "./types.ts";
import { activePlanCap } from "./billing.ts";

const DAY = 86_400_000;

/** `activityAt` holds the times annotations and check-ins were logged. */
export interface PlanActivity { id: string; archivedAt: string | null; activityAt: string[] }

export function isActive(plan: PlanActivity, now: Date): boolean {
  if (plan.archivedAt && Date.parse(plan.archivedAt) <= now.getTime()) return false;
  const oldest = now.getTime() - platformBilling.activeWindowDays * DAY;
  return plan.activityAt.some((at) => { const t = Date.parse(at); return t >= oldest && t <= now.getTime(); });
}

export interface CaseloadStatus {
  activeCount: number;
  cap: number;
  /** within: at or under the cap. grace: over, with time left. over: grace has run out. */
  state: "within" | "grace" | "over";
  graceEndsAt: string | null;
}

export function caseloadStatus(plans: readonly PlanActivity[], entitlement: Entitlement, now: Date): CaseloadStatus {
  const cap = activePlanCap(entitlement);
  const activeCount = plans.filter((plan) => isActive(plan, now)).length;
  if (activeCount <= cap) return { activeCount, cap, state: "within", graceEndsAt: null };
  // A tier change starts a fresh buffer, so a downgrade never locks a PT out at once.
  const since = Math.max(overCapSince(plans, cap, now.getTime()), Date.parse(entitlement.effectiveFrom));
  const graceEnds = since + platformBilling.graceDays * DAY;
  return { activeCount, cap, state: now.getTime() < graceEnds ? "grace" : "over", graceEndsAt: new Date(graceEnds).toISOString() };
}

/** Replays when each plan was active and returns when the caseload last rose above the cap. */
function overCapSince(plans: readonly PlanActivity[], cap: number, now: number): number {
  const window = platformBilling.activeWindowDays * DAY + 1; // the 30-day edge is inclusive
  const changes: { at: number; by: 1 | -1 }[] = [];
  for (const plan of plans) {
    const archived = plan.archivedAt ? Date.parse(plan.archivedAt) : Infinity;
    const times = plan.activityAt.map((at) => Date.parse(at)).filter((t) => t <= now && t < archived).sort((a, b) => a - b);
    let start: number | null = null;
    let end = 0;
    const close = () => { if (start !== null) changes.push({ at: start, by: 1 }, { at: Math.min(end, archived), by: -1 }); };
    for (const t of times) {
      if (start === null || t > end) { close(); start = t; }
      end = t + window;
    }
    close();
  }
  // At the same instant, count arrivals first so a straight handover does not reset the buffer.
  changes.sort((a, b) => a.at - b.at || b.by - a.by);
  let count = 0;
  let since = now;
  for (const change of changes) {
    if (change.at > now) break;
    count += change.by;
    if (change.by === 1 && count === cap + 1) since = change.at;
  }
  return since;
}

/**
 * Archived plans are always read-only. Plans already active stay editable whatever the
 * cap says; only work that would add another active plan stops once grace has run out.
 */
export function canEditPlan(plan: PlanActivity, status: CaseloadStatus, now: Date): "ok" | "archived" | "over_cap" {
  if (plan.archivedAt) return "archived";
  return isActive(plan, now) || status.state !== "over" ? "ok" : "over_cap";
}
export const canStartPlan = (status: CaseloadStatus) => status.state !== "over";
