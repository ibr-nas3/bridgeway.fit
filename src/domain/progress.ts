import { shortDate, weekOf } from "./dates.ts";
import { reviewReasons } from "./review.ts";
import type { CheckIn, RehabPlan } from "./types.ts";

/** `position` runs from 0 to 1 across the weeks shown. */
export interface PainPoint { at: number; position: number; week: number; pain: number; isFlareUp: boolean }
export interface Progress { points: PainPoint[]; summary: string | null; /** Scores exist, but from before the weeks shown. */ hasOlderScores: boolean; isWindowed: boolean; weeks: { week: number; logged: boolean }[] }

const MAX_WEEKS = 8;
const WEEK = 7 * 86_400_000;
const hasScore = (c: CheckIn) => (c.method === "questionnaire" || c.method === "flare_up") && typeof c.answers.pain === "number";

/**
 * What a client has logged over the last eight weeks. The summary compares the first and latest regular
 * check-ins shown, whichever way they went, and never predicts anything. It never reports a trend over the
 * top of a newer flare-up or marked check-in: someone who has just said they are hurt must not read "pain down".
 */
export function progressOf(plan: RehabPlan, checkIns: readonly CheckIn[], now: Date): Progress {
  const current = weekOf(plan.startDate, plan.archivedAt ? new Date(plan.archivedAt) : now);
  const from = Math.max(1, current - MAX_WEEKS + 1);
  const start = Date.parse(plan.startDate) + (from - 1) * WEEK;
  const span = (current - from + 1) * WEEK;
  const recent = checkIns
    .map((c) => ({ c, at: Date.parse(c.loggedAt), week: weekOf(plan.startDate, new Date(c.loggedAt)) }))
    .filter((x) => x.week >= from)
    .sort((a, b) => a.at - b.at);
  const points = recent.flatMap(({ c, at, week }): PainPoint[] =>
    hasScore(c) ? [{ at, position: Math.min(1, Math.max(0, (at - start) / span)), week, pain: c.answers.pain as number, isFlareUp: c.method === "flare_up" }] : []);
  const lastPoint = points.at(-1);
  const markedSince = recent.some(({ c, at }) => at > (lastPoint?.at ?? 0) && reviewReasons(c).length > 0);
  const on = (at: number) => shortDate(new Date(at).toISOString(), now);
  const summary = lastPoint?.isFlareUp ? `Flare-up on ${on(lastPoint.at)}: pain ${lastPoint.pain} out of 10`
    : lastPoint && markedSince ? `Pain ${lastPoint.pain} out of 10 on ${on(lastPoint.at)}`
    : summarise(points.filter((p) => !p.isFlareUp));
  const logged = new Set(recent.map((x) => x.week));
  return {
    points,
    summary,
    hasOlderScores: points.length === 0 && checkIns.some(hasScore),
    isWindowed: from > 1,
    weeks: Array.from({ length: current - from + 1 }, (_, i) => ({ week: from + i, logged: logged.has(from + i) })),
  };
}

function summarise(regular: PainPoint[]): string | null {
  const first = regular[0];
  const last = regular.at(-1);
  if (!first || !last || first === last) return null;
  if (first.pain === last.pain) return `Pain at ${last.pain} out of 10, the same as week ${first.week}`;
  return `Pain ${last.pain < first.pain ? "down" : "up"} from ${first.pain} to ${last.pain} since week ${first.week}`;
}
