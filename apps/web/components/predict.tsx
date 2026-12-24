'use client';
import { useEffect, useState } from 'react';
import { Bucket, BUCKETS } from '@krikbuzz/cricket';
import { Check, Lock } from 'lucide-react';
import { api, ApiError, authSheet, say, session } from '@/lib/api';
import type { MatchClient, Prediction, Row } from '@/lib/match-client';

const LABEL: Record<Bucket, string> = { '0-5': 'Quiet over', '6-10': 'Steady', '11+': 'Big over' };

export function Predict({ m }: { m: MatchClient }) {
  const s = session.use();
  const [busy, setBusy] = useState<Bucket | null>(null);
  const o = m.openOver;
  const mine = o && m.mine.find((p) => p.innings === o.innings && p.over === o.over);
  const running = m.mine.find((p) => p.status === 'open' && (!o || p.innings !== o.innings || p.over !== o.over));
  const settled = m.mine.filter((p) => p.status !== 'open').slice(0, 5);

  const pick = async (bucket: Bucket) => {
    if (!s) { authSheet.set('signup'); return; }
    setBusy(bucket);
    try { await m.predict(bucket); } catch (e) { say((e as ApiError).message, 'bad'); }
    setBusy(null);
  };
  return (
    <div className="grid gap-7">
      <section aria-labelledby="predict-title">
        <h2 id="predict-title" className="sign text-3xl">{o ? `How many runs in over ${o.over + 1}?` : 'No over to call right now'}</h2>
        <p className="mt-1.5 text-muted">{o ? `Closes at the first ball of the over.${o.innings === 2 && o.over === 0 ? ' This one opens the chase.' : ''}` : 'Calls open again when the next innings gets going.'}</p>
        <div className="mt-4 grid grid-cols-3 gap-2.5" role="group" aria-labelledby="predict-title">
          {BUCKETS.map((b) => {
            const chosen = mine?.bucket === b;
            return (
              <button key={b} onClick={() => pick(b)} disabled={!o || !!mine || !!busy || !m.canAct} aria-pressed={chosen}
                className={`rounded-lg border-2 px-1 py-4 text-center transition-colors ${chosen ? 'border-lamp bg-lamp text-on-lamp' : 'border-line bg-board-2 enabled:hover:border-lamp'} ${mine && !chosen ? 'opacity-45' : ''} ${!m.canAct && !chosen ? 'opacity-55' : ''}`}>
                <span className="sr-only">Predict {b === '11+' ? '11 or more' : b.replace('-', ' to ')} runs{chosen && ', your call'}</span>
                <span className="sign nums block text-[2.2rem]" aria-hidden>{b.replace('-', '–')}</span>
                <span className="mt-1 flex items-center justify-center gap-1 text-sm font-semibold" aria-hidden>{chosen && <Check size={15} aria-hidden />}{busy === b ? 'Saving' : chosen ? 'Your call' : LABEL[b]}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-sm text-muted">{m.canAct ? '10 points for the right box, 3 for the one next to it. Extras count.' : 'Connect to make a call.'}</p>
        {running && <p className="mt-3 flex items-center gap-2 rounded-md bg-board-2 px-3 py-2.5 font-semibold"><Lock size={16} aria-hidden /> Over {running.over + 1} is locked. You called {running.bucket.replace('-', '–')}.</p>}
      </section>
      {settled.length > 0 && (
        <section aria-labelledby="calls-title">
          <h3 id="calls-title" className="sign text-2xl">Your calls</h3>
          <ul className="nums mt-2">{settled.map((p) => <Settled key={p.id} p={p} />)}</ul>
        </section>
      )}
      <Leaderboard m={m} />
    </div>
  );
}
const Settled = ({ p }: { p: Prediction }) => (
  <li className="flex justify-between border-b border-line py-2.5"><span>Over {p.over + 1}{p.innings === 2 ? ', chase' : ''}: {p.bucket.replace('-', '–')}</span><strong className={p.points ? 'text-good' : 'text-muted'}>{p.status === 'void' ? 'Not bowled' : `+${p.points}`}</strong></li>
);

function Leaderboard({ m }: { m: MatchClient }) {
  const s = session.use();
  const [all, setAll] = useState(false);
  const [ever, setEver] = useState<{ leaderboard: Row[]; me: Row | null } | null>(null);
  // Asks again after each scored over, which is when m.board changes.
  useEffect(() => { if (all) void api<{ leaderboard: Row[]; me: Row | null }>(`/matches/${m.id}/leaderboard?scope=all`).then(setEver, () => undefined); }, [all, m.id, m.board, s?.user.id]);
  const rows = all ? ever?.leaderboard ?? null : m.board;
  const mine = all ? ever?.me ?? null : m.me;
  const line = (r: Row) => {
    const me = r.userId === s?.user.id;
    return (
      <tr key={r.userId} className={me ? 'bg-lamp font-bold text-on-lamp' : 'border-b border-line'}>
        <td className="sign w-10 py-2.5 pl-3 text-xl">{r.rank}</td><td className="max-w-0 truncate py-2.5">{r.name}{me && ' (you)'}</td>
        <td className={`py-2.5 text-right text-sm ${me ? '' : 'text-muted'}`}>{r.exact}</td><td className="sign w-16 py-2.5 pr-3 text-right text-xl">{r.points}</td>
      </tr>
    );
  };
  return (
    <section aria-labelledby="board-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 id="board-title" className="sign text-2xl">Leaders</h3>
        <div role="group" aria-label="Leaderboard period" className="flex">{([[false, 'This match'], [true, 'All time']] as const).map(([v, l]) => <button key={l} aria-pressed={all === v} onClick={() => setAll(v)} className={`min-h-11 px-2 text-sm font-semibold underline-offset-4 ${all === v ? 'underline decoration-lamp decoration-2' : 'text-muted'}`}>{l}</button>)}</div>
      </div>
      {!rows && !m.canAct ? <p className="mt-2 text-muted">Connect to see the leaders.</p> : !rows ? <div className="mt-3 grid gap-2">{Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton h-10" />)}</div>
        : !rows.length ? <p className="mt-2 text-muted">No scores yet. Call the next over and you could lead.</p> : (
          <table className={`nums mt-2 w-full ${m.canAct ? '' : 'opacity-60'}`}><thead><tr className="text-left text-sm text-muted"><th className="py-1 pl-3 font-semibold">#</th><th className="font-semibold">Fan</th><th className="text-right font-semibold">Exact</th><th className="pr-3 text-right font-semibold">Points</th></tr></thead>
            <tbody>{rows.map(line)}{mine && !rows.some((r) => r.userId === mine.userId) && line(mine)}</tbody></table>
        )}
    </section>
  );
}
