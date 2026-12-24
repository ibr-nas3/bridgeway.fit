import { business } from "../config.ts";

const whole = new Intl.NumberFormat(business.locale, { style: "currency", currency: business.currency, maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat(business.locale, { style: "currency", currency: business.currency });

export function formatPence(pence: number): string {
  return (pence % 100 === 0 ? whole : exact).format(pence / 100);
}

/** Reads "49", "49.5" or "£1,800.00" as whole pence without floating-point maths. */
export function parsePounds(input: string): number | null {
  const match = /^£?\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  return Number(match[1]!.replaceAll(",", "")) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export function penceToInput(pence: number): string {
  const rest = pence % 100;
  return `${Math.floor(pence / 100)}${rest ? `.${String(rest).padStart(2, "0")}` : ""}`;
}
