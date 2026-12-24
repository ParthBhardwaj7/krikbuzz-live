'use client';
import { PointerEvent, useState } from 'react';
import type { MatchState } from '@krikbuzz/cricket';

const W = 560, H = 230, L = 40, R = 88, T = 14, B = 28;
/** Runs through the overs for both sides: the quickest way to see who is ahead of the chase. */
export function Worm({ state, teams }: { state: MatchState; teams: [string, string] }) {
  const [hover, setHover] = useState<number | null>(null);
  const series = state.innings.map((i) => {
    let runs = 0;
    const pts = [{ over: 0, runs: 0 }];
    i.overs.forEach((o, n) => { runs += o.runs; pts.push({ over: n === i.overs.length - 1 ? i.legalBalls / 6 : n + 1, runs }); });
    return { name: teams[i.batting], color: i.batting === 0 ? 'var(--team-a)' : 'var(--team-b)', pts, runs: i.runs };
  });
  const top = Math.max(60, Math.ceil(Math.max(...series.map((s) => s.runs)) / 40) * 40);
  const x = (o: number) => L + (o / state.oversLimit) * (W - L - R);
  const y = (r: number) => T + (1 - r / top) * (H - T - B);
  const ticks = [0, top / 2, top];
  const step = Math.ceil(state.oversLimit / 5);
  const overs = Array.from({ length: Math.floor(state.oversLimit / step) + 1 }, (_, i) => i * step);
  const at = (s: (typeof series)[number], o: number) => s.pts.find((p) => Math.ceil(p.over) === o);
  const move = (e: PointerEvent<SVGSVGElement>) => { const box = e.currentTarget.getBoundingClientRect(); const o = Math.round((((e.clientX - box.left) / box.width) * W - L) / (W - L - R) * state.oversLimit); setHover(o >= 1 && o <= state.oversLimit ? o : null); };
  // Keep the two end labels from landing on each other.
  const ends = series.map((s) => y(s.runs) + 4);
  if (ends.length === 2 && Math.abs(ends[0] - ends[1]) < 30) { const up = ends[1] <= ends[0] ? 1 : 0; const mid = Math.max(T + 26, Math.min(H - B - 14, (ends[0] + ends[1]) / 2)); ends[up] = mid - 15; ends[1 - up] = mid + 15; }
  // Two lines of text each, so they also stay clear of the over numbers underneath.
  series.forEach((_, i) => { ends[i] = Math.max(T + 10, Math.min(H - B - 22, ends[i])); });
  if (ends.length === 2 && Math.abs(ends[0] - ends[1]) < 30) { const low = ends[0] >= ends[1] ? 0 : 1; ends[1 - low] = ends[low] - 32; }
  return (
    <figure>
      <figcaption className="sign mb-2 text-2xl">Runs by over</figcaption>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-pan-y" onPointerMove={move} onPointerLeave={() => setHover(null)} role="img" aria-label={`Runs by over. ${series.map((s) => `${s.name} ${s.runs}`).join(', ')}.`}>
          {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="16" fill="var(--muted)">{t}</text></g>)}
          {overs.map((o) => <text key={o} x={x(o)} y={H - 8} textAnchor="middle" fontSize="16" fill="var(--muted)">{o}</text>)}
          {hover && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--muted)" />}
          {series.map((s, i) => {
            const end = s.pts[s.pts.length - 1];
            return (
              <g key={s.name}>
                <polyline points={s.pts.map((p) => `${x(p.over)},${y(p.runs)}`).join(' ')} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                <circle cx={x(end.over)} cy={y(end.runs)} r="4.5" fill={s.color} stroke="var(--board)" strokeWidth="2" />
                {hover && at(s, hover) && <circle cx={x(at(s, hover)!.over)} cy={y(at(s, hover)!.runs)} r="4.5" fill={s.color} stroke="var(--board)" strokeWidth="2" />}
                <text x={x(end.over) + 12} y={ends[i]} fontSize="16" fontWeight="700" fill="var(--text)">{s.name.split(' ')[1] ?? s.name}<tspan x={x(end.over) + 12} dy="17" fontWeight="500" fill="var(--muted)">{s.runs}</tspan></text>
              </g>
            );
          })}
        </svg>
        {hover && <div className="nums pointer-events-none absolute top-1 rounded-md border border-line bg-board-2 px-3 py-2 text-sm" style={hover < state.oversLimit / 2 ? { left: `${(x(hover) / W) * 100 + 2}%` } : { right: `${100 - (x(hover) / W) * 100 + 2}%` }}><strong>Over {hover}</strong>{series.map((s) => at(s, hover) && <div key={s.name} className="flex items-center gap-2"><i className="h-0.5 w-3" style={{ background: s.color }} /><strong>{at(s, hover)!.runs}</strong> {s.name}</div>)}</div>}
      </div>
      {series.length > 1 && <p className="flex flex-wrap gap-x-5 text-sm text-muted">{series.map((s) => <span key={s.name} className="flex items-center gap-2"><i className="h-0.5 w-4" style={{ background: s.color }} />{s.name}</span>)}</p>}
    </figure>
  );
}
