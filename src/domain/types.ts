export const CADENCES = ["monthly", "yearly", "payg"] as const;
export type Cadence = (typeof CADENCES)[number];

export const CHECK_IN_METHODS = ["questionnaire", "pulse", "symptoms", "flare_up"] as const;
export type CheckInMethod = (typeof CHECK_IN_METHODS)[number];

export const EXERCISE_STATUSES = ["active", "paused", "removed"] as const;
export type ExerciseStatus = (typeof EXERCISE_STATUSES)[number];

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
  /** The PT's own words on what to do if pain goes above the cap. */
  aboveCap: string; aboveCapAt: string | null;
  /** Null until the PT invites the client. */ clientAccountId: string | null;
  /** Set while the client's consent is withdrawn, when the PT cannot see their check-ins. */ withdrawnAt: string | null;
  /** When the client deleted their account. The plan and notes are the PT's to read for 30 days more. */ clientLeftAt: string | null;
  /** When that plan and those notes are deleted. */ keptUntil: string | null;
  /** Whether a PT may save the check-ins off the app now. The client has to agree to today's wording, or be the invented example. */ canSaveCheckIns: boolean;
}
export type CopyKind = "plan" | "check_ins";
/** When a PT last asked for each kind of file. */
export type Copies = Record<CopyKind, string | null>;
export interface Exercise {
  id: string; name: string; sets: number; reps: string; tempo: string; /** The PT's own instructions. */ how: string;
  status: ExerciseStatus; /** When the dose or status last changed. */ changedAt: string | null;
}
export interface Annotation {
  id: string; week: number; exerciseId: string | null; /** As it was named when the note was written. */ exerciseName: string | null;
  /** What the app changed on the plan, in words. Empty for a plain note. */ change: string;
  body: string; loggedAt: string; editedAt: string | null;
}
export interface CheckIn {
  id: string; method: CheckInMethod; answers: Record<string, unknown>; note: string; loggedAt: string;
  /** The pain cap on the day it was logged. */ painCap: number;
  lookedAt: string | null; /** The annotation that replied to it. */ answeredBy: string | null;
}
export interface Entitlement {
  tierKey: string; seats: number; overageBlocks: number;
  billingCadence: "monthly" | "annual"; effectiveFrom: string;
}
