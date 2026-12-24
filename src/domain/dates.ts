import { business } from "../config.ts";

const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: business.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
const shown = new Intl.DateTimeFormat(business.locale, { timeZone: business.timeZone, day: "numeric", month: "short", year: "numeric" });

/** The calendar day in the UK, as YYYY-MM-DD. */
export const ukDay = (at: Date) => isoDay.format(at);
export const formatDate = (iso: string) => shown.format(new Date(iso));

export function isCalendarDay(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

export function weekOf(startDate: string, at: Date): number {
  const days = (Date.parse(ukDay(at)) - Date.parse(startDate)) / 86_400_000;
  return Math.max(1, Math.floor(days / 7) + 1);
}
export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 86_400_000).toISOString();
}
