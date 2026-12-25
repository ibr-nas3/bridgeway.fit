export type Role = "owner" | "cover" | "pt" | "client";
export interface Account {
  id: string; role: Role; /** For a client, the PT they work with. */ ptId: string | null; name: string;
  /** Where Bridgeway emails their links. */ email: string | null; /** When they first signed in. */ joinedAt: string | null;
}
/** The two people who can switch Bridgeway off. */
export const canSwitchOff = (role: Role) => role === "owner" || role === "cover";

export const INVITE_DAYS = 7;
export const DEVICE_LINK_MINUTES = 15;
/** For a link someone asked to be emailed to them. */
export const REQUESTED_LINK_MINUTES = 60;
/** Counted from the last time a device was used. */
export const SESSION_DAYS = 30;

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
/** 256 random bits, safe in a web address. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
export const hashToken = async (token: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));

const TOKEN = "[A-Za-z0-9_-]{43}";
export const isToken = (value: string) => new RegExp(`^${TOKEN}$`).test(value);
/** Finds the invite in a pasted link, or in a message that has the link in it. */
export const tokenIn = (pasted: string) => new RegExp(`/join/(${TOKEN})(?![A-Za-z0-9_-])`).exec(pasted)?.[1] ?? null;

/** Where app feedback was written from. An invite is a key, so its address is never kept. */
export const feedbackPath = (from: string | undefined) => (from && /^\/[\w/-]{0,200}$/.test(from) && !from.startsWith("/join") ? from : "/");

/**
 * What a client agrees to before their first check-in. DRAFT: written for the test with invented clients.
 * It must be replaced by checked wording, under a new version, before anyone real is added.
 */
export const CONSENT = {
  version: "draft-2",
  points: [
    ["What you send", "Your pain scores, symptoms and notes are information about your health."],
    ["Who sees it", "Your PT, so they can adjust your plan. Bridgeway stores it for them. The app doesn't show it to the person who runs Bridgeway, who could still reach the database to fix a problem."],
    ["It's your choice", "You can read your plan without agreeing. If you agree, you can change your mind at any time on your Account page."],
    ["Copies", "Your PT can save a copy of your check-ins outside Bridgeway while you agree. We can't take a saved copy back."],
    ["If you change your mind", "You can't send check-ins, and your PT can no longer open them in Bridgeway. We delete them after 30 days unless you agree again. We also tell your PT to delete any they've saved, unless the law lets them keep them."],
  ],
  agree: "I agree to Bridgeway storing my check-ins and showing them to my PT",
} as const;
export const consentWording = () => [...CONSENT.points.map(([title, text]) => `${title}: ${text}`), CONSENT.agree].join("\n");

export const FEEDBACK_KINDS = { good: "Something good", bad: "Something bad", idea: "An idea" } as const;
export type FeedbackKind = keyof typeof FEEDBACK_KINDS;
