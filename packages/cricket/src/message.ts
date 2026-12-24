import { clone, applyMut, current, isBallFaced, isLegal, newMatch, scoreOf, teamRuns } from './engine';
import { fallbackLine } from './commentary';
import type { BallMessage, Delivery, MatchState } from './types';

/** Applies a delivery and describes it as the message every fan receives. */
export function bowl(state: MatchState, d: Delivery, meta: { matchId: string; seq: number; ts: number; name: (id: string) => string }) {
  const next = applyMut(clone(state), d);
  const inn = current(next);
  const over = inn.overs[inn.overs.length - 1];
  const freeHit = !!state.innings[inn.number - 1]?.freeHit;
  const message: BallMessage = {
    type: 'ball', matchId: meta.matchId, seq: meta.seq, edition: next.edition, oversLimit: next.oversLimit,
    innings: inn.number, over: over.over, legalInOver: inn.legalBalls - over.over * 6,
    ...d,
    striker: meta.name(d.strikerId), nonStriker: meta.name(d.nonStrikerId), bowler: meta.name(d.bowlerId),
    extras: { wide: d.wide, noBall: d.noBall, byes: d.byes, legByes: d.legByes, penalty: d.penalty },
    runs: teamRuns(d), isLegal: isLegal(d), isBallFaced: isBallFaced(d), freeHit,
    score: scoreOf(next),
    commentary: { text: fallbackLine(d, meta.name, meta.seq), source: 'fallback' },
    inningsComplete: inn.complete, matchComplete: next.complete, ts: meta.ts,
  };
  return { state: next, message };
}

/** Rebuilds state from messages: one for the server on boot, the same one for an offline phone. */
export function replay(lineups: [string[], string[]], balls: BallMessage[], from?: MatchState | null): MatchState | null {
  let s = from ?? null;
  for (const b of balls) {
    if (!s || s.edition !== b.edition) s = newMatch(b.edition, b.oversLimit, lineups);
    applyMut(s, b);
  }
  return s;
}

/** Fans count overs from one, so index 14 is shown as "14.3" for its third ball. */
export const ballLabel = (b: Pick<BallMessage, 'over' | 'legalInOver' | 'isLegal'>) => `${b.over}.${b.isLegal ? b.legalInOver : b.legalInOver + 1}`;
