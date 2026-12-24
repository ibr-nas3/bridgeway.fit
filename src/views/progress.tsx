import { progressOf, type PainPoint } from "../domain/progress.ts";
import type { RehabDetail } from "../db/rehab.ts";

const LEFT = 32, RIGHT = 386, TOP = 14, BOTTOM = 134;
const y = (pain: number) => BOTTOM - (pain / 10) * (BOTTOM - TOP);

function PainChart({ points, cap, from, to }: { points: PainPoint[]; cap: number; from: number; to: number }) {
  const x = (p: PainPoint) => LEFT + 10 + p.position * (RIGHT - LEFT - 20);
  const label = `Pain scores out of 10, with a pain cap of ${cap}. ${points.map((p) => `Week ${p.week}: ${p.pain}${p.isFlareUp ? ", flare-up" : ""}`).join(". ")}.`;
  return (
    <svg class="pain-chart" viewBox="0 0 400 168" role="img" aria-label={label}>
      {[0, 5, 10].map((n) => <><line class="grid" x1={LEFT} x2={RIGHT} y1={y(n)} y2={y(n)} /><text x={LEFT - 7} y={y(n) + 4} text-anchor="end">{n}</text></>)}
      <line class="cap" x1={LEFT} x2={RIGHT} y1={y(cap)} y2={y(cap)} />
      <polyline class="trend" points={points.map((p) => `${x(p).toFixed(1)},${y(p.pain)}`).join(" ")} />
      {points.map((p) => <circle class={p.isFlareUp ? "flare" : "dot"} cx={x(p).toFixed(1)} cy={y(p.pain)} r={6} />)}
      <text x={LEFT} y={162}>Week {from}</text>
      {to !== from && <text x={RIGHT} y={162} text-anchor="end">Week {to}</text>}
    </svg>
  );
}

/** Pain trend against the pain cap, then the weeks with something logged. */
export function ProgressView({ detail, now }: { detail: RehabDetail; now: Date }) {
  const { points, summary, weeks, hasOlderScores, isWindowed } = progressOf(detail.plan, detail.checkIns, now);
  const count = weeks.filter((w) => w.logged).length;
  return (
    <div class="progress-view">
      {summary && <p class="summary">{summary}</p>}
      {points.length > 0
        ? <>
            <PainChart points={points} cap={detail.plan.painCap} from={weeks[0]!.week} to={weeks.at(-1)!.week} />
            <ul class="key" role="list">
              <li><span class="mark dot" />Pain</li>
              {points.some((p) => p.isFlareUp) && <li><span class="mark flare" />Flare-up</li>}
              <li><span class="mark cap" />Pain cap {detail.plan.painCap}</li>
            </ul>
          </>
        : <p class="quiet">{hasOlderScores ? `No pain scores in the last ${weeks.length} weeks${detail.plan.archivedAt ? " of this plan" : ""}.` : detail.plan.archivedAt ? "No pain scores were logged." : "Pain scores will appear here after the first regular check-in."}</p>}
      {count > 0 && <div class="weeks-block">
        <p class="weeks-label">Checked in during {count} {isWindowed ? `of the last ${weeks.length} weeks` : count === 1 ? "week" : "weeks"}</p>
        <ol class="weeks" role="list">{weeks.map((w) => <li class={w.logged ? "logged" : ""}><span aria-hidden="true">{w.week}</span><span class="vh">Week {w.week}: {w.logged ? "checked in" : "nothing logged"}</span></li>)}</ol>
      </div>}
    </div>
  );
}
