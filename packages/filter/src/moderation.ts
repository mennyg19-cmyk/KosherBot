import type { FilterLayerResult } from '@kosher-bot/shared';

export interface ModerationProvider {
  name: string;
  check(text: string, signal?: AbortSignal): Promise<ModerationOutcome>;
}

export interface ModerationOutcome {
  safe: boolean;
  labels: string[];
  error?: boolean;
}

/** Deterministic local heuristic when no API key is configured (demo / offline). */
export class LocalHeuristicModeration implements ModerationProvider {
  name = 'local_heuristic';

  async check(text: string): Promise<ModerationOutcome> {
    const t = text.toLowerCase();
    const severe = [
      /\b(child\s*porn|csam)\b/,
      /\b(rape|molest)\b/,
      /\b(kill\s+you|murder\s+you)\b/,
    ];
    if (severe.some((r) => r.test(t))) {
      return { safe: false, labels: ['severe_local'] };
    }
    return { safe: true, labels: [] };
  }
}

export interface HttpModerationOptions {
  endpoint: string;
  apiKeyEnv: string;
  timeoutMs: number;
}

/**
 * Optional HTTP moderation (e.g. user-supplied free tier). Fail closed on errors.
 * Never embed API keys in the repo — read from environment at runtime on the host.
 */
export class HttpModerationProvider implements ModerationProvider {
  name = 'http_moderation';
  constructor(private opts: HttpModerationOptions) {}

  async check(text: string, signal?: AbortSignal): Promise<ModerationOutcome> {
    const key = process.env[this.opts.apiKeyEnv];
    if (!key) {
      return { safe: false, labels: ['moderation_not_configured'], error: true };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);
    try {
      const res = await fetch(this.opts.endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({ input: text }),
        signal: signal ?? controller.signal,
      });
      if (!res.ok) {
        return { safe: false, labels: ['moderation_http_error'], error: true };
      }
      const data = (await res.json()) as {
        results?: { flagged?: boolean; categories?: Record<string, boolean> }[];
      };
      const flagged = data.results?.some((r) => r.flagged);
      const labels = Object.entries(data.results?.[0]?.categories ?? {})
        .filter(([, v]) => v)
        .map(([k]) => k);
      return { safe: !flagged, labels };
    } catch {
      return { safe: false, labels: ['moderation_timeout'], error: true };
    } finally {
      clearTimeout(timer);
    }
  }
}

export function moderationToLayer(
  outcome: ModerationOutcome,
  providerName: string,
): FilterLayerResult {
  if (outcome.error) {
    return { layer: providerName, verdict: 'block', detail: outcome.labels.join(',') };
  }
  return {
    layer: providerName,
    verdict: outcome.safe ? 'allow' : 'block',
    detail: outcome.labels.join(','),
  };
}