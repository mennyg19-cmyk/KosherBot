import type { FilterLayerResult } from '@kosher-bot/shared';
import { KeywordEngine, type KeywordRule } from './keyword-engine.js';
import {
  LocalHeuristicModeration,
  moderationToLayer,
  type ModerationProvider,
} from './moderation.js';
import { withTimeout } from './timeout.js';

export const HIDDEN_TEXT = 'Hidden by Kosher Bot';

export interface FilterPipelineOptions {
  keywords: KeywordRule[];
  /** Checks that run after the built-in ones, such as an HTTP moderation service. */
  extraChecks?: ModerationProvider[];
  timeoutMs?: number;
}

export interface TextFilterResult {
  /** The original text when safe, otherwise a fixed placeholder. Never partly redacted text. */
  text: string;
  safe: boolean;
  layers: FilterLayerResult[];
}

export class FilterPipeline {
  private engine = new KeywordEngine();
  private checks: ModerationProvider[];
  private timeoutMs: number;

  constructor(opts: FilterPipelineOptions) {
    this.engine.load(opts.keywords);
    this.checks = [new LocalHeuristicModeration(), ...(opts.extraChecks ?? [])];
    this.timeoutMs = opts.timeoutMs ?? 4000;
  }

  updateKeywords(rules: KeywordRule[]): void {
    this.engine.load(rules);
  }

  /**
   * Never rejects: an error or timeout in any layer is a block.
   * Pass `localOnly` for text that may be a password, so that it stays on this machine.
   */
  async filterText(text: string, opts: { localOnly?: boolean } = {}): Promise<TextFilterResult> {
    const layers: FilterLayerResult[] = [];
    try {
      layers.push({
        layer: 'keywords',
        verdict: this.engine.hasBlockingMatch(text) ? 'block' : 'allow',
      });
      for (const check of this.checks) {
        if (layers.some((l) => l.verdict !== 'allow')) break;
        if (opts.localOnly && check.remote) continue;
        layers.push(await this.runCheck(check, text));
      }
    } catch {
      layers.push({ layer: 'pipeline', verdict: 'block', detail: 'error' });
    }
    const safe = layers.every((l) => l.verdict === 'allow');
    return { text: safe ? text : HIDDEN_TEXT, safe, layers };
  }

  private async runCheck(check: ModerationProvider, text: string): Promise<FilterLayerResult> {
    try {
      const outcome = await withTimeout(this.timeoutMs, (signal) => check.check(text, signal));
      return moderationToLayer(outcome, check.name);
    } catch {
      return { layer: check.name, verdict: 'block', detail: 'error' };
    }
  }
}
