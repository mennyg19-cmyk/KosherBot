import { createHash } from 'node:crypto';
import type { FilterLogEntry, FilterVerdict } from '@kosher-bot/shared';
import type { FilterLayerResult } from '@kosher-bot/shared';

const MAX = 500;

export class FilterLog {
  private entries: FilterLogEntry[] = [];

  append(
    direction: 'inbound' | 'outbound',
    verdict: FilterVerdict,
    layers: FilterLayerResult[],
    rawSnippet?: string,
  ): void {
    const snippet = redactSnippet(rawSnippet);
    this.entries.unshift({
      id: createHash('sha256').update(`${Date.now()}-${this.entries.length}`).digest('hex').slice(0, 12),
      at: new Date().toISOString(),
      direction,
      verdict,
      layers: layers.map((l) => l.layer),
      snippet,
    });
    if (this.entries.length > MAX) this.entries.length = MAX;
  }

  list(limit = 50): FilterLogEntry[] {
    return this.entries.slice(0, limit);
  }
}

function redactSnippet(text?: string): string | undefined {
  if (!text) return undefined;
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= 40) return t;
  return `${t.slice(0, 20)}…${t.slice(-10)}`;
}