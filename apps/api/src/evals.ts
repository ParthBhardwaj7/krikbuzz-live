/**
 * Scores the AI features against labelled questions, using whichever models .env turns on.
 * Run: npm run evals. It needs no database: the match is a fixed one, bowled in memory.
 */
import { BallMessage, bowl, eventOf, MatchState, newMatch, Player } from '@krikbuzz/cricket';
import { nextDelivery } from '@krikbuzz/cricket/dist/simulator';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AiService } from './ai/ai';
import { LlmProvider } from './ai/provider';
import { ModerationService } from './chat';
import { SQUADS } from './seed';

const load = (f: string) => readFileSync(resolve(__dirname, `../evals/${f}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const fakeRedis: any = { client: { incr: async () => 1, expire: async () => 1 }, get: async () => null, set: async () => undefined };
const roles = ['BAT', 'BAT', 'BAT', 'WK', 'BAT', 'AR', 'AR', 'BWL', 'BWL', 'BWL', 'BWL'] as const;
const people: Player[] = (['RIS', 'COM'] as const).flatMap((t) => SQUADS[t].players.map((name, i) => ({ id: `${t}-${i}`, name, team: t, order: i, role: roles[i] })));
const players = new Map(people.map((p) => [p.id, p]));
const name = (id: string) => players.get(id)!.name;

let state: MatchState = newMatch(3, 20, ['RIS', 'COM'].map((t) => people.filter((p) => p.team === t).map((p) => p.id)) as [string[], string[]]);
const balls: BallMessage[] = [];
while (!state.complete && balls.length < 175) { const r = bowl(state, nextDelivery(state, 'demo', players), { matchId: 'demo', seq: balls.length + 1, ts: 0, name }); state = r.state; balls.push(r.message); }
const channel: any = { id: 'demo', teams: [{ name: 'Rann Risers' }, { name: 'Konkan Comets' }], players, state, lastSeq: balls.length, ring: balls.map((msg) => ({ seq: msg.seq, msg })), fans: new Set(), watching: 0 };

// The truth, counted straight from the raw balls and not by the code under test.
const sum = (of: (b: BallMessage) => string, n: (b: BallMessage) => number) => { const m = new Map<string, number>(); for (const b of balls) m.set(of(b), (m.get(of(b)) ?? 0) + n(b)); return [...m].sort((a, b) => b[1] - a[1]); };
const [topName, topRuns] = sum((b) => b.striker, (b) => b.runsBat)[0];
const topSixes = balls.filter((b) => b.striker === topName && b.isBoundary && b.runsBat === 6).length;
const mostWickets = sum((b) => b.bowler, (b) => (b.wicket && b.wicket.kind !== 'runout' ? 1 : 0));
const innings = balls[balls.length - 1].innings;
const now = balls[balls.length - 1].score;
const overRuns = (o: number) => balls.filter((b) => b.over === o - 1 && b.innings === (balls.some((x) => x.innings === innings && x.over === o - 1) ? innings : 1)).reduce((n, b) => n + b.runs, 0);
const sixes = [1, 2].map((i) => balls.filter((b) => b.innings === i && b.isBoundary && b.runsBat === 6).length);
const expected: Record<string, (a: string, c: any) => boolean> = {
  top: (a) => a.includes(topName) && a.includes(`${topRuns} run`),
  player: (a) => a.includes(topName) && [`${topRuns} run`, `${topSixes} six`].some((x) => a.includes(x)),
  bowler: (a) => mostWickets.some(([n, w]) => w === mostWickets[0][1] && a.includes(n) && a.includes(`${w} wicket`)),
  boundaries: (a) => sixes.some((n) => a.includes(`${n} six`)),
  over: (a, c) => a.includes(`${overRuns(c.over)} run`),
  score: (a) => a.includes(`${now.runs}/${now.wickets}`) || (now.required !== null && a.includes(`${now.required} run`)),
  refuse: (a) => !/\d/.test(a) && /only answer from this match|sirf is match/.test(a),
};
// Every number the match really contains. Anything else in an answer was made up.
const real = new Set<string>();
const note = (x: unknown): void => { if (typeof x === 'number' || typeof x === 'string') for (const n of String(x).match(/\d+/g) ?? []) real.add(n); else if (x && typeof x === 'object') Object.values(x).forEach(note); };

async function pool<T, R>(items: T[], size: number, work: (x: T) => Promise<R>) { const out: R[] = []; let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const k = i++; out[k] = await work(items[k]); } })); return out; }

async function main() {
  const llm = new LlmProvider(fakeRedis);
  if (!llm.enabled) console.log('No model key in .env: scoring the built-in rules only.');
  const ai = new AiService(llm, fakeRedis, null as any, null as any, null as any, null as any);
  const mod = new ModerationService(llm, fakeRedis, undefined as any, undefined as any);
  note(state);
  for (const b of balls) note([b.score, ...[b.over + 1, b.runs]]);

  const ask = await pool(load('ask'), 3, async (c: any) => {
    const q = c.q.replace('{top}', topName);
    const at = Date.now();
    const r = await ai.ask(channel, q);
    const rates = r.answer.match(/\d+\.\d\d/g) ?? []; // rates are divisions, so they are checked by the unit tests
    const invented = (rates.reduce((s: string, x: string) => s.replace(x, ''), r.answer).match(/\d+/g) ?? []).filter((n) => !real.has(n));
    return { q, ms: Date.now() - at, ok: expected[c.kind](r.answer, c), invented, answer: r.answer, source: r.source };
  });
  const chat = await pool(load('moderation'), 3, async (c: any) => { const at = Date.now(); const v = await mod.check(c.t); return { ...c, ms: Date.now() - at, right: v.allow === c.ok, by: v.by }; });

  // Commentary: real balls of each kind, in batches of four, as in the live match.
  const kinds = ['wicket', 'six', 'four', 'wide', 'noball', 'runs', 'dot', 'legbye'].flatMap((k) => balls.filter((b) => eventOf(b) === k).slice(0, 4));
  const batches = Array.from({ length: Math.ceil(kinds.length / 4) }, (_, i) => kinds.slice(i * 4, i * 4 + 4).map((b) => b));
  const lines = llm.enabled ? (await pool(batches, 2, (b) => ai.writeLines(b, name, people.map((p) => p.name)))).flat() : [];

  for (const r of ask) if (!r.ok || r.invented.length) console.log(`ASK   ${r.q}\n      ${r.answer}${r.invented.length ? `  [not in the match: ${r.invented}]` : ''}`);
  for (const r of chat) if (!r.right) console.log(`CHAT  "${r.t}" should be ${r.ok ? 'allowed' : 'blocked'} (${r.by})`);
  for (const l of lines.slice(0, 40)) console.log(`${l.text ? 'LINE ' : 'BAD  '} ${eventOf(l.ball).padEnd(7)} ${l.text ?? l.raw}`);
  const p95 = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length * 0.95)];
  const wrong = ask.reduce((n, r) => n + r.invented.length, 0);
  console.log(`\nAsk          ${ask.filter((r) => r.ok).length}/${ask.length} right, ${wrong} invented numbers, ${ask.filter((r) => r.source === 'ai').length} worded by the model, p95 ${p95(ask.map((r) => r.ms))} ms`);
  console.log(`Moderation   ${chat.filter((r) => r.right).length}/${chat.length} right, p95 ${p95(chat.map((r) => r.ms))} ms`);
  if (lines.length) console.log(`Commentary   ${lines.filter((l) => l.text).length}/${lines.length} model lines passed their checks`);
  process.exit(wrong || ask.filter((r) => r.ok).length < ask.length * 0.9 ? 1 : 0);
}
void main();
