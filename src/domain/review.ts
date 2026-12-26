import { addDays, ukDay, weekOf } from "./dates.ts";
import type { CheckIn, RehabPlan } from "./types.ts";
import { SYMPTOMS } from "./validation.ts";

/** Symptom tags that are always marked for review. */
const REVIEW_SYMPTOMS: readonly (keyof typeof SYMPTOMS)[] = ["swelling", "sharp_pain", "pins_needles"];

/** Points a PT may want to look at: the PT's own limits, plus answers that are always marked. They give no advice. */
export function reviewReasons(c: Pick<CheckIn, "method" | "answers" | "painCap">): string[] {
  const reasons: string[] = [];
  if (c.method === "flare_up") reasons.push(`Flare-up, pain ${c.answers.pain}`);
  else if (typeof c.answers.pain === "number" && c.answers.pain > c.painCap) reasons.push(`Pain ${c.answers.pain}, above ${c.painCap}`);
  if (typeof c.answers.completion === "number" && c.answers.completion < 50) reasons.push("Did less than half");
  if (c.method === "pulse") {
    if (c.answers.pain === "more") reasons.push("More pain than last time");
    if (c.answers.ready === "no") reasons.push("Not ready for the next session");
  }
  if (c.method === "symptoms" && Array.isArray(c.answers.tags)) {
    const { tags } = c.answers;
    reasons.push(...REVIEW_SYMPTOMS.filter((tag) => tags.includes(tag)).map((tag) => SYMPTOMS[tag]));
  }
  return reasons;
}
/** Most check-ins one rehab plan takes in any 24 hours, so a PT's pages stay quick to open. */
export const CHECK_INS_A_DAY = 30;

/** Anything marked, or anything a client took the time to write, waits for the PT. */
export const needsLook = (c: Pick<CheckIn, "method" | "answers" | "painCap" | "note">) => reviewReasons(c).length > 0 || c.note !== "";

/**
 * Check-ins still waiting for the PT. Only the PT clears one, by marking it as looked at or replying to it.
 * Flare-ups come first because the client raised them, then other marked check-ins, then written notes. The
 * longest wait comes first in each. The order is not a judgement about which symptom is worse.
 */
export function openCheckIns(checkIns: readonly CheckIn[]): CheckIn[] {
  const rank = (c: CheckIn) => (c.method === "flare_up" ? 0 : reviewReasons(c).length ? 1 : 2);
  return checkIns.filter((c) => !c.lookedAt && needsLook(c)).sort((a, b) => rank(a) - rank(b) || a.loggedAt.localeCompare(b.loggedAt));
}

/** Counts whole UK days from the last one logged, but never from before the plan existed. */
function dueAfter(plan: RehabPlan, lastAt: string | null | undefined): string {
  const from = [plan.startDate, ukDay(new Date(lastAt ?? plan.createdAt))].sort().at(-1)!;
  return addDays(from, plan.checkInEveryDays);
}
const lastOf = (checkIns: readonly CheckIn[]) => checkIns.map((c) => c.loggedAt).sort().at(-1) ?? null;
/** When the next regular check-in is due. `checkIns` may be in any order. */
export const nextDue = (plan: RehabPlan, checkIns: readonly CheckIn[]) => dueAfter(plan, lastOf(checkIns.filter((c) => c.method === "questionnaire")));

export interface ClientStatus {
  kind: "withdrawn" | "review" | "note" | "late" | "setup" | "ok" | "archived"; label: string;
  /** The check-in to look at first. */ item: CheckIn | null; openCount: number;
  /** Nothing of any kind for longer than the plan's interval. */ isQuiet: boolean; lastHeardAt: string | null; /** When something was next expected from them. */ dueAt: string;
}

/** Where a rehab plan stands today. It says what was logged and does not judge how a client is recovering. */
export function clientStatus(plan: RehabPlan, checkIns: readonly CheckIn[], now: Date, lastHeardAt = lastOf(checkIns), hasExercises = true): ClientStatus {
  const open = openCheckIns(checkIns);
  const item = open[0] ?? null;
  const dueAt = dueAfter(plan, lastHeardAt);
  const isQuiet = !plan.archivedAt && ukDay(new Date(dueAt)) < ukDay(now);
  const rest = { item, openCount: open.length, isQuiet, lastHeardAt, dueAt };
  if (plan.archivedAt) return { kind: "archived", label: "Archived", ...rest };
  // Their check-ins are hidden, so it cannot say whether anything was waiting. Archiving the plan clears it.
  if (plan.withdrawnAt) return { kind: "withdrawn", label: "Consent withdrawn", ...rest };
  if (item) {
    const reason = reviewReasons(item)[0];
    return { kind: reason ? "review" : "note", label: reason ?? "Left a note", ...rest };
  }
  // A plan with nothing on it is the PT's to finish, not a client who is late or up to date.
  if (!hasExercises) return { kind: "setup", label: "Needs exercises", ...rest };
  if (isQuiet) return { kind: "late", label: "Check-in late", ...rest };
  return { kind: "ok", label: plan.startDate > ukDay(now) ? "Not started" : "Up to date", ...rest };
}

const ORDER = { review: 0, withdrawn: 1, note: 2, late: 3, setup: 4, ok: 5, archived: 6 } as const;
/** Most urgent first, then the longest wait. Clients with the same standing keep their name order. */
export function byUrgency(a: { status: ClientStatus }, b: { status: ClientStatus }): number {
  const flare = (s: ClientStatus) => (s.item?.method === "flare_up" ? 0 : 1);
  const waiting = (s: ClientStatus) => (s.kind === "late" ? s.lastHeardAt : s.item?.loggedAt) ?? "";
  return ORDER[a.status.kind] - ORDER[b.status.kind] || flare(a.status) - flare(b.status) || waiting(a.status).localeCompare(waiting(b.status));
}

/** The week a note written now belongs to, within what the database allows. */
export const currentWeek = (plan: RehabPlan, now: Date) => Math.min(104, weekOf(plan.startDate, now));
