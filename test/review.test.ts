import { describe, expect, it } from "vitest";
import { byUrgency, clientStatus, nextDue, openCheckIns, reviewReasons, type ClientStatus } from "../src/domain/review.ts";
import type { CheckIn, RehabPlan } from "../src/domain/types.ts";

const now = new Date("2026-06-30T12:00:00Z");
const plan = { startDate: "2026-06-01", createdAt: "2026-06-01T09:00:00.000Z", painCap: 4, checkInEveryDays: 7, archivedAt: null } as RehabPlan;
const base = { note: "", painCap: 4, lookedAt: null, answeredBy: null };
const regular = (day: string, pain = 2, more: Partial<CheckIn> = {}): CheckIn =>
  ({ ...base, id: day, method: "questionnaire", loggedAt: `${day}T09:00:00.000Z`, answers: { pain, effort: 5, completion: 100, fatigue: 3, confidence: 6 }, ...more });
const sharp = (day: string, more: Partial<CheckIn> = {}): CheckIn => ({ ...base, id: `s${day}`, method: "symptoms", loggedAt: `${day}T09:00:00.000Z`, answers: { tags: ["sharp_pain"] }, ...more });
const flare = (day: string): CheckIn => ({ ...base, id: `f${day}`, method: "flare_up", loggedAt: `${day}T09:00:00.000Z`, answers: { pain: 3 } });
const recent = regular("2026-06-28");

describe("what waits for the PT", () => {
  it("keeps a marked check-in open until the PT deals with it, however old it is or whatever came after", () => {
    const checkIns = [recent, sharp("2026-06-02")];
    expect(clientStatus(plan, checkIns, now)).toMatchObject({ kind: "review", label: "Sharp pain", openCount: 1 });
    expect(clientStatus(plan, checkIns, new Date("2027-06-30T12:00:00Z")).kind).toBe("review");
    expect(clientStatus(plan, [recent, sharp("2026-06-02", { lookedAt: "2026-06-03T09:00:00.000Z" })], now).kind).toBe("ok");
  });
  it("puts flare-ups first, then other marked check-ins, then notes, longest wait first", () => {
    const note = regular("2026-06-10", 2, { note: "Can I swim?" });
    const open = openCheckIns([recent, sharp("2026-06-27"), note, flare("2026-06-28"), sharp("2026-06-20")]);
    expect(open.map((c) => c.id)).toEqual(["f2026-06-28", "s2026-06-20", "s2026-06-27", "2026-06-10"]);
  });
  it("shows a client who only left a note separately from a marked one", () => {
    expect(clientStatus(plan, [regular("2026-06-28", 2, { note: "Can I swim?" })], now)).toMatchObject({ kind: "note", label: "Left a note" });
  });
  it("judges pain against the cap at the time, not today's", () => {
    expect(reviewReasons(regular("2026-06-28", 5))).toEqual(["Pain 5, above 4"]);
    expect(reviewReasons(regular("2026-06-28", 5, { painCap: 6 }))).toEqual([]);
    expect(clientStatus({ ...plan, painCap: 8 }, [regular("2026-06-28", 5)], now).kind).toBe("review");
  });
});

describe("where a client stands", () => {
  it("is up to date after a recent check-in with nothing marked", () => {
    expect(clientStatus(plan, [recent], now)).toMatchObject({ kind: "ok", label: "Up to date", openCount: 0 });
  });
  it("is late the day after it was due, not on the day", () => {
    expect(nextDue(plan, [regular("2026-06-23")]).slice(0, 10)).toBe("2026-06-30");
    expect(clientStatus(plan, [regular("2026-06-23")], now).kind).toBe("ok");
    expect(clientStatus(plan, [regular("2026-06-22")], now)).toMatchObject({ kind: "late", label: "Check-in late" });
  });
  it("does not call a client late who has been in touch another way", () => {
    const quick: CheckIn = { ...base, id: "p", method: "pulse", loggedAt: "2026-06-29T09:00:00.000Z", answers: { pain: "same", effort: "right", ready: "yes" } };
    expect(clientStatus(plan, [quick, regular("2026-06-10")], now).kind).toBe("ok");
  });
  it("still says when a marked client has gone quiet", () => {
    expect(clientStatus(plan, [sharp("2026-06-05")], now)).toMatchObject({ kind: "review", isQuiet: true, lastHeardAt: "2026-06-05T09:00:00.000Z" });
  });
  it("counts from the start date, or from when the plan was made if that is later", () => {
    expect(clientStatus(plan, [], now).kind).toBe("late");
    expect(clientStatus({ ...plan, createdAt: "2026-06-29T09:00:00.000Z" }, [], now).kind).toBe("ok");
    expect(clientStatus({ ...plan, startDate: "2026-07-06" }, [], now)).toMatchObject({ kind: "ok", label: "Not started" });
  });
  it("counts whole UK days across a clock change", () => {
    const p = { ...plan, startDate: "2026-10-01", createdAt: "2026-10-01T09:00:00.000Z" };
    const late = regular("2026-10-20", 2, { loggedAt: "2026-10-20T23:30:00.000Z" }); // 00:30 on the 21st
    expect(nextDue(p, [late]).slice(0, 10)).toBe("2026-10-28");
  });
  it("puts clients who need a look first and archived ones last", () => {
    const at = (kind: ClientStatus["kind"], item: CheckIn | null = null) => ({ status: { kind, label: "", item, openCount: 0, isQuiet: false, lastHeardAt: null, dueAt: "" } });
    const rows = [at("archived"), at("ok"), at("late"), at("note", recent), at("review", sharp("2026-06-27")), at("review", sharp("2026-06-20")), at("review", flare("2026-06-28"))];
    expect(rows.sort(byUrgency).map((r) => r.status.item?.id ?? r.status.kind)).toEqual(["f2026-06-28", "s2026-06-20", "s2026-06-27", "2026-06-28", "late", "ok", "archived"]);
  });
});
