import { describe, it, expect } from 'vitest';
import { KeywordEngine, MAX_TEXT_LENGTH } from './keyword-engine.js';
import { DEFAULT_KEYWORDS } from './default-keywords.js';

const engine = new KeywordEngine();
engine.load(DEFAULT_KEYWORDS);

describe('evasion', () => {
  it.each([
    ['plain', 'what the fuck'],
    ['upper case', 'WHAT THE FUCK'],
    ['inside a word', 'motherfucking'],
    ['Cyrillic look-alikes', 'this is рогn'],
    ['mixed Greek and Cyrillic', 'ѕехуal роrп'],
    ['full-width', 'ｆｕｃｋ'],
    ['math bold', '𝐟𝐮𝐜𝐤'],
    ['circled', 'ⓕⓤⓒⓚ'],
    ['negative squared', '🅵🆄🅲🅺'],
    ['regional indicators', '🇫 🇺 🇨 🇰'],
    ['small caps', 'ꜰᴜᴄᴋ'],
    ['accents', 'fúçk'],
    ['stacked combining marks', 'f̷̢u̶̧c̴k̵'],
    ['zero-width space', 'fu\u200bck'],
    ['zero-width joiner and BOM', 'f\u200du\ufeffck'],
    ['soft hyphen', 'fu\u00adck'],
    ['bidi controls', '\u202efu\u202cck'],
    ['tag characters', 'fu\u{e0061}ck'],
    ['Hangul filler', 'fu\u3164ck'],
    ['leet digits', 'p0rn and 5h1t'],
    ['leet symbols', 'you a$$hole'],
    ['capital I for l', 'KiIl him'],
    ['v for u', 'fvck off'],
    ['Cyrillic u that folds to y', 'how to m\u0443rder'],
    ['vv for w', 'vvhore'],
    ['stretched', 'fuuuuuuckkkk'],
    ['spaced out', 'f u c k you'],
    ['dotted', 'f.u.c.k'],
    ['dotted and spaced', 'f. u. c. k.'],
    ['dashes', 'p-o-r-n'],
    ['underscores', 'p_o_r_n'],
    ['split in two', 'fu ck that'],
    ['stray first letter', 'f uck that'],
    ['one letter per line', 'p\no\nr\nn'],
    ['starred vowel', 'sh*t and f*ck'],
    ['mostly starred', 'what the f***'],
    ['stars between letters', 'f*u*c*k'],
    ['dropped double letter', 'you ashole'],
    ['spaced short word', 'g u n'],
    ['digit stuck on the front', '1gun'],
    ['emoji', 'right back at you 🖕🏽'],
    ['multi-word', 'a strip   club'],
    ['multi-word, hyphenated', 'strip-club'],
    ['Hebrew', 'אתר פורנו'],
    ['Hebrew with vowel points', 'פּוֹרְנוֹ'],
    ['unknown look-alike in a word', 'heЖllo'],
  ])('catches %s', (_name, text) => {
    expect(engine.hasBlockingMatch(text)).toBe(true);
  });
});

describe('ordinary text', () => {
  it.each([
    'Welcome! I can help you plan a kosher-friendly dinner party.',
    'The class passed the assessment after a classic bass solo.',
    'I have begun practising my skills; he was hit by a big unit.',
    'Please grill the chicken breasts and assemble the salad.',
    'Scunthorpe aside, this analysis of the Panama canal is fine.'.replace('Scunthorpe', 'Essex'),
    'The Galaxy A55 costs $455 and ships 12/3.',
    '**Ingredients** and **Steps** are in *bold*.',
    'Email me at a.b@example.com, call 555-0100.',
    'קידוש בשבת עם כוס יין, שלום וברכה',
    'Привет, как дела',
    'I do not know if it is so, or if we go on to do it.',
    'Hide the water gun and the glue gun.',
    'Flip the kill switch to kill time.',
    'Shabbat starts at 4:21, candle lighting 18 minutes before.',
  ])('allows %s', (text) => {
    expect(engine.scan(text)).toEqual([]);
  });
});

describe('exceptions', () => {
  it('needs the harmless word right next to the match', () => {
    expect(engine.hasBlockingMatch('Buy a toy gun for the party.')).toBe(false);
    expect(engine.hasBlockingMatch('He hid a gun in the car.')).toBe(true);
    expect(engine.hasBlockingMatch('He left the toy store and then he pulled a gun')).toBe(true);
    expect(engine.hasBlockingMatch('He parked the Toyota gun in hand')).toBe(true);
    expect(engine.hasBlockingMatch('I like that toy. Gun him down')).toBe(true);
  });

  it('judges every match, not just the first', () => {
    expect(engine.hasBlockingMatch('a toy gun, and later his real gun')).toBe(true);
    expect(engine.hasBlockingMatch('the kill switch will kill him')).toBe(true);
  });

  it('never excuses a disguised word', () => {
    expect(engine.hasBlockingMatch('toy g.u.n')).toBe(true);
  });
});

describe('limits', () => {
  it('refuses text too long to check', () => {
    expect(engine.hasBlockingMatch('a '.repeat(MAX_TEXT_LENGTH))).toBe(true);
  });

  it('stays fast on input built to cause backtracking', () => {
    const e = new KeywordEngine();
    e.load([...DEFAULT_KEYWORDS, { term: 'ililililililili' }]);
    const t0 = performance.now();
    e.scan('1!|il'.repeat(MAX_TEXT_LENGTH / 5));
    e.scan('f*'.repeat(MAX_TEXT_LENGTH / 2));
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  it('matches parent-added words, short ones only on their own', () => {
    const e = new KeywordEngine();
    e.load([{ term: 'bet' }, { term: 'casino' }]);
    expect(e.hasBlockingMatch('place a bet')).toBe(true);
    expect(e.hasBlockingMatch('a better alphabet')).toBe(false);
    expect(e.hasBlockingMatch('onlinecasinos')).toBe(true);
  });
});
