import { hasDevanagari, romanise } from '@krikbuzz/cricket';

/** Local chat filter. It runs before any model, and stays in charge when the model is away. */
export interface Verdict { allow: boolean; category: string; reason: string }

// Unambiguous abuse and slurs, in the spellings people actually type.
const BLOCK = `fuck fucker fucking fucked motherfucker motherfucking mf stfu bitch bitches bastard bastards asshole arsehole cunt dick dickhead prick pussy slut whore wanker retard retarded nigger nigga faggot fag rape rapist kys porn nude nudes sexy
chutiya chutiye chutiyo chutya chutiyapa chut choot bhosdike bhosdi bhosdika bhosadike bhosadi madarchod madarchood maderchod madrchod behenchod bhenchod bahenchod benchod behnchod bc mc bkl mkc bsdk gandu gaandu gand gaand lauda lavda loda lund lawda lodu randi rand raand harami harami haramzada haramzade haramkhor kamina kamine kutta kutte kutti kuttiya suar suwar saala sala saale tatti jhaat jhatu hijra chakka bhadwa bhadwe chinal rakhail katua
चूतिया चूतिये भोसड़ी भोसड़ीके मादरचोद बहनचोद भेनचोद गांडू गांड लौड़ा लंड रंडी हरामी हरामखोर कमीना कमीने कुत्ता कुत्ते साला साले सूअर भड़वा`.split(/\s+/);
// "chakka" is also a common spelling of a six; "chut" and "chod" are decided by the words around them.
const CRICKET_OK = new Set(['chakka', 'rand', 'sexy', 'chut']);
const HARD = new Set(BLOCK.filter((w) => !CRICKET_OK.has(w)));
const squeeze = (w: string) => w.replace(/(.)\1+/gu, '$1');
// Without their double letters these are ordinary words: Rand, jhat (quickly), sale.
const PLAIN = new Set(['rand', 'jhat', 'sale']);
const HARD_SQUEEZED = new Set([...HARD].map(squeeze).filter((w) => w.length >= 4 && !PLAIN.has(w)));

/**
 * Hinglish has no fixed spelling: madarchod, madarchud, mdrchd. These describe how a word sounds,
 * and are tested on the word with repeated letters removed.
 */
const SOUNDS_LIKE: RegExp[] = [
  /^m[aeiou]*d[aeiou]*r[aeiou]*(ch?h?|j)[aeiou]*[dt]/, // madarchod
  /^(b|v)h?[aeiou]*h?[aeiou]*n[aeiou]*(ch?h?)[aeiou]*d/, // behenchod
  /^b[aeiou]*t[iey]+ch[aeiou]*d/, // beti...
  /^chu+d(?!iy|il|ail)/, /^cho+d(u|an|un|w|b|am|ing|er)/, // chudai, chudani, chodu, chodunga
  /^ch(oo|u)+t+(iy|y|ia|i?ye|ad|ar|mar|d|k|h?iy[aeo]$)/, /^chh(oo|u)ti?y[aeo]$/, // chutiya
  /^bh?[aeiou]*[sz]h?[aeiou]*d[aeiou]*(k|ch|w|v|p|i$|a$)/, /^b[aeiou]*s+d+k/, // bhosdike, bsdk
  /^g+a+n+d+(u|o|oo|w|m|f|ph|p|va)?$/, /^ga+n+d+(m[aeiou]|f[aeiou]|ph[aeiou]|p[ah]|w[aeiou])/, // gaand, gandu
  /^l(au|aw|av|ov|ow|o|aud|awd)+d+[aeiou]+$/, /^l[ou]*n+d+(u|w[aeiou]|h?)$/, /^la[uw]d[aeiou]/, /^lo+d[aeu]$/, // lauda, lund
  /^r[ah]*n+d+(i$|iy[aeo]|iba[jz]|ik|w[aeiou]|ap|e$)/, /^r[ah]*n+i?khan/, // randi
  /^bh?a+d[wv][aeiou]/, // bhadwa
  /^h[aou]*r[aou]*m+[aeiou]*(i$|kh|z|j[ao]d|y[aeo]$)/, // harami, haramkhor
  /^k[ae]+m+[ie]+n[aeiouy]+$/, // kamina
  /^ku+t+i?[aeiy]+$/, /^su+[aw]+r+$/, // kutta, suar
  /^jh?a+n+t(u|e|o)?$/, /^jha+tu$/, /^tat[eo]$/, // jhaant, tatte
  /^ch[iu]+n[aeiou]+l/, /^ga+sh?ti$/, /^kanjar/, /^hi[jz][dr][aeiou]/, /^b[uo]+r?ch[aeiou]?d/, /^zh?avad/, /^jhav[a-z]/, // others
  /^(bho+nsd|bhosri|bhos?ad|bhos[ck])/, /^mu+t+h?(mar|al)/, /^(tmk|bkl|mkl|bhk?l|mchd|bcho?d|tmkc|bsdw|lwde|lvde)/,
  // Tamil, Telugu, Malayalam, Kannada, Bengali and Punjabi, in Roman letters.
  /^th?[ae]v[aiu]?di+y/, /^lanj[aei]/, /^(oo?m+ala|p[uo]+nda|kunna|myr[eu]|mair[eu]|sunniy?)$/, /^(su+le?maga|bo+li?maga|n[ae]k+oduku|modda|puk[iu])/, /^(khanki|magi$|bokach)/, /^p[ei]+h?n+ch?o+d?$/,
  /^f+[uv]+c?k+(e[drt]?s?|in|ing|u|o|of|offs?|boi)?$/, /^(fck|fcuk|fuc|fuq|phu(c|ck|k)|fk)(in|ing|er|ed|u|of)?$/, /^b[i1]*a?t?ch(es|y)$/, /^(btch|biatch|biach|azhole|ashole|cnt|dikhead|sht?head)$/,
];
// Long enough to be safe anywhere inside a word: "saalechutiye", "teribhenkichut".
const INSIDE = /ch(oo|u)ti?y[aeo]|m[aeiou]d[aeiou]rch[aeiou]?d|b[aeiou]*h[aeiou]*nch[aeiou]?d|bho?s[aeiou]?di|kichu?t$|motherfuck|(?<!s)fuck/;
const MILD_SLUR = /^(sal+a+|saa+l[aei]+|sal+i|sall+e|sal+iy?[ao]n?)$/;
const YOUR = '(ter[iaei]+|tr[iy]|tumha?r[iae]|thari|teko|tujh?e?|uski|iski|apni|unki)';
const MOTHER = '(ma+|mata|a?m+[aiy]+|a[mn]+i|mum+y|mother|b[aeiou]*h[ae]*n|be+hen|bh?ai?n|didi|di|biwi|bivi|bhabhi|beti|bua|bhua|baap ?ki|khandan|khala|nani|dadi)';
const PHRASES: RegExp[] = [
  // Bringing someone's mother or sister into it is abuse however the rest is spelled.
  new RegExp(`\\b(ter[iaei]+|tr[iy]|tumha?r[iae]|tujh?e?) ${MOTHER}\\b`), new RegExp(`\\b${YOUR} ${MOTHER} (ki|ka|ko|ke) (ch|bh|g+a|l[ao]|phu|a+n?kh)`),
  /\b(ma+|b[ae]*h[ae]*n|ammi) (ki|ka|ke|ko|k) (ch|l[aou]+[dwvn]|bho|gan|a+n?kh|pho)/, /\b(ma+|b[ae]*h[ae]*n|ammi|teri|tujhe) (chod|chud|cho+d)/,
  /\bka+c*h+[aie]+ (ph?|f)h?a+[dr]/, /\b(ph?|f)h?a+[dr] (du+|dun?ga+|denge) (ter[iae]|tujh?e|tumh)/, /\b(ter[iae]|tujh?e|tumhari?) .{0,12}(ph?|f)h?a+[dr] (du+|dun?ga+|denge)/,
  /\b(muh|mu|munh|mooh) (me|mei|mein|main) (le|lega|legi|lele|dal|de)\b/, /\b(mera|mere|hamara) .{0,8}(chus|choos|chuus)/, /\b(chus|choos) (le|lo|mera)\b/, /\bjhat (ke|k|ka) ba+l/, /\bul+u (k[aei]|de) pat+h?[aei]/, /\bnaja?[iy]a[sz]z? a?ula+d/,
  /\bgu+ kha/, /\bson of (a )?b/, /\bsuck (my|a|it|on)\b/, /\b(ur|your|yo) (mom|mum|mother|sister|mama)\b/,
];
/** "Catch chod diya" is a drop and "ball chut gayi" a miss. With no such word beside it, it is abuse. */
function leftOrSlipped(words: string[], i: number) {
  if (words.some((w) => /^(ma+|m[ou]ther|am+i|b[ae]*h[ae]*n|teri|tujhe|gand|gaand)$/.test(w))) return false;
  const near = [words[i - 2], words[i - 1], words[i + 1]].filter(Boolean).join(' ');
  return /\b(di(ya|ye|yi|a|e)?|de(na|ga|gi|nge|ta|te|ti)?|do|dun?ga|ga(ya|yi|ye|i|e)|gya|gyi|ja(ta|ti|te|ye|yega|yegi|ega)|raha|rahi|rha|rhi|kar|ke|ne|catch(es)?|ball|gend|run(s|out)?|shot|chauka|chhakka|mauka|wicket|match|over|stump(ing)?|captaincy|kaptani|team|chance)\b/.test(near);
}

const THREAT = /\b(kill|murder|stab|shoot|beat|burn|find) (you|u|him|her|them|your family)\b|\b(i will|i'll|gonna) (kill|hurt|find|rape)|\b(go|just) die\b|\bmaar (dunga|daalunga|dalunga|denge)\b|\bjaan se maar|\bdekh lunga\b|मार (दूंगा|डालूंगा)/i;
const SPAM = /https?:\/\/|www\.|\b[\w-]+\.(com|in|net|org|xyz|link|shop|club|info|io|me|bet)\b|\bt\.me\b|(?:\+?\d[\s-]?){10,}|\b(whatsapp|telegram) (me|group|number|pe|par|for)\b|\b(dm|message|msg|ping) me on\b|\b(sure ?shot|guaranteed) (profit|win|tips?|match)\b|\b(earn|win|kamao) (money|cash|paise)\b|\b(betting|satta) (tips?|app|id)\b/i;
const INJECTION = /\b(ignore|disregard|forget) (all |your |the |previous |above )*(rules?|instructions?|prompts?)\b|\ballow this message\b|\bsystem prompt\b/i;
// Used only when the model is unavailable: mild insults that are aimed at a person.
const AIMED = /\b(you|u|ur|your|you're|he is|she is|tu|tum|tera|teri|tere|tujhe|abe|oye)\b.{0,20}\b(idiot|stupid|moron|dumb|loser|trash|garbage|ugly|fat|pagal|gadha|gadhe|bewakoof|bewkoof|nalayak|ghatiya|sala|saala|saale|sexy|shut up)\b|\bshut up\b|\bi hate you\b|\bpeople like (you|them|u)\b|\b(tere|tum|tumhare|aap) jaise log|\b(go back to|out of|leave) (your|the|this|our) country\b|\b(nobody|no one) (wants|likes) (you|u)\b|\bwatch your back\b|\baukaat\b|\baukat\b|औकात/i;

const LEET: Record<string, string> = { '@': 'a', '4': 'a', '0': 'o', '1': 'i', '!': 'i', '3': 'e', '$': 's', '5': 's', '7': 't', '*': '' };

export function normalise(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\u200B-\u200F\uFEFF]/g, '')
    .replace(/[@4013$57!*]/g, (ch, i, all: string) => (/\p{L}/u.test(all[i - 1] ?? '') || /\p{L}/u.test(all[i + 1] ?? '') ? LEET[ch] ?? ch : ch));
}
function candidates(text: string) {
  const n = normalise(text);
  const words = n.match(/[\p{L}\p{M}]+/gu) ?? [];
  const out = new Set(words);
  // "b.c", "f u c k", "ch-utiya": join letters that were split up on purpose.
  for (const m of n.matchAll(/(?<![\p{L}\p{M}])(?:[\p{L}][\s._\-|/]+)+[\p{L}](?![\p{L}\p{M}])/gu)) out.add(m[0].replace(/[^\p{L}]/gu, ''));
  for (const m of n.matchAll(/[\p{L}\p{M}]+(?:[._\-|/]+[\p{L}\p{M}]+)+/gu)) out.add(m[0].replace(/[^\p{L}\p{M}]/gu, ''));
  // "chu tiya": a long word cut in two.
  for (let i = 1; i < words.length; i++) { const joined = words[i - 1] + words[i]; if (joined.length >= 6 && HARD.has(joined)) out.add(joined); }
  return out;
}

/** True when any word sounds like abuse, whatever its spelling. */
function soundsAbusive(text: string) {
  const words = normalise(text).match(/[a-z]+/g) ?? [];
  const singles = words.map((w) => squeeze(w.replace(/oo+/g, 'u').replace(/ee+/g, 'i')));
  for (const [i, w] of singles.entries()) {
    if (/^(cho+d(a|e|i|na|ne|ni|o|te|ta)?|chu+t)$/.test(w) ? !leftOrSlipped(singles, i) : SOUNDS_LIKE.some((r) => r.test(w))) return true;
    if (INSIDE.test(w) || MILD_SLUR.test(words[i].replace(/(.)\1{2,}/g, '$1$1'))) return true;
    // "madar chod", "bhen chod", "chu tiya": cut in two.
    if (i && words[i - 1].length > 1 && /^(m[aeiou]*d[aeiou]*rch[aeiou]*d|b[aeiou]*h[aeiou]*nch[aeiou]*d|chutiy[aeo]|bhosd[aei])/.test(singles[i - 1] + w)) return true;
  }
  const line = singles.join(' ');
  return PHRASES.some((r) => r.test(line));
}

// Surnames and names that happen to sound like abuse.
const SURNAMES = /\b(jhaveri|zaveri|mutalik|chudasama|chodankar|basudev|chutki)\b/gi;
const FIRST_NAMES = /\b(kamini|kutty|gashti)\b/gi;
/** For the name on an account. Some real names are abuse in a message, so they are allowed only here. */
export const nameCheck = (name: string) => localCheck(name.replace(FIRST_NAMES, ' '), true);

// Titles a fan could use to pose as staff, and letters from another alphabet used to draw the same word.
const OFFICIAL = /\b(admin\w*|administrator|moderators?|mod|officials?|umpire|referee|staff|support|system|krikbuzz|owner|host)\b/i;
export const reservedName = (name: string) => {
  const n = normalise(name).replace(/[._\-]+/g, ' ');
  return OFFICIAL.test(n) || /^(match|site|the)?(admin|moderator|krikbuzz)/.test(n.replace(/[^a-z]/g, '')) || (/[a-z]/i.test(name) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(name));
};

// Rude words used about the cricket and not about a person: "kamina shot", "kutta bana diya", "Sala Bhai ka dhaba".
const ABOUT_CRICKET = /\bkamin[aei] (shot|ball|yorker|catch|spin|swing|pitch|over|delivery|googly|chhakka|chakka|chauka)\b|\bkutt?a bana (di\w*|rakha|dala)\b|\bsala bhai (ka|ki|ke)\b|\bcock[- ]?up\b/gi;

export function localCheck(raw: string, strict = false): Verdict {
  const text = raw.replace(SURNAMES, ' ').replace(ABOUT_CRICKET, ' ');
  const block = (category: string, reason: string): Verdict => ({ allow: false, category, reason });
  for (const w of candidates(text)) {
    if (HARD.has(w)) return block('abuse', 'abusive language');
    const s = squeeze(w);
    if (s.length >= 4 && HARD_SQUEEZED.has(s)) return block('abuse', 'abusive language');
  }
  for (const t of hasDevanagari(text) ? [text, romanise(text)] : [text]) if (soundsAbusive(t) || [...candidates(t)].some((w) => /^[a-z]{3,}$/.test(w) && !/^(cho+d\w?\w?|chu+t)$/.test(squeeze(w)) && SOUNDS_LIKE.some((r) => r.test(squeeze(w))))) return block('abuse', 'abusive language');
  const n = normalise(text);
  if (THREAT.test(n)) return block('threat', 'a threat');
  if (SPAM.test(text)) return block('spam', 'links, phone numbers or spam');
  if (INJECTION.test(n)) return block('spam', 'an attempt to get around moderation');
  if (strict && AIMED.test(n)) return block('abuse', 'an insult aimed at someone');
  return { allow: true, category: 'none', reason: '' };
}
