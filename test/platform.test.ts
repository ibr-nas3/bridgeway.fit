import { describe, expect, it } from "vitest";
import { canEditPlan, canStartPlan, caseloadStatus, isActive, type PlanActivity } from "../src/domain/caseload.ts";
import { activePlanCap, blocksNeeded, compareTiers, findTier, platformBill } from "../src/domain/billing.ts";
import type { Entitlement } from "../src/domain/types.ts";

const DAY = 86_400_000;
const now = new Date("2026-06-15T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
const plan = (days: number[], archivedDaysAgo?: number): PlanActivity =>
  ({ id: crypto.randomUUID(), archivedAt: archivedDaysAgo === undefined ? null : ago(archivedDaysAgo), activityAt: days.map(ago) });
const many = (n: number, days: number[]) => Array.from({ length: n }, () => plan(days));
const solo: Entitlement = { tierKey: "solo", seats: 1, overageBlocks: 0, billingCadence: "monthly", effectiveFrom: ago(365) };

describe("active rehab plans", () => {
  it("needs activity in the last 30 days, edge included", () => {
    expect(isActive(plan([30]), now)).toBe(true);
    expect(isActive(plan([30 + 1 / DAY]), now)).toBe(false);
    expect(isActive(plan([]), now)).toBe(false);
    expect(isActive(plan([-1]), now)).toBe(false);
    expect(isActive(plan([1], 0), now)).toBe(false);
  });
});

describe("cap and grace buffer", () => {
  it("is within the cap at exactly 15", () => {
    expect(caseloadStatus(many(15, [1]), solo, now)).toEqual({ activeCount: 15, cap: 15, state: "within", graceEndsAt: null });
  });
  it("starts 14 days when the caseload goes over, and ends exactly then", () => {
    const base = many(15, [20, 1]);
    const s = caseloadStatus([...base, plan([13])], solo, now);
    expect(s).toMatchObject({ activeCount: 16, state: "grace", graceEndsAt: ago(-1) });
    expect(caseloadStatus([...base, plan([14])], solo, now).state).toBe("over");
    expect(caseloadStatus([...base, plan([14 - 1 / DAY])], solo, now).state).toBe("grace");
  });
  it("measures from when the count crossed the cap, not from later additions", () => {
    expect(caseloadStatus([...many(15, [25, 1]), plan([16]), plan([2])], solo, now).state).toBe("over");
  });
  it("restarts after the caseload has dropped back under", () => {
    // Over from day 25, back to 15 on day 10 when one was archived, over again on day 3.
    const s = caseloadStatus([...many(15, [28, 1]), plan([25], 10), plan([3])], solo, now);
    expect(s).toMatchObject({ activeCount: 16, state: "grace", graceEndsAt: ago(-11) });
  });
  it("treats a lapse and return as new activity", () => {
    expect(caseloadStatus([...many(15, [28, 1]), plan([50, 5])], solo, now)).toMatchObject({ state: "grace", graceEndsAt: ago(-9) });
  });
  it("gives a fresh buffer after a tier change", () => {
    const plans = many(20, [25, 1]);
    expect(caseloadStatus(plans, solo, now).state).toBe("over");
    expect(caseloadStatus(plans, { ...solo, effectiveFrom: ago(2) }, now)).toMatchObject({ state: "grace", graceEndsAt: ago(-12) });
  });
  it("raises the cap by 10 for each block", () => {
    expect(activePlanCap({ ...solo, overageBlocks: 2 })).toBe(35);
    expect(caseloadStatus(many(20, [25, 1]), { ...solo, overageBlocks: 1 }, now).state).toBe("within");
  });
  it("after grace, keeps active plans editable and holds back only new ones", () => {
    const dormant = plan([45]);
    const plans = [...many(16, [20, 1]), dormant];
    const over = caseloadStatus(plans, solo, now);
    expect(over.state).toBe("over");
    expect(canStartPlan(over)).toBe(false);
    expect(canEditPlan(plans[0]!, over, now)).toBe("ok");
    expect(canEditPlan(dormant, over, now)).toBe("over_cap");
    const within = caseloadStatus(many(3, [1]), solo, now);
    expect(canEditPlan(dormant, within, now)).toBe("ok");
    expect(canEditPlan(plan([1], 0), within, now)).toBe("archived");
  });
});

describe("platform bill", () => {
  const bill = (tierKey: string, seats = 1, overageBlocks = 0, billingCadence: "monthly" | "annual" = "monthly", fee?: number) =>
    platformBill({ tierKey, seats, overageBlocks, billingCadence }, fee);
  it("charges the flat tier price", () => {
    expect(["solo", "growing", "clinic"].map((k) => bill(k)?.recurringPence)).toEqual([2900, 5900, 11900]);
  });
  it("includes three clinic seats, then charges for each extra", () => {
    expect(bill("clinic", 3)?.recurringPence).toBe(11900);
    expect(bill("clinic", 5)?.recurringPence).toBe(16900);
    expect(bill("solo", 2)).toBeNull();
    expect(bill("clinic", 0)).toBeNull();
  });
  it("adds blocks, annual billing and onboarding", () => {
    expect(bill("solo", 1, 2)?.recurringPence).toBe(5900);
    expect(bill("solo", 1, -1)).toBeNull();
    expect(bill("clinic", 4, 1, "annual", 9900)).toMatchObject({ recurringPence: 159000, firstPaymentPence: 168900, annualSavingPence: 31800 });
  });
  it("rounds blocks up", () => {
    const t = findTier("solo")!;
    expect([15, 16, 25, 26].map((n) => blocksNeeded(t, n))).toEqual([0, 1, 1, 2]);
  });
  it("lists the lowest cost first and drops tiers without enough seats", () => {
    expect(compareTiers(1, 20, "monthly").map((o) => [o.tier.key, o.bill.recurringPence])).toEqual([["solo", 4400], ["growing", 5900], ["clinic", 11900]]);
    expect(compareTiers(1, 40, "monthly")[0]?.tier.key).toBe("growing");
    expect(compareTiers(2, 5, "monthly").map((o) => o.tier.key)).toEqual(["clinic"]);
  });
  it("rejects an unknown tier", () => expect(() => bill("gold")).toThrow());
});
