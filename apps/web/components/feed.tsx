'use client';
import { useState } from 'react';
import { ballLabel, BallMessage } from '@krikbuzz/cricket';
import { X } from 'lucide-react';
import type { MatchClient, Summary } from '@/lib/match-client';
import { Chip, kindOf } from './scoreboard';

function SummaryCard({ s, m }: { s: Summary; m: MatchClient }) {
  const inn = m.state?.innings[s.innings - 1];
  return (
    <li className="feed-row my-3 rounded-lg bg-lamp p-5 text-on-lamp">
      <h3 className="sign text-3xl">{inn ? `${m.team(inn.batting)?.name} ${inn.runs}/${inn.wickets}` : `Innings ${s.innings}`}</h3>
      <p className="mt-2 max-w-prose font-medium">{s.summary}</p>
      <ul className="nums mt-3 grid gap-1 border-t-2 border-on-lamp/25 pt-3 font-semibold">{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
    </li>
  );
}
function Row({ b, m, fresh }: { b: BallMessage; m: MatchClient; fresh: boolean }) {
  const line = m.lines.get(b.seq) ?? b.commentary;
  const kind = kindOf(b);
  const big = kind === 'wicket' || kind === 'six' || kind === 'four';
  return (
    <li className={`${fresh ? 'feed-row ' : ''}grid grid-cols-[2.6rem_auto_minmax(0,1fr)] items-start wrap-anywhere gap-3 border-b border-line py-3 ${big ? 'px-3 -mx-3 rounded-md' : ''}`}
      style={big ? { background: `color-mix(in srgb, ${kind === 'wicket' ? 'var(--cherry-deep)' : 'var(--lamp)'} ${kind === 'four' ? 9 : 17}%, transparent)` } : undefined}>
      <span className="nums pt-1 text-sm font-semibold text-muted">{ballLabel(b)}</span>
      <Chip ball={b} />
      <div className="min-w-0">
        <p className={big ? 'text-[1.05rem] font-bold' : ''}>{line.text}</p>
        <p className="nums mt-0.5 text-sm text-muted">
          {b.bowler} to {b.striker}{b.wicket ? `. ${b.score.runs}/${b.score.wickets}` : ''}
          <span className="ml-2 inline-block rounded border border-line px-1.5 text-xs font-semibold" title={line.source === 'ai' ? 'Written by AI from this ball’s data' : 'Written automatically from this ball’s data'}>{line.source === 'ai' ? 'AI' : 'Auto'}</span>
        </p>
      </div>
    </li>
  );
}

export function Feed({ m }: { m: MatchClient }) {
  const [shown, setShown] = useState(40);
  if (!m.state) return <div className="grid gap-3" aria-busy>{[0, 1, 2].map((i) => <div key={i} className="skeleton h-16" />)}</div>;
  const newest = [...m.balls].reverse();
  const items = newest.slice(0, shown);
  return (
    <div>
      {m.catchup && (
        <div className="mb-3 flex items-start gap-3 rounded-lg border-2 border-lamp p-4">
          <div className="flex-1"><h3 className="sign text-2xl">While you were away</h3><p className="mt-1">{m.catchup.summary}</p></div>
          <button className="btn btn-line !min-h-11 !px-3" onClick={m.dismissCatchup} aria-label="Dismiss"><X size={18} aria-hidden /></button>
        </div>
      )}
      {m.conn === 'offline' && <p className="mb-3 rounded-md bg-board-2 px-4 py-3 font-semibold">You’re offline. These are the balls saved on this device.</p>}
      <div role="log" aria-live="off" aria-label="Ball by ball, newest first"><ol>
        {items.map((b) => {
          const summary = b.inningsComplete && m.summaries.find((s) => s.innings === b.innings && s.edition === b.edition);
          return [summary && <SummaryCard key={`s${b.seq}`} s={summary} m={m} />, <Row key={b.seq} b={b} m={m} fresh={b === newest[0]} />];
        })}
        {m.lastResult && shown >= newest.length && <li className="py-4 text-muted">Last match: {m.lastResult}.</li>}
      </ol></div>
      {newest.length > shown && <button className="btn btn-line mt-4 w-full" onClick={() => setShown(shown + 60)}>Show earlier balls</button>}
    </div>
  );
}
