/**
 * The Hindi microphone writes Devanagari. Common cricket words map straight to the Hinglish the
 * question router knows; anything else, such as a player's name, is spelled out letter by letter.
 */
const WORDS: Record<string, string> = Object.fromEntries(`सबसे sabse|ज्यादा zyada|अधिक zyada|रन run|रनों run|रन्स runs|किसने kisne|किस kis|किसका kiska|बनाए banaye|बनाये banaye|बनाया banaya|बने bane|कितने kitne|कितना kitna|कितनी kitni|विकेट wicket|विकेटें wicket|लिए liye|लिये liye|लिया liya|गिरे gire|गिरा gira|गए gaye|गये gaye|गया gaya
छक्का chhakka|छक्के chhakke|छक्कों chhakke|चौका chauka|चौके chauke|चौकों chauke|लगे lage|लगाए lagaye|लगाये lagaye|मारे maare|मारा maara|स्कोर score|स्कोरर scorer|स्कोरकार्ड scorecard|क्या kya|है hai|हैं hain|हुआ hua|हुए hue|अभी abhi|चाहिए chahiye|चाहिये chahiye|जीतने jeetne|जीता jeeta|कौन kaun|के ke|का ka|की ki|को ko|ने ne|से se|में mein|मे mein|पर par|और aur|इस is|मैच match|टीम team|तक tak|कब kab|कैसा kaisa|कैसी kaisi|कैसे kaise|रहा raha|रही rahi|रहे rahe|बताओ batao|बताइए bataiye|बताइये bataiye
पिछला pichla|पिछले pichle|पिछली pichli|आखिरी aakhri|ओवर over|गेंद gend|गेंदें gend|गेंदों gend|बॉल ball|बॉलिंग bowling|गेंदबाज bowler|गेंदबाजी bowling|बल्लेबाज batsman|बल्लेबाजी batting|बैटिंग batting|अच्छा achha|अच्छी achhi|साझेदारी partnership|पार्टनरशिप partnership|जोड़ी jodi|जोडी jodi|एक्स्ट्रा extra|वाइड wide|नो no|रेट rate|रिक्वायर्ड required|टारगेट target|लक्ष्य target|टॉप top|करियर career|औसत average|मौसम mausam|बारिश barish|जीतेगा jeetega|जीतेगी jeetegi|कल kal|रिकॉर्ड record|पहली pehli|पहला pehla|दूसरी dusri|पारी innings|इनिंग innings|इनिंग्स innings|बाउंड्री boundary`.split(/[|\n]/).map((x) => x.split(' ')));
const VOWELS: Record<string, string> = { अ: 'a', आ: 'aa', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e' };
const SIGNS: Record<string, string> = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e', '्': '' };
const LETTERS: Record<string, string> = Object.fromEntries('क k|ख kh|ग g|घ gh|ङ n|च ch|छ chh|ज j|झ jh|ञ n|ट t|ठ th|ड d|ढ dh|ण n|त t|थ th|द d|ध dh|न n|प p|फ f|ब b|भ bh|म m|य y|र r|ल l|व v|श sh|ष sh|स s|ह h|ळ l'.split('|').map((x) => x.split(' ')));

function spell(word: string) {
  const ch = [...word];
  let out = '';
  ch.forEach((c, i) => {
    if (VOWELS[c]) out += VOWELS[c];
    else if (LETTERS[c]) out += LETTERS[c] + (i === ch.length - 1 || ch[i + 1] in SIGNS ? '' : 'a');
    else if (c in SIGNS) out += SIGNS[c];
    else if (c === 'ं' || c === 'ँ') out += 'n';
  });
  return out;
}
export const hasDevanagari = (text: string) => /[\u0900-\u097F]/.test(text);
/** "सबसे ज़्यादा रन किसने बनाए" becomes "sabse zyada run kisne banaye". */
export function romanise(text: string) {
  if (!hasDevanagari(text)) return text;
  const clean = text.normalize('NFD').replace(/\u093C/g, '').replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/।/g, ' ');
  return clean.replace(/[\u0900-\u097F]+/g, (w) => WORDS[w] ?? WORDS_BARE[w] ?? spell(w));
}
// The same table without the dot under a letter, which recognisers add or leave out.
const WORDS_BARE = Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k.normalize('NFD').replace(/\u093C/g, ''), v]));
