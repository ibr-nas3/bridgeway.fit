import type { Exercise, RehabPlan } from "./types.ts";

export const dose = (x: Pick<Exercise, "sets" | "reps">) => `${x.sets} ${x.sets === 1 ? "set" : "sets"} of ${x.reps}`;

/** What a save changed on an exercise, in words a client can read. Empty when the client has nothing new to do. */
export function exerciseChange(before: Exercise, after: Pick<Exercise, "sets" | "reps" | "tempo" | "status">): string {
  const said: string[] = [];
  if (after.status !== before.status) said.push(after.status === "paused" ? "Paused for now." : after.status === "removed" ? "Taken out." : "Back on your plan.");
  if (dose(after) !== dose(before)) said.push(`Was ${dose(before)}, now ${dose(after)}.`);
  if (after.tempo !== before.tempo) said.push(after.tempo ? `Speed is now ${after.tempo}.` : "No set speed.");
  return said.join(" ");
}
const times = (n: number) => `${n} ${n === 1 ? "session" : "sessions"} a week`;
const every = (days: number) => (days === 1 ? "every day" : `every ${days} days`);
/** What a save changed about the plan itself that a client needs to know. */
export function planChange(before: RehabPlan, after: Pick<RehabPlan, "painCap" | "sessionsPerWeek" | "checkInEveryDays">): string {
  const said: string[] = [];
  if (after.painCap !== before.painCap) said.push(`Your pain limit was ${before.painCap}, now ${after.painCap} out of 10.`);
  if (after.sessionsPerWeek !== before.sessionsPerWeek) said.push(`Was ${times(before.sessionsPerWeek)}, now ${times(after.sessionsPerWeek)}.`);
  if (after.checkInEveryDays !== before.checkInEveryDays) said.push(`Your regular check-in was ${every(before.checkInEveryDays)}, now ${every(after.checkInEveryDays)}.`);
  return said.join(" ");
}
