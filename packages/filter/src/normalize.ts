/**
 * Folds the many ways of writing a letter down to plain lowercase, so that the
 * keyword engine compares like with like.
 */

/** Look-alike letters that NFKC and diacritic stripping leave alone. */
const LOOKALIKES: Record<string, string> = {
  a: 'аαɑᴀ∂ӕ',
  b: 'вβьъƅʙᏏɓ',
  c: 'сϲᴄƈ¢ⅽ',
  d: 'ԁɗᴅđð',
  e: 'еεєҽɛᴇəɘ€ℯ',
  f: 'ƒғꜰſϝ',
  g: 'ɡɢցǥɠ',
  h: 'һнʜհħɦ',
  i: 'іιıɪӏїɩ',
  j: 'јʝᴊϳ',
  k: 'кκᴋƙқ',
  l: 'ⅼʟłɭƚוןІ',
  m: 'мᴍɱⅿ',
  n: 'пηɴոռɳи',
  o: 'оοσᴏөøօ',
  p: 'рρᴘþ',
  q: 'ԛգɋ',
  r: 'гʀɾᴦя',
  s: 'ѕꜱʂșЅ',
  t: 'тτᴛŧƭ',
  u: 'υսᴜʋμцџ',
  v: 'νѵᴠ',
  w: 'ԝωᴡшщɯѡ',
  x: 'хχ×ҳ',
  y: 'уүʏγყ',
  z: 'ᴢʐżƶ',
};

const LOOKALIKE_MAP = new Map<string, string>();
for (const [latin, others] of Object.entries(LOOKALIKES)) {
  for (const ch of others) {
    // Hebrew letters are real text for this audience and must never be read as Latin.
    if (/\p{Script=Hebrew}/u.test(ch)) continue;
    LOOKALIKE_MAP.set(ch, latin);
    LOOKALIKE_MAP.set(ch.toLowerCase(), latin);
  }
}

const COMBINING_OR_INVISIBLE = /[\p{M}\p{Cf}\p{Cc}\u115f\u1160\u3164\uffa0\u2800]/gu;

/** Enclosed and regional letters, which NFKC does not decompose. */
function decodeEnclosed(cp: number): string | null {
  for (const base of [0x1f130, 0x1f150, 0x1f170, 0x1f1e6]) {
    if (cp >= base && cp < base + 26) return String.fromCharCode(97 + cp - base);
  }
  return null;
}

/** Lowercases and removes disguises. Word spacing and punctuation are kept. */
export function fold(text: string): string {
  const spaced = text.replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, '\n');
  let out = '';
  for (const ch of spaced) {
    const enclosed = decodeEnclosed(ch.codePointAt(0)!);
    out += enclosed ?? ch;
  }
  out = out.normalize('NFKC').normalize('NFD');
  out = out.replace(COMBINING_OR_INVISIBLE, (c) => (c === '\n' ? '\n' : ''));
  let folded = '';
  for (const ch of out) {
    const mapped = LOOKALIKE_MAP.get(ch);
    if (mapped) {
      folded += mapped;
      continue;
    }
    const lower = ch.toLowerCase();
    folded += LOOKALIKE_MAP.get(lower) ?? lower;
  }
  return folded;
}

/** Scripts whose letters get swapped into Latin words as a disguise. */
const DISGUISE_SCRIPTS =
  /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Lisu}\p{Script=Coptic}\p{Script=Georgian}\p{Script=Deseret}\p{Script=Canadian_Aboriginal}]/u;

/**
 * True when a word mixes Latin with look-alike letters that `fold` cannot undo.
 * Words written wholly in Cyrillic, Greek and so on are ordinary text.
 */
export function hasUnresolvedDisguise(text: string): boolean {
  return text
    .normalize('NFKC')
    .split(/[^\p{L}\p{M}\p{Cf}]+/u)
    .some((w) => w.length >= 3 && /\p{Script=Latin}/u.test(w) && DISGUISE_SCRIPTS.test(fold(w)));
}

/**
 * Rejoins words that were split to dodge the filter ("f u c k", "fu ck").
 * Only fragments are joined: runs of one- and two-letter pieces, or a stray
 * single letter and its neighbour. Ordinary words stay apart, so "was hit"
 * does not turn into something else.
 */
export function joinFragments(folded: string): string {
  const tokens = folded.split(/\s+/).filter(Boolean);
  let out = '';
  let prev = '';
  for (const token of tokens) {
    const glue = prev !== '' && shouldJoin(prev, token);
    out += glue ? token : (out ? ' ' : '') + token;
    prev = token;
  }
  return out;
}

function shouldJoin(a: string, b: string): boolean {
  const la = [...a].length;
  const lb = [...b].length;
  if (la <= 2 && lb <= 2) return true;
  const stray = (t: string, len: number) => len === 1 && t !== 'a' && t !== 'i';
  return stray(a, la) || stray(b, lb);
}
