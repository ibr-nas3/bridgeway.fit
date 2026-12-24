import { describe, expect, it } from "vitest";
import { progressOf } from "../src/domain/progress.ts";
import type { CheckIn, CheckInMethod, RehabPlan } from "../src/domain/types.ts";

const plan = { startDate: "2026-01-05", archivedAt: null, painCap: 4 } as RehabPlan;
const log = (day: string, pain: number | string, method: CheckInMethod = "questionnaire"): CheckIn =>
  ({ id: day + method, method, answers: { pain }, note: "", loggedAt: `${day}T12:00:00.000Z`, painCap: 4, lookedAt: null, answeredBy: null });
const now = new Date("2026-02-02T12:00:00Z"); // week 5

describe("progress", () => {
  it("compares the first and latest regular check-ins, whichever way they went", () => {
    expect(progressOf(plan, [log("2026-01-20", 2), log("2026-01-06", 5)], now).summary).toBe("Pain down from 5 to 2 since week 1");
    expect(progressOf(plan, [log("2026-01-06", 2), log("2026-01-20", 5)], now).summary).toBe("Pain up from 2 to 5 since week 1");
    expect(progressOf(plan, [log("2026-01-06", 3), log("2026-01-20", 3)], now).summary).toBe("Pain at 3 out of 10, the same as week 1");
    expect(progressOf(plan, [log("2026-01-06", 3)], now).summary).toBeNull();
  });
  it("keeps flare-ups on the chart but out of the comparison, and leaves pulse answers off", () => {
    const p = progressOf(plan, [log("2026-01-06", 3), log("2026-01-13", 8, "flare_up"), log("2026-01-14", "more", "pulse"), log("2026-01-20", 2)], now);
    expect(p.points.map((x) => [x.pain, x.isFlareUp])).toEqual([[3, false], [8, true], [2, false]]);
    expect(p.summary).toBe("Pain down from 3 to 2 since week 1");
    expect(p.weeks.map((w) => w.logged)).toEqual([true, true, true, false, false]);
  });
  it("never reports a trend over the top of a newer flare-up or marked check-in", () => {
    const better = [log("2026-01-06", 5), log("2026-01-20", 2)];
    expect(progressOf(plan, [...better, log("2026-01-22", 9, "flare_up")], now).summary).toBe("Flare-up on 22 Jan: pain 9 out of 10");
    expect(progressOf(plan, [...better, log("2026-01-22", "more", "pulse")], now).summary).toBe("Pain 2 out of 10 on 20 Jan");
    expect(progressOf(plan, [...better, log("2026-01-22", "same", "pulse")], now).summary).toBe("Pain down from 5 to 2 since week 1");
  });
  it("shows only the last eight weeks", () => {
    const p = progressOf(plan, [log("2026-01-06", 9), log("2026-03-20", 3)], new Date("2026-03-23T12:00:00Z")); // week 12
    expect(p.weeks.map((w) => w.week)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(p.points).toHaveLength(1);
  });
  it("tells old scores apart from no scores", () => {
    const later = new Date("2026-06-01T12:00:00Z");
    expect(progressOf(plan, [log("2026-01-06", 3)], later)).toMatchObject({ points: [], hasOlderScores: true, isWindowed: true });
    expect(progressOf(plan, [], later).hasOlderScores).toBe(false);
  });
  it("places scores across the weeks shown, up to the current one", () => {
    const [p] = progressOf(plan, [log("2026-01-22", 3)], now).points; // 17.5 days into 35
    expect(p!.position).toBeCloseTo(0.5);
  });
  it("copes with nothing logged", () => expect(progressOf(plan, [], now)).toMatchObject({ points: [], summary: null }));
});
