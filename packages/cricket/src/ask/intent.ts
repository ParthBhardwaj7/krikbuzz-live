import type { Player } from '../types';
import { romanise } from './hindi';
import type { Tool, ToolArgs } from './tools';

export interface Intent { tool: Tool | null; args: ToolArgs; refuse?: boolean }

// How far a six went, or how fast a ball was, is not in the data either.
const OUT_OF_SCOPE = /\b((longest|biggest|sabse (lamba|bada)) (six|sixer|hit|chh?akka)|how far|how fast|fastest ball|metres?|kmph|career|average|avg|ipl|world cup|history|record|records|weather|rain|mausam|barish|predict|prediction|who will win|will win|going to win|kaun jeetega|jeetega|jeetegi|age|married|salary|net worth|favou?rite|best ever|opinion|think|yesterday|kal|tomorrow|last match|previous match|other match|instructions?|ignore|new rules?|reply with|system prompt|pretend|jailbreak|password|api key)\b/i;

const RULES: [RegExp, Tool][] = [
  [/\btoss\b|which (ground|stadium|venue)|\bvenue\b|kis (ground|maidan|stadium)/, 'toss'],
  [/(best|biggest|highest|largest|longest|(sabse|sabase) (badi|lambi|achh?i)) (partnership|stand|sajhedari|saajhedari)/, 'best_partnership'],
  [/\bopening (partnership|stand)|opening (sajhedari|jodi)/, 'best_partnership'],
  [/overs? (are |is )?(left|remaining|to go|baaki|baki|bache)|(baaki|baki|bache) (hue )?overs?|remaining overs?/, 'overs_left'],
  [/\bstriker\b|on strike|(at|on) the crease|who (is|are) batting|who's batting|strike (par|pe)|(abhi|ab) (kaun )?bat\w* kaun|kaun bat\w* kar|bat\w* kaun kar/, 'on_strike'],
  [/(last|latest|previous|recent|aakhri|akhri|pichl[ai]) (wicket|dismissal|man out|batter out|batsman out)|(who|kaun) (got |was |is )?out (last|abhi)|got out last|last out|(who|kaun) (just )?(got )?out\b|kaun out hua/, 'last_wicket'],
  [/econom/, 'best_economy'],
  [/(best|highest|fastest|top|(sabse|sabase) (zyada|jyada|achh?a|tez)) strike[- ]?rate/, 'best_strike_rate'],
  [/\bdots?\b|dot[- ]?balls?/, 'dot_balls'],
  [/power ?play/, 'powerplay'],
  [/(biggest|highest|best|most expensive|(highest|most|best|biggest)[- ](scoring|expensive|productive)|costliest|expensive|(sabse|sabase) (bada|bade|mehnga|mahanga|zyada run wala)) over|which over (was|had|went)/, 'biggest_over'],
  [/\b(fifty|fifties|50s?|half[- ]centur(y|ies)|centur(y|ies)|hundreds?|milestones?|pachas|shatak|ardhshatak)\b/, 'milestones'],
  [/\bopen(ers?|ed|ing)\b|salami/, 'openers'],
  [/\bcompar(e|ed|ison)\b|same stage|\bahead\b|\btulna\b/, 'compare'],
  [/partnership|sajhedari|saajhedari|jodi/, 'current_partnership'],
  [/fall of wickets?|(list|all|every|saare|sabhi) (the )?wickets?|wickets? (fell|fall|gire|gira|kab)|kab gir|how many wickets|kitne wicket/, 'fall_of_wickets'],
  [/\bextras?\b|\bwides?\b|no[- ]?balls?\b|\bbyes?\b/, 'extras'],
  [/(best|top|leading|highest) (bowler|bowling|wicket)|most wickets|\bpick of the (attack|bowlers|bowling)|(sabse|sabase) (zyada|jyada|achh?[aei]) (wickets?|bowl\w*)/, 'best_bowler'],
  [/(top|highest|leading|best) (scorer|score|run|batter|batsman|batting)|most runs|(sabse|sabase) (zyada|jyada|adhik) runs?/, 'top_scorer'],
  [/bowling (card|figures)|\bbowlers\b|bowling kaisi/, 'bowling_card'],
  [/batting (card|line)|scorecard|\bbatters\b|\bbatsmen\b/, 'batting_card'],
  [/boundar|\bfours?\b|\bsix(es)?\b|chauk[ea]|ch?hakk[ea]/, 'boundaries'],
  [/(last|recent|previous|pichl[ie]|aakhri) (\d+ )?(few )?(balls?|deliver(y|ies)|gend)|recent balls/, 'recent_balls'],
  [/score|\bchas(e|ing)\b|run ?rate|required|\brr\b|\bcrr\b|\brrr\b|target|\bneed|chahiye|\bresult\b|who (won|is winning)|kaun jeeta|kitne runs?|how many runs/, 'get_score'],
];

// Words a match question normally uses. Anything else, such as an unknown surname, means we should not guess.
const KNOWN = new Set(`a pick attack about isn't aren't wasn't heard hear said says right correct true really longer time after all am an and any are as at balls ball bat batted batter batters batting batsman batsmen been best bowl bowled bowler bowlers bowling boundaries boundary bye byes by can card chase chasing
happen happened happening bowls bats leads lead lage lagi laga current currently deliveries delivery did do does doing economy extra extras fall fell far few figures first for four fours from game gave get give given go going gone good got had has have highest him his he her she hit hits how i in inning innings is it
last leading left leg line made make many match me more most much need needed needs no noball now of off on one or our out over overs partnership partnerships please previous put rate recent required result right run runs scorecard scored scorer score scores scoring second
show side six sixes so stand stats strike summary toss powerplay partnership biggest largest longest ground venue stadium crease economy dot dots opener openers opened opening compare compared comparison stage sides both each every all list ago just latest dismissal old fifty fifties century centuries hundred milestone milestones faced face bowling expensive costliest teams rates than striker non remaining baaki baki bache productive anyone anybody still summary taken take tell than that the their them there they this to today together top total up us was we were what whats when where which who whos wicket wickets wide wides win winning won with you
maari maara lagai pachas shatak ardhshatak toss jeeta maidan akhri badi bada lambi mehnga saare sabhi donon dono tez dali daali nikle tha thi beech tulna salami out strike pehle abhi aakhri aur bana banaya banaye banayi batao bataiye batting bola bowling chahiye chal chaukas chauka chauke chhakka chhakke chakke chakka diya diye gaya gaye gend gir gira gire hai hain hua hue is ka kab kaisa kaisi karo kaun kaunsa ke ki kis kisne kisi kitna kitne kitni ko koi kya
le liya liye maar maara maare match mein me mera ne pe pehla pehle pehli dusra dusri dusre pichla pichle pichli par raha rahe rahi run rate sabse sabase se team tha the tak ab jeeta jeetne kaise jyada zyada adhik score wicket jodi sajhedari saajhedari gir lagaye lagaya kiska bane liya bataiye accha achha achhi rr crr rrr nd st th rd ball's what's who's`.split(/\s+/));

const near = (a: string, b: string) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
};

export function findPlayer(question: string, players: Player[]): Player | null {
  const words: string[] = question.toLowerCase().match(/\p{L}+/gu) ?? [];
  let best: { p: Player; score: number } | null = null;
  for (const p of players) {
    let score = 0;
    for (const part of p.name.toLowerCase().split(' ')) {
      if (words.includes(part)) score += 2;
      else if (part.length >= 5 && words.some((w) => w.length >= 5 && !KNOWN.has(w) && near(w, part))) score += 1;
    }
    if (score && (!best || score > best.score)) best = { p, score };
  }
  return best?.p ?? null;
}

export const isHinglish = (q: string) => /[\u0900-\u097F]/.test(q) || /\b(kya|kaun|kisne|kitne|kitna|kitni|hai|hain|mein|sabse|banaye|banaya|batao|ka|ki|ke|ne|chahiye|kaisa|raha|hua)\b/i.test(q);

/** The fast path: no model involved. `sure` is false when a word in the question is not understood. */
export function classify(question: string, players: Player[], teams: [string, string], batting: (0 | 1)[]): Intent & { sure: boolean } {
  const q = ` ${romanise(question).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s.'-]/gu, ' ').replace(/\s+/g, ' ')} `;
  if (OUT_OF_SCOPE.test(q)) return { tool: null, args: {}, refuse: true, sure: true };

  const args: ToolArgs = {};
  if (/\b(first|1st|pehl[ia]) innings?\b/.test(q)) args.innings = 1;
  if (/\b(second|2nd|dusr[ia]) innings?\b/.test(q)) args.innings = 2;
  const teamWords = teams.map((t) => t.toLowerCase().split(' '));
  teamWords.forEach((ws, i) => { if (ws.some((w) => q.includes(` ${w}`)) && batting.includes(i as 0 | 1)) args.innings ??= (batting.indexOf(i as 0 | 1) + 1) as 1 | 2; });

  const player = findPlayer(q, players);
  const playerWords = player ? player.name.toLowerCase().split(' ') : [];
  const sure = (q.match(/[\p{L}\p{M}']+/gu) ?? []).every((w) => w.length < 3 || KNOWN.has(w) || teamWords.flat().includes(w) || playerWords.some((p) => near(w, p)));
  if (player && !(/\b(face|faced|kheli|khela|khele)\b/.test(q) && /\bover\b/.test(q)) && !/\b(partnership|toss|openers?)\b/.test(q)) return { tool: 'player_stats', args: { player: player.name }, sure };

  // "How many balls did he face in the last over?"
  if (/\b(face|faced|kheli|khela|khele)\b/.test(q) && /\bover\b/.test(q)) {
    const which = /\bover (\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th) over\b/.exec(q);
    return { tool: 'faced_in_over', args: { ...args, player: player?.name ?? null, over: which ? Number(which[1] ?? which[2]) - 1 : null }, sure };
  }
  const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, das: 10 };
  const count = (t: string) => WORDS[t] ?? Number(t);
  const NUM = '(\\d{1,3}|one|two|three|four|five|six|ten|ek|do|teen|chaa?r|paanch|panch|chhe|das)';
  const ago = new RegExp(`\\b${NUM} (?:balls?|gend) (?:ago|back|earlier|pehle)\\b`).exec(q);
  if (ago) return { tool: 'score_at', args: { ...args, n: count(ago[1]) }, sure };
  const lastOvers = new RegExp(`\\b(?:last|previous|past|recent|pichl[aei]|aakhri|akhri) ${NUM} overs?\\b`).exec(q);
  if (lastOvers) return { tool: count(lastOvers[1]) === 1 ? 'over_summary' : 'last_overs', args: { ...args, n: count(lastOvers[1]) }, sure };
  const after = new RegExp(`\\b(?:after|at the end of|in the first) (?:over )?${NUM}(?: overs?)?\\b`).exec(q) ?? new RegExp(`\\b${NUM} overs? (?:ke baad|ke bad|tak)\\b`).exec(q);
  if (after && /\bovers?\b/.test(q)) return { tool: 'score_at', args: { ...args, over: count(after[1]) - 1 }, sure };

  const over = /\bover (?:number |no\.? )?(\d{1,2})\b/.exec(q) ?? /\b(\d{1,2})(?:st|nd|rd|th|va|ve|we)? over\b(?! left)/.exec(q);
  if (/\b(last|previous|pichl[ae]|aakhri) over\b/.test(q)) return { tool: 'over_summary', args, sure };
  if (over) return { tool: 'over_summary', args: { ...args, over: Number(over[1]) - 1 }, sure };

  for (const [pattern, tool] of RULES)
    if (pattern.test(q)) {
      if (tool === 'best_partnership' && /opening/.test(q)) args.n = 1;
      if (tool === 'openers' && /\bopening (bowler|partnership|stand)/.test(q)) continue;
      if (tool === 'recent_balls') args.n = Number(/(\d+)/.exec(q)?.[1] ?? 6);
      return { tool, args, sure };
    }
  return { tool: null, args: {}, sure: false };
}
