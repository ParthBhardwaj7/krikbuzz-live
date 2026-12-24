import { eventOf } from '../commentary';
import { formatOvers, occasion, resultOf, scoreOf } from '../engine';
import { ballLabel } from '../message';
import type { BallMessage, Innings, MatchState, Player } from '../types';
import type { Facts } from './slots';

export const TOOLS = ['get_score', 'top_scorer', 'best_bowler', 'batting_card', 'bowling_card', 'player_stats', 'over_summary', 'current_partnership', 'fall_of_wickets', 'recent_balls', 'boundaries', 'extras',
  'on_strike', 'last_wicket', 'best_economy', 'best_strike_rate', 'dot_balls', 'powerplay', 'last_overs', 'biggest_over', 'score_at', 'milestones', 'openers', 'compare', 'best_partnership', 'toss', 'overs_left', 'faced_in_over'] as const;
export type Tool = (typeof TOOLS)[number];
export interface ToolArgs { innings?: 1 | 2 | null; player?: string | null; over?: number | null; n?: number | null }
export interface ToolResult { facts: Facts; ranked: boolean; en: string; hi: string }
export interface Snapshot { state: MatchState; balls: BallMessage[]; players: Map<string, Player>; teams: [string, string]; matchId?: string }
/** Tools whose one or two facts a model may put in its own words. The rest answer with their template, word for word. */
export const MODEL_MAY_PHRASE: ReadonlySet<Tool> = new Set(['get_score', 'top_scorer', 'best_bowler', 'player_stats']);

const lines = (parts: string[]) => parts.join(', ');
const rate = (runs: number, per: number, scale: number) => (per ? ((runs * scale) / per).toFixed(2) : '0.00');

/** Every statistic is computed here, from the stored balls. Each answer comes with an English and a Hinglish template. */
export function runTool(tool: Tool, args: ToolArgs, snap: Snapshot): ToolResult | null {
  const { state, balls, players, teams } = snap;
  const name = (id: string) => players.get(id)!.name;
  let inn: Innings | undefined = args.innings ? state.innings[args.innings - 1] : state.innings[state.innings.length - 1];
  // "Over 10" early in the chase can only mean the first innings.
  if (tool === 'over_summary' && args.over != null && !args.innings && inn && !inn.overs[args.over]) inn = [...state.innings].reverse().find((i) => i.overs[args.over!]);
  const chosen = args.innings ? state.innings.filter((i) => i.number === args.innings) : state.innings;
  if (!inn) return args.innings === 2 && state.innings.length === 1 ? { facts: {}, ranked: false, en: 'The second innings has not started yet.', hi: 'Doosri innings abhi shuru nahi hui hai.' } : null;
  const facts: Facts = { team: { v: teams[inn.batting] }, score: { v: `${inn.runs}/${inn.wickets}` }, overs: { v: formatOvers(inn.legalBalls), unit: 'over' } };
  if (['bowling_card', 'extras', 'dot_balls'].includes(tool)) facts.fielding = { v: teams[1 - inn.batting] };
  const own = balls.filter((b) => b.innings === inn!.number);
  const ok = (en: string, hi: string, ranked = false): ToolResult => ({ facts, ranked, en, hi });

  switch (tool) {
    case 'get_score': {
      facts.run_rate = { v: rate(inn.runs, inn.legalBalls, 6) };
      const result = resultOf(state, teams);
      if (result && !args.innings) {
        facts.result = { v: result };
        return ok('{result}. {team} finished on {score} in {overs}.', '{result}. {team} ka final score {score}, {overs} mein.');
      }
      if (inn.target !== null && !inn.complete) {
        const s = scoreOf(state);
        Object.assign(facts, { target: { v: inn.target }, needed: { v: s.required!, unit: 'run' }, balls_left: { v: s.ballsLeft, unit: 'ball' }, required_rate: { v: s.requiredRate?.toFixed(2) ?? '0.00' } });
        return ok('{team} are {score} after {overs}, chasing {target}. They need {needed} from {balls_left}, a required rate of {required_rate} against a current rate of {run_rate}.',
          '{team} {score} par hai, {overs} ke baad, target {target}. Jeetne ke liye {needed} chahiye {balls_left} mein, required rate {required_rate}, current rate {run_rate}.');
      }
      return inn.complete
        ? ok('{team} finished on {score} in {overs}, at a run rate of {run_rate}.', '{team} ne {overs} mein {score} banaye, run rate {run_rate}.')
        : ok('{team} are {score} after {overs}, scoring at {run_rate} an over.', '{team} {score} par hai, {overs} ke baad. Run rate {run_rate} hai.');
    }
    case 'top_scorer': {
      const all = chosen.flatMap((i) => i.batters).sort((a, b) => b.runs - a.runs || a.balls - b.balls);
      const t = all[0];
      if (!t || !t.runs) return ok('Nobody has scored yet. {team} are {score}.', 'Abhi tak kisi ne run nahi banaya. {team} {score} par hai.');
      Object.assign(facts, { 'top.name': { v: name(t.id) }, 'top.runs': { v: t.runs, unit: 'run' }, 'top.balls': { v: t.balls, unit: 'ball' }, 'top.fours': { v: t.fours, unit: 'four' }, 'top.sixes': { v: t.sixes, unit: 'six' }, 'top.strike_rate': { v: rate(t.runs, t.balls, 100) } });
      return ok('{top.name} is the top scorer with {top.runs} off {top.balls}, with {top.fours} and {top.sixes}, at a strike rate of {top.strike_rate}.', 'Sabse zyada run {top.name} ne banaye hain: {top.runs}, {top.balls} mein, {top.fours} aur {top.sixes} ke saath. Strike rate {top.strike_rate}.', true);
    }
    case 'best_bowler': {
      const all = chosen.flatMap((i) => i.bowlers).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
      const b = all[0];
      if (!b) return ok('No one has bowled a ball yet.', 'Abhi tak kisi ne ball nahi daali.');
      Object.assign(facts, { 'best.name': { v: name(b.id) }, 'best.wickets': { v: b.wickets, unit: 'wicket' }, 'best.runs': { v: b.runs, unit: 'run' }, 'best.overs': { v: formatOvers(b.legalBalls), unit: 'over' } });
      return ok('{best.name} has the best figures: {best.wickets} for {best.runs} in {best.overs}.', 'Sabse achhi bowling {best.name} ki hai: {best.wickets}, {best.runs} dekar, {best.overs} mein.', true);
    }
    case 'batting_card': {
      const list = inn.batters.map((b, i) => {
        facts[`b${i}.name`] = { v: name(b.id) }; facts[`b${i}.runs`] = { v: b.runs, unit: 'run' }; facts[`b${i}.balls`] = { v: b.balls, unit: 'ball' };
        return `{b${i}.name} {b${i}.runs} off {b${i}.balls}`;
      });
      return ok(`{team} batting: ${lines(list)}.`, `{team} ki batting: ${lines(list.map((l) => l.replace(' off ', ', ')))}.`);
    }
    case 'bowling_card': {
      if (!inn.bowlers.length) return ok('No one has bowled a ball yet.', 'Abhi tak kisi ne ball nahi daali.');
      const list = inn.bowlers.map((b, i) => {
        facts[`w${i}.name`] = { v: name(b.id) }; facts[`w${i}.wickets`] = { v: b.wickets, unit: 'wicket' }; facts[`w${i}.runs`] = { v: b.runs, unit: 'run' }; facts[`w${i}.overs`] = { v: formatOvers(b.legalBalls), unit: 'over' };
        return `{w${i}.name} {w${i}.wickets} for {w${i}.runs} in {w${i}.overs}`;
      });
      return ok(`{fielding} bowling: ${lines(list)}.`, `{fielding} ki bowling: ${lines(list)}.`);
    }
    case 'player_stats': {
      const p = [...players.values()].find((x) => x.name === args.player);
      if (!p) return null;
      facts['p.name'] = { v: p.name };
      const en: string[] = [], hi: string[] = [];
      for (const i of state.innings) {
        const b = i.batters.find((x) => x.id === p.id);
        if (b) {
          Object.assign(facts, { 'p.runs': { v: b.runs, unit: 'run' }, 'p.balls': { v: b.balls, unit: 'ball' }, 'p.fours': { v: b.fours, unit: 'four' }, 'p.sixes': { v: b.sixes, unit: 'six' }, 'p.strike_rate': { v: rate(b.runs, b.balls, 100) }, 'p.status': { v: b.out ? `out ${b.out.kind === 'runout' ? 'run out' : b.out.kind === 'hitwicket' ? 'hit wicket' : b.out.kind}` : 'not out' } });
          en.push('has {p.runs} off {p.balls} with {p.fours} and {p.sixes}, strike rate {p.strike_rate}, {p.status}');
          hi.push('ne {p.runs} banaye, {p.balls} mein, {p.fours} aur {p.sixes}, strike rate {p.strike_rate}, {p.status}');
        }
        const w = i.bowlers.find((x) => x.id === p.id);
        if (w) {
          Object.assign(facts, { 'p.wickets': { v: w.wickets, unit: 'wicket' }, 'p.conceded': { v: w.runs, unit: 'run' }, 'p.overs': { v: formatOvers(w.legalBalls), unit: 'over' }, 'p.economy': { v: rate(w.runs, w.legalBalls, 6) } });
          en.push('has taken {p.wickets} for {p.conceded} in {p.overs}, economy {p.economy}');
          hi.push('ne {p.wickets} liye, {p.conceded} dekar, {p.overs} mein, economy {p.economy}');
        }
      }
      return en.length ? ok(`{p.name} ${en.join(', and ')}.`, `{p.name} ${hi.join(', aur ')}.`)
        : ok('{p.name} has yet to bat or bowl in this match.', '{p.name} ne is match mein abhi tak batting ya bowling nahi ki.');
    }
    case 'over_summary': {
      const done = inn.overs.filter((o, i) => i < inn.overs.length - 1 || inn.bowlerId === null || inn.complete);
      const over = args.over == null ? done[done.length - 1] : inn.overs[args.over];
      if (!over) return args.over == null ? ok('The first over is still going.', 'Pehla over abhi chal raha hai.') : null;
      Object.assign(facts, { over: { v: `over ${over.over + 1}` }, 'o.runs': { v: over.runs, unit: 'run' }, 'o.wickets': { v: over.wickets, unit: 'wicket' }, deliveries: { v: over.balls.join(' ') }, bowler: { v: name(over.bowlerId) } });
      return ok('In {over}, {bowler} gave up {o.runs} and {team} lost {o.wickets}. Ball by ball: {deliveries}', '{over} mein {bowler} ne {o.runs} diye aur {o.wickets} gire. Har ball: {deliveries}');
    }
    case 'current_partnership': {
      const p = inn.partnerships[inn.partnerships.length - 1];
      Object.assign(facts, { first: { v: name(p.a) }, second: { v: name(p.b) }, 'stand.runs': { v: p.runs, unit: 'run' }, 'stand.balls': { v: p.balls, unit: 'ball' } });
      return ok('{first} and {second} have put on {stand.runs} off {stand.balls} together.', '{first} aur {second} ki partnership {stand.runs} ki hai, {stand.balls} mein.');
    }
    case 'fall_of_wickets': {
      if (!inn.falls.length) return ok('{team} have not lost a wicket. They are {score}.', '{team} ka abhi tak koi wicket nahi gira. Score {score}.');
      const list = inn.falls.map((f, i) => {
        facts[`f${i}.name`] = { v: name(f.playerId) }; facts[`f${i}.score`] = { v: `${f.runs}/${f.wickets}` }; facts[`f${i}.at`] = { v: f.overs, unit: 'over' };
        return `{f${i}.name} at {f${i}.score} ({f${i}.at})`;
      });
      return ok(`{team} wickets: ${lines(list)}.`, `{team} ke wickets: ${lines(list.map((l) => l.replace(' at ', ' ')))}.`);
    }
    case 'recent_balls': {
      const last = balls.slice(-Math.min(12, Math.max(1, args.n ?? 6)));
      if (!last.length) return null;
      facts.count = { v: last.length, unit: 'ball' };
      const words = last.map((b) => { const e = eventOf(b); return `${ballLabel(b)} ${e === 'dot' ? 'dot' : e === 'wicket' ? 'WICKET' : e === 'runs' ? b.runs : e === 'four' || e === 'six' ? e.toUpperCase() : `${e === 'legbye' ? 'leg-bye' : e === 'noball' ? 'no-ball' : e} +${b.runs}`}`; });
      facts.list = { v: words.join(', ') };
      return ok('The last {count}: {list}. {team} are {score}.', 'Pichli {count}: {list}. {team} {score} par hai.');
    }
    case 'boundaries': {
      const list = chosen.map((i) => {
        const k = `t${i.number}`;
        facts[`${k}.team`] = { v: teams[i.batting] };
        facts[`${k}.fours`] = { v: i.batters.reduce((n, b) => n + b.fours, 0), unit: 'four' };
        facts[`${k}.sixes`] = { v: i.batters.reduce((n, b) => n + b.sixes, 0), unit: 'six' };
        return k;
      });
      return ok(`${list.map((k) => `{${k}.team} have hit {${k}.fours} and {${k}.sixes}`).join('; ')}.`, `${list.map((k) => `{${k}.team} ne {${k}.fours} aur {${k}.sixes} maare`).join('; ')}.`);
    }
    case 'on_strike': {
      if (inn.complete) return ok('Nobody is batting right now. {team} finished on {score}.', 'Abhi koi batting nahi kar raha. {team} ka score {score} raha.');
      const [a, b] = [inn.strikerId, inn.nonStrikerId].map((id) => inn!.batters.find((x) => x.id === id)!);
      Object.assign(facts, { 's.name': { v: name(a.id) }, 's.runs': { v: a.runs, unit: 'run' }, 's.balls': { v: a.balls, unit: 'ball' }, 'n.name': { v: name(b.id) }, 'n.runs': { v: b.runs, unit: 'run' }, 'n.balls': { v: b.balls, unit: 'ball' } });
      return ok('{s.name} is on strike with {s.runs} off {s.balls}. {n.name} is at the other end with {n.runs} off {n.balls}.', 'Strike par {s.name} hai: {s.runs}, {s.balls} mein. Doosre end par {n.name}: {n.runs}, {n.balls} mein.');
    }
    case 'last_wicket': {
      const at = args.innings ? inn : [...state.innings].reverse().find((i) => i.falls.length);
      const f = at?.falls[at.falls.length - 1];
      if (!at || !f) return ok('No wicket has fallen yet. {team} are {score}.', 'Abhi tak koi wicket nahi gira. {team} {score} par hai.');
      const b = at.batters.find((x) => x.id === f.playerId)!, how = b.out!;
      Object.assign(facts, { team: { v: teams[at.batting] }, 'out.name': { v: name(b.id) }, 'out.runs': { v: b.runs, unit: 'run' }, 'out.balls': { v: b.balls, unit: 'ball' }, fell: { v: `${f.runs}/${f.wickets}` }, fell_at: { v: f.overs, unit: 'over' }, bowler: { v: name(how.bowlerId) } });
      if (how.fielderId) facts.fielder = { v: name(how.fielderId) };
      const en = { bowled: 'bowled by {bowler}', caught: 'caught by {fielder} off {bowler}', lbw: 'lbw to {bowler}', runout: 'run out by {fielder}', stumped: 'stumped by {fielder} off {bowler}', hitwicket: 'hit wicket, with {bowler} bowling' }[how.kind];
      const hi = { bowled: 'bowled, bowler {bowler}', caught: 'catch out, catch {fielder} ne liya aur bowler {bowler}', lbw: 'lbw, bowler {bowler}', runout: 'run out, {fielder} ne kiya', stumped: 'stumped, keeper {fielder} aur bowler {bowler}', hitwicket: 'hit wicket, bowler {bowler}' }[how.kind];
      return ok(`The last wicket was {out.name}, ${en}, for {out.runs} off {out.balls}. {team} were {fell} after {fell_at}.`, `Aakhri wicket {out.name} ka gira: ${hi}. {out.runs} banaye, {out.balls} mein. Tab {team} {fell} par thi, {fell_at} ke baad.`);
    }
    case 'best_economy': {
      const b = chosen.flatMap((i) => i.bowlers).filter((x) => x.legalBalls >= 6).sort((x, y) => x.runs / x.legalBalls - y.runs / y.legalBalls || y.legalBalls - x.legalBalls)[0];
      if (!b) return ok('Nobody has finished an over yet.', 'Abhi tak kisi ne poora over nahi daala.');
      Object.assign(facts, { 'e.name': { v: name(b.id) }, 'e.economy': { v: rate(b.runs, b.legalBalls, 6) }, 'e.runs': { v: b.runs, unit: 'run' }, 'e.overs': { v: formatOvers(b.legalBalls), unit: 'over' } });
      return ok('{e.name} has the best economy: {e.economy} an over, with {e.runs} given away in {e.overs}.', 'Sabse achhi economy {e.name} ki hai: {e.economy} per over, {e.runs} dekar, {e.overs} mein.', true);
    }
    case 'best_strike_rate': {
      const b = chosen.flatMap((i) => i.batters).filter((x) => x.balls >= 10).sort((x, y) => y.runs / y.balls - x.runs / x.balls)[0];
      if (!b) return ok('Nobody has faced ten balls yet.', 'Abhi tak kisi ne das ball nahi kheli.');
      Object.assign(facts, { 'r.name': { v: name(b.id) }, 'r.strike_rate': { v: rate(b.runs, b.balls, 100) }, 'r.runs': { v: b.runs, unit: 'run' }, 'r.balls': { v: b.balls, unit: 'ball' } });
      return ok('{r.name} has the best strike rate among batters who have faced ten balls: {r.strike_rate}, from {r.runs} off {r.balls}.', 'Das ya zyada ball khelne walon mein sabse achha strike rate {r.name} ka hai: {r.strike_rate}, {r.runs}, {r.balls} mein.', true);
    }
    case 'dot_balls': {
      const dots = own.filter((b) => b.runs === 0);
      const by = new Map<string, number>();
      for (const b of dots) by.set(b.bowler, (by.get(b.bowler) ?? 0) + 1);
      const most = [...by].sort((a, b) => b[1] - a[1])[0];
      facts.dots = { v: `${dots.length} dot ball${dots.length === 1 ? '' : 's'}` };
      if (!most) return ok('There have been {dots} in this innings.', 'Is innings mein abhi tak {dots} hui hain.');
      Object.assign(facts, { 'd.name': { v: most[0] }, 'd.dots': { v: most[1] } });
      return ok('{fielding} have bowled {dots} in this innings. {d.name} has bowled the most: {d.dots}.', '{fielding} ne is innings mein {dots} daali hain. Sabse zyada {d.name} ne: {d.dots}.', true);
    }
    case 'powerplay': case 'last_overs': {
      const total = Math.max(1, Math.round(state.oversLimit * 0.3));
      const from = tool === 'powerplay' ? 0 : Math.max(0, inn.overs.length - Math.min(20, Math.max(1, args.n ?? 3)));
      const list = inn.overs.slice(from, tool === 'powerplay' ? total : undefined);
      if (!list.length) return ok('{team} have not faced a ball yet.', '{team} ne abhi tak ek bhi ball nahi kheli.');
      Object.assign(facts, { 'p.runs': { v: list.reduce((n, o) => n + o.runs, 0), unit: 'run' }, 'p.wickets': { v: list.reduce((n, o) => n + o.wickets, 0), unit: 'wicket' }, span: { v: list.length === 1 ? `over ${from + 1}` : `overs ${from + 1} to ${from + list.length}` } });
      return tool === 'powerplay'
        ? ok('In the powerplay ({span}), {team} made {p.runs} and lost {p.wickets}.', 'Powerplay ({span}) mein {team} ne {p.runs} banaye aur {p.wickets} gire.')
        : ok('In {span}, {team} made {p.runs} and lost {p.wickets}.', '{span} mein {team} ne {p.runs} banaye aur {p.wickets} gire.');
    }
    case 'biggest_over': {
      const o = [...inn.overs].sort((a, b) => b.runs - a.runs)[0];
      if (!o) return ok('No over has been bowled yet.', 'Abhi tak koi over nahi hua.');
      Object.assign(facts, { over: { v: `over ${o.over + 1}` }, 'o.runs': { v: o.runs, unit: 'run' }, bowler: { v: name(o.bowlerId) }, deliveries: { v: o.balls.join(' ') } });
      return ok('The biggest over for {team} is {over}: {o.runs} off {bowler}. Ball by ball: {deliveries}', '{team} ka sabse bada over {over} hai: {o.runs}, bowler {bowler}. Har ball: {deliveries}', true);
    }
    case 'score_at': {
      const b = args.n ? own[own.length - 1 - args.n] : [...own].reverse().find((x) => x.score.overs === `${(args.over ?? -1) + 1}.0`);
      if (!b) return args.n ? ok('This innings is not that old yet. {team} are {score} after {overs}.', 'Yeh innings abhi itni purani nahi hai. {team} {score} par hai, {overs} ke baad.')
        : args.over == null ? null : ok('That over has not been completed in this innings. {team} are {score} after {overs}.', 'Woh over is innings mein abhi poora nahi hua. {team} {score} par hai, {overs} ke baad.');
      Object.assign(facts, { then: { v: `${b.score.runs}/${b.score.wickets}` }, then_overs: { v: b.score.overs, unit: 'over' } });
      if (args.n) facts.ago = { v: args.n, unit: 'ball' };
      return args.n ? ok('{ago} ago {team} were {then}, after {then_overs}. Now they are {score}.', '{ago} pehle {team} {then} par thi, {then_overs} ke baad. Ab score {score} hai.')
        : ok('After {then_overs}, {team} were {then}.', '{then_overs} ke baad {team} {then} par thi.');
    }
    case 'milestones': {
      const all = chosen.flatMap((i) => i.batters).filter((b) => b.runs >= 50).sort((a, b) => b.runs - a.runs);
      if (!all.length) return ok('Nobody has reached fifty in this match yet.', 'Is match mein abhi tak kisi ne fifty nahi maari.');
      const list = all.map((b, i) => { Object.assign(facts, { [`m${i}.name`]: { v: name(b.id) }, [`m${i}.runs`]: { v: b.runs, unit: 'run' }, [`m${i}.balls`]: { v: b.balls, unit: 'ball' } }); return `{m${i}.name} {m${i}.runs} off {m${i}.balls}`; });
      return ok(`Fifty or more so far: ${lines(list)}.`, `Fifty ya usse zyada: ${lines(list.map((l) => l.replace(' off ', ', ')))}.`);
    }
    case 'openers': {
      Object.assign(facts, { first: { v: name(inn.batters[0].id) }, second: { v: name(inn.batters[1].id) } });
      return ok('{first} and {second} opened the batting for {team}.', '{team} ke openers {first} aur {second} hain.');
    }
    case 'compare': {
      const [a, b] = state.innings;
      if (!b || !b.legalBalls) return ok('Only {team} have batted so far, and they are {score} after {overs}. There is nothing to compare yet.', 'Abhi tak sirf {team} ne batting ki hai: {score}, {overs} ke baad.');
      const then = [...balls].reverse().find((x) => x.innings === 1 && x.score.overs === formatOvers(b.legalBalls));
      Object.assign(facts, { chasing: { v: teams[b.batting] }, chase: { v: `${b.runs}/${b.wickets}` }, stage: { v: formatOvers(b.legalBalls), unit: 'over' }, other: { v: teams[a.batting] }, total: { v: `${a.runs}/${a.wickets}` } });
      if (!then) return ok('{chasing} are {chase} after {stage}. {other} finished on {total}.', '{chasing} {chase} par hai, {stage} ke baad. {other} ka score {total} tha.');
      facts.then = { v: `${then.score.runs}/${then.score.wickets}` };
      return ok('After {stage}, {chasing} are {chase}. {other} were {then} at the same stage and finished on {total}.', '{stage} ke baad {chasing} {chase} par hai. Isi stage par {other} {then} par thi aur {total} par khatam hui.');
    }
    case 'best_partnership': {
      if (args.n === 1) {
        const o = inn.partnerships[0];
        Object.assign(facts, { first: { v: name(o.a) }, second: { v: name(o.b) }, 'stand.runs': { v: o.runs, unit: 'run' }, 'stand.balls': { v: o.balls, unit: 'ball' } });
        return ok('The opening stand for {team} was {stand.runs} off {stand.balls}, between {first} and {second}.', '{team} ki opening partnership {stand.runs} ki thi, {stand.balls} mein: {first} aur {second}.');
      }
      const p = chosen.flatMap((i) => i.partnerships).sort((a, b) => b.runs - a.runs)[0];
      Object.assign(facts, { first: { v: name(p.a) }, second: { v: name(p.b) }, 'stand.runs': { v: p.runs, unit: 'run' }, 'stand.balls': { v: p.balls, unit: 'ball' } });
      return ok('The biggest stand so far is {stand.runs} off {stand.balls}, between {first} and {second}.', 'Sabse badi partnership {first} aur {second} ki hai: {stand.runs}, {stand.balls} mein.', true);
    }
    case 'faced_in_over': {
      const o = args.over == null ? inn.overs[inn.overs.length - 1] : inn.overs[args.over];
      const who = [...snap.players.values()].find((p) => p.name === args.player)?.id ?? inn.strikerId;
      if (!o || !who) return null;
      const faced = own.filter((b) => b.over === o.over && b.strikerId === who && b.isBallFaced);
      Object.assign(facts, { 'x.name': { v: name(who) }, 'x.balls': { v: faced.length, unit: 'ball' }, 'x.runs': { v: faced.reduce((n, b) => n + b.runsBat, 0), unit: 'run' }, over: { v: `over ${o.over + 1}` } });
      return ok('{x.name} faced {x.balls} in {over} and made {x.runs}.', '{x.name} ne {over} mein {x.balls} kheli aur {x.runs} banaye.');
    }
    case 'overs_left': {
      Object.assign(facts, { left: { v: formatOvers(state.oversLimit * 6 - inn.legalBalls), unit: 'over' }, limit: { v: state.oversLimit } });
      return inn.complete ? ok('The innings is over. {team} finished on {score}.', 'Innings khatam ho gayi. {team} ka score {score} raha.')
        : ok('{team} have {left} left of their {limit}. They are {score}.', '{team} ke {limit} mein se {left} baaki hain. Score {score} hai.');
    }
    case 'toss': {
      const o = occasion(snap.matchId ?? 'demo', state, teams);
      Object.assign(facts, { winner: { v: o.tossWinner }, ground: { v: o.ground } });
      return ok(`{winner} won the toss at {ground} and chose to ${o.tossChoice}.`, `{winner} ne {ground} par toss jeeta aur pehle ${o.tossChoice === 'bat' ? 'batting' : 'bowling'} chuni.`);
    }
    case 'extras': {
      const e = inn.extras;
      Object.assign(facts, { total: { v: e.wide + e.noBall + e.byes + e.legByes + e.penalty, unit: 'extra' }, wides: { v: e.wide }, no_balls: { v: e.noBall }, byes: { v: e.byes }, leg_byes: { v: e.legByes } });
      return ok('{fielding} have given away {total}: wides {wides}, no-balls {no_balls}, byes {byes}, leg-byes {leg_byes}.', '{fielding} ne {total} diye hain: wides {wides}, no-balls {no_balls}, byes {byes}, leg-byes {leg_byes}.');
    }
  }
}
