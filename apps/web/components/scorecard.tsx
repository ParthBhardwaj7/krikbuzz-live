'use client';
import { useState } from 'react';
import { BatterLine, formatOvers } from '@krikbuzz/cricket';
import type { MatchClient } from '@/lib/match-client';
import { Worm } from './worm';

export function Scorecard({ m }: { m: MatchClient }) {
  const count = m.state?.innings.length ?? 0;
  const [chosen, setChosen] = useState<number | null>(null);
  if (!m.state || !m.info) return <div className="skeleton h-72" />;
  const n = Math.min(chosen ?? count - 1, count - 1);
  const inn = m.state.innings[n];
  const short = (id?: string | null) => (id ? m.name(id).split(' ').slice(-1)[0] : '');
  const how = (b: BatterLine) => {
    if (!b.out) return b.id === inn.strikerId || b.id === inn.nonStrikerId ? (inn.complete ? 'not out' : 'batting') : 'not out';
    const by = short(b.out.bowlerId), f = short(b.out.fielderId);
    return { bowled: `b ${by}`, caught: `c ${f} b ${by}`, lbw: `lbw b ${by}`, runout: `run out (${f})`, stumped: `st ${f} b ${by}`, hitwicket: `hit wicket b ${by}` }[b.out.kind];
  };
  const e = inn.extras;
  const extras = e.wide + e.noBall + e.byes + e.legByes + e.penalty;
  const waiting = m.state.lineups[inn.batting].filter((id) => !inn.batters.some((b) => b.id === id));
  const th = 'py-2 pl-2 text-right font-semibold', td = 'py-2.5 pl-2 text-right align-top';
  return (
    <section aria-label="Scorecard" className="nums grid grid-cols-[minmax(0,1fr)] gap-7 overflow-x-auto">
      <div className="lg:hidden"><Worm state={m.state} teams={[m.info.teams[0].name, m.info.teams[1].name]} /></div>
      <div>
        <div className="flex gap-2" role="group" aria-label="Innings">
          {m.state.innings.map((i, k) => <button key={k} aria-pressed={k === n} onClick={() => setChosen(k === count - 1 ? null : k)} className={`min-h-11 flex-1 rounded-md border-2 px-3 text-sm font-bold ${k === n ? 'border-lamp' : 'border-line text-muted'}`}>{m.info!.teams[i.batting].name} {i.runs}/{i.wickets}</button>)}
        </div>
        <table className="mt-3 w-full text-[0.95rem]">
          <caption className="sr-only">Batting, {m.info.teams[inn.batting].name}</caption>
          <thead><tr className="border-b-2 border-line text-sm text-muted"><th className="py-2 text-left font-semibold">Batter</th><th className={th}>R</th><th className={th}>B</th><th className={th}>4s</th><th className={th}>6s</th><th className={th}>SR</th></tr></thead>
          <tbody>
            {inn.batters.map((b) => <tr key={b.id} className="border-b border-line"><th scope="row" className="py-2 text-left font-semibold">{m.name(b.id)}<span className="block text-sm font-normal text-muted">{how(b)}</span></th><td className={`${td} font-bold`}>{b.runs}</td><td className={td}>{b.balls}</td><td className={td}>{b.fours}</td><td className={td}>{b.sixes}</td><td className={`${td} text-muted`}>{b.balls ? ((b.runs * 100) / b.balls).toFixed(0) : '–'}</td></tr>)}
            <tr className="border-b border-line"><th scope="row" className="py-2.5 text-left font-semibold">Extras <span className="text-sm font-normal text-muted">{`wd ${e.wide}, nb ${e.noBall}, b ${e.byes}, lb ${e.legByes}`}</span></th><td className={`${td} font-bold`}>{extras}</td><td colSpan={4} /></tr>
            <tr><th scope="row" className="sign py-3 text-left text-xl">Total</th><td colSpan={5} className="sign py-3 text-right text-xl">{inn.runs}/{inn.wickets} in {formatOvers(inn.legalBalls)}</td></tr>
          </tbody>
        </table>
        {waiting.length > 0 && <p className="text-sm text-muted">{inn.complete ? 'Did not bat' : 'Still to bat'}: {waiting.map(m.name).join(', ')}</p>}
      </div>
      <table className="w-full text-[0.95rem]">
        <caption className="sr-only">Bowling, {m.info.teams[1 - inn.batting].name}</caption>
        <thead><tr className="border-b-2 border-line text-sm text-muted"><th className="py-2 text-left font-semibold">Bowler</th><th className={th}>O</th><th className={th}>M</th><th className={th}>R</th><th className={th}>W</th><th className={th}>Econ</th></tr></thead>
        <tbody>{inn.bowlers.map((b) => <tr key={b.id} className="border-b border-line"><th scope="row" className="py-2.5 text-left font-semibold">{m.name(b.id)}</th><td className={td}>{formatOvers(b.legalBalls)}</td><td className={td}>{b.maidens}</td><td className={td}>{b.runs}</td><td className={`${td} font-bold`}>{b.wickets}</td><td className={`${td} text-muted`}>{b.legalBalls ? ((b.runs * 6) / b.legalBalls).toFixed(1) : '–'}</td></tr>)}</tbody>
      </table>
      {inn.falls.length > 0 && <div><h2 className="sign text-2xl">Fall of wickets</h2><ol className="mt-2 grid gap-x-6 sm:grid-cols-2">{inn.falls.map((f) => <li key={f.wickets} className="flex justify-between border-b border-line py-2"><span>{m.name(f.playerId)}</span><span className="text-muted"><strong className="text-text">{f.runs}/{f.wickets}</strong> ({f.overs})</span></li>)}</ol></div>}
    </section>
  );
}
