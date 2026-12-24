import type { Bucket, Delivery, Innings, MatchState, Score } from './types';

export class IllegalDelivery extends Error {}
const reject = (why: string): never => { throw new IllegalDelivery(why); };

export const teamRuns = (d: Pick<Delivery, 'runsBat' | 'wide' | 'noBall' | 'byes' | 'legByes' | 'penalty'>) =>
  d.runsBat + d.wide + d.noBall + d.byes + d.legByes + d.penalty;
export const isLegal = (d: Pick<Delivery, 'wide' | 'noBall'>) => d.wide === 0 && d.noBall === 0;
export const isBallFaced = (d: Pick<Delivery, 'wide'>) => d.wide === 0;
export const chargedRuns = (d: Pick<Delivery, 'runsBat' | 'wide' | 'noBall'>) => d.runsBat + d.wide + d.noBall;

export const formatOvers = (legal: number) => `${Math.floor(legal / 6)}.${legal % 6}`;
export const bucketOf = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];
export const pointsFor = (pick: Bucket, actual: Bucket) => {
  const gap = Math.abs(BUCKETS.indexOf(pick) - BUCKETS.indexOf(actual));
  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
};
export const maxOversPerBowler = (oversLimit: number) => Math.ceil(oversLimit / 5);

const newBatter = (id: string) => ({ id, runs: 0, balls: 0, fours: 0, sixes: 0, out: null });

function newInnings(number: 1 | 2, batting: 0 | 1, lineup: string[], target: number | null): Innings {
  const [a, b] = lineup;
  return {
    number, batting, runs: 0, wickets: 0, legalBalls: 0,
    extras: { wide: 0, noBall: 0, byes: 0, legByes: 0, penalty: 0 },
    batters: [newBatter(a), newBatter(b)], bowlers: [], overs: [], falls: [],
    partnerships: [{ a, b, runs: 0, balls: 0 }],
    strikerId: a, nonStrikerId: b, bowlerId: null, previousBowlerId: null,
    freeHit: false, target, complete: false,
  };
}

/** The side batting first alternates with every edition. */
export function newMatch(edition: number, oversLimit: number, lineups: [string[], string[]]): MatchState {
  const first = (edition % 2 === 1 ? 0 : 1) as 0 | 1;
  return { edition, oversLimit, lineups, innings: [newInnings(1, first, lineups[first], null)], complete: false };
}

export const current = (s: MatchState): Innings => s.innings[s.innings.length - 1];

function validate(s: MatchState, inn: Innings, d: Delivery) {
  if (s.complete || inn.complete) reject('innings is complete');
  for (const n of [d.runsBat, d.completedRuns, d.wide, d.noBall, d.byes, d.legByes, d.penalty])
    if (!Number.isInteger(n) || n < 0) reject('runs must be whole numbers, zero or more');
  if (d.strikerId !== inn.strikerId || d.nonStrikerId !== inn.nonStrikerId) reject('wrong batters at the crease');
  if (d.wide && (d.noBall || d.runsBat || d.byes || d.legByes)) reject('a wide carries only wide runs');
  if (d.noBall > 1) reject('a no-ball penalty is one run');
  if ([d.runsBat, d.byes, d.legByes].filter(Boolean).length > 1) reject('runs came from the bat, byes or leg-byes, not a mix');
  if (inn.bowlerId && d.bowlerId !== inn.bowlerId) reject('bowler cannot change mid-over');
  if (!inn.bowlerId) {
    if (d.bowlerId === inn.previousBowlerId) reject('bowler cannot bowl two overs in a row');
    const line = inn.bowlers.find((b) => b.id === d.bowlerId);
    if (line && line.legalBalls >= maxOversPerBowler(s.oversLimit) * 6) reject('bowler has no overs left');
    if (!s.lineups[1 - inn.batting].includes(d.bowlerId)) reject('bowler is not in the fielding side');
  }
  const w = d.wicket;
  if (!w) return;
  if (w.playerId !== d.strikerId && w.playerId !== d.nonStrikerId) reject('dismissed player is not batting');
  if (w.kind === 'runout') { if (!w.end) reject('a run out needs the end it happened at'); return; }
  if (w.playerId !== d.strikerId) reject('only a run out can dismiss the non-striker');
  if (d.runsBat || d.byes || d.legByes || d.completedRuns) reject('no runs count with this dismissal');
  if (d.noBall || inn.freeHit) reject('only a run out is possible off a no-ball or free hit');
  if (d.wide && w.kind !== 'stumped' && w.kind !== 'hitwicket') reject('not a possible dismissal off a wide');
}

const chip = (d: Delivery) => {
  if (d.wicket) return 'W';
  if (d.wide) return d.wide > 1 ? `${d.wide}wd` : 'wd';
  if (d.noBall) return teamRuns(d) > 1 ? `${teamRuns(d)}nb` : 'nb';
  if (d.byes) return `${d.byes}b`;
  if (d.legByes) return `${d.legByes}lb`;
  return d.runsBat ? String(d.runsBat) : '•';
};

/** Applies one delivery in place. Used by the server, the browser and the tests, so they cannot disagree. */
export function applyMut(s: MatchState, d: Delivery): MatchState {
  // The second innings is opened by its first delivery, so a finished first innings stays visible until then.
  if (!s.complete && current(s).complete && s.innings.length === 1) openSecondInnings(s);
  const inn = current(s);
  validate(s, inn, d);

  const legal = isLegal(d);
  const faced = isBallFaced(d);
  const runs = teamRuns(d);
  const charged = chargedRuns(d);
  const overNo = Math.floor(inn.legalBalls / 6);

  if (!inn.bowlerId) {
    inn.bowlerId = d.bowlerId;
    if (!inn.bowlers.some((b) => b.id === d.bowlerId))
      inn.bowlers.push({ id: d.bowlerId, legalBalls: 0, runs: 0, wickets: 0, maidens: 0 });
    inn.overs.push({ over: overNo, bowlerId: d.bowlerId, runs: 0, charged: 0, wickets: 0, balls: [] });
  }
  const over = inn.overs[inn.overs.length - 1];
  const bowler = inn.bowlers.find((b) => b.id === d.bowlerId)!;
  const striker = inn.batters.find((b) => b.id === d.strikerId)!;
  const pair = inn.partnerships[inn.partnerships.length - 1];

  inn.runs += runs;
  inn.extras.wide += d.wide;
  inn.extras.noBall += d.noBall;
  inn.extras.byes += d.byes;
  inn.extras.legByes += d.legByes;
  inn.extras.penalty += d.penalty;
  if (legal) { inn.legalBalls++; bowler.legalBalls++; }
  if (faced) { striker.balls++; pair.balls++; }
  striker.runs += d.runsBat;
  if (d.isBoundary && d.runsBat === 4) striker.fours++;
  if (d.isBoundary && d.runsBat === 6) striker.sixes++;
  bowler.runs += charged;
  over.runs += runs;
  over.charged += charged;
  over.balls.push(chip(d));
  pair.runs += runs;
  // A free hit stays in force through a wide, and a no-ball always earns another.
  inn.freeHit = d.noBall > 0 || (inn.freeHit && d.wide > 0);

  // Batters swap ends only for runs they actually completed.
  if (d.completedRuns % 2 === 1) swap(inn);

  if (d.wicket) {
    const w = d.wicket;
    inn.wickets++;
    over.wickets++;
    if (w.kind !== 'runout') bowler.wickets++;
    inn.batters.find((b) => b.id === w.playerId)!.out = { kind: w.kind, bowlerId: d.bowlerId, fielderId: w.fielderId };
    inn.falls.push({ playerId: w.playerId, runs: inn.runs, wickets: inn.wickets, overs: formatOvers(inn.legalBalls) });
    const nextId = s.lineups[inn.batting][inn.batters.length];
    if (inn.wickets < 10 && nextId) {
      const survivor = w.playerId === d.strikerId ? d.nonStrikerId : d.strikerId;
      inn.batters.push(newBatter(nextId));
      const newAtStriker = w.kind !== 'runout' || w.end === 'striker';
      inn.strikerId = newAtStriker ? nextId : survivor;
      inn.nonStrikerId = newAtStriker ? survivor : nextId;
      inn.partnerships.push({ a: survivor, b: nextId, runs: 0, balls: 0 });
    }
  }

  if (legal && inn.legalBalls % 6 === 0) {
    if (over.charged === 0) bowler.maidens++;
    inn.previousBowlerId = d.bowlerId;
    inn.bowlerId = null;
    swap(inn);
  }

  inn.complete = inn.wickets >= 10 || inn.legalBalls >= s.oversLimit * 6 || (inn.target !== null && inn.runs >= inn.target);
  if (inn.complete && s.innings.length === 2) s.complete = true;
  return s;
}

function swap(inn: Innings) { [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId]; }

export function openSecondInnings(s: MatchState) {
  const first = s.innings[0];
  const batting = (1 - first.batting) as 0 | 1;
  s.innings.push(newInnings(2, batting, s.lineups[batting], first.runs + 1));
}

const GROUNDS = ['Banyan Park, Nashik Road', 'Lakeside Oval, Koraput', 'Old Mill Ground, Dewas', 'Harbour End, Malvan', 'Red Soil Stadium, Ujjain'];
const pickOf = (text: string) => [...text].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 7);
/** The toss and the (fictional) ground. Both follow from the match and edition, so every screen agrees. */
export function occasion(matchId: string, s: MatchState, teamNames: [string, string]) {
  const n = pickOf(`${matchId}:${s.edition}`);
  const winner = ((n >>> 3) % 2) as 0 | 1;
  return { ground: GROUNDS[n % GROUNDS.length], tossWinner: teamNames[winner], tossChoice: winner === s.innings[0].batting ? 'bat' as const : 'bowl' as const };
}

export const clone = (s: MatchState): MatchState => structuredClone(s);
/** Pure version: state in, new state out. */
export const apply = (s: MatchState, d: Delivery): MatchState => applyMut(clone(s), d);

const round2 = (n: number) => Math.round(n * 100) / 100;

export function scoreOf(s: MatchState): Score {
  const i = current(s);
  const ballsLeft = Math.max(0, s.oversLimit * 6 - i.legalBalls);
  const required = i.target === null ? null : Math.max(0, i.target - i.runs);
  return {
    innings: i.number, batting: i.batting, runs: i.runs, wickets: i.wickets, overs: formatOvers(i.legalBalls),
    runRate: i.legalBalls ? round2((i.runs * 6) / i.legalBalls) : 0,
    target: i.target, required, ballsLeft,
    requiredRate: required === null || !ballsLeft ? null : round2((required * 6) / ballsLeft),
  };
}

/** "Rann Risers won by 14 runs", or null while the match is on. */
export function resultOf(s: MatchState, teamNames: [string, string]): string | null {
  if (!s.complete) return null;
  const [a, b] = s.innings;
  if (b.runs >= b.target!) {
    const left = 10 - b.wickets;
    return `${teamNames[b.batting]} won by ${left} wicket${left === 1 ? '' : 's'}`;
  }
  const margin = a.runs - b.runs;
  if (margin === 0) {
    // A tie goes to the side with more boundaries off the bat.
    const [x, y] = [a, b].map((i) => i.batters.reduce((n, p) => n + p.fours + p.sixes, 0));
    return x === y ? 'Match tied' : `Match tied. ${teamNames[(x > y ? a : b).batting]} won on boundaries, ${Math.max(x, y)} to ${Math.min(x, y)}`;
  }
  return `${teamNames[a.batting]} won by ${margin} run${margin === 1 ? '' : 's'}`;
}
