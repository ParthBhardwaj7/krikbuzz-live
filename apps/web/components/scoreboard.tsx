'use client';
import { BallMessage, current, formatOvers, resultOf, scoreOf, teamRuns } from '@krikbuzz/cricket';
import type { MatchClient } from '@/lib/match-client';
import { Crest } from './crest';

export function Tins({ value, className = '', label }: { value: string; className?: string; label?: string }) {
  return (
    <span className={`inline-flex items-center gap-[0.05em] ${className}`} role="img" aria-label={label ?? value}>
      {[...value].map((ch, i) => (/[0-9]/.test(ch) ? <span key={`${value.length - i}${ch}`} className="tin">{ch}</span> : <span key={i} className="sign inline-grid h-[1.08em] place-items-center px-[0.02em]">{ch}</span>))}
    </span>
  );
}

export function kindOf(b: BallMessage) {
  if (b.wicket) return 'wicket';
  if (b.isBoundary && b.runsBat === 6) return 'six';
  if (b.isBoundary && b.runsBat === 4) return 'four';
  if (b.wide || b.noBall || b.byes || b.legByes) return 'extra';
  return b.runsBat ? 'runs' : 'dot';
}
export function chipText(b: BallMessage) {
  if (b.wicket) return 'W';
  if (b.wide) return b.wide > 1 ? `${b.wide}wd` : 'wd';
  if (b.noBall) return teamRuns(b) > 1 ? `${teamRuns(b)}nb` : 'nb';
  if (b.byes) return `${b.byes}b`;
  if (b.legByes) return `${b.legByes}lb`;
  return b.runsBat ? String(b.runsBat) : '•';
}
export const describe = (b: BallMessage) => (b.wicket ? 'wicket' : b.wide ? `wide, ${b.runs}` : b.noBall ? `no-ball, ${b.runs}` : b.byes || b.legByes ? `${b.runs} byes` : b.runsBat ? `${b.runsBat} runs` : 'dot ball');
export function Chip({ ball, fresh }: { ball: BallMessage; fresh?: boolean }) {
  return <span className={`chip ${fresh ? 'fresh' : ''}`} data-kind={kindOf(ball)} role="img" aria-label={describe(ball)}>{chipText(ball)}</span>;
}

export function ConnBadge({ m }: { m: MatchClient }) {
  const overs = m.state ? scoreOf(m.state).overs : null;
  const [text, tone] =
    m.conn === 'live' ? (m.recovered ? [`Recovered ${m.recovered.count} missed ball${m.recovered.count === 1 ? '' : 's'}`, 'good'] : m.info?.status === 'completed' ? ['Full time', 'idle'] : m.info?.status === 'paused' ? ['Paused', 'idle'] : m.stalled ? ['Waiting for the next ball', 'warn'] : ['Live', 'good'])
    : m.conn === 'catching' ? [`Catching up, ${m.behind} ball${m.behind === 1 ? '' : 's'}`, 'warn']
    : m.conn === 'reconnecting' ? [`Reconnecting${m.attempt > 1 ? `, try ${m.attempt}` : ''}`, 'warn']
    : m.conn === 'offline' ? [overs ? `Offline, score at ${overs}` : 'Offline', 'idle'] : ['Connecting', 'warn'];
  const color = tone === 'good' ? 'var(--good)' : tone === 'warn' ? 'var(--lamp)' : 'var(--muted)';
  return (
    <span className="inline-flex items-center gap-2 text-sm font-semibold whitespace-nowrap" role="status" data-conn={m.conn}>
      <span className={`size-2.5 rounded-full ${tone === 'idle' ? '' : 'beacon'}`} style={{ background: color }} aria-hidden />
      {text}
    </span>
  );
}

export function Scoreboard({ m }: { m: MatchClient }) {
  if (!m.state || !m.info) return <ScoreboardSkeleton m={m} />;
  const inn = current(m.state);
  const s = scoreOf(m.state);
  const names = [m.info.teams[0].name, m.info.teams[1].name] as [string, string];
  const result = resultOf(m.state, names);
  const over = inn.overs[inn.overs.length - 1];
  const thisOver = m.balls.filter((b) => b.innings === inn.number && b.over === over?.over);
  const last = m.balls[m.balls.length - 1];
  const bowler = inn.bowlers.find((b) => b.id === over?.bowlerId);
  const legalInOver = inn.legalBalls - (over?.over ?? 0) * 6;
  const pair = [inn.strikerId, inn.nonStrikerId].map((id) => inn.batters.find((b) => b.id === id)!).sort((a, b) => inn.batters.indexOf(a) - inn.batters.indexOf(b));

  return (
    <section className="scoreboard border-b-2 border-line lg:rounded-lg lg:border-2" aria-label="Scoreboard">
      <div className="grid gap-x-8 gap-y-2 px-4 py-3 lg:grid-cols-[auto_1fr_auto] lg:items-center lg:px-6 lg:py-5">
        <div className="flex flex-wrap items-end justify-between gap-x-3 lg:block">
          <div className="max-w-full">
            <p className="sign flex flex-wrap items-center gap-x-2 text-xl tracking-wide lg:text-2xl"><Crest code={m.info.teams[inn.batting].code} className="size-7 lg:size-8" />{names[inn.batting]} <span className="font-sans text-sm font-semibold tracking-normal text-muted">v {names[1 - inn.batting]}</span></p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3">
              <Tins value={`${s.runs}/${s.wickets}`} className="text-[2.9rem] max-[380px]:text-[2.5rem] lg:text-[4.6rem]" label={`${s.runs} for ${s.wickets}`} />
              <span className="nums leading-tight"><span className="sign block text-2xl lg:text-4xl">{s.overs}</span><span className="text-xs text-muted">of {m.state.oversLimit} overs</span></span>
            </div>
          </div>
          {!result && <div className="nums flex-1 basis-19 pb-1 text-right text-sm lg:hidden"><Chase s={s} result={null} /></div>}
        </div>

        <div className="grid gap-1.5 lg:gap-3">
          <div className="nums grid grid-cols-[1fr_auto] items-center gap-x-4 text-[0.95rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)] lg:text-base">
            <div className="grid gap-x-4 lg:contents">
              {pair.map((b) => {
                const on = b.id === inn.strikerId && !inn.complete;
                return (
                  <p key={b.id} className={`truncate ${on ? 'font-bold' : 'text-muted'}`}>
                    <span className="inline-block w-3 text-lamp" aria-hidden>{on ? '›' : ''}</span>{m.name(b.id)}{on && <span className="sr-only"> on strike</span>} <strong className="text-text">{b.runs}</strong> <span className="text-muted">({b.balls})</span>
                  </p>
                );
              })}
            </div>
            {bowler && <p className="text-right text-muted lg:text-left"><span className="block truncate lg:inline">{m.name(bowler.id)}</span> <strong className="text-text">{bowler.wickets}/{bowler.runs}</strong> ({formatOvers(bowler.legalBalls)})</p>}
          </div>
          <div className="flex items-center gap-2 overflow-x-auto py-0.5" role="group" tabIndex={0} aria-label={`Over ${(over?.over ?? 0) + 1}`}>
            <span className="shrink-0 text-xs text-muted">Over {(over?.over ?? 0) + 1}</span>
            {thisOver.map((b) => <Chip key={b.seq} ball={b} fresh={b === last} />)}
            {!inn.complete && Array.from({ length: Math.max(0, 6 - legalInOver) }, (_, i) => <span key={i} className="chip" data-kind="blank" aria-hidden />)}
            {inn.freeHit && !inn.complete && <span className="sign shrink-0 rounded bg-lamp px-2 py-1.5 text-on-lamp">Free hit</span>}
          </div>
        </div>
        <div className="nums hidden min-w-44 text-right lg:block"><Chase s={s} result={result} big /></div>
      </div>
      {result && <p className="sign bg-lamp px-4 py-2 text-center text-xl text-on-lamp lg:hidden">{result}</p>}
      {inn.number === 2 && inn.legalBalls < 6 && !m.state.complete && (
        <p className="border-t-2 border-line px-4 py-1.5 text-center text-sm font-semibold lg:rounded-b-md">{names[1 - inn.batting]} made {m.state.innings[0].runs}/{m.state.innings[0].wickets}. {names[inn.batting]} are chasing {inn.target}.</p>
      )}
      {inn.complete && !m.state.complete && (
        <p className="border-t-2 border-line bg-lamp px-4 py-2 text-center font-bold text-on-lamp lg:rounded-b-md">Innings over. {names[1 - inn.batting]} need {inn.runs + 1} to win.</p>
      )}
    </section>
  );
}

function Chase({ s, result, big }: { s: ReturnType<typeof scoreOf>; result: string | null; big?: boolean }) {
  if (result) return <p className={`sign ml-auto max-w-52 text-lamp ${big ? 'text-3xl' : 'text-xl'}`}>{result}</p>;
  if (s.target === null) return <><p className={`sign ${big ? 'text-4xl' : 'text-2xl'}`}>{s.runRate.toFixed(2)}</p><p className="text-xs text-muted">runs an over</p></>;
  return (
    <>
      <p className={`sign text-lamp ${big ? 'text-4xl' : 'text-2xl'}`}>{s.required} off {s.ballsLeft}</p>
      <p className="text-xs text-muted">Target {s.target}. Needs {s.requiredRate?.toFixed(2) ?? '0.00'}, going at {s.runRate.toFixed(2)}</p>
    </>
  );
}
function ScoreboardSkeleton({ m }: { m: MatchClient }) {
  return (
    <section className="scoreboard border-b-2 border-line px-4 py-3 lg:rounded-lg lg:border-2 lg:px-6 lg:py-5" aria-label="Scoreboard" aria-busy>
      <div className="flex h-[11.4rem] flex-col justify-center gap-3 lg:h-[6.4rem]">
        {m.failed || m.info ? (
          <div className="flex flex-wrap items-center gap-4">
            <p className="sign text-3xl">{m.info ? 'First ball coming up' : 'Can’t reach the match'}</p>
            {m.failed && <button className="btn btn-line" onClick={m.retry}>Try again</button>}
          </div>
        ) : <><div className="skeleton h-5 w-40" /><div className="skeleton h-14 w-56" /><div className="skeleton h-5 w-72 max-w-full" /></>}
      </div>
    </section>
  );
}
