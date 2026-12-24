'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { ArrowDown, EllipsisVertical, Reply, Send, X } from 'lucide-react';
import { api, ApiError, authSheet, muted, say, session, toggleMute } from '@/lib/api';
import type { Chat, MatchClient, Room } from '@/lib/match-client';

const EMOJI = [['👏', 'Clap'], ['🔥', 'Fire'], ['😂', 'Laugh'], ['😮', 'Wow'], ['😢', 'Sad']] as const;
interface Group extends Chat { times: number }
/** The same words again from the same fan become one line with a count, so nobody can fill the screen. */
function grouped(list: Chat[]) {
  const out: Group[] = [];
  for (const c of list) {
    const last = out[out.length - 1];
    if (last && last.user.id === c.user.id && last.text.trim().toLowerCase() === c.text.trim().toLowerCase() && !c.replyTo) out[out.length - 1] = { ...c, times: last.times + 1 };
    else out.push({ ...c, times: 1 });
  }
  return out;
}

export function ChatPanel({ m }: { m: MatchClient }) {
  const s = session.use();
  const hidden = muted.use();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [unread, setUnread] = useState(false);
  const [menu, setMenu] = useState<number | null>(null);
  const [replyTo, setReplyTo] = useState<Chat | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const stick = useRef(true);
  const last = m.chat?.[m.chat.length - 1]?.id;
  const bottom = () => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; setUnread(false); };
  useEffect(() => { if (stick.current) bottom(); else setUnread(true); }, [last]);
  // Chat travels only to phones that have it open.
  useEffect(() => { m.openChat(); return () => m.closeChat(); }, [m]);
  useEffect(() => {
    if (menu === null) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target as Element).closest('[data-menu]')) setMenu(null); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away); };
  }, [menu]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!s) { authSheet.set('signup'); return; }
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setError('');
    // The message appears when the server broadcasts it, so nobody sees one that was turned down.
    try { await api(`/matches/${m.id}/chat`, { text: body, room: m.room, ...(replyTo && { replyTo: replyTo.id }) }); setText((now) => (now === text ? '' : now)); setReplyTo(null); stick.current = true; } catch (err) { setError((err as ApiError).message); }
    setBusy(false);
  };
  const act = async (c: Chat, what: string, body: object, done?: string) => {
    if (!s) { authSheet.set('signup'); return; }
    setMenu(null);
    try { const r = await api<{ removed?: boolean }>(`/matches/${m.id}/chat/${c.id}/${what}`, body); if (done) say(r.removed ? 'Thanks. That message has been taken down.' : done, 'good'); } catch (e) { say((e as ApiError).message, 'bad'); }
  };
  const react = (c: Chat, emoji: string) => { if (s) m.noteReaction(c.id, emoji); void act(c, 'react', { emoji }); };
  const pickRoom = (r: Room) => { stick.current = true; setReplyTo(null); m.chooseRoom(r); };
  const items = m.chat && grouped(m.chat.filter((c) => !hidden.includes(c.user.id)));
  const rooms: [Room, string][] = [['all', 'Everyone'], ['a', m.team(0)?.name.split(' ')[1] ?? 'Home'], ['b', m.team(1)?.name.split(' ')[1] ?? 'Away']];
  return (
    <section className="flex h-[calc(100dvh-24rem)] min-h-80 flex-col sm:h-[min(40rem,calc(100dvh-19rem))]" aria-label="Fan chat">
      <div role="group" aria-label="Chat room" className="mb-2 flex gap-1.5">
        {rooms.map(([r, l]) => <button key={r} aria-pressed={m.room === r} onClick={() => pickRoom(r)} className={`min-h-11 min-w-0 flex-1 truncate rounded-md border-2 px-2 text-sm font-bold ${m.room === r ? 'border-lamp' : 'border-line text-muted'}`}>{l}</button>)}
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={list} tabIndex={0} role="log" aria-label="Messages" className="h-full overflow-y-auto pr-1" onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; if (stick.current) setUnread(false); }}>
          {!items && !m.canAct ? <p className="py-8 text-muted">Chat comes back when you’re connected.</p> : !items ? <div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-12 w-3/4" />)}</div>
            : !items.length ? <p className="py-8 text-muted">{m.room === 'all' ? 'Nobody has spoken yet. Say something about the match.' : 'Nobody is in here yet. Start the singing.'}</p> : (
              <ul className="grid gap-3 pb-2">{items.map((c, i) => {
                const me = c.user.id === s?.user.id;
                return (
                  <li key={c.id} className={`relative max-w-[88%] ${me ? 'justify-self-end' : 'justify-self-start'}`}>
                    <div className={`flex items-start gap-1 rounded-lg py-2 pl-3.5 ${me ? 'bg-lamp text-on-lamp' : 'bg-board-2'}`}>
                      <div className="min-w-0 flex-1">
                        <span className={`text-sm font-bold ${me ? 'sr-only' : ''}`}>{c.user.name}{c.user.admin && <span className="ml-1.5 rounded bg-lamp px-1.5 text-xs text-on-lamp">Admin</span>}</span>
                        {c.replyTo && <p className={`mt-0.5 truncate border-l-4 pl-2 text-sm ${me ? 'border-on-lamp/40' : 'border-lamp text-muted'}`}><strong>{c.replyTo.name}</strong> {c.replyTo.text}</p>}
                        <p className="break-words">{c.text}{c.times > 1 && <span className="nums ml-2 text-sm font-bold opacity-75" aria-label={`said ${c.times} times`}>×{c.times}</span>}</p>
                      </div>
                      <button data-menu className="-my-1.5 grid size-11 shrink-0 place-items-center" aria-label={`More for the message from ${c.user.name}`} aria-expanded={menu === c.id} onClick={() => setMenu(menu === c.id ? null : c.id)}><EllipsisVertical size={17} aria-hidden /></button>
                    </div>
                    {c.reactions && Object.keys(c.reactions).length > 0 && <div className="mt-1 flex flex-wrap gap-1">{EMOJI.filter(([e]) => c.reactions![e]).map(([e, l]) => <button key={e} onClick={() => react(c, e)} aria-pressed={!!c.mine?.includes(e)} aria-label={`${l}, ${c.reactions![e]}`} className={`nums min-h-8 rounded-full border-2 px-2 text-sm font-semibold ${c.mine?.includes(e) ? 'border-lamp' : 'border-line'}`}>{e} {c.reactions![e]}</button>)}</div>}
                    {menu === c.id && (
                      <div data-menu role="group" aria-label="Message actions" className={`absolute z-10 w-60 rounded-lg border-2 border-line bg-board p-2 shadow-2xl ${me ? 'right-0' : 'left-0'} ${i > 1 && i >= items.length - 2 ? 'bottom-full mb-1' : 'top-full mt-1'}`}>
                        <div className="flex">{EMOJI.map(([e, l]) => <button key={e} className="grid size-11 place-items-center rounded-md text-xl hover:bg-board-2" aria-label={l} onClick={() => react(c, e)}>{e}</button>)}</div>
                        <button className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 font-semibold hover:bg-board-2" onClick={() => { setReplyTo(c); setMenu(null); field.current?.focus(); }}><Reply size={17} aria-hidden /> Reply</button>
                        {!me && <button className="min-h-11 w-full rounded-md px-3 text-left font-semibold hover:bg-board-2" onClick={() => act(c, 'report', {}, 'Thanks. We’ll take another look at it.')}>Report message</button>}
                        {!me && <button className="min-h-11 w-full truncate rounded-md px-3 text-left font-semibold hover:bg-board-2" onClick={() => { toggleMute(c.user.id); setMenu(null); say(`You won’t see ${c.user.name} in chat.`); }}>Mute {c.user.name}</button>}
                        {s?.user.role === 'admin' && <button className="min-h-11 w-full rounded-md px-3 text-left font-semibold text-cherry hover:bg-board-2" onClick={() => act(c, 'remove', {}, 'Message removed.')}>Remove message</button>}
                        {s?.user.role === 'admin' && !me && <button className="min-h-11 w-full rounded-md px-3 text-left font-semibold text-cherry hover:bg-board-2" onClick={() => act(c, 'remove', { muteMinutes: 60 }, 'Removed, and muted for an hour.')}>Remove and mute 1 hour</button>}
                      </div>
                    )}
                  </li>
                );
              })}</ul>
            )}
        </div>
        {unread && <button className="btn btn-lamp absolute inset-x-0 bottom-2 mx-auto w-max shadow-lg" onClick={() => { stick.current = true; bottom(); }}><ArrowDown size={16} aria-hidden /> New messages</button>}
      </div>
      <form onSubmit={send} className="mt-3">
        {replyTo && <div className="mb-2 flex items-center gap-2 rounded-md bg-board-2 pl-3 text-sm"><p className="min-w-0 flex-1 truncate">Replying to <strong>{replyTo.user.name}</strong>: {replyTo.text}</p><button type="button" className="grid size-11 place-items-center" aria-label="Cancel reply" onClick={() => setReplyTo(null)}><X size={16} aria-hidden /></button></div>}
        <label htmlFor="chat-text" className="sr-only">Your message</label>
        <div className="flex gap-2">
          <input ref={field} id="chat-text" className="field" value={text} maxLength={280} onChange={(e) => { setText(e.target.value); setError(''); }} disabled={!m.canAct} autoComplete="off"
            placeholder={m.canAct ? 'Say something about the match' : 'Connect to chat'} aria-describedby="chat-note" aria-invalid={!!error} />
          <button className="btn btn-lamp !px-3.5" disabled={!m.canAct || busy || !text.trim()} aria-label="Send message"><Send size={19} aria-hidden /></button>
        </div>
        <div className="mt-1.5 flex min-h-5 items-start justify-between gap-3 text-sm">
          <p id="chat-note" className={error ? 'font-semibold text-cherry' : 'text-muted'} aria-live="polite">{error || (text.length > 200 ? `${280 - text.length} characters left` : '')}</p>
          {hidden.length > 0 && <button type="button" className="shrink-0 font-semibold text-muted underline underline-offset-4" onClick={() => toggleMute(null)}>Unmute {hidden.length === 1 ? 'the fan you muted' : `${hidden.length} fans`}</button>}
        </div>
      </form>
    </section>
  );
}
