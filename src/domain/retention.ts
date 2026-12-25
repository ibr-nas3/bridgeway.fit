import { shortDate } from "./dates.ts";

/** How long things are kept. The privacy page and docs/adr/0005 say the same, so change them together. */
export const KEEP = {
  /** Check-ins after a client withdraws consent. */ withdrawnDays: 30,
  /** The PT's own plan and notes after a client deletes their account. */ leftDays: 30,
  /** An archived rehab plan, with its notes and check-ins. */ archivedMonths: 12,
  /** What people say about the app. */ feedbackMonths: 12,
  /** Sign-ins and links, once they have stopped working. */ deadLinkDays: 30,
  /** Proof that a client agreed. */ consentYears: 6,
} as const;

const DAY = 86_400_000;
export const plusDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY).toISOString();
/** The same day of the month, or the last day of a shorter month. */
export function plusMonths(iso: string, months: number): string {
  const d = new Date(iso);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.toISOString();
}

/** What happens to check-ins after consent is withdrawn. It doesn't claim they are gone, because clean-up stops while Bridgeway is off. */
export function withdrawnText(whose: "yours" | "theirs", withdrawnAt: string, now: Date): string {
  const goes = plusDays(withdrawnAt, KEEP.withdrawnDays), day = shortDate(goes, now);
  const what = whose === "yours" ? "The ones you've sent" : "Their check-ins";
  return Date.parse(goes) <= now.getTime() ? `${what} were due to be deleted on ${day}.` : `${what} will be deleted on ${day} unless ${whose === "yours" ? "you" : "they"} agree again.`;
}

/** When a rehab plan will be deleted, or null while it is in use. */
export function planDeletedAt(plan: { archivedAt: string | null; keptUntil: string | null }): string | null {
  const dates = [plan.archivedAt && plusMonths(plan.archivedAt, KEEP.archivedMonths), plan.keptUntil];
  return dates.filter((d) => d !== null).sort()[0] ?? null;
}
