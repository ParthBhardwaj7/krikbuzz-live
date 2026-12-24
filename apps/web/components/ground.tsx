'use client';
import type { BallMessage } from '@krikbuzz/cricket';
import { kindOf } from './scoreboard';

const CX = 200, CY = 158, RX = 176, RY = 128;
const START = { x: CX, y: CY + 16 }; // the batter's end
const rad = (deg: number) => (deg * Math.PI) / 180;
function point(angle: number, dist: number) {
  const edge = { x: CX + Math.sin(rad(angle)) * RX, y: CY - Math.cos(rad(angle)) * RY };
  return { x: START.x + (edge.x - START.x) * dist, y: START.y + (edge.y - START.y) * dist };
}
function path(b: BallMessage) {
  const end = point(b.shot!.angle, b.shot!.dist);
  const lift = kindOf(b) === 'six' ? 90 : b.wicket?.kind === 'caught' ? 55 : 0;
  return { end, d: `M${START.x} ${START.y} Q${(START.x + end.x) / 2} ${(START.y + end.y) / 2 - lift} ${end.x} ${end.y}` };
}
const FIELD = [[18, 0.62], [48, 0.5], [82, 0.52], [140, 0.84], [215, 0.86], [262, 0.5], [300, 0.52], [335, 0.9], [180, 0.2]];
const SHOUT: Record<string, string> = { six: 'SIX', four: 'FOUR', wicket: 'OUT' };

/** The last ball drawn where it really went, over the shots before it. */
export function Ground({ balls, className = '' }: { balls: BallMessage[]; className?: string }) {
  const last = balls[balls.length - 1];
  const kind = last ? kindOf(last) : 'dot';
  const innings = last?.innings;
  const trail = balls.slice(0, -1).filter((b) => b.shot && b.innings === innings && b.runs > 0).slice(-24);
  const color = (k: string) => (k === 'wicket' ? '#ff8a7a' : k === 'four' || k === 'six' ? '#ffcf5c' : '#f3ead6');
  const shot = last?.shot ? path(last) : null;
  return (
    <div className={`relative ${className}`}>
      <svg viewBox="0 6 400 306" className="block h-full w-full" role="img" aria-label={last ? `Ground view. ${last.commentary.text}` : 'Ground view'}>
        <defs>
          <radialGradient id="grass" cx="50%" cy="45%" r="60%"><stop offset="0" stopColor="#3f9b5b" /><stop offset="0.75" stopColor="#26703f" /><stop offset="1" stopColor="#17502c" /></radialGradient>
          <clipPath id="oval"><ellipse cx={CX} cy={CY} rx={RX} ry={RY} /></clipPath>
        </defs>
        <ellipse cx={CX} cy={CY + 6} rx={RX + 20} ry={RY + 14} fill="#0b211d" />
        <ellipse cx={CX} cy={CY + 3} rx={RX + 14} ry={RY + 9} fill="none" stroke="#5d7d70" strokeWidth="6" strokeDasharray="1.6 4.2" opacity="0.55" />
        <ellipse cx={CX} cy={CY} rx={RX} ry={RY} fill="url(#grass)" />
        <g clipPath="url(#oval)" fill="#ffffff" opacity="0.055">{Array.from({ length: 8 }, (_, i) => <rect key={i} x={24 + i * 46} y="20" width="23" height="280" />)}</g>
        <ellipse cx={CX} cy={CY} rx={RX - 6} ry={RY - 5} fill="none" stroke={kind === 'four' ? '#ffcf5c' : '#f3ead6'} strokeWidth={kind === 'four' ? 3.5 : 2} />
        <ellipse cx={CX} cy={CY} rx={RX * 0.5} ry={RY * 0.52} fill="none" stroke="#f3ead6" strokeWidth="1" strokeDasharray="3 5" opacity="0.55" />
        <path d={`M${CX - 8} ${CY - 22}h16l2.5 42h-21z`} fill="#d9bd8a" />
        <path d={`M${CX - 7} ${CY - 17}h14M${CX - 9} ${CY + 14}h18`} stroke="#fff" strokeWidth="1.2" />
        {FIELD.map(([a, d], i) => { const p = point(a, d); return <circle key={i} cx={p.x} cy={p.y} r="3.2" fill="#0f2a26" stroke="#a3bab0" strokeWidth="1.2" />; })}
        <g fill="none" strokeLinecap="round" opacity="0.42">{trail.map((b) => <path key={b.seq} d={path(b).d} stroke={color(kindOf(b))} strokeWidth="1.3" />)}</g>
        {shot && last && (
          <g key={last.seq}>
            <path className="shot" d={shot.d} pathLength={1} fill="none" stroke={color(kind)} strokeWidth="3.4" strokeLinecap="round" />
            <circle className="land" cx={shot.end.x} cy={shot.end.y} r="5.5" fill={color(kind)} stroke="#10231f" strokeWidth="1.5" />
          </g>
        )}
        <circle cx={START.x - 5} cy={START.y - 1} r="3.6" fill="#ffcf5c" stroke="#10231f" />
        <circle cx={CX + 10} cy={CY - 19} r="3.2" fill="#ffcf5c" stroke="#10231f" />
      </svg>
      {last && SHOUT[kind] && (
        <p key={last.seq} aria-hidden className="shout sign pointer-events-none absolute inset-x-0 top-[24%] text-center text-[clamp(4rem,22cqw,9rem)] text-tin" style={{ color: kind === 'wicket' ? '#ff8a7a' : '#ffcf5c', textShadow: '0 4px 0 #10231f, 0 0 24px rgb(16 35 31 / 0.7)' }}>{SHOUT[kind]}</p>
      )}
    </div>
  );
}
