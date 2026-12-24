/**
 * Every business detail, sample price and platform tier lives here.
 * Anything marked PLACEHOLDER must be replaced before launch.
 * After changing `samplePt`, run the seed script again.
 */
import type { Cadence, CheckInMethod } from "./domain/types.ts";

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
  email: { address: "hello@bridgeway.fit", isPlaceholder: false }, // Cloudflare Email Routing forwards this to a private inbox
  phone: { display: "020 7946 0000", isPlaceholder: true }, // PLACEHOLDER: Ofcom number reserved for drama use
  address: "Business address to be added", // PLACEHOLDER
  legalEntity: "Legal entity name to be added", // PLACEHOLDER
  hoursArePlaceholders: true, // PLACEHOLDER: not confirmed, so the site leaves them out
  hours: [
    { label: "Monday to Friday", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "06:00", closes: "21:00", display: "6am to 9pm" },
    { label: "Saturday", days: ["Saturday"], opens: "08:00", closes: "14:00", display: "8am to 2pm" },
    { label: "Sunday", days: ["Sunday"], opens: null, closes: null, display: "Closed" },
  ],
} as const;

/** PLACEHOLDER profiles, hidden from the site while `isPlaceholder` is true. Add only names, roles and qualifications you have checked. */
export const team: readonly { name: string; role: string; qualifications: string; isPlaceholder: boolean }[] = [
  { name: "Trainer name to be added", role: "Role to be added", qualifications: "Qualifications and registration to be added", isPlaceholder: true },
  { name: "Clinician name to be added", role: "Role to be added", qualifications: "Qualifications and registration to be added", isPlaceholder: true },
];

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
    { key: "clinic", name: "Clinic / Team", suits: "Several PTs working together. Team features are planned", monthlyPence: 11900, includedSeats: 3, activePlanCap: 100, extraSeatMonthlyPence: 2500 },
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
  aboveCap: string;
  exercises: { name: string; sets: number; reps: string; tempo: string; how: string }[];
  /** `change` is what the app would have written. `repliesTo` is the check-in it answered, by position. */
  annotations: { daysAgo: number; week: number; exercise: number | null; change?: string; body: string; repliesTo?: number }[];
  checkIns: { daysAgo: number; method: CheckInMethod; answers: Record<string, unknown>; note: string; lookedDaysAgo?: number }[];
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
      aboveCap: "Stop that exercise for today and carry on with the others if they feel fine. Send me the score and we will adjust it.",
      exercises: [
        { name: "Sit to stand", sets: 3, reps: "8", tempo: "4 seconds down", how: "Sit on a firm chair with your feet under your knees. Stand up, then lower yourself slowly." },
        { name: "Step-up, low step", sets: 3, reps: "6 each side", tempo: "2 seconds up, 2 seconds down", how: "Use the bottom stair and hold the rail. Step up, then step down with control." },
        { name: "Heel raise", sets: 2, reps: "12", tempo: "", how: "Hold a worktop. Rise onto your toes, pause, then lower." },
      ],
      annotations: [
        { daysAgo: 30, week: 1, exercise: null, body: "Start with the low step. Rest a day between sessions." },
        { daysAgo: 17, week: 3, exercise: 1, change: "Paused for now.", body: "Pain rose after these, so leave them out this week. Keep the other two going.", repliesTo: 2 },
        { daysAgo: 10, week: 4, exercise: 1, change: "Back on your plan. Was 3 sets of 12 each side, now 3 sets of 6 each side.", body: "Hold the rail while you get used to them again." },
        { daysAgo: 3, week: 5, exercise: 0, change: "Speed is now 4 seconds down.", body: "Good week. Slow the lowering and keep the same reps." },
      ],
      checkIns: [
        { daysAgo: 26, method: "questionnaire", answers: { pain: 3, effort: 5, completion: 100, fatigue: 4, confidence: 5 }, note: "" },
        { daysAgo: 19, method: "questionnaire", answers: { pain: 4, effort: 6, completion: 75, fatigue: 5, confidence: 5 }, note: "" },
        { daysAgo: 18, method: "flare_up", answers: { pain: 6 }, note: "Sore after the step-ups." },
        { daysAgo: 12, method: "questionnaire", answers: { pain: 3, effort: 4, completion: 100, fatigue: 3, confidence: 6 }, note: "" },
        { daysAgo: 5, method: "questionnaire", answers: { pain: 2, effort: 5, completion: 100, fatigue: 3, confidence: 7 }, note: "Managed the stairs at work without the lift.", lookedDaysAgo: 3 },
        { daysAgo: 2, method: "pulse", answers: { pain: "less", effort: "right", ready: "yes" }, note: "" },
      ],
    },
    {
      id: "example-b", clientLabel: "Example client B", title: "Shoulder reach",
      goal: "Reach a high shelf comfortably.",
      startedDaysAgo: 75, sessionsPerWeek: 2, painCap: 3, checkInEveryDays: 14,
      methods: ["questionnaire", "flare_up"],
      aboveCap: "",
      exercises: [{ name: "Wall slide", sets: 2, reps: "10", tempo: "", how: "Forearms on the wall. Slide them up as far as is comfortable, then back down." }],
      annotations: [{ daysAgo: 45, week: 5, exercise: null, body: "Twice a week while work is busy." }],
      checkIns: [],
    },
    {
      id: "example-c", clientLabel: "Example client C", title: "Lower back and lifting",
      goal: "Pick up the grandchildren without worrying about it.",
      startedDaysAgo: 52, sessionsPerWeek: 3, painCap: 5, checkInEveryDays: 7,
      methods: ["questionnaire", "pulse", "symptoms", "flare_up"],
      aboveCap: "Put the weight down and rest. Send me a note before you try it again.",
      exercises: [
        { name: "Hip hinge", sets: 3, reps: "10", tempo: "", how: "Push your hips back as if closing a drawer behind you, then stand tall." },
        { name: "Suitcase carry", sets: 3, reps: "20 metres each side", tempo: "", how: "Carry one light bag at your side and walk without leaning." },
      ],
      annotations: [
        { daysAgo: 40, week: 2, exercise: null, body: "Keep the weight light and the range small to start." },
        { daysAgo: 8, week: 7, exercise: 0, change: "Was 2 sets of 10, now 3 sets of 10.", body: "Only add the third set if the first two feel comfortable." },
      ],
      checkIns: [
        { daysAgo: 45, method: "questionnaire", answers: { pain: 5, effort: 5, completion: 75, fatigue: 5, confidence: 3 }, note: "" },
        { daysAgo: 38, method: "questionnaire", answers: { pain: 5, effort: 6, completion: 100, fatigue: 5, confidence: 4 }, note: "" },
        { daysAgo: 31, method: "questionnaire", answers: { pain: 4, effort: 5, completion: 100, fatigue: 4, confidence: 5 }, note: "" },
        { daysAgo: 24, method: "questionnaire", answers: { pain: 4, effort: 5, completion: 100, fatigue: 4, confidence: 5 }, note: "" },
        { daysAgo: 10, method: "questionnaire", answers: { pain: 3, effort: 6, completion: 100, fatigue: 3, confidence: 6 }, note: "" },
        { daysAgo: 3, method: "questionnaire", answers: { pain: 4, effort: 6, completion: 75, fatigue: 4, confidence: 6 }, note: "" },
        { daysAgo: 1, method: "symptoms", answers: { tags: ["sharp_pain", "stiffness"] }, note: "Felt it on the last carry." },
      ],
    },
    {
      id: "example-d", clientLabel: "Example client D", title: "Hip strength for walking",
      goal: "Walk to the shops and back without stopping.",
      startedDaysAgo: 13, sessionsPerWeek: 2, painCap: 4, checkInEveryDays: 7,
      methods: ["questionnaire", "pulse", "flare_up"],
      aboveCap: "",
      exercises: [{ name: "Side-lying leg raise", sets: 2, reps: "10 each side", tempo: "2 seconds up, 3 seconds down", how: "Lie on your side with your legs straight. Lift the top leg a little, then lower it." }],
      annotations: [{ daysAgo: 12, week: 1, exercise: null, body: "Short walks on the days between sessions." }],
      checkIns: [
        { daysAgo: 10, method: "questionnaire", answers: { pain: 4, effort: 4, completion: 100, fatigue: 4, confidence: 5 }, note: "" },
        { daysAgo: 4, method: "questionnaire", answers: { pain: 3, effort: 4, completion: 100, fatigue: 3, confidence: 6 }, note: "" },
        { daysAgo: 1, method: "pulse", answers: { pain: "same", effort: "right", ready: "yes" }, note: "Is it fine to go on Saturday instead of Friday?" },
      ],
    },
  ] satisfies SampleRehabPlan[] as SampleRehabPlan[],
};
