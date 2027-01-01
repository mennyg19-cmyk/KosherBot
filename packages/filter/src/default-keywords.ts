import type { KeywordRule } from './keyword-engine.js';

/** Starter blocklist — editable via admin UI / blocklist.json on the host. */
export const DEFAULT_KEYWORDS: KeywordRule[] = [
  { term: 'fuck', category: 'profanity' },
  { term: 'shit', category: 'profanity' },
  { term: 'asshole', category: 'profanity' },
  { term: 'porn', category: 'sexual' },
  { term: 'nsfw', category: 'sexual' },
  { term: 'nude', category: 'sexual' },
  { term: 'murder', category: 'violence' },
  { term: 'assassin', category: 'violence' },
  { term: 'assassinate', category: 'violence' },
  {
    term: 'gun',
    category: 'violence',
    allowIfContains: ['toy', 'water', 'nerf', 'squirt', 'foam'],
  },
  {
    term: 'kill',
    category: 'violence',
    allowIfContains: ['kill switch', 'kill time', 'skill'],
  },
];