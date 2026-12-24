/**
 * Every business detail, sample price and platform tier lives here.
 * Anything marked PLACEHOLDER must be replaced before launch.
 * After changing `samplePt`, run the seed script again.
 */
import type { Cadence, CheckInMethod, AnnotationKind } from "./domain/types.ts";

export const business = {
  name: "Bridgeway",
  description: "A platform for rehab personal trainers and their clients.",
  mission: {
    lead: "Too many people are left to recover alone.",
    rest: "Bridgeway makes it easier to reach a professional who knows your plan, notices how you're doing and changes it when you need them to.",
  },
  domain: "bridgeway.fit",
  locale: "en-GB",
  currency: "GBP",
  timeZone: "Europe/London",
  email: "hello@bridgeway.example", // PLACEHOLDER: .example addresses do not receive mail
  phone: { display: "020 7946 0000", isPlaceholder: true }, // PLACEHOLDER: Ofcom number reserved for drama use
  address: "Business address to be added", // PLACEHOLDER
  legalEntity: "Legal entity name to be added", // PLACEHOLDER
  hours: [
    { label: "Monday to Friday", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "06:00", closes: "21:00", display: "6am to 9pm" },
    { label: "Saturday", days: ["Saturday"], opens: "08:00", closes: "14:00", display: "8am to 2pm" },
    { label: "Sunday", days: ["Sunday"], opens: null, closes: null, display: "Closed" },
  ],
} as const;

/** PLACEHOLDER profiles. Add only names, roles and qualifications you have checked. */
export const team = [
  { name: "Trainer name to be added", role: "Role to be added", qualifications: "Qualifications and registration to be added" },
  { name: "Clinician name to be added", role: "Role to be added", qualifications: "Qualifications and registration to be added" },
] as const;

export interface Tier {
  key: string;
  name: string;
  suits: string;
  monthlyPence: number;
  includedSeats: number;
  activePlanCap: number;
  /** null means seats cannot be added on this tier. */
  extraSeatMonthlyPence: number | null;
}

/** PLACEHOLDER platform prices, in pence. What a PT pays Bridgeway. */
export const platformBilling = {
  arePlaceholders: true,
  tiers: [
    { key: "solo", name: "Solo PT", suits: "One PT with a smaller caseload", monthlyPence: 2900, includedSeats: 1, activePlanCap: 15, extraSeatMonthlyPence: null },
    { key: "growing", name: "Growing PT", suits: "One PT with a fuller caseload", monthlyPence: 5900, includedSeats: 1, activePlanCap: 40, extraSeatMonthlyPence: null },
    { key: "clinic", name: "Clinic / Team", suits: "Several PTs working together", monthlyPence: 11900, includedSeats: 3, activePlanCap: 100, extraSeatMonthlyPence: 2500 },
  ] satisfies Tier[] as Tier[],
  overageBlock: { plans: 10, monthlyPence: 1500 },
  /** Annual billing charges this many months for twelve. */
  annualMonthsCharged: 10,
  onboardingFeePence: 0,
  activeWindowDays: 30,
  graceDays: 14,
};

interface SamplePlan {
  slug: string; name: string; suits: string; cadence: Cadence;
  sessionsPerUnit: number; sessionMinutes: number; pricePence: number;
  joiningFeePence: number; minQuantity: number; maxQuantity: number;
}
interface SampleRehabPlan {
  id: string; clientLabel: string; title: string; goal: string;
  startedDaysAgo: number; sessionsPerWeek: number; painCap: number;
  checkInEveryDays: number; methods: CheckInMethod[];
  exercises: { name: string; sets: number; reps: string; tempo: string }[];
  annotations: { daysAgo: number; week: number; kind: AnnotationKind; exercise: number | null; body: string }[];
  checkIns: { daysAgo: number; method: CheckInMethod; answers: Record<string, unknown>; note: string }[];
}

/** EXAMPLE DATA, loaded into D1 by the seed script. Not a real PT or real clients. */
export const samplePt = {
  id: "pt_example",
  slug: "example-pt",
  displayName: "Example PT",
  entitlement: { tierKey: "solo", seats: 1, overageBlocks: 0, billingCadence: "monthly" },
  plans: [
    { slug: "example-monthly", name: "Example Monthly", suits: "People who want a regular weekly session and the option to review each month.", cadence: "monthly", sessionsPerUnit: 4, sessionMinutes: 60, pricePence: 18000, joiningFeePence: 4900, minQuantity: 1, maxQuantity: 1 },
    { slug: "example-yearly", name: "Example Yearly", suits: "People planning a longer block of rehab who prefer one payment a year.", cadence: "yearly", sessionsPerUnit: 48, sessionMinutes: 60, pricePence: 180000, joiningFeePence: 4900, minQuantity: 1, maxQuantity: 1 },
    { slug: "example-pay-as-you-go", name: "Example Pay as you go", suits: "People with a changing schedule, or who want to try a session first.", cadence: "payg", sessionsPerUnit: 1, sessionMinutes: 60, pricePence: 5000, joiningFeePence: 0, minQuantity: 1, maxQuantity: 10 },
  ] satisfies SamplePlan[] as SamplePlan[],
  rehabPlans: [
    {
      id: "example-a", clientLabel: "Example client A", title: "Knee strength and stairs",
      goal: "Walk up and down two flights of stairs with steady control.",
      startedDaysAgo: 31, sessionsPerWeek: 3, painCap: 4, checkInEveryDays: 7,
      methods: ["questionnaire", "pulse", "symptoms", "flare_up"],
      exercises: [
        { name: "Sit to stand", sets: 3, reps: "8", tempo: "4 seconds down" },
        { name: "Step-up, low step", sets: 3, reps: "6 each side", tempo: "2 up, 2 down" },
        { name: "Heel raise", sets: 2, reps: "12", tempo: "" },
      ],
      annotations: [
        { daysAgo: 30, week: 1, kind: "general", exercise: null, body: "Start with the low step. Rest a day between sessions." },
        { daysAgo: 17, week: 3, kind: "flare_up", exercise: 1, body: "Pain rose after step-ups. Leave them out this week and keep the other two." },
        { daysAgo: 10, week: 4, kind: "swap", exercise: 1, body: "Bring step-ups back at half the reps, holding the rail." },
        { daysAgo: 3, week: 5, kind: "tempo", exercise: 0, body: "Slow the lowering to 4 seconds. Keep the same reps." },
      ],
      checkIns: [
        { daysAgo: 26, method: "questionnaire", answers: { pain: 3, effort: 5, completion: 100, fatigue: 4, confidence: 5 }, note: "" },
        { daysAgo: 19, method: "questionnaire", answers: { pain: 4, effort: 6, completion: 75, fatigue: 5, confidence: 5 }, note: "" },
        { daysAgo: 18, method: "flare_up", answers: { pain: 6 }, note: "Sore after the step-ups." },
        { daysAgo: 12, method: "questionnaire", answers: { pain: 3, effort: 4, completion: 100, fatigue: 3, confidence: 6 }, note: "" },
        { daysAgo: 5, method: "questionnaire", answers: { pain: 2, effort: 5, completion: 100, fatigue: 3, confidence: 7 }, note: "" },
        { daysAgo: 2, method: "pulse", answers: { pain: "less", effort: "right", ready: "yes" }, note: "" },
      ],
    },
    {
      id: "example-b", clientLabel: "Example client B", title: "Shoulder reach",
      goal: "Reach a high shelf comfortably.",
      startedDaysAgo: 75, sessionsPerWeek: 2, painCap: 3, checkInEveryDays: 14,
      methods: ["questionnaire", "flare_up"],
      exercises: [{ name: "Wall slide", sets: 2, reps: "10", tempo: "" }],
      annotations: [{ daysAgo: 45, week: 5, kind: "schedule", exercise: null, body: "Twice a week while work is busy." }],
      checkIns: [],
    },
  ] satisfies SampleRehabPlan[] as SampleRehabPlan[],
};
