import {
  apply, applyMut, bowl, bucketOf, current, Delivery, eventOf, formatOvers, IllegalDelivery, isLegal, MatchState,
  maxOversPerBowler, newMatch, Player, pointsFor, replay, resultOf, Role, scoreOf, teamRuns, BallMessage,
} from '../src';
import { hash, nextDelivery } from '../src/simulator';

const roles: Role[] = ['BAT', 'BAT', 'BAT', 'WK', 'BAT', 'AR', 'AR', 'BWL', 'BWL', 'BWL', 'BWL'];
const squad = (t: string): Player[] => roles.map((role, i) => ({ id: `${t}${i}`, name: `${t.toUpperCase()} ${i}`, team: t, order: i, role }));
const A = squad('a'), B = squad('b');
const players = new Map([...A, ...B].map((p) => [p.id, p]));
const lineups: [string[], string[]] = [A.map((p) => p.id), B.map((p) => p.id)];
const start = (overs = 20) => newMatch(1, overs, lineups);

/** Fills in who is at the crease, so each test states only what matters. */
const ball = (s: MatchState, over: Partial<Delivery> = {}): Delivery => {
  const i = current(s);
  const free = ['b7', 'b8'].find((id) => id !== i.previousBowlerId)!;
  return {
    strikerId: i.strikerId, nonStrikerId: i.nonStrikerId, bowlerId: i.bowlerId ?? free, runsBat: 0, completedRuns: 0, isBoundary: false,
    wide: 0, noBall: 0, byes: 0, legByes: 0, penalty: 0, wicket: null, shot: null, ...over,
  };
};
const play = (s: MatchState, ...balls: Partial<Delivery>[]) => balls.reduce<MatchState>((st, b) => apply(st, ball(st, b)), s);
const bat = (s: MatchState, id: string) => current(s).batters.find((b) => b.id === id)!;
const bwl = (s: MatchState, id = 'b7') => current(s).bowlers.find((b) => b.id === id)!;
const single = { runsBat: 1, completedRuns: 1 };

describe('scoring rules', () => {
  test('six legal dots complete the over and make a maiden', () => {
    const s = play(start(), {}, {}, {}, {}, {}, {});
    expect(current(s)).toMatchObject({ legalBalls: 6, bowlerId: null, previousBowlerId: 'b7', strikerId: 'a1' });
    expect(bwl(s).maidens).toBe(1);
  });
  test('a wide adds one and is not a legal ball or a ball faced', () => {
    const s = play(start(), { wide: 1 });
    expect(current(s)).toMatchObject({ runs: 1, legalBalls: 0, strikerId: 'a0' });
    expect(bat(s, 'a0').balls).toBe(0);
  });
  test('a wide where the batters run one changes strike', () => {
    expect(current(play(start(), { wide: 2, completedRuns: 1 }))).toMatchObject({ runs: 2, strikerId: 'a1' });
  });
  test('a wide to the boundary is five and keeps strike', () => {
    expect(current(play(start(), { wide: 5, isBoundary: true }))).toMatchObject({ runs: 5, strikerId: 'a0' });
  });
  test('a no-ball hit for six is seven, six to the batter, one ball faced, not legal', () => {
    const s = play(start(), { noBall: 1, runsBat: 6, isBoundary: true });
    expect(current(s)).toMatchObject({ runs: 7, legalBalls: 0, freeHit: true });
    expect(bat(s, 'a0')).toMatchObject({ runs: 6, balls: 1, sixes: 1 });
    expect(bwl(s).runs).toBe(7);
  });
  test('a no-ball with two byes charges the bowler one only', () => {
    const s = play(start(), { noBall: 1, byes: 2, completedRuns: 2 });
    expect(current(s)).toMatchObject({ runs: 3, strikerId: 'a0', extras: { noBall: 1, byes: 2 } });
    expect(bat(s, 'a0')).toMatchObject({ runs: 0, balls: 1 });
    expect(bwl(s).runs).toBe(1);
  });
  test('a no-ball with one leg-bye is two and changes strike', () => {
    expect(current(play(start(), { noBall: 1, legByes: 1, completedRuns: 1 }))).toMatchObject({ runs: 2, strikerId: 'a1' });
  });
  test('byes and leg-byes are legal, faced, and not charged to the bowler', () => {
    const s = play(start(), { legByes: 1, completedRuns: 1 }, { byes: 4, isBoundary: true });
    expect(current(s)).toMatchObject({ runs: 5, legalBalls: 2, strikerId: 'a1' });
    expect(bat(s, 'a0')).toMatchObject({ runs: 0, balls: 1 });
    expect(bwl(s).runs).toBe(0);
  });
  test('a run out off a no-ball counts, but not to the bowler; a catch is rejected', () => {
    const s = play(start(), { noBall: 1, wicket: { kind: 'runout', playerId: 'a1', end: 'bowler' } });
    expect(current(s).wickets).toBe(1);
    expect(bwl(s).wickets).toBe(0);
    expect(() => play(start(), { noBall: 1, wicket: { kind: 'caught', playerId: 'a0' } })).toThrow(IllegalDelivery);
  });
  test('off a wide: stumped is allowed, bowled is rejected', () => {
    expect(current(play(start(), { wide: 1, wicket: { kind: 'stumped', playerId: 'a0' } })).wickets).toBe(1);
    expect(() => play(start(), { wide: 1, wicket: { kind: 'bowled', playerId: 'a0' } })).toThrow(IllegalDelivery);
  });
  test('a free hit protects the batter, and survives a wide', () => {
    const s = play(start(), { noBall: 1 }, { wide: 1 });
    expect(current(s).freeHit).toBe(true);
    expect(() => play(s, { wicket: { kind: 'bowled', playerId: 'a0' } })).toThrow(IllegalDelivery);
    expect(current(play(s, {})).freeHit).toBe(false);
  });
  test('a single off the last ball keeps the same batter on strike', () => {
    expect(current(play(start(), {}, {}, {}, {}, {}, single)).strikerId).toBe('a0');
  });
  test('odd runs change strike, even runs do not', () => {
    expect(current(play(start(), { runsBat: 3, completedRuns: 3 })).strikerId).toBe('a1');
    expect(current(play(start(), { runsBat: 2, completedRuns: 2 })).strikerId).toBe('a0');
  });
  test('an over with two wides takes eight deliveries', () => {
    const s = play(start(), { wide: 1 }, {}, {}, { wide: 1 }, {}, {}, {});
    expect(current(s).bowlerId).toBe('b7');
    const done = play(s, {});
    expect(current(done).bowlerId).toBeNull();
    expect(current(done).overs[0].balls).toHaveLength(8);
    expect(bwl(done).maidens).toBe(0);
  });
  test('a boundary leaves the batters at their original ends', () => {
    expect(current(play(start(), { runsBat: 4, isBoundary: true })).strikerId).toBe('a0');
  });
  test('overthrow boundary: strike follows the runs completed', () => {
    expect(current(play(start(), { runsBat: 5, completedRuns: 1, isBoundary: true }))).toMatchObject({ runs: 5, strikerId: 'a1' });
  });
  test('penalty runs count for the team only', () => {
    const s = play(start(), { penalty: 5 });
    expect(current(s)).toMatchObject({ runs: 5, strikerId: 'a0' });
    expect(bwl(s).runs).toBe(0);
  });
  test('after a catch the new batter takes strike', () => {
    expect(current(play(start(), single, { wicket: { kind: 'caught', playerId: 'a1' } }))).toMatchObject({ strikerId: 'a2', nonStrikerId: 'a0' });
  });
  test('a run out puts the new batter at the end where it happened', () => {
    const out = (end: 'striker' | 'bowler') => current(play(start(), { ...single, wicket: { kind: 'runout', playerId: 'a0', end } }));
    expect(out('striker')).toMatchObject({ runs: 1, strikerId: 'a2', nonStrikerId: 'a1' });
    expect(out('bowler')).toMatchObject({ runs: 1, strikerId: 'a1', nonStrikerId: 'a2' });
  });
  test('a mix of runs, a wrong batter and a bowler change mid-over are rejected', () => {
    expect(() => play(start(), { runsBat: 1, byes: 1 })).toThrow(IllegalDelivery);
    expect(() => play(start(), { strikerId: 'a5' })).toThrow(IllegalDelivery);
    expect(() => play(start(), {}, { bowlerId: 'b8' })).toThrow(IllegalDelivery);
    expect(() => play(start(), {}, {}, {}, {}, {}, {}, { bowlerId: 'b7' })).toThrow(IllegalDelivery);
  });
  test('the tenth wicket ends the innings, and nothing more is accepted for it', () => {
    let s = start();
    for (let i = 0; i < 10; i++) s = play(s, { wicket: { kind: 'bowled', playerId: current(s).strikerId } });
    expect(s.innings[0]).toMatchObject({ wickets: 10, complete: true, legalBalls: 10 });
    expect(() => play(s, {})).toThrow(IllegalDelivery); // still names the old batters
  });
  test('a chase won on a no-ball ends the match', () => {
    let s = start(1);
    for (let i = 0; i < 6; i++) s = play(s, {});
    const second = { strikerId: 'b0', nonStrikerId: 'b1', bowlerId: 'a7' };
    s = apply(s, ball(s, { ...second, noBall: 1 }));
    expect(s.complete).toBe(true);
    expect(resultOf(s, ['Risers', 'Comets'])).toBe('Comets won by 10 wickets');
    expect(() => applyMut(s, ball(s, second))).toThrow(IllegalDelivery);
  });
  test('score line: overs, run rate, target and required rate', () => {
    expect(formatOvers(27)).toBe('4.3');
    expect(scoreOf(start()).runRate).toBe(0);
    let s = play(start(1), { runsBat: 4, isBoundary: true }, {}, {}, {}, {}, {});
    s = apply(s, ball(s, { strikerId: 'b0', nonStrikerId: 'b1', bowlerId: 'a7' }));
    expect(scoreOf(s)).toMatchObject({ innings: 2, target: 5, required: 5, ballsLeft: 5, requiredRate: 6 });
  });
});

describe('prediction buckets', () => {
  test.each([[0, '0-5'], [5, '0-5'], [6, '6-10'], [10, '6-10'], [11, '11+'], [30, '11+']])('%i runs falls in %s', (r, b) => expect(bucketOf(r)).toBe(b));
  test('ten for exact, three for the neighbour, none across', () => {
    expect([pointsFor('0-5', '0-5'), pointsFor('0-5', '6-10'), pointsFor('11+', '6-10'), pointsFor('0-5', '11+')]).toEqual([10, 3, 3, 0]);
  });
});

describe('simulator', () => {
  const run = (edition: number, overs = 20) => {
    let s = newMatch(edition, overs, lineups);
    const log: Delivery[] = [];
    while (!s.complete) { const d = nextDelivery(s, 'demo', players); applyMut(s, d); log.push(d); }
    return { s, log };
  };
  test('the same edition always plays out the same way', () => {
    expect(run(7).log).toEqual(run(7).log);
    expect(run(7).log).not.toEqual(run(8).log);
  });
  test('5,000 seeded matches (10,000 innings) never break an invariant', () => {
    let total = 0;
    for (let e = 1; e <= 5000; e++) {
      const overs = e % 25 === 0 ? 20 : 5;
      const { s } = run(e, overs);
      for (const i of s.innings) {
        const extras = Object.values(i.extras).reduce((a, b) => a + b, 0);
        if (i.wickets > 10 || i.legalBalls > overs * 6) throw new Error(`limits broken in ${e}`);
        if (i.runs !== extras + i.batters.reduce((a, b) => a + b.runs, 0)) throw new Error(`runs do not add up in ${e}`);
        if (i.runs !== i.overs.reduce((a, o) => a + o.runs, 0)) throw new Error(`overs do not add up in ${e}`);
        if (i.runs !== i.partnerships.reduce((a, p) => a + p.runs, 0)) throw new Error(`partnerships do not add up in ${e}`);
        if (i.legalBalls !== i.bowlers.reduce((a, b) => a + b.legalBalls, 0)) throw new Error(`balls do not add up in ${e}`);
        if (i.bowlers.some((b) => b.legalBalls > maxOversPerBowler(overs) * 6)) throw new Error(`quota broken in ${e}`);
      }
      if (overs === 20) total += s.innings[0].runs;
    }
    const average = total / 200;
    expect(average).toBeGreaterThan(125);
    expect(average).toBeLessThan(195);
  });
  test('every injected event really happens', () => {
    const s = start();
    expect(nextDelivery(s, 'demo', players, 'wicket').wicket).toBeTruthy();
    expect(nextDelivery(s, 'demo', players, 'six').runsBat).toBe(6);
    expect(isLegal(nextDelivery(s, 'demo', players, 'wide'))).toBe(false);
  });
  test('messages rebuild the exact state, across an edition change, with a line for every ball', () => {
    let s = newMatch(1, 2, lineups), seq = 0;
    const log: BallMessage[] = [];
    while (s.edition < 3) {
      if (s.complete) s = newMatch(s.edition + 1, 2, lineups);
      const r = bowl(s, nextDelivery(s, 'demo', players), { matchId: 'demo', seq: ++seq, ts: 0, name: (id) => players.get(id)!.name });
      s = r.state; log.push(JSON.parse(JSON.stringify(r.message)));
    }
    expect(replay(lineups, log)).toEqual(s);
    for (const b of log) {
      expect(b.commentary.text.length).toBeGreaterThan(10);
      expect(b.commentary.text).not.toMatch(/[{}]|undefined/);
      expect(teamRuns(b)).toBe(b.runs);
      expect(eventOf(b)).toBeTruthy();
    }
    expect(hash('x')).toBe(hash('x'));
  });
});
