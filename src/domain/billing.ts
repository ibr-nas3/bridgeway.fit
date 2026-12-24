import { platformBilling, type Tier } from "../config.ts";
import type { Entitlement } from "./types.ts";

export const findTier = (key: string): Tier | undefined => platformBilling.tiers.find((tier) => tier.key === key);

function requireTier(key: string): Tier {
  const tier = findTier(key);
  if (!tier) throw new Error(`Unknown platform tier: ${key}`);
  return tier;
}

export function activePlanCap(e: Pick<Entitlement, "tierKey" | "overageBlocks">): number {
  return requireTier(e.tierKey).activePlanCap + e.overageBlocks * platformBilling.overageBlock.plans;
}

export function blocksNeeded(tier: Tier, activePlans: number): number {
  return Math.ceil(Math.max(0, activePlans - tier.activePlanCap) / platformBilling.overageBlock.plans);
}

export interface PlatformBill {
  tierKey: string;
  lineItems: { label: string; quantity: number; unitPence: number; totalPence: number }[];
  cadence: "monthly" | "annual";
  recurringPence: number;
  onboardingPence: number;
  firstPaymentPence: number;
  annualSavingPence: number;
}
type BillInput = Pick<Entitlement, "tierKey" | "seats" | "overageBlocks" | "billingCadence">;

/** What a PT would pay Bridgeway. Client plan prices are deliberately not an input. */
export function platformBill(input: BillInput, onboardingPence = platformBilling.onboardingFeePence): PlatformBill | null {
  const tier = requireTier(input.tierKey);
  if (!Number.isSafeInteger(input.seats) || input.seats < 1) return null;
  if (!Number.isSafeInteger(input.overageBlocks) || input.overageBlocks < 0) return null;
  const extraSeats = Math.max(0, input.seats - tier.includedSeats);
  if (extraSeats > 0 && tier.extraSeatMonthlyPence === null) return null;

  const months = input.billingCadence === "annual" ? platformBilling.annualMonthsCharged : 1;
  const line = (label: string, quantity: number, monthly: number) =>
    ({ label, quantity, unitPence: monthly * months, totalPence: monthly * months * quantity });
  const lineItems = [line(tier.name, 1, tier.monthlyPence)];
  if (extraSeats) lineItems.push(line("Extra PT seat", extraSeats, tier.extraSeatMonthlyPence!));
  if (input.overageBlocks) lineItems.push(line(`Extra ${platformBilling.overageBlock.plans} active rehab plans`, input.overageBlocks, platformBilling.overageBlock.monthlyPence));

  const recurringPence = lineItems.reduce((sum, item) => sum + item.totalPence, 0);
  return {
    tierKey: tier.key,
    lineItems,
    cadence: input.billingCadence,
    recurringPence,
    onboardingPence,
    firstPaymentPence: recurringPence + onboardingPence,
    annualSavingPence: input.billingCadence === "annual" ? (recurringPence / months) * (12 - months) : 0,
  };
}

/** Every tier that fits, cheapest first, adding overage blocks where needed. */
export function compareTiers(seats: number, activePlans: number, billingCadence: "monthly" | "annual") {
  return platformBilling.tiers
    .map((tier) => {
      const overageBlocks = blocksNeeded(tier, activePlans);
      return { tier, overageBlocks, bill: platformBill({ tierKey: tier.key, seats, overageBlocks, billingCadence }) };
    })
    .filter((option): option is typeof option & { bill: PlatformBill } => option.bill !== null)
    .sort((a, b) => a.bill.recurringPence - b.bill.recurringPence);
}
