'use client';
import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { current, Score, scoreOf } from '@krikbuzz/cricket';
import { api } from '@/lib/api';
import { useMatch } from '@/lib/match-client';
import { Crest } from './crest';
import { Ground } from './ground';
import { ConnBadge, Tins } from './scoreboard';
import { Header, Shell } from './shell';

interface Card { id: string; title: string; status: string; result: string | null; oversLimit: number; score: Score | null; teams: { code: string; name: string }[] }

export function Home() {
  const m = useMatch('demo');
  const [matches, setMatches] = useState<Card[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const get = () => api<{ matches: Card[] }>('/matches').then((r) => { setMatches(r.matches); setFailed(false); }, () => setFailed(true));
    void get();
    const t = setInterval(() => { if (!document.hidden) void get(); }, 4000);
    return () => clearInterval(t);
  }, []);
  const inn = m?.state && current(m.state);
  const last = m?.balls[m.balls.length - 1];
  const o = m?.openOver;
  return (
    <Shell>
      <Header />
      <main>
        <section className="mx-auto grid max-w-[1400px] items-center gap-8 px-4 pt-6 pb-12 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)] lg:gap-14 lg:px-6 lg:pt-10 lg:pb-16">
          <div>
            <h1 className="sign text-[clamp(3.4rem,9.5vw,7.6rem)] leading-[0.86]">Every ball, the moment it lands.</h1>
            <p className="mt-5 max-w-[46ch] text-lg text-muted">Follow the match live, call the runs in the next over, and argue about it with everyone else in the stands.</p>
            <a href="/match/demo" className="btn btn-lamp mt-7 !min-h-13 !px-6 text-lg">Watch the live match <ArrowRight size={20} aria-hidden /></a>
          </div>
          <div className="scoreboard overflow-hidden rounded-xl border-2 border-line">
            <div className="flex h-10 items-center justify-between gap-3 px-5 pt-4">{m ? <ConnBadge m={m} /> : <span>&nbsp;</span>}<span className="text-sm text-muted">{m?.info?.title}</span></div>
            <Ground balls={m?.balls ?? []} className="[container-type:inline-size] px-2" />
            <div className="grid min-h-[9.4rem] content-center gap-2 border-t-2 border-line px-5 py-4">
              {inn && m?.info ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2"><p className="sign flex items-center gap-3 text-3xl"><Crest code={m.info.teams[inn.batting].code} />{m.info.teams[inn.batting].name}</p><Tins value={`${inn.runs}/${inn.wickets}`} className="text-[3.2rem]" label={`${inn.runs} for ${inn.wickets}`} /></div>
                  <p className="line-clamp-2 min-h-12 text-muted">{last && (m.lines.get(last.seq) ?? last.commentary).text}</p>
                </>
              ) : <><div className="skeleton h-12" /><div className="skeleton h-5 w-2/3" /></>}
            </div>
          </div>
        </section>

        <section className="border-y-2 border-line bg-board" aria-labelledby="matches">
          <div className="mx-auto max-w-[1400px] px-4 py-10 lg:px-6">
            <h2 id="matches" className="sign text-4xl">Matches</h2>
            {failed && !matches ? <p className="mt-3 text-muted">Can’t reach the scores right now. Trying again.</p> : (
              <ul className="mt-4">
                {(matches ?? []).map((x) => (x.id === 'demo' && inn && m?.state && m.conn === 'live' ? { ...x, score: scoreOf(m.state) } : x)).map((x) => (
                  <li key={x.id} className="border-t-2 border-line last:border-b-2">
                    <a href={`/match/${x.id}`} className="nums group grid items-center gap-x-6 gap-y-1 py-4 hover:bg-board-2 sm:grid-cols-[7rem_1fr_auto] sm:px-3">
                      <span className="flex items-center gap-2 text-sm font-semibold">{x.status === 'live' && <i className="beacon size-2.5 rounded-full bg-good" />}{x.status === 'live' ? 'Live' : x.status === 'paused' ? 'Paused' : 'Full time'}</span>
                      <span><span className="sign flex flex-wrap items-center gap-x-2.5 gap-y-1 text-2xl">{x.teams.map((t, i) => <span key={t.code} className="flex items-center gap-2.5">{i > 0 && <span className="text-muted">v</span>}<Crest code={t.code} className="size-7" />{t.name}</span>)}</span><span className="text-sm text-muted">{x.title}, {x.oversLimit} overs a side</span></span>
                      <span className="flex items-center gap-4 sm:text-right">{x.result && x.status === 'completed' ? <strong>{x.result}</strong> : x.score ? <span><strong className="sign text-3xl">{x.score.runs}/{x.score.wickets}</strong> <span className="text-muted">{x.teams[x.score.batting].code}, {x.score.overs} ov</span></span> : <span className="text-muted">First ball coming up</span>}<ArrowRight size={20} className="text-lamp transition-transform group-hover:translate-x-1" aria-hidden /></span>
                    </a>
                  </li>
                ))}
                {!matches && [0, 1].map((i) => <li key={i} className="skeleton my-3 h-20" />)}
              </ul>
            )}
          </div>
        </section>

        <section className="mx-auto grid max-w-[1400px] gap-x-12 gap-y-10 px-4 py-14 lg:grid-cols-3 lg:px-6" aria-label="What you can do">
          {[
            ['Call the next over', o ? `Over ${o.over + 1} is open now. Pick quiet, steady or big before the first ball, and score up to 10 points.` : 'Pick quiet, steady or big before the first ball of the over, and score up to 10 points.', '#predict', 'Make a call'],
            ['Ask the match', 'Type or say “sabse zyada run kisne banaye?” You get an answer from the balls bowled, or an honest “that isn’t in the data”.', '#ask', 'Ask something'],
            ['Lose signal, keep the score', 'The scorecard is saved on your phone. When the network returns, you get every ball you missed, in order.', '#card', 'Open the scorecard'],
          ].map(([h, p, link, cta]) => <div key={h}><h2 className="sign text-3xl">{h}</h2><p className="mt-2 max-w-[48ch] text-muted">{p}</p><a className="mt-3 inline-flex min-h-11 items-center font-bold underline decoration-lamp decoration-2 underline-offset-4" href={`/match/demo${link}`}>{cta}</a></div>)}
        </section>
      </main>
      <footer className="border-t-2 border-line px-4 py-6 text-center text-sm text-muted">Simulated matches between fictional teams and players.</footer>
    </Shell>
  );
}
