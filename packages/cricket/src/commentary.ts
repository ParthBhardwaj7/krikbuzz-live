import { chargedRuns, teamRuns } from './engine';
import type { Delivery } from './types';

export type BallEvent = 'wicket' | 'six' | 'four' | 'wide' | 'noball' | 'bye' | 'legbye' | 'dot' | 'runs';

export function eventOf(d: Delivery): BallEvent {
  if (d.wicket) return 'wicket';
  if (d.noBall) return 'noball';
  if (d.wide) return 'wide';
  if (d.isBoundary && d.runsBat === 6) return 'six';
  if (d.isBoundary && d.runsBat === 4) return 'four';
  if (d.byes) return 'bye';
  if (d.legByes) return 'legbye';
  return d.runsBat ? 'runs' : 'dot';
}

const REGIONS = ['down the ground', 'towards long-off', 'through the covers', 'past point', 'behind square', 'down to third', 'past the keeper', 'round to fine leg', 'behind square leg', 'through midwicket', 'towards cow corner', 'towards long-on'];
/** Names the part of the ground a shot went to, from its real angle. */
export const regionOf = (angle: number) => REGIONS[Math.round((((angle % 360) + 360) % 360) / 30) % 12];

const LINES: Record<Exclude<BallEvent, 'wicket' | 'noball'>, string[]> = {
  six: ['SIX! {bat} launches {bowl} {region}, and that is a long way back.', 'SIX! Clean as you like from {bat}, {region} and into the crowd.', 'SIX! {bat} gets under it and sends it sailing {region}.', 'SIX! {bowl} misses the length and {bat} makes it count {region}.', 'SIX! {bat} picks the length early and deposits it {region}.', 'SIX! Up, up and gone {region}. Take a bow, {bat}.', 'SIX! {bat} clears the front leg and clears the rope {region}.'],
  four: ['FOUR! {bat} finds the gap {region} and nobody is stopping that.', 'FOUR! Lovely timing from {bat}, racing away {region}.', 'FOUR! {bowl} offers width and {bat} cashes in {region}.', 'FOUR! {bat} beats the diving fielder {region}.', 'FOUR! Cracked {region} by {bat}. No chance for the sweeper.', 'FOUR! {bat} threads it {region} off {bowl}.', 'FOUR! Too full from {bowl}, and {bat} drills it {region}.'],
  runs: ['{bat} works {bowl} {region} for {runs}.', '{runs} more as {bat} places it {region}.', 'Good running. {bat} picks up {runs} {region}.', '{bat} rolls the wrists and takes {runs} {region}.', 'Soft hands from {bat}, {runs} {region}.', '{bowl} is worked away {region} for {runs}.', 'Called early, run hard: {runs} to {bat} {region}.', '{bat} finds a bit of space {region} and takes {runs}.', 'Pushed {region} by {bat} for {runs}.', '{runs} to {bat}, tucked {region}.', '{bat} keeps things moving with {runs} {region}.'],
  dot: ['No run. {bowl} keeps {bat} honest.', 'Dot ball. {bat} cannot get {bowl} away.', 'Tight from {bowl}. {bat} defends.', 'Straight to the fielder. {bat} stays put.', '{bowl} hits a good length and {bat} blocks.', '{bat} plays and misses! {bowl} smiles.', 'Solid in defence from {bat}.', '{bowl} hurries {bat}, no run.', 'Good stop in the ring. {bat} has to wait.', '{bat} shoulders arms and lets that one go.', 'Right in the blockhole from {bowl}. {bat} digs it out.', 'Slower ball from {bowl}, and {bat} is through the shot too soon.', '{bat} looks for a run, thinks better of it.', '{bowl} gives {bat} nothing to work with.', 'Back down the pitch to {bowl}. No run.', '{bat} pats it away and has a word down the pitch.'],
  wide: ['Wide from {bowl}. {total} to the total.', '{bowl} strays down leg and the arms go out. Wide, {total}.', 'Too far outside off. Wide called, {total}.', '{bowl} loses the line. Wide, {total}.', 'The umpire is not having that one. Wide, {total}.'],
  bye: ['Past everyone! Byes, {total} to the total.', '{bat} misses, the keeper misses, and they add {total} in byes.'],
  legbye: ['Off the pad and away. Leg-byes, {total}.', '{bat} is struck on the pad and they scamper {total}.'],
};
const WICKETS: Record<string, string[]> = {
  bowled: ['OUT! {bowl} goes through the gate and {bat} is bowled!', 'OUT! Timber! {bat} is beaten all ends up by {bowl}.'],
  caught: ['OUT! {bat} goes aerial and {field} holds on. {bowl} strikes!', 'OUT! Safe hands from {field}, and {bat} has to go.', 'OUT! {field} settles under it and takes the catch. {bat} c {field} b {bowl}.', 'OUT! {bat} picks out {field}. {bowl} has a wicket.'],
  lbw: ['OUT! Trapped in front! {bat} is lbw to {bowl}.', 'OUT! Up goes the finger. {bowl} pins {bat} on the pad.'],
  runout: ['OUT! Mix-up in the middle and {gone} is run out by {field}!', 'OUT! Brilliant from {field}. {gone} is short of the crease.'],
  stumped: ['OUT! {bat} wanders out and {field} whips off the bails.', 'OUT! Stumped! {bowl} draws {bat} forward and {field} does the rest.'],
  hitwicket: ['OUT! {bat} treads on the stumps. Hit wicket, and {bowl} will take it.'],
};
const words = ['no runs', 'a single', 'two', 'three', 'four', 'five', 'six', 'seven'];

/** A line for every ball, built only from that ball's own data. It never waits for a model. */
export function fallbackLine(d: Delivery, name: (id: string) => string, seq: number): string {
  const event = eventOf(d);
  const total = teamRuns(d);
  const choose = (list: string[]) => list[seq % list.length];
  let line: string;
  if (event === 'wicket') line = choose(WICKETS[d.wicket!.kind]);
  else if (event === 'noball') {
    line = d.runsBat === 6 ? 'No-ball, and {bat} hits it for SIX! {total} from it, free hit to come.'
      : d.runsBat === 4 ? 'No-ball, and {bat} hits it for FOUR! {total} from it, free hit to come.'
      : '{bowl} oversteps. No-ball, {total} to the total, free hit to come.';
  } else line = choose(LINES[event]);
  const values: Record<string, string> = {
    bat: name(d.strikerId), bowl: name(d.bowlerId), region: d.shot ? regionOf(d.shot.angle) : 'into the field',
    runs: words[d.runsBat] ?? String(d.runsBat), total: total === 1 ? '1 run' : `${total} runs`,
    field: d.wicket?.fielderId ? name(d.wicket.fielderId) : 'the fielder', gone: d.wicket ? name(d.wicket.playerId) : '',
  };
  const text = line.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  return text[0].toUpperCase() + text.slice(1);
}

export { chargedRuns };
