import type { FilterLayerResult, FilterVerdict } from '@kosher-bot/shared';
import { KeywordEngine, type KeywordRule } from './keyword-engine.js';
import {
  LocalHeuristicModeration,
  HttpModerationProvider,
  moderationToLayer,
  type ModerationProvider,
} from './moderation.js';

export interface FilterPipelineOptions {
  keywords: KeywordRule[];
  moderation?: ModerationProvider;
  extraAiCheck?: ModerationProvider | null;
  keywordTimeoutMs?: number;
  moderationTimeoutMs?: number;
  failClosed?: boolean;
}

export interface TextFilterResult {
  text: string;
  safe: boolean;
  verdict: FilterVerdict;
  layers: FilterLayerResult[];
}

export class FilterPipeline {
  private engine = new KeywordEngine();
  private moderation: ModerationProvider;
  private extra: ModerationProvider | null;
  private failClosed: boolean;
  private modTimeout: number;

  constructor(opts: FilterPipelineOptions) {
    this.engine.load(opts.keywords);
    this.moderation =
      opts.moderation ??
      (process.env.KOSHER_MODERATION_URL && process.env.KOSHER_MODERATION_API_KEY
        ? new HttpModerationProvider({
            endpoint: process.env.KOSHER_MODERATION_URL,
            apiKeyEnv: 'KOSHER_MODERATION_API_KEY',
            timeoutMs: opts.moderationTimeoutMs ?? 4000,
          })
        : new LocalHeuristicModeration());
    this.extra = opts.extraAiCheck ?? null;
    this.failClosed = opts.failClosed !== false;
    this.modTimeout = opts.moderationTimeoutMs ?? 4000;
  }

  updateKeywords(rules: KeywordRule[]): void {
    this.engine.load(rules);
  }

  async filterText(text: string): Promise<TextFilterResult> {
    const layers: FilterLayerResult[] = [];

    const kwBlocked = this.engine.hasBlockingMatch(text);
    layers.push({
      layer: 'keywords',
      verdict: kwBlocked ? 'block' : 'allow',
    });

    let working = kwBlocked ? this.engine.redact(text) : text;

    const modOutcome = await this.moderation.check(working, AbortSignal.timeout(this.modTimeout));
    layers.push(moderationToLayer(modOutcome, this.moderation.name));

    if (this.extra) {
      const extraOutcome = await this.extra.check(working, AbortSignal.timeout(this.modTimeout));
      layers.push(moderationToLayer(extraOutcome, this.extra.name));
    }

    const blocked = layers.some(
      (l) => l.verdict === 'block' || (this.failClosed && l.verdict === 'blur'),
    );
    const redacted = layers.some((l) => l.verdict === 'redact');

    if (blocked) {
      return {
        text: '[Content hidden by Kosher Bot safety filter]',
        safe: false,
        verdict: 'block',
        layers,
      };
    }

    if (redacted || kwBlocked) {
      return { text: working, safe: true, verdict: 'redact', layers };
    }

    if (!modOutcome.safe && modOutcome.error && this.failClosed) {
      return {
        text: '[Content hidden — safety check unavailable]',
        safe: false,
        verdict: 'block',
        layers,
      };
    }

    if (!modOutcome.safe) {
      return {
        text: '[Content hidden by Kosher Bot safety filter]',
        safe: false,
        verdict: 'block',
        layers,
      };
    }

    return { text: working, safe: true, verdict: 'allow', layers };
  }
}