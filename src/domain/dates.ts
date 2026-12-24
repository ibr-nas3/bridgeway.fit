import { business } from "../config.ts";

const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: business.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
const shown = new Intl.DateTimeFormat(business.locale, { timeZone: business.timeZone, day: "numeric", month: "short", year: "numeric" });

/** The calendar day in the UK, as YYYY-MM-DD. */
export const ukDay = (at: Date) => isoDay.format(at);
export const formatDate = (iso: string) => shown.format(new Date(iso));

const shortDay = new Intl.DateTimeFormat(business.locale, { timeZone: business.timeZone, day: "numeric", month: "short" });
const clock = new Intl.DateTimeFormat(business.locale, { timeZone: business.timeZone, hour: "numeric", minute: "2-digit", hour12: true });
/** "24 Dec", with the year only when it is not this one. */
export const shortDate = (iso: string, now: Date) => (ukDay(new Date(iso)).slice(0, 4) === ukDay(now).slice(0, 4) ? shortDay : shown).format(new Date(iso));
export const formatTime = (iso: string) => clock.format(new Date(iso)).replace(/\s/g, "").toLowerCase();
export function whenLogged(iso: string, now: Date): string {
  const days = (Date.parse(ukDay(now)) - Date.parse(ukDay(new Date(iso)))) / 86_400_000;
  return days === 0 ? `Today, ${formatTime(iso)}` : days === 1 ? "Yesterday" : shortDate(iso, now);
}

export const ukHour = (at: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: business.timeZone, hour: "2-digit", hourCycle: "h23" }).format(at));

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
