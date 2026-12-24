import { progressOf, type PainPoint } from "../domain/progress.ts";
import type { RehabDetail } from "../db/rehab.ts";

const LEFT = 30, RIGHT = 440, TOP = 26, BOTTOM = 156;
const y = (pain: number) => BOTTOM - (pain / 10) * (BOTTOM - TOP);

/** A curve that is level at every score, so it never rises or dips past what was logged. */
function curve(points: { x: number; y: number }[]): string {
  return points.map((p, i) => {
    if (!i) return `M${p.x} ${p.y}`;
    const from = points[i - 1]!;
    const mid = ((from.x + p.x) / 2).toFixed(1);
    return `C${mid} ${from.y} ${mid} ${p.y} ${p.x} ${p.y}`;
  }).join("");
}

/** Beside the latest score, or above it when the limit's own label is there. */
function valueAt(p: { x: number; y: number; isFlareUp: boolean }, cap: number) {
  const clear = !p.isFlareUp && (p.x < RIGHT - 40 || Math.abs(p.y - y(cap)) > 16);
  return clear ? { x: p.x + 14, y: p.y + 5, "text-anchor": "start" as const } : { x: p.x, y: p.y - 14, "text-anchor": "middle" as const };
}

function PainChart({ points, cap, from, to, limit }: { points: PainPoint[]; cap: number; from: number; to: number; limit: string }) {
  const placed = points.map((p) => ({ ...p, x: Number((LEFT + 12 + p.position * (RIGHT - LEFT - 24)).toFixed(1)), y: y(p.pain) }));
  const line = curve(placed);
  const last = placed.at(-1)!;
  const label = `Pain scores out of 10, with a limit of ${cap}. ${points.map((p) => `Week ${p.week}: ${p.pain}${p.isFlareUp ? ", flare-up" : ""}`).join(". ")}.`;
  return (
    <svg class="pain-chart" viewBox="0 0 500 186" role="img" aria-label={label}>
      <defs><linearGradient id="pain-fill" x1="0" y1="0" x2="0" y2="1"><stop class="fill-top" offset="0" /><stop class="fill-end" offset="1" /></linearGradient></defs>
      {cap < 10 && <rect class="over" x={LEFT} y={TOP} width={RIGHT - LEFT} height={y(cap) - TOP} />}
      {[0, 5, 10].map((n) => <><line class="grid" x1={LEFT} x2={RIGHT} y1={y(n)} y2={y(n)} /><text x={LEFT - 8} y={y(n) + 5} text-anchor="end">{n}</text></>)}
      <line class="cap" x1={LEFT} x2={RIGHT} y1={y(cap)} y2={y(cap)} />
      <text x={RIGHT + 7} y={y(cap) + 5}>{limit} {cap}</text>
      {placed.length > 1 && <><path fill="url(#pain-fill)" d={`${line}V${BOTTOM}H${placed[0]!.x}Z`} /><path class="trend" d={line} /></>}
      {placed.map((p) => <circle class={p.isFlareUp ? "flare" : p === last ? "last" : "dot"} cx={p.x} cy={p.y} r={p === last || p.isFlareUp ? 7 : 4.5} />)}
      {placed.filter((p) => p.isFlareUp || p === last).map((p) => <text class="value" {...valueAt(p, cap)}>{p.isFlareUp ? `Flare-up, ${p.pain}` : p.pain}</text>)}
      <text x={LEFT} y={180}>Week {from}</text>
      {to !== from && <text x={RIGHT} y={180} text-anchor="end">Week {to}</text>}
    </svg>
  );
}

/** Pain trend against the pain cap, then the weeks with something logged. */
export function ProgressView({ detail, now, showWeeks = true, isClient }: { detail: RehabDetail; now: Date; showWeeks?: boolean; isClient?: boolean }) {
  const { points, summary, weeks, hasOlderScores, isWindowed } = progressOf(detail.plan, detail.checkIns, now);
  const count = weeks.filter((w) => w.logged).length;
  return (
    <div class="progress-view">
      {summary && <p class="summary">{summary}</p>}
      {points.length > 0
        ? <PainChart points={points} cap={detail.plan.painCap} from={weeks[0]!.week} to={weeks.at(-1)!.week} limit={isClient ? "Limit" : "Cap"} />
        : <p class="quiet">{hasOlderScores ? `No pain scores in the last ${weeks.length} weeks${detail.plan.archivedAt ? " of this plan" : ""}.` : detail.plan.archivedAt ? "No pain scores were logged." : "Pain scores will appear here after the first regular check-in."}</p>}
      {showWeeks && count > 0 && <div class="weeks-block">
        <p>Checked in during {count} {isWindowed ? `of the last ${weeks.length} weeks` : count === 1 ? "week" : "weeks"}</p>
        <ol class="weeks" role="list">{weeks.map((w) => <li class={w.logged ? "logged" : undefined}><span aria-hidden="true">{w.week}</span><span class="vh">Week {w.week}: {w.logged ? "checked in" : "nothing logged"}</span></li>)}</ol>
      </div>}
    </div>
  );
}

/** The recent pain scores as a small line. Decorative: the row beside it says what matters in words. */
export function Spark({ scores }: { scores: number[] }) {
  if (scores.length < 2) return <span class="spark" />;
  const points = scores.map((s, i) => `${(3 + (i * 84) / (scores.length - 1)).toFixed(1)},${(29 - s * 2.6).toFixed(1)}`).join(" ");
  return <svg class="spark" viewBox="0 0 90 32" aria-hidden="true"><polyline points={points} /></svg>;
}
