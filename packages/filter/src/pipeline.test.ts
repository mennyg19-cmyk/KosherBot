import { describe, it, expect } from 'vitest';
import { FilterPipeline } from './pipeline.js';
import type { ModerationProvider } from './moderation.js';

const alwaysSafe: ModerationProvider = {
  name: 'test_safe',
  async check() {
    return { safe: true, labels: [] };
  },
};

const alwaysUnsafe: ModerationProvider = {
  name: 'test_unsafe',
  async check() {
    return { safe: false, labels: ['test'] };
  },
};

const failingMod: ModerationProvider = {
  name: 'test_fail',
  async check() {
    return { safe: false, labels: ['err'], error: true };
  },
};

describe('FilterPipeline', () => {
  it('blocks outbound profanity via keywords', async () => {
    const pipe = new FilterPipeline({
      keywords: [{ term: 'murder' }],
      moderation: alwaysSafe,
    });
    const r = await pipe.filterText('plot a murder');
    expect(r.safe).toBe(false);
    expect(r.text).toContain('hidden');
  });

  it('allows clean text', async () => {
    const pipe = new FilterPipeline({
      keywords: [{ term: 'murder' }],
      moderation: alwaysSafe,
    });
    const r = await pipe.filterText('hello world');
    expect(r.safe).toBe(true);
    expect(r.text).toBe('hello world');
  });

  it('blocks when moderation flags', async () => {
    const pipe = new FilterPipeline({
      keywords: [],
      moderation: alwaysUnsafe,
    });
    const r = await pipe.filterText('innocent');
    expect(r.safe).toBe(false);
  });

  it('fails closed when moderation errors', async () => {
    const pipe = new FilterPipeline({
      keywords: [],
      moderation: failingMod,
      failClosed: true,
    });
    const r = await pipe.filterText('hello');
    expect(r.safe).toBe(false);
  });
});