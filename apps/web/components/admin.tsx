'use client';
import { useState } from 'react';
import type { InjectEvent } from '@krikbuzz/cricket/dist/simulator';
import { api, ApiError, say, session } from '@/lib/api';
import type { MatchClient } from '@/lib/match-client';

const EVENTS: [InjectEvent, string][] = [['wicket', 'Wicket'], ['six', 'Six'], ['four', 'Four'], ['noball', 'No-ball'], ['wide', 'Wide'], ['dot', 'Dot']];
/** Shown only to admins. The server checks the role again on every call. */
export function UmpireDesk({ m }: { m: MatchClient }) {
  const s = session.use();
  const [busy, setBusy] = useState(false);
  if (s?.user.role !== 'admin' || !m.info) return null;
  const send = async (body: object, done: string) => { setBusy(true); try { await api(`/matches/${m.id}/simulate`, body); say(done, 'good'); } catch (e) { say((e as ApiError).message, 'bad'); } setBusy(false); };
  const create = async () => {
    const id = `match-${Date.now().toString(36)}`;
    setBusy(true);
    try { await api(`/matches/${id}/simulate`, { action: 'start', oversLimit: 5 }); location.href = `/match/${id}`; } catch (e) { say((e as ApiError).message, 'bad'); setBusy(false); }
  };
  return (
    <section className="rounded-lg border-2 border-dashed border-lamp p-4" aria-labelledby="desk">
      <h2 id="desk" className="sign text-2xl">Umpire’s desk</h2>
      <p className="mt-1 text-sm text-muted">Make the next ball a</p>
      <div className="mt-2 grid grid-cols-3 gap-2">{EVENTS.map(([e, l]) => <button key={e} className="btn btn-line !px-2" disabled={busy} onClick={() => send({ action: 'inject', event: e }, `Next ball: ${l.toLowerCase()}.`)}>{l}</button>)}</div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn btn-line" disabled={busy} onClick={() => send({ action: 'speed', intervalMs: 1000 }, 'One ball a second.')}>Fast</button>
        <button className="btn btn-line" disabled={busy} onClick={() => send({ action: 'speed', intervalMs: 2500 }, 'Back to normal pace.')}>Normal pace</button>
        {!m.info.loops && m.info.status === 'live' && <button className="btn btn-line" disabled={busy} onClick={() => send({ action: 'pause' }, 'Match paused.')}>Pause</button>}
        {!m.info.loops && m.info.status === 'paused' && <button className="btn btn-lamp" disabled={busy} onClick={() => send({ action: 'resume' }, 'Play on.')}>Resume</button>}
        {!m.info.loops && <button className="btn btn-line" disabled={busy} onClick={() => send({ action: 'start' }, 'New match started.')}>Start again</button>}
        <button className="btn btn-line" disabled={busy} onClick={create}>New 5-over match</button>
      </div>
    </section>
  );
}
