export const CADENCES = ["monthly", "yearly", "payg"] as const;
export type Cadence = (typeof CADENCES)[number];

export const CHECK_IN_METHODS = ["questionnaire", "pulse", "symptoms", "flare_up"] as const;
export type CheckInMethod = (typeof CHECK_IN_METHODS)[number];

export const ANNOTATION_KINDS = ["pain_cap", "tempo", "swap", "schedule", "flare_up", "general"] as const;
export type AnnotationKind = (typeof ANNOTATION_KINDS)[number];

export interface Pt { id: string; slug: string; displayName: string; isExample: boolean }

export interface ClientPlan {
  id: string; ptId: string; ptSlug: string; slug: string; name: string; suits: string;
  cadence: Cadence; sessionsPerUnit: number; sessionMinutes: number;
  pricePence: number; joiningFeePence: number; minQuantity: number; maxQuantity: number;
  isExample: boolean; archivedAt: string | null;
}

export interface RehabPlan {
  id: string; ptId: string; clientLabel: string; title: string; goal: string;
  startDate: string; sessionsPerWeek: number; painCap: number; checkInEveryDays: number;
  methods: CheckInMethod[]; isExample: boolean; createdAt: string; archivedAt: string | null;
}
export interface Exercise { id: string; name: string; sets: number; reps: string; tempo: string }
export interface Annotation {
  id: string; week: number; kind: AnnotationKind; exerciseId: string | null;
  body: string; loggedAt: string; editedAt: string | null;
}
export interface CheckIn {
  id: string; method: CheckInMethod; answers: Record<string, unknown>; note: string; loggedAt: string;
}
export interface Entitlement {
  tierKey: string; seats: number; overageBlocks: number;
  billingCadence: "monthly" | "annual"; effectiveFrom: string;
}
