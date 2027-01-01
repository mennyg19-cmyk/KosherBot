import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

const DeviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** SHA-256 of the token; the token itself is never stored. */
  tokenHash: z.string(),
  /** The token before rotation, honoured until the phone proves it received the new one. */
  previousTokenHash: z.string().nullable(),
  createdAt: z.number(),
  rotatedAt: z.number(),
  lastSeenAt: z.number(),
});
export type DeviceRecord = z.infer<typeof DeviceSchema>;

const StateSchema = z.object({
  version: z.literal(1),
  pin: z.object({ salt: z.string(), hash: z.string() }).nullable(),
  pinFailures: z.object({ count: z.number(), lockedUntil: z.number() }),
  devices: z.array(DeviceSchema),
  publicOrigin: z.string().nullable(),
  blocklist: z.array(z.string()),
  activeProfileId: z.string(),
});
export type HostState = z.infer<typeof StateSchema>;

const EMPTY: HostState = {
  version: 1,
  pin: null,
  pinFailures: { count: 0, lockedUntil: 0 },
  devices: [],
  publicOrigin: null,
  blocklist: [],
  activeProfileId: 'grok-bot',
};

/** Everything the host remembers, in one file only its own user can read. */
export class StateStore {
  private constructor(
    private path: string | null,
    readonly data: HostState,
  ) {}

  /** Throws on a damaged file: starting without the saved PIN or word list would be less safe. */
  static open(dir: string): StateStore {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const path = join(dir, 'state.json');
    let raw: string;
    try {
      raw = readFileSync(path, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      return new StateStore(path, structuredClone(EMPTY));
    }
    chmodSync(path, 0o600);
    try {
      return new StateStore(path, StateSchema.parse(JSON.parse(raw)));
    } catch {
      throw new Error(`${path} is damaged. Restore it or delete it to start over.`);
    }
  }

  static inMemory(initial: Partial<HostState> = {}): StateStore {
    return new StateStore(null, { ...structuredClone(EMPTY), ...initial });
  }

  save(): void {
    if (!this.path) return;
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
