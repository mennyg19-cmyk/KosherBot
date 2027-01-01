import { randomBytes } from 'node:crypto';
import type { FilterLayerResult, FilterLogEntry } from '@kosher-bot/shared';

const MAX = 200;

/** Records that something was blocked and by which layer. Never what it said. */
export class FilterLog {
  private entries: FilterLogEntry[] = [];

  blocked(direction: 'inbound' | 'outbound', layers: FilterLayerResult[]): void {
    const objecting = layers.filter((l) => l.verdict !== 'allow');
    this.entries.unshift({
      id: randomBytes(6).toString('hex'),
      at: new Date().toISOString(),
      direction,
      verdict: objecting[0]?.verdict ?? 'block',
      layers: objecting.map((l) => l.layer),
    });
    this.entries.length = Math.min(this.entries.length, MAX);
  }

  list(limit = 50): FilterLogEntry[] {
    return this.entries.slice(0, limit);
  }
}
