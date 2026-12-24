'use client';
import { KeyboardEvent, useEffect, useRef, useState } from 'react';
import { ClipboardList, MessageCircle, MessageCircleQuestion, Radio, Target } from 'lucide-react';
import { MatchClient, useMatch } from '@/lib/match-client';
import { UmpireDesk } from './admin';
import { occasion } from '@krikbuzz/cricket';
import { Ask } from './ask';
import { ChatPanel } from './chat';
import { Feed } from './feed';
import { Ground } from './ground';
import { Predict } from './predict';
import { ConnBadge, Scoreboard } from './scoreboard';
import { Scorecard } from './scorecard';
import { Header, Shell } from './shell';
import { Worm } from './worm';

const TABS = [['live', 'Live', Radio], ['predict', 'Predict', Target], ['chat', 'Chat', MessageCircle], ['ask', 'Ask', MessageCircleQuestion], ['card', 'Scorecard', ClipboardList]] as const;
type Tab = (typeof TABS)[number][0];

function Toss({ m }: { m: MatchClient }) {
  const o = occasion(m.id, m.state!, [m.info!.teams[0].name, m.info!.teams[1].name]);
  return <p className="text-sm text-muted">{o.ground}. {o.tossWinner} won the toss and chose to {o.tossChoice}.</p>;
}

export function MatchCentre() {
  // One exported page serves every match, so the id comes from the address.
  const [id, setId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('live');
  useEffect(() => {
    setId(location.pathname.split('/')[2]?.replace('.html', '') || 'demo');
    const h = location.hash.slice(1);
    if (TABS.some(([t]) => t === h)) setTab(h as Tab);
    // Back goes to the last tab, the way it does in an app.
    const back = () => { const t = location.hash.slice(1); setTab(TABS.some(([x]) => x === t) ? (t as Tab) : 'live'); };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  const m = useMatch(id);
  const last = m?.balls[m.balls.length - 1];
  const buzzed = useRef(0);
  useEffect(() => {
    if (!last?.wicket || last.seq === buzzed.current || m?.conn !== 'live') return;
    buzzed.current = last.seq;
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(180);
  }, [last, m?.conn]);

  const teams = m?.info?.teams;
  const score = last?.score;
  useEffect(() => { if (teams) document.title = `${score ? `${score.runs}/${score.wickets} ` : ''}${teams[0].name} v ${teams[1].name} | Krikbuzz Live`; }, [teams, score?.runs, score?.wickets]);
  const choose = (t: Tab) => { if (t !== tab) history.pushState(null, '', `#${t}`); setTab(t); if (innerWidth < 640) scrollTo({ top: 0 }); };
  const panel: Exclude<Tab, 'live'> = tab === 'live' ? 'predict' : tab;
  const tabs = (where: 'bar' | 'side') => {
    const list = TABS.filter(([t]) => where === 'bar' || t !== 'live');
    const active = where === 'bar' ? tab : panel;
    const keys = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = list[(list.findIndex(([t]) => t === active) + step + list.length) % list.length][0];
      choose(next);
      document.getElementById(`${where}-${next}`)?.focus();
    };
    return list.map(([t, label, Icon]) => (
      <button key={t} id={`${where}-${t}`} role="tab" aria-selected={active === t} aria-controls={t === 'live' ? 'live-panel' : 'side-panel'} tabIndex={active === t ? 0 : -1} onKeyDown={keys} onClick={() => choose(t)}
        className={where === 'bar' ? `flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[min(0.75rem,4.2vw)] font-semibold side:min-h-11 side:flex-row side:gap-2 ${active === t ? 'text-lamp' : 'text-muted'}` : `min-h-12 flex-1 border-b-4 px-2 font-bold ${active === t ? 'border-lamp' : 'border-transparent text-muted hover:text-text'}`}>
        {where === 'bar' && <Icon size={21} aria-hidden />}{label}
      </button>
    ));
  };

  if (m?.notFound) return <Shell><Header /><main className="mx-auto max-w-xl px-5 py-20"><h1 className="sign text-5xl">No match at this address</h1><p className="mt-3 text-muted">It may have been renamed. The live matches are all on the front page.</p><a className="btn btn-lamp mt-6" href="/">See live matches</a></main></Shell>;
  if (!m) return <Shell><Header /><main className="scoreboard h-40 border-b-2 border-line" aria-busy /></Shell>;
  return (
    <Shell>
      <Header><ConnBadge m={m} />{m.conn === 'live' && <span className="nums text-sm text-muted">{m.watching.toLocaleString('en-IN')} watching</span>}</Header>
      {/* On a phone held sideways the ground stays on the left, and the score sits above the feed on the right. */}
      <main className="mx-auto max-w-[1400px] pb-24 lg:px-6 lg:pb-10 side:grid side:grid-cols-2 side:items-start side:gap-x-4 side:pb-14 side:pl-4">
        <h1 className="sr-only">{m.info ? `${m.info.teams[0].name} v ${m.info.teams[1].name}, ${m.info.title}` : 'Match centre'}</h1>
        <div className="top-0 z-20 bg-night tall:sticky lg:pb-4 side:col-start-2 side:row-start-1">
          <div className="scoreboard flex justify-between px-4 pt-2 sm:hidden"><ConnBadge m={m} />{m.conn === 'live' && <span className="nums text-sm text-muted">{m.watching.toLocaleString('en-IN')} watching</span>}</div>
          <Scoreboard m={m} />
        </div>
        <p className="sr-only" aria-live={last?.wicket ? 'assertive' : 'polite'}>{last && m.conn === 'live' ? `${last.wicket ? `Wicket! ${m.name(last.wicket.playerId)} is out. ` : ''}${last.score.runs} for ${last.score.wickets}` : ''}</p>
        <div className="grid items-start gap-6 px-4 pt-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1.15fr)_minmax(0,1fr)] lg:px-0 lg:pt-0 side:contents">
          <div className={`gap-5 sm:grid sm:tall:sticky sm:tall:top-56 lg:tall:top-52 side:sticky side:top-1 side:col-start-1 side:row-start-1 side:row-span-3 side:max-h-[calc(100dvh-3.5rem)] side:overflow-y-auto ${tab === 'live' ? 'grid' : 'hidden'}`}>
            <Ground balls={m.balls} className="[container-type:inline-size]" />
            {m.state && m.info && <div className="hidden sm:block"><Worm state={m.state} teams={[m.info.teams[0].name, m.info.teams[1].name]} /></div>}
            {m.state && m.info && <Toss m={m} />}
            <UmpireDesk m={m} />
          </div>
          <div id="live-panel" className={`min-w-0 lg:block side:col-start-2 side:px-4 side:pt-2 ${tab === 'live' ? '' : 'hidden'}`}>
            <h2 className="sign mb-2 text-3xl">Ball by ball</h2>
            <Feed m={m} />
          </div>
          <div className={`min-w-0 side:col-start-2 side:px-4 side:pt-3 lg:sticky lg:top-52 lg:block lg:max-h-[calc(100dvh-14rem)] lg:overflow-y-auto lg:rounded-lg lg:border-2 lg:border-line lg:bg-board ${tab === 'live' ? 'hidden' : ''}`}>
            <div role="tablist" aria-label="Fan panel" className="sticky top-0 z-10 hidden border-b-2 border-line bg-board lg:flex">{tabs('side')}</div>
            <div id="side-panel" role="tabpanel" aria-label={TABS.find(([t]) => t === panel)![1]} className="lg:p-5">
              {panel === 'predict' && <Predict m={m} />}{panel === 'chat' && <ChatPanel m={m} />}{panel === 'ask' && <Ask m={m} />}{panel === 'card' && <Scorecard m={m} />}
            </div>
          </div>
        </div>
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-line bg-board pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Match sections"><div role="tablist" className="flex">{tabs('bar')}</div></nav>
    </Shell>
  );
}
