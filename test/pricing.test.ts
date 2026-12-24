import { describe, expect, it } from "vitest";
import { samplePt } from "../src/config.ts";
import { formatPence, parsePounds, penceToInput } from "../src/domain/money.ts";
import { quotePlan } from "../src/domain/pricing.ts";
import type { ClientPlan } from "../src/domain/types.ts";

const plans: ClientPlan[] = samplePt.plans.map((p) => ({ ...p, id: p.slug, ptId: "a", ptSlug: "example-pt", isExample: true, archivedAt: null }));
const [monthly, yearly, payg] = plans as [ClientPlan, ClientPlan, ClientPlan];
const quote = (plan: ClientPlan, quantity = 1, siblings = plans) => {
  const r = quotePlan(plan, quantity, siblings);
  if (!r.ok) throw new Error(r.error);
  return r.quote;
};

describe("client plan pricing", () => {
  it("adds the joining fee to the first payment only", () => {
    const q = quote(monthly);
    expect(q.lineItems.map((l) => [l.kind, l.totalPence])).toEqual([["plan", 18000], ["joining_fee", 4900]]);
    expect(q.firstPaymentPence).toBe(22900);
    expect(q.renewal).toEqual({ amountPence: 18000, cadence: "monthly" });
    expect(quote(yearly).firstPaymentPence).toBe(184900);
    expect(quote(yearly).renewal).toEqual({ amountPence: 180000, cadence: "yearly" });
  });
  it("derives the price per session and savings", () => {
    expect(quote(monthly).perSession).toEqual({ pence: 4500, isExact: true });
    expect(quote(yearly).perSession).toEqual({ pence: 3750, isExact: true });
    expect(quote(yearly).saving).toMatchObject({ pence: 36000, comparedWith: "Example Monthly", period: "year" });
    expect(quote(monthly).saving).toMatchObject({ pence: 2000, comparedWith: "Example Pay as you go", period: "month" });
  });
  it("follows a PT's price change", () => {
    const dearer = { ...monthly, pricePence: 20000 };
    expect(quote(yearly, 1, [dearer, yearly]).saving?.pence).toBe(60000);
    expect(quote({ ...monthly, pricePence: 10000, sessionsPerUnit: 3 }).perSession).toEqual({ pence: 3333, isExact: false });
  });
  it("claims no saving unless plans are like for like", () => {
    expect(quote(yearly, 1, [{ ...monthly, sessionsPerUnit: 3 }]).saving).toBeNull();
    expect(quote(yearly, 1, [{ ...monthly, sessionMinutes: 45 }]).saving).toBeNull();
    expect(quote(yearly, 1, [{ ...monthly, ptId: "b" }]).saving).toBeNull();
    expect(quote(yearly, 1, [{ ...monthly, archivedAt: "2026-01-01" }]).saving).toBeNull();
    expect(quote(yearly, 1, [{ ...monthly, pricePence: 15000 }]).saving).toBeNull();
    expect(quote(yearly, 1, [monthly, { ...monthly, name: "Cheaper", pricePence: 16000 }]).saving).toMatchObject({ pence: 12000, comparedWith: "Cheaper" });
  });
  it("claims no saving that a bigger joining fee takes back in the first year", () => {
    expect(quote({ ...monthly, joiningFeePence: 0 }).saving).toMatchObject({ pence: 2000, isBeforeFee: false });
    expect(quote({ ...monthly, joiningFeePence: 4900 }).saving).toMatchObject({ pence: 2000, isBeforeFee: true });
    expect(quote({ ...monthly, joiningFeePence: 24000 }).saving).toBeNull();
  });
  it("prices pay as you go by quantity with no fee or renewal", () => {
    const q = quote(payg, 10);
    expect(q).toMatchObject({ firstPaymentPence: 50000, totalSessions: 10, renewal: null, saving: null });
    expect(q.lineItems).toHaveLength(1);
  });
  it("enforces each plan's own limits", () => {
    for (const n of [0, 11, -1, 1.5, NaN, Infinity]) expect(quotePlan(payg, n).ok).toBe(false);
    expect(quotePlan(monthly, 2).ok).toBe(false);
    expect(quotePlan({ ...payg, minQuantity: 5, maxQuantity: 20 }, 4).ok).toBe(false);
    expect(quotePlan({ ...payg, minQuantity: 5, maxQuantity: 20 }, 20).ok).toBe(true);
  });
});

describe("money", () => {
  it("reads and shows pounds without rounding errors", () => {
    expect(parsePounds("1,800")).toBe(180000);
    expect(parsePounds("£19.99")).toBe(1999);
    expect(parsePounds("0.29")).toBe(29);
    expect(parsePounds("45.5")).toBe(4550);
    for (const bad of ["", "-5", "1e3", "1.999", "18,00", "abc"]) expect(parsePounds(bad)).toBeNull();
    expect(formatPence(180000)).toBe("£1,800");
    expect(formatPence(3750)).toBe("£37.50");
    expect(parsePounds(penceToInput(4905))).toBe(4905);
  });
});
