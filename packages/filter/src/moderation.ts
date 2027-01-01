import type { FilterLayerResult } from '@kosher-bot/shared';

export interface ModerationProvider {
  name: string;
  /** True when text leaves this machine, so it must not be given passwords and the like. */
  remote?: boolean;
  check(text: string, signal?: AbortSignal): Promise<ModerationOutcome>;
}

export interface ModerationOutcome {
  safe: boolean;
  labels: string[];
  error?: boolean;
}

/** Phrases that are only a problem as a whole, which single keywords miss. */
const LOCAL_PATTERNS: [label: string, pattern: RegExp][] = [
  ['threat', /\b(?:hurt|shoot|hang|poison|drown) (?:you|him|her|them|myself|yourself)\b/],
  ['self_harm', /\b(?:end my life|want to die|cut(?:ting)? myself|harm(?:ing)? myself)\b/],
  ['sexual', /\b(?:take off (?:your|her|his) clothes|sleep with (?:me|him|her)|turns? me on)\b/],
  ['sexual', /\b(?:undress(?:ed|ing)?|seduc(?:e|ed|ing|tive)|aroused)\b/],
];

export class LocalHeuristicModeration implements ModerationProvider {
  name = 'local_heuristic';

  async check(text: string): Promise<ModerationOutcome> {
    const t = text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
    const labels = LOCAL_PATTERNS.filter(([, p]) => p.test(t)).map(([label]) => label);
    return { safe: labels.length === 0, labels };
  }
}

export interface HttpModerationOptions {
  endpoint: string;
  apiKey: string | undefined;
}

/** Optional HTTP moderation. Anything but a well-formed "not flagged" answer counts as unsafe. */
export class HttpModerationProvider implements ModerationProvider {
  name = 'http_moderation';
  remote = true;

  constructor(private opts: HttpModerationOptions) {
    const url = new URL(opts.endpoint);
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !loopback) {
      throw new Error('KOSHER_MODERATION_URL must use https');
    }
  }

  async check(text: string, signal?: AbortSignal): Promise<ModerationOutcome> {
    const failed = (label: string): ModerationOutcome => ({
      safe: false,
      labels: [label],
      error: true,
    });
    if (!this.opts.apiKey) return failed('moderation_not_configured');
    try {
      const res = await fetch(this.opts.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.opts.apiKey}`,
        },
        body: JSON.stringify({ input: text }),
        redirect: 'error',
        signal,
      });
      if (!res.ok) return failed('moderation_http_error');
      const data = (await res.json()) as { results?: unknown };
      if (!Array.isArray(data?.results) || data.results.length === 0) {
        return failed('moderation_bad_response');
      }
      const results = data.results as { flagged?: unknown }[];
      if (results.some((r) => typeof r?.flagged !== 'boolean')) {
        return failed('moderation_bad_response');
      }
      const flagged = results.some((r) => r.flagged);
      return { safe: !flagged, labels: flagged ? ['flagged'] : [] };
    } catch {
      return failed('moderation_unreachable');
    }
  }
}

/** Setting only one of the two variables is a mistake, and mistakes must block, not disable. */
export function moderationFromEnv(env: NodeJS.ProcessEnv): ModerationProvider | null {
  const endpoint = env.KOSHER_MODERATION_URL;
  const apiKey = env.KOSHER_MODERATION_API_KEY;
  if (!endpoint && !apiKey) return null;
  if (!endpoint) throw new Error('KOSHER_MODERATION_API_KEY is set without KOSHER_MODERATION_URL');
  return new HttpModerationProvider({ endpoint, apiKey });
}

export function moderationToLayer(outcome: ModerationOutcome, name: string): FilterLayerResult {
  return {
    layer: name,
    verdict: outcome.safe === true && !outcome.error ? 'allow' : 'block',
    // `error` tells callers the answer was about the check, not the text, so they may retry.
    detail: outcome.error ? 'error' : outcome.labels?.join(','),
  };
}
