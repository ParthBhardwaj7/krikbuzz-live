import { current, maxOversPerBowler, openSecondInnings } from './engine';
import type { Delivery, Innings, MatchState, Player, WicketKind } from './types';

export function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export type InjectEvent = 'wicket' | 'six' | 'four' | 'wide' | 'noball' | 'dot';
export const INJECT_EVENTS: InjectEvent[] = ['wicket', 'six', 'four', 'wide', 'noball', 'dot'];

type Outcome = 'dot' | '1' | '2' | '3' | '4' | '6' | 'wicket' | 'wide' | 'noball' | 'bye';
const WEIGHTS: Record<'powerplay' | 'middle' | 'death', Record<Outcome, number>> = {
  powerplay: { dot: 38, 1: 29, 2: 7, 3: 1, 4: 14, 6: 4, wicket: 4, wide: 3, noball: 1, bye: 2 },
  middle: { dot: 31, 1: 41, 2: 9, 3: 1, 4: 9, 6: 4, wicket: 4.5, wide: 3, noball: 1, bye: 2 },
  death: { dot: 24, 1: 34, 2: 10, 3: 1, 4: 13, 6: 9, wicket: 8, wide: 4, noball: 1.2, bye: 2 },
};

function pick<T extends string>(weights: Record<T, number>, rnd: () => number): T {
  const entries = Object.entries(weights) as [T, number][];
  let roll = rnd() * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [key, w] of entries) if ((roll -= w) < 0) return key;
  return entries[0][0];
}

/** Picks a bowler who is allowed to bowl and still leaves enough overs for everyone after him. */
function pickBowler(s: MatchState, inn: Innings, players: Map<string, Player>, rnd: () => number): string {
  const max = maxOversPerBowler(s.oversLimit);
  const left = (id: string) => max - Math.floor((inn.bowlers.find((b) => b.id === id)?.legalBalls ?? 0) / 6);
  const pool = s.lineups[1 - inn.batting].filter((id) => ['AR', 'BWL'].includes(players.get(id)!.role));
  const oversAfter = s.oversLimit - Math.floor(inn.legalBalls / 6) - 1;
  const feasible = (choice: string) => {
    let capacity = 0;
    for (const id of pool) {
      const quota = left(id) - (id === choice ? 1 : 0);
      const slots = id === choice ? Math.floor(oversAfter / 2) : Math.ceil(oversAfter / 2);
      capacity += Math.min(quota, slots);
    }
    return capacity >= oversAfter;
  };
  const allowed = pool.filter((id) => id !== inn.previousBowlerId && left(id) > 0);
  const options = allowed.filter(feasible);
  const from = options.length ? options : allowed;
  return from[Math.floor(rnd() * from.length)];
}

/** How hard the chasing side must swing: 1 is normal, more means more boundaries and more wickets. */
export function urgency(s: MatchState, inn: Innings): number {
  if (inn.target === null) return 1;
  const ballsLeft = s.oversLimit * 6 - inn.legalBalls;
  const needed = ((inn.target - inn.runs) * 6) / Math.max(1, ballsLeft);
  // With wickets in hand a side goes harder; with few left, or an easy target, it takes care.
  const nerve = 0.55 + 0.055 * (10 - inn.wickets);
  return Math.min(3, Math.max(0.6, (needed / 7.6) ** 1.15 * nerve));
}

/**
 * Builds the next legal delivery. The live server passes a cryptographic `random`, so nobody can work
 * out a ball before it is bowled. Without one, the stream is seeded from the match and ball number,
 * which gives tests and evals a match that always plays out the same way.
 */
export function nextDelivery(state: MatchState, matchId: string, players: Map<string, Player>, inject?: InjectEvent | null, random?: () => number): Delivery {
  const s = { ...state, innings: [...state.innings] };
  if (current(s).complete && s.innings.length === 1) openSecondInnings(s);
  const inn = current(s);
  const bowled = inn.overs.reduce((n, o) => n + o.balls.length, 0);
  const rnd = random ?? mulberry32(hash(`${matchId}:${state.edition}:${inn.number}:${bowled}`));
  const bowlerId = inn.bowlerId ?? pickBowler(s, inn, players, rnd);

  const progress = inn.legalBalls / (s.oversLimit * 6);
  const phase = progress < 0.3 ? 'powerplay' : progress < 0.75 ? 'middle' : 'death';
  const weights = { ...WEIGHTS[phase] };
  const role = players.get(inn.strikerId)!.role;
  if (role === 'BWL') { weights['4'] *= 0.55; weights['6'] *= 0.45; weights.dot *= 1.3; weights.wicket *= 1.7; }
  const push = urgency(s, inn);
  weights['4'] *= push; weights['6'] *= push ** 1.5; weights.wicket *= push ** 0.7; weights.dot *= push ** -0.45;
  if (inn.freeHit) weights['6'] *= 2;
  const forced = inject === 'six' ? '6' : inject === 'four' ? '4' : inject;
  const outcome: Outcome = forced ?? pick(weights, rnd);

  const d: Delivery = {
    strikerId: inn.strikerId, nonStrikerId: inn.nonStrikerId, bowlerId,
    runsBat: 0, completedRuns: 0, isBoundary: false, wide: 0, noBall: 0, byes: 0, legByes: 0, penalty: 0,
    wicket: null, shot: null,
  };
  const angle = Math.round(rnd() * 359);
  const hit = (lo: number, hi: number) => { d.shot = { angle, dist: Math.round((lo + rnd() * (hi - lo)) * 100) / 100 }; };
  const fielder = () => {
    const side = s.lineups[1 - inn.batting].filter((id) => id !== bowlerId);
    return side[Math.floor(rnd() * side.length)];
  };
  const keeper = () => s.lineups[1 - inn.batting].find((id) => players.get(id)!.role === 'WK')!;

  switch (outcome) {
    case 'dot': if (rnd() < 0.7) hit(0.15, 0.45); break;
    case '1': d.runsBat = d.completedRuns = 1; hit(0.4, 0.8); break;
    case '2': d.runsBat = d.completedRuns = 2; hit(0.65, 0.92); break;
    case '3': d.runsBat = d.completedRuns = 3; hit(0.85, 0.97); break;
    case '4': d.runsBat = 4; d.isBoundary = true; hit(1, 1); break;
    case '6': d.runsBat = 6; d.isBoundary = true; hit(1.08, 1.16); break;
    case 'wide': {
      const r = rnd();
      if (r < 0.06) { d.wide = 5; d.isBoundary = true; }
      else if (r < 0.14) { d.wide = 2; d.completedRuns = 1; }
      else if (r < 0.17 && !inn.freeHit) { d.wide = 1; d.wicket = { kind: 'stumped', playerId: inn.strikerId, fielderId: keeper() }; }
      else d.wide = 1;
      break;
    }
    case 'noball': {
      d.noBall = 1;
      const r = rnd();
      if (r < 0.2) { d.runsBat = 6; d.isBoundary = true; hit(1.08, 1.16); }
      else if (r < 0.4) { d.runsBat = 4; d.isBoundary = true; hit(1, 1); }
      else if (r < 0.65) { d.runsBat = d.completedRuns = 1; hit(0.4, 0.8); }
      else if (r < 0.75) { d.byes = d.completedRuns = 2; }
      else if (r < 0.82) { d.legByes = d.completedRuns = 1; }
      break;
    }
    case 'bye': {
      const r = rnd();
      if (r < 0.6) d.legByes = d.completedRuns = 1;
      else if (r < 0.9) d.byes = d.completedRuns = 1;
      else { d.byes = 4; d.isBoundary = true; }
      break;
    }
    case 'wicket': {
      // Off a free hit the only way out is a run out.
      const kind: WicketKind = inn.freeHit ? 'runout'
        : pick({ caught: 58, bowled: 20, lbw: 11, runout: 7, stumped: 3, hitwicket: 1 }, rnd);
      const w = (d.wicket = { kind, playerId: inn.strikerId, fielderId: null } as NonNullable<Delivery['wicket']>);
      if (kind === 'caught') { w.fielderId = rnd() < 0.25 ? keeper() : fielder(); hit(0.35, 0.95); }
      if (kind === 'stumped') w.fielderId = keeper();
      if (kind === 'runout') {
        d.runsBat = d.completedRuns = rnd() < 0.5 ? 1 : 0;
        if (rnd() < 0.45) w.playerId = inn.nonStrikerId;
        w.end = rnd() < 0.5 ? 'striker' : 'bowler';
        w.fielderId = fielder();
        hit(0.4, 0.8);
      }
    }
  }
  return d;
}
