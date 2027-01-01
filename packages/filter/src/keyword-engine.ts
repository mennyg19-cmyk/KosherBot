import { fold, hasUnresolvedDisguise, joinFragments } from './normalize.js';

export interface KeywordRule {
  term: string;
  /** `word` needs the term to stand alone (plus common endings); `substring` matches anywhere. */
  match?: 'word' | 'substring';
  /**
   * Harmless uses. A phrase containing the term ("kill switch") must cover the match; any other
   * entry ("toy") must be one of the two words right before it.
   */
  allow?: string[];
  category?: string;
}

export interface KeywordMatch {
  term: string;
  category?: string;
}

/** Longer text is refused rather than half-checked. */
export const MAX_TEXT_LENGTH = 20_000;

/** Characters that stand in for a letter. Digits are weak evidence, symbols are strong. */
const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'il',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '6': 'gb',
  '7': 't',
  '8': 'b',
  '9': 'gq',
  '@': 'a',
  $: 's',
  '!': 'il',
  '|': 'il',
  '+': 't',
  '(': 'c',
  '<': 'c',
  // Interchangeable in practice: capital I reads as l, and v or y is written for u.
  i: 'l',
  l: 'i',
  v: 'u',
  y: 'u',
};

const WILDCARD = /[*#]/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const LETTER = /\p{L}/u;
const SPACE = /\s/;
const ENDINGS = /^(?:'?s|es|ed|er|ers|ing|ings|in|y|man|men)?(?!\p{L})/u;
/** After a doubled last letter: "stabbing" is "stab", but "better" is not "bet". */
const ENDINGS_DOUBLED = /^(?:ed|ing|ings)?(?!\p{L})/u;

/** "f***", "b****": a word censored by its author is still crude. */
const SELF_CENSORED = /(?<![\p{L}\p{N}*])[fsbcadpw]\*{2,}[a-z]*(?![*\p{N}])/u;

interface CompiledRule {
  rule: KeywordRule;
  letters: string[];
  word: boolean;
  needReal: number;
  allowBefore: string[];
  allowPhrases: string[];
  literal: string;
}

function isSeparator(ch: string): boolean {
  return !LETTER_OR_DIGIT.test(ch) && !SPACE.test(ch);
}

/** 0 = no, 1 = weak (digit for a letter), 2 = real. */
function strength(letter: string, ch: string): 0 | 1 | 2 {
  if (letter === ch) return 2;
  if (!LEET[ch]?.includes(letter)) return 0;
  return ch >= '0' && ch <= '9' ? 1 : 2;
}

function compile(rule: KeywordRule): CompiledRule[] {
  const literal = fold(rule.term).replace(/\s+/g, ' ').trim();
  if ([...literal].length === 0) return [];
  const word =
    rule.match === undefined ? [...literal].length <= 4 : rule.match === 'word';
  const allow = (rule.allow ?? []).map((a) => fold(a).trim()).filter(Boolean);
  const make = (text: string): CompiledRule => {
    const letters = [...text];
    return {
      rule,
      letters,
      word,
      needReal: Math.ceil(letters.filter((l) => l !== ' ').length / 2),
      allowBefore: allow.filter((a) => !a.includes(literal)),
      allowPhrases: allow.filter((a) => a.includes(literal)),
      literal,
    };
  };
  const compiled = [make(literal)];
  const undoubled = literal.replace(/(.)\1+/gu, '$1');
  if (undoubled !== literal && undoubled.length >= 5) compiled.push(make(undoubled));
  return compiled;
}

/**
 * Keyword matcher that sees through case, accents, look-alike letters, invisible characters,
 * digits for letters, stretched letters and split-up words.
 *
 * Each term is matched by stepping a small state machine over the text, so cost is always
 * text × term length. A backtracking regex here would let a crafted message stall the host.
 */
export class KeywordEngine {
  private compiled: CompiledRule[] = [];

  load(rules: KeywordRule[]): void {
    this.compiled = rules.flatMap(compile);
  }

  scan(text: string): KeywordMatch[] {
    if (text.length > MAX_TEXT_LENGTH) return [{ term: '(text too long)', category: 'limit' }];
    const folded = fold(text).replace(/vv/g, 'w');
    const matches: KeywordMatch[] = [];
    if (hasUnresolvedDisguise(text)) {
      matches.push({ term: '(disguised word)', category: 'evasion' });
    }
    if (SELF_CENSORED.test(folded)) {
      matches.push({ term: '(censored word)', category: 'profanity' });
    }
    const views = [folded];
    const joined = joinFragments(folded);
    if (joined !== folded) views.push(joined);
    const charViews = views.map((v) => [...v]);
    for (const c of this.compiled) {
      if (charViews.some((chars) => findBlocking(c, chars))) {
        matches.push({ term: c.rule.term, category: c.rule.category });
      }
    }
    return matches;
  }

  hasBlockingMatch(text: string): boolean {
    return this.scan(text).length > 0;
  }
}

function findBlocking(c: CompiledRule, chars: string[]): boolean {
  const m = c.letters.length;
  const start = new Int32Array(m + 1).fill(-1);
  const real = new Int32Array(m + 1);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const sep = isSeparator(ch);
    for (let j = m; j >= 1; j--) {
      const letter = c.letters[j - 1]!;
      let s = -1;
      let r = 0;

      if (start[j]! >= 0) {
        const repeats =
          letter === ' ' ? SPACE.test(ch) || sep : strength(letter, ch) > 0 || (sep && j < m);
        if (repeats) {
          s = start[j]!;
          r = real[j]!;
        }
      }

      const canEnter =
        j === 1 ? !c.word || i === 0 || !LETTER.test(chars[i - 1]!) : start[j - 1]! >= 0;
      if (canEnter) {
        let gained = -1;
        if (letter === ' ') {
          if (SPACE.test(ch) || sep) gained = 0;
        } else {
          const power = strength(letter, ch);
          if (power > 0) gained = power === 2 ? 1 : 0;
          else if (j > 1 && j < m && WILDCARD.test(ch)) gained = 0;
        }
        if (gained >= 0) {
          const total = (j === 1 ? 0 : real[j - 1]!) + gained;
          if (s < 0 || total > r) {
            s = j === 1 ? i : start[j - 1]!;
            r = total;
          }
        }
      }
      start[j] = s;
      real[j] = r;
    }

    if (start[m]! >= 0 && real[m]! >= c.needReal) {
      const end = i + 1;
      const doubled = ch === chars[i - 1] && c.letters[m - 2] !== c.letters[m - 1];
      const endings = doubled ? ENDINGS_DOUBLED : ENDINGS;
      const endsWell = !c.word || endings.test(chars.slice(end, end + 5).join(''));
      if (endsWell && !isAllowed(c, chars, start[m]!, end)) return true;
    }
  }
  return false;
}

function isAllowed(c: CompiledRule, chars: string[], start: number, end: number): boolean {
  if (c.allowBefore.length === 0 && c.allowPhrases.length === 0) return false;
  // Only the plainly written term can be harmless; a disguised one never is.
  if (chars.slice(start, end).join('') !== c.literal) return false;

  const before = chars.slice(Math.max(0, start - 60), start).join('');
  const sameSentence = before.slice(before.search(/[^.!?;\n]*$/));
  const words = sameSentence.split(/[^\p{L}\p{N}']+/u).filter(Boolean).slice(-2);
  if (words.some((w) => c.allowBefore.includes(w))) return true;

  return c.allowPhrases.some((phrase) => {
    const offset = [...phrase.slice(0, phrase.indexOf(c.literal))].length;
    const from = start - offset;
    if (from < 0) return false;
    const len = [...phrase].length;
    if (chars.slice(from, from + len).join('') !== phrase) return false;
    const next = chars[from + len];
    const prev = chars[from - 1];
    return !(next && LETTER.test(next)) && !(prev && LETTER.test(prev));
  });
}
