'use client';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { ArrowRight, Mic, Volume2 } from 'lucide-react';
import { classify, fill, formatOvers, current, isHinglish, runTool } from '@krikbuzz/cricket';
import { api, ApiError } from '@/lib/api';
import { canRecord, record } from '@/lib/recorder';
import type { MatchClient } from '@/lib/match-client';

interface Answer { answer: string; asOf: { seq: number; overs: string; innings?: number }; source: string }
interface Card { id: number; q: string; a?: Answer; error?: string }
const IDEAS = ['Who is the top scorer?', 'What’s the required rate?', 'How did the last over go?', 'Sabse zyada wicket kisne liye?', 'Kitne chhakke lage?'];

/** With no network, the same tools the server uses answer from the balls saved on this phone. */
function askOffline(m: MatchClient, q: string): Answer | null {
  if (!m.state || !m.info) return null;
  const teams = m.info.teams.map((t) => t.name) as [string, string];
  const { tool, args, sure, refuse } = classify(q, m.squads, teams, m.state.innings.map((i) => i.batting));
  const asOf = { seq: m.lastSeq, overs: formatOvers(current(m.state).legalBalls) };
  const r = tool && sure && !refuse ? runTool(tool, args, { state: m.state, balls: m.balls, players: new Map(m.squads.map((p) => [p.id, p])), teams }) : null;
  return r ? { answer: fill(isHinglish(q) ? r.hi : r.en, r.facts), asOf, source: 'offline' } : { answer: 'I can’t answer that from the balls saved on this phone. Try again when you’re connected.', asOf, source: 'refusal' };
}

export function Ask({ m }: { m: MatchClient }) {
  const [text, setText] = useState('');
  const [cards, setCards] = useState<Card[]>([]);
  const [lang, setLang] = useState<'en-IN' | 'hi-IN'>('en-IN');
  const [mic, setMic] = useState<'off' | 'on' | 'busy'>('off');
  const own = useRef(false); // true: record here and let the server write it down
  const [voice, setVoice] = useState(false);
  const [note, setNote] = useState('');
  const rec = useRef<any>(null);
  useEffect(() => { const w = window as any; const builtIn = !!(w.SpeechRecognition ?? w.webkitSpeechRecognition); own.current = canRecord() && (!builtIn || 'brave' in navigator); setVoice(builtIn || own.current); return () => { rec.current?.abort(); window.speechSynthesis?.cancel(); }; }, []);

  const speak = (a: string) => { const u = new SpeechSynthesisUtterance(a); u.lang = lang; speechSynthesis.cancel(); speechSynthesis.speak(u); };
  const ask = async (question: string, aloud = false) => {
    const q = question.trim();
    if (!q) return;
    const id = Date.now();
    setText(''); setNote('');
    setCards((c) => [{ id, q }, ...c].slice(0, 20));
    let patch: Partial<Card>;
    try { const a = await api<Answer>(`/matches/${m.id}/ask`, { question: q }); patch = { a }; if (aloud) speak(a.answer); } catch (e) { const saved = (e as ApiError).code === 'NETWORK' ? askOffline(m, q) : null; patch = saved ? { a: saved } : { error: (e as ApiError).message }; if (saved && aloud) speak(saved.answer); }
    setCards((c) => c.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  };
  /** Brave shows the browser's speech feature but blocks the service behind it, and Firefox has none. There, our server listens. */
  const recordOwn = async () => {
    setNote(''); setMic('on');
    try {
      rec.current = await record(async (audio) => {
        if (!audio) { setMic('off'); setNote('I didn’t hear anything. Try again.'); return; }
        setMic('busy');
        try {
          const { text: said } = await api<{ text: string }>(`/matches/${m.id}/ask/voice`, audio);
          if (said) void ask(said, true); else setNote('I didn’t hear a question. Try again.');
        } catch (e) { setNote((e as ApiError).message); }
        setMic('off');
      });
    } catch (e) { setMic('off'); setNote((e as Error).name === 'NotAllowedError' ? 'Allow the microphone to ask by voice.' : 'No microphone found. Type your question instead.'); }
  };
  const listen = () => {
    if (mic === 'on') { rec.current?.stop(); return; }
    if (mic === 'busy') return;
    if (own.current) { void recordOwn(); return; }
    const w = window as any;
    const r = new (w.SpeechRecognition ?? w.webkitSpeechRecognition)();
    let handedOver = false;
    rec.current = r;
    r.lang = lang; r.interimResults = true;
    r.onresult = (e: any) => { const said = [...e.results].map((x: any) => x[0].transcript).join(''); setText(said); if (e.results[e.results.length - 1].isFinal) void ask(said, true); };
    r.onerror = (e: any) => {
      if (e.error === 'aborted') return;
      if (e.error === 'not-allowed') setNote('Allow the microphone to ask by voice.');
      else if (e.error === 'no-speech') setNote('I didn’t hear anything. Try again.');
      else if (canRecord()) { own.current = handedOver = true; void recordOwn(); } // the browser's service is blocked or missing
      else setNote('Voice isn’t working right now. Type your question instead.');
    };
    r.onend = () => { if (!handedOver) setMic('off'); };
    setNote(''); setMic('on'); r.start();
  };
  return (
    <section aria-labelledby="ask-title">
      <h2 id="ask-title" className="sign text-3xl">Ask the match</h2>
      <p className="mt-1.5 text-muted">English or Hinglish. Every number comes from the balls bowled.</p>
      <form className="mt-4 flex gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(text); }}>
        <label htmlFor="ask-text" className="sr-only">Your question</label>
        <input id="ask-text" className="field" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder={mic === 'on' ? 'Listening. Speak now' : mic === 'busy' ? 'Writing it down' : 'Type your question'} autoComplete="off" />
        {voice && <button type="button" className={`btn !px-3.5 ${mic === 'on' ? 'btn-lamp' : 'btn-line'}`} disabled={mic === 'busy'} onClick={listen} aria-label={mic === 'on' ? 'Stop listening' : 'Ask by voice'} aria-pressed={mic === 'on'}><Mic size={19} aria-hidden /></button>}
        <button className="btn btn-lamp !px-3.5" disabled={!text.trim()} aria-label="Ask"><ArrowRight size={19} aria-hidden /></button>
      </form>
      {voice && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted" role="group" aria-label="Voice language">Voice:
          {([['en-IN', 'English'], ['hi-IN', 'Hindi']] as const).map(([v, l]) => <button key={v} type="button" aria-pressed={lang === v} onClick={() => setLang(v)} className={`min-h-11 px-2 font-semibold underline-offset-4 ${lang === v ? 'text-text underline decoration-lamp decoration-2' : ''}`}>{l}</button>)}
        </div>
      )}
      <p className="min-h-5 text-sm font-semibold text-cherry" aria-live="polite">{note}</p>
      <ul className="mt-1 grid gap-3" aria-live="polite">
        {cards.map((c) => (
          <li key={c.id} className="feed-row rounded-lg bg-board-2 p-4">
            <p className="text-sm font-semibold text-muted">{c.q}</p>
            {c.a ? (
              <>
                <p className="nums mt-1.5 text-[1.08rem] font-semibold">{c.a.answer}</p>
                <div className="mt-2 flex items-center justify-between gap-3 text-sm text-muted">
                  <span className="nums">{c.a.source === 'refusal' ? 'Not in the match data' : `${c.a.source === 'offline' ? 'Saved on this phone, at' : 'Match data at'} ${c.a.asOf.overs} overs, ball ${c.a.asOf.seq}`}</span>
                  <button className="grid size-11 place-items-center rounded-md hover:bg-board" onClick={() => speak(c.a!.answer)} aria-label="Read the answer aloud"><Volume2 size={18} aria-hidden /></button>
                </div>
              </>
            ) : c.error ? <p className="mt-1.5 font-semibold text-cherry">{c.error}</p> : <div role="status" className="skeleton mt-2 h-6 w-2/3" aria-label="Finding the answer" />}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">{IDEAS.map((q) => <button key={q} className="min-h-11 rounded-full border-2 border-line px-4 text-sm font-semibold hover:border-lamp" onClick={() => void ask(q)}>{q}</button>)}</div>
    </section>
  );
}
