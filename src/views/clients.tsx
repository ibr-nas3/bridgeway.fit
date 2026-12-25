import type { ClientRecord } from "../db/rehab.ts";
import { shortDate, ukDay, weekOf, whenLogged, formatDate } from "../domain/dates.ts";
import { progressOf } from "../domain/progress.ts";
import { byUrgency, clientStatus, type ClientStatus } from "../domain/review.ts";
import type { RehabPlan } from "../domain/types.ts";
import { Spark } from "./progress.tsx";

export interface ClientRow { plan: RehabPlan; status: ClientStatus; scores: number[]; active?: boolean }

/** Most urgent first, then the longest wait. */
export const clientRows = (clients: ClientRecord[], now: Date): ClientRow[] => clients
  .map(({ plan, checkIns, lastHeardAt, hasExercises }) => ({ plan, status: clientStatus(plan, checkIns, now, lastHeardAt, hasExercises), scores: progressOf(plan, checkIns, now).points.map((p) => p.pain) }))
  .sort(byUrgency);
export const isWaiting = ({ status }: ClientRow) => status.kind !== "ok" && status.kind !== "archived";

export const Status = ({ status }: { status: ClientStatus }) => <span class={`pill ${status.kind}`}>{status.label}</span>;

const initials = (label: string) => (label.trim().split(/\s+/).at(-1) ?? "").slice(0, 2).toUpperCase();
const QUOTE = 160;

export function stage(plan: RehabPlan, now: Date): string {
  if (plan.archivedAt) return `archived ${formatDate(plan.archivedAt)}`;
  return plan.startDate > ukDay(now) ? `starts ${shortDate(plan.startDate, now)}` : `week ${weekOf(plan.startDate, now)}`;
}
const nothingSince = (status: ClientStatus, now: Date) => (status.lastHeardAt ? `Nothing since ${shortDate(status.lastHeardAt, now)}` : "Nothing logged yet");

/** From any kind of check-in, like the label beside it, so the two never disagree. */
export const lateText = (status: ClientStatus, now: Date) => `${nothingSince(status, now)}. A check-in was due ${shortDate(status.dueAt, now)}.`;

/** The client's own words, or what else there is to know, so a PT can act without opening every plan. */
function Said({ status, now }: { status: ClientStatus; now: Date }) {
  const { item, openCount, isQuiet } = status;
  if (status.kind === "late") return <span class="said">{lateText(status, now)}</span>;
  if (status.kind === "withdrawn") return <span class="said">You can't see their check-ins. Contact them directly.</span>;
  if (!item || status.kind === "archived") return null;
  const isCut = item.note.length > QUOTE;
  return (
    <span class="said">
      {item.note && <span class="quote">“{isCut ? `${item.note.slice(0, QUOTE).trimEnd()}…` : item.note}”</span>}
      <small>{[whenLogged(item.loggedAt, now), isCut && "open to read the rest", openCount > 1 && `${openCount - 1} more waiting`, isQuiet && nothingSince(status, now)].filter(Boolean).join(". ")}</small>
    </span>
  );
}

export const ClientList = ({ rows, now, selected }: { rows: ClientRow[]; now: Date; selected?: string }) => (
  <ul class="clients" role="list">
    {rows.map(({ plan, status, scores, active }) => (
      <li><a href={`/pt/rehab/${plan.id}`} class={plan.id === selected ? "selected" : undefined}>
        <span class={`avatar ${status.kind}`} aria-hidden="true">{initials(plan.clientLabel)}</span>
        <span class="who"><b>{plan.clientLabel}</b><small>{plan.title}, {stage(plan, now)}{active === false && !plan.archivedAt && ", not active"}</small></span>
        <Spark scores={scores} />
        <Status status={status} />
        <Said status={status} now={now} />
      </a></li>
    ))}
  </ul>
);

const WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
export function summaryLine(rows: ClientRow[]): string {
  const said = ([["review", "needs a look", "need a look"], ["note", "left a note", "left a note"], ["withdrawn", "withdrew consent", "withdrew consent"], ["late", "is late checking in", "are late checking in"], ["setup", "needs exercises", "need exercises"]] as const).flatMap(([kind, one, many]) => {
    const n = rows.filter((r) => r.status.kind === kind).length;
    return n ? [`${WORDS[n] ?? n} ${n === 1 ? one : many}.`] : [];
  });
  return said.join(" ") || "Nobody is waiting for you.";
}
