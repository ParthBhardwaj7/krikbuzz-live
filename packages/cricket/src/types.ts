export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped' | 'hitwicket';
export type End = 'striker' | 'bowler';
export type Role = 'BAT' | 'WK' | 'AR' | 'BWL';

export interface Player { id: string; name: string; team: string; order: number; role: Role }
export interface Team { code: string; name: string; players: Player[] }

export interface Wicket {
  kind: WicketKind;
  playerId: string;
  fielderId?: string | null;
  /** Run outs only: the end where the wicket was broken. The new batter comes in at that end. */
  end?: End;
}

/** One delivery as bowled. Every run type has its own field, so combined extras stay exact. */
export interface Delivery {
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  runsBat: number;
  /** Runs the batters physically completed. This alone decides who is on strike. */
  completedRuns: number;
  isBoundary: boolean;
  wide: number;
  noBall: number;
  byes: number;
  legByes: number;
  penalty: number;
  wicket: Wicket | null;
  /** Where the ball went, for the ground view: degrees clockwise from straight, distance 0 to 1. */
  shot: { angle: number; dist: number } | null;
}

export interface BatterLine {
  id: string; runs: number; balls: number; fours: number; sixes: number;
  out: null | { kind: WicketKind; bowlerId: string; fielderId?: string | null };
}
export interface BowlerLine { id: string; legalBalls: number; runs: number; wickets: number; maidens: number }
export interface Extras { wide: number; noBall: number; byes: number; legByes: number; penalty: number }
export interface OverLine { over: number; bowlerId: string; runs: number; charged: number; wickets: number; balls: string[] }
export interface Fall { playerId: string; runs: number; wickets: number; overs: string }
export interface Partnership { a: string; b: string; runs: number; balls: number }

export interface Innings {
  number: 1 | 2;
  batting: 0 | 1;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: Extras;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  overs: OverLine[];
  falls: Fall[];
  partnerships: Partnership[];
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string | null;
  previousBowlerId: string | null;
  freeHit: boolean;
  target: number | null;
  complete: boolean;
}

export interface MatchState {
  edition: number;
  oversLimit: number;
  /** Player ids in batting order for each side. */
  lineups: [string[], string[]];
  innings: Innings[];
  complete: boolean;
}

export interface Score {
  innings: 1 | 2; batting: 0 | 1; runs: number; wickets: number; overs: string; runRate: number;
  target: number | null; required: number | null; ballsLeft: number; requiredRate: number | null;
}

export type Bucket = '0-5' | '6-10' | '11+';

/** The ball message sent over the WebSocket and returned by GET /balls. */
export interface BallMessage extends Delivery {
  type: 'ball';
  matchId: string;
  seq: number;
  edition: number;
  oversLimit: number;
  innings: 1 | 2;
  over: number;
  legalInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  extras: Extras;
  runs: number;
  isLegal: boolean;
  isBallFaced: boolean;
  freeHit: boolean;
  score: Score;
  commentary: { text: string; source: 'fallback' | 'ai' };
  inningsComplete: boolean;
  matchComplete: boolean;
  ts: number;
}
