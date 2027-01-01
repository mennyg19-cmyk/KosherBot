import { describe, it, expect } from 'vitest';
import { KeywordEngine } from './keyword-engine.js';

describe('KeywordEngine', () => {
  it('blocks plain profanity', () => {
    const engine = new KeywordEngine();
    engine.load([{ term: 'fuck', category: 'profanity' }]);
    expect(engine.hasBlockingMatch('what the fuck')).toBe(true);
  });

  it('allows toy gun exception in same sentence', () => {
    const engine = new KeywordEngine();
    engine.load([
      {
        term: 'gun',
        allowIfContains: ['toy'],
      },
    ]);
    expect(engine.hasBlockingMatch('Buy a toy gun for the party.')).toBe(false);
    expect(engine.hasBlockingMatch('He hid a gun in the car.')).toBe(true);
  });

  it('redacts blocking terms', () => {
    const engine = new KeywordEngine();
    engine.load([{ term: 'bad' }]);
    expect(engine.redact('too bad')).toMatch(/█+/);
  });
});