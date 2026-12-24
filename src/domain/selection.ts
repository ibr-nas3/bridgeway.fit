export const SELECTION_COOKIE = "bridgeway_plan";
export interface Selection { ptSlug: string; planSlug: string; quantity: number }

export const encodeSelection = (s: Selection) => `${s.ptSlug}.${s.planSlug}.${s.quantity}`;

/** Checks the shape only. The plan and quantity must still be checked against D1. */
export function decodeSelection(value: string | undefined): Selection | null {
  const match = /^([a-z0-9-]{1,80})\.([a-z0-9-]{1,80})\.([1-9]\d{0,2})$/.exec(value ?? "");
  return match ? { ptSlug: match[1]!, planSlug: match[2]!, quantity: Number(match[3]) } : null;
}
