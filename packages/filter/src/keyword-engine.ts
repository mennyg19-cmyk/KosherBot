/** Fast multi-pattern keyword matcher (case-insensitive). */

export interface KeywordRule {
  term: string;
  /** If set, block only when none of these substrings appear nearby (same sentence). */
  allowIfContains?: string[];
  /** Category for logging */
  category?: string;
}

export interface KeywordMatch {
  term: string;
  index: number;
  category?: string;
  allowedByException: boolean;
}

const SENTENCE_SPLIT = /[.!?;]+|\n/g;

function normalize(text: string): string {
  return text.toLowerCase();
}

export class KeywordEngine {
  private rules: KeywordRule[] = [];
  private sortedTerms: { lower: string; rule: KeywordRule }[] = [];

  load(rules: KeywordRule[]): void {
    this.rules = rules.map((r) => ({
      ...r,
      term: r.term.trim(),
    }));
    this.sortedTerms = [...this.rules]
      .filter((r) => r.term.length > 0)
      .map((r) => ({ lower: normalize(r.term), rule: r }))
      .sort((a, b) => b.lower.length - a.lower.length);
  }

  scan(text: string): KeywordMatch[] {
    const hay = normalize(text);
    const matches: KeywordMatch[] = [];
    for (const { lower, rule } of this.sortedTerms) {
      let idx = 0;
      while (idx < hay.length) {
        const found = hay.indexOf(lower, idx);
        if (found === -1) break;
        const exceptionOk = this.checkExceptions(text, found, found + lower.length, rule);
        matches.push({
          term: rule.term,
          index: found,
          category: rule.category,
          allowedByException: exceptionOk,
        });
        idx = found + 1;
      }
    }
    return matches;
  }

  hasBlockingMatch(text: string): boolean {
    return this.scan(text).some((m) => !m.allowedByException);
  }

  redact(text: string, mask = '█'): string {
    const blocking = this.scan(text).filter((m) => !m.allowedByException);
    if (blocking.length === 0) return text;
    const chars = [...text];
    const lower = normalize(text);
    for (const m of blocking) {
      const len = m.term.length;
      for (let i = m.index; i < m.index + len && i < chars.length; i++) {
        if (lower[i] !== chars[i]?.toLowerCase() && chars[i]) {
          // alignment fallback
        }
        chars[i] = mask;
      }
    }
    return chars.join('');
  }

  private checkExceptions(
    original: string,
    start: number,
    end: number,
    rule: KeywordRule,
  ): boolean {
    if (!rule.allowIfContains?.length) return false;
    const sentence = this.sentenceAround(original, start, end);
    const s = normalize(sentence);
    return rule.allowIfContains.some((exc) => s.includes(normalize(exc)));
  }

  private sentenceAround(text: string, start: number, end: number): string {
    let left = start;
    let right = end;
    while (left > 0 && !/[.!?;\n]/.test(text[left - 1]!)) left--;
    while (right < text.length && !/[.!?;\n]/.test(text[right]!)) right++;
    return text.slice(left, right);
  }
}