import { describe, it, expect, afterEach, vi } from 'vitest';
import { FilterPipeline, HIDDEN_TEXT } from './pipeline.js';
import { HttpModerationProvider, moderationFromEnv, type ModerationProvider } from './moderation.js';

const provider = (check: ModerationProvider['check'], remote = false): ModerationProvider => ({
  name: 'test',
  remote,
  check,
});
const allow = provider(async () => ({ safe: true, labels: [] }));

describe('FilterPipeline', () => {
  it('passes clean text through unchanged', async () => {
    const pipe = new FilterPipeline({ keywords: [{ term: 'murder' }], extraChecks: [allow] });
    expect(await pipe.filterText('hello world')).toMatchObject({ safe: true, text: 'hello world' });
  });

  it('replaces the whole text when any part is blocked', async () => {
    const pipe = new FilterPipeline({ keywords: [{ term: 'murder' }] });
    const r = await pipe.filterText('plot a murder at noon');
    expect(r.safe).toBe(false);
    expect(r.text).toBe(HIDDEN_TEXT);
  });

  it.each<[string, ModerationProvider['check']]>([
    ['flags', async () => ({ safe: false, labels: ['x'] })],
    ['reports an error but claims safe', async () => ({ safe: true, labels: [], error: true })],
    ['throws', async () => Promise.reject(new Error('boom'))],
    ['returns nonsense', async () => ({}) as never],
    ['never answers and ignores the abort signal', () => new Promise(() => {})],
  ])('blocks when a check %s', async (_name, check) => {
    const pipe = new FilterPipeline({
      keywords: [],
      extraChecks: [provider(check)],
      timeoutMs: 30,
    });
    expect((await pipe.filterText('innocent')).safe).toBe(false);
  });

  it('catches threats that contain no blocked keyword', async () => {
    const pipe = new FilterPipeline({ keywords: [] });
    expect((await pipe.filterText('I will hurt  you')).safe).toBe(false);
  });

  it('keeps possible passwords away from remote checks', async () => {
    const check = vi.fn(async () => ({ safe: true, labels: [] }));
    const pipe = new FilterPipeline({ keywords: [], extraChecks: [provider(check, true)] });
    expect((await pipe.filterText('hunter2', { localOnly: true })).safe).toBe(true);
    expect(check).not.toHaveBeenCalled();
  });
});

describe('HttpModerationProvider', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ask = async (res: Response | Error) => {
    vi.stubGlobal('fetch', async () => {
      if (res instanceof Error) throw res;
      return res;
    });
    return new HttpModerationProvider({ endpoint: 'https://m.example/v1', apiKey: 'k' }).check('x');
  };

  it('accepts only a well-formed "not flagged" answer', async () => {
    expect((await ask(Response.json({ results: [{ flagged: false }] }))).safe).toBe(true);
    expect((await ask(Response.json({ results: [{ flagged: true }] }))).safe).toBe(false);
  });

  it.each([
    ['no results', Response.json({})],
    ['empty results', Response.json({ results: [] })],
    ['missing flag', Response.json({ results: [{}] })],
    ['not JSON', new Response('<html>')],
    ['server error', new Response('', { status: 500 })],
    ['network error', new Error('down')],
  ])('fails closed on %s', async (_name, res) => {
    expect(await ask(res)).toMatchObject({ safe: false, error: true });
  });

  it('refuses plain http and half-finished configuration', () => {
    expect(() => moderationFromEnv({ KOSHER_MODERATION_URL: 'http://m.example' })).toThrow();
    expect(() => moderationFromEnv({ KOSHER_MODERATION_API_KEY: 'k' })).toThrow();
    expect(moderationFromEnv({})).toBeNull();
  });

  it('blocks everything when the key is missing', async () => {
    const m = moderationFromEnv({ KOSHER_MODERATION_URL: 'https://m.example' })!;
    expect((await m.check('hello')).safe).toBe(false);
  });
});
