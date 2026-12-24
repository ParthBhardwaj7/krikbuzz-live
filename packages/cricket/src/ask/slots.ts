/**
 * Grounding. A model never writes a number or a player's name: it writes slots such as
 * {top.runs}, and code fills them in. "42 runs" can only come from a runs field.
 */
export type Unit = 'run' | 'ball' | 'four' | 'six' | 'wicket' | 'over' | 'maiden' | 'wide' | 'no-ball' | 'bye' | 'leg-bye' | 'boundary' | 'extra';
export interface Fact { v: string | number; unit?: Unit }
export type Facts = Record<string, Fact>;

const PLURAL: Partial<Record<Unit, string>> = { six: 'sixes', boundary: 'boundaries' };
export const render = (f: Fact) => (f.unit ? `${f.v} ${Number(f.v) === 1 ? f.unit : PLURAL[f.unit] ?? `${f.unit}s`}` : String(f.v));

const SLOT = /\{([\w.]+)\}/g;
export const fill = (text: string, facts: Facts) => text.replace(SLOT, (_, path) => render(facts[path])).replace(/^[a-z]/, (c) => c.toUpperCase());

const NUMBER_WORDS = /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half-century|century|ton|duck|dozen|single|double|twice|thrice|teen|char|paanch|chhe|saat|aath|nau|das|pachas)\b/i;
const UNIT_WORDS = /\b(runs?|balls?|fours?|sixes|six|wickets?|overs?|maidens?|boundar(y|ies)|extras?|wides?|byes?)\b/i;
const COMPARISON = /\b(more|less|fewer|most|least|best|worst|highest|lowest|top|leads?|leading|better|faster|fastest|slower|biggest|ahead|behind|sabse|zyada|kam|aage)\b/i;
const NEGATION = /\b(not|never|no|none|without|didn't|hasn't|isn't|nahi|nahin|mat)\b/i;

/** Returns why a model's sentence cannot be trusted, or null when it is safe to fill in and show. */
export function problemWith(text: string, facts: Facts, names: string[], ranked: boolean): string | null {
  if (!text || text.length > 400) return 'length';
  const slots = [...text.matchAll(SLOT)].map((m) => m[1]);
  if (!slots.length) return 'no facts used';
  const unknown = slots.find((s) => !Object.hasOwn(facts, s));
  if (unknown) return `unknown slot ${unknown}`;
  // "Most runs" and "sabse zyada wicket" are what the ranking itself says, so those exact words are true.
  const said = ranked ? ['top.runs', 'best.wickets'].filter((k) => Object.hasOwn(facts, k)).reduce((t, k) => t.replace(k === 'top.runs' ? /\b(sabse zyada|the most|most) runs?\b/gi : /\b(sabse zyada|the most|most) wickets?\b/gi, ' '), text) : text;
  const outside = said.replace(SLOT, ' \u0000 ');
  if (/[{}]/.test(outside)) return 'broken slot';
  if (/\p{N}/u.test(outside)) return 'digit outside a slot';
  if (NUMBER_WORDS.test(outside)) return 'number word outside a slot';
  const lower = outside.toLowerCase();
  for (const name of names)
    for (const part of name.toLowerCase().split(' '))
      if (new RegExp(`(^|[^\\p{L}])${part}([^\\p{L}]|$)`, 'u').test(lower)) return 'player name outside a slot';
  if (UNIT_WORDS.test(outside)) return 'unit word outside a slot';
  if (!ranked && COMPARISON.test(outside)) return 'comparison the data did not make';
  if (NEGATION.test(outside)) return 'negation';
  // Each statistic must follow its own player's name, so a number cannot land on someone else.
  let subject: string | null = null;
  for (const s of slots) {
    const dot = s.lastIndexOf('.');
    const owner = dot < 0 ? null : s.slice(0, dot);
    if (!owner || !Object.hasOwn(facts, `${owner}.name`)) continue;
    if (s.endsWith('.name')) subject = owner;
    else if (subject !== owner) return 'statistic is not next to its own player';
  }
  // An answer about the best must say who and how many. An innings summary holds both, and may choose.
  const best = ['top', 'best'].filter((k) => Object.hasOwn(facts, `${k}.name`));
  const must = ranked && best.length === 1 ? (best[0] === 'top' ? ['top.name', 'top.runs'] : ['best.name', 'best.wickets']) : ['o.runs'];
  const missing = must.find((k) => Object.hasOwn(facts, k) && !slots.includes(k));
  if (missing) return `leaves out ${missing}`;
  return null;
}
