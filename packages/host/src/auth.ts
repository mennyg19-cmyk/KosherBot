import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import type { DeviceRecord, StateStore } from './state.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function hashPin(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, Buffer.from(salt, 'hex'), 32, SCRYPT, (e, key) => (e ? reject(e) : resolve(key)));
  });
}

/** Returns what is wrong with a proposed PIN, or null when it is acceptable. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{6,12}$/.test(pin)) return 'The PIN must be 6 to 12 digits.';
  const digits = [...pin].map(Number);
  const steps = new Set(digits.slice(1).map((d, i) => (d - digits[i]! + 10) % 10));
  if (steps.size === 1) return 'That PIN is a simple pattern. Choose another.';
  if (new Set(digits).size < 3) return 'Use at least three different digits.';
  if (/^(\d{2,4})\1+$/.test(pin)) return 'That PIN repeats itself. Choose another.';
  return null;
}

/** Wait after the 5th, 6th, 7th… wrong PIN in a row. The last one repeats. */
const LOCKOUTS = [MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE, 6 * 60 * MINUTE];
const FREE_ATTEMPTS = 4;

export type PinResult = { ok: true } | { ok: false; retryAfterMs: number };

/** Parent PIN. Failures are counted across all phones and survive a restart. */
export class PinManager {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private store: StateStore,
    private now: () => number = Date.now,
  ) {}

  get isSet(): boolean {
    return this.store.data.pin !== null;
  }

  async set(pin: string): Promise<void> {
    const problem = pinProblem(pin);
    if (problem) throw new Error(problem);
    const salt = randomBytes(16).toString('hex');
    this.store.data.pin = { salt, hash: (await hashPin(pin, salt)).toString('hex') };
    this.resetLockout();
  }

  resetLockout(): void {
    this.store.data.pinFailures = { count: 0, lockedUntil: 0 };
    this.store.save();
  }

  /** One at a time, so that a burst of parallel guesses cannot slip in before the lockout. */
  verify(pin: string): Promise<PinResult> {
    const result = this.queue.then(() => this.verifyNext(pin));
    this.queue = result.catch(() => {});
    return result;
  }

  private async verifyNext(pin: string): Promise<PinResult> {
    const { pin: stored, pinFailures: failures } = this.store.data;
    const wait = failures.lockedUntil - this.now();
    if (!stored || wait > 0) return { ok: false, retryAfterMs: Math.max(wait, 0) };

    // Counted before checking, so a crash or kill midway still costs the attempt.
    failures.count++;
    const over = failures.count - FREE_ATTEMPTS;
    const lockout = over > 0 ? LOCKOUTS[Math.min(over, LOCKOUTS.length) - 1]! : 0;
    failures.lockedUntil = lockout ? this.now() + lockout : 0;
    this.store.save();

    const hash = await hashPin(pin, stored.salt);
    if (!timingSafeEqual(hash, Buffer.from(stored.hash, 'hex'))) {
      return { ok: false, retryAfterMs: lockout };
    }
    this.resetLockout();
    return { ok: true };
  }
}

const CODE_TTL = 5 * MINUTE;
const CODE_ATTEMPTS = 5;

/**
 * Pairing codes. None exists until someone at the PC asks for one; it then works once, for five
 * minutes, and is thrown away after five wrong guesses (a 1 in 200,000 chance of a lucky hit).
 */
export class PairingManager {
  private current: { code: string; expiresAt: number; attemptsLeft: number } | null = null;

  constructor(private now: () => number = Date.now) {}

  create(): { code: string; expiresAt: number } {
    const code = randomInt(1_000_000).toString().padStart(6, '0');
    const expiresAt = this.now() + CODE_TTL;
    this.current = { code, expiresAt, attemptsLeft: CODE_ATTEMPTS };
    return { code, expiresAt };
  }

  consume(code: string): boolean {
    const c = this.current;
    if (!c) return false;
    if (this.now() >= c.expiresAt) {
      this.current = null;
      return false;
    }
    const given = Buffer.from(code);
    const wanted = Buffer.from(c.code);
    if (given.length === wanted.length && timingSafeEqual(given, wanted)) {
      this.current = null;
      return true;
    }
    if (--c.attemptsLeft <= 0) this.current = null;
    return false;
  }
}

const MAX_AGE = 90 * DAY;
const MAX_IDLE = 14 * DAY;
const ROTATE_AFTER = DAY;
const MAX_DEVICES = 10;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export interface AuthenticatedDevice {
  device: DeviceRecord;
  /** Set when the phone must switch to a new token. */
  rotatedToken?: string;
}

/** Paired phones and their session tokens. */
export class DeviceManager {
  constructor(
    private store: StateStore,
    private now: () => number = Date.now,
  ) {}

  register(name: string): { device: DeviceRecord; token: string } {
    this.prune();
    if (this.store.data.devices.length >= MAX_DEVICES) {
      throw new Error('too_many_devices');
    }
    const token = newToken();
    const at = this.now();
    const device: DeviceRecord = {
      id: randomBytes(8).toString('hex'),
      name,
      tokenHash: hashToken(token),
      previousTokenHash: null,
      createdAt: at,
      rotatedAt: at,
      lastSeenAt: at,
    };
    this.store.data.devices.push(device);
    this.store.save();
    return { device, token };
  }

  authenticate(token: string): AuthenticatedDevice | null {
    this.prune();
    // Lookup is by hash, so response timing says nothing useful about a stored token.
    const hash = hashToken(token);
    const device = this.store.data.devices.find(
      (d) => d.tokenHash === hash || d.previousTokenHash === hash,
    );
    if (!device) return null;
    const at = this.now();
    device.lastSeenAt = at;
    let rotatedToken: string | undefined;
    const usedCurrent = device.tokenHash === hash;
    if (usedCurrent) device.previousTokenHash = null;
    if (!usedCurrent || at - device.rotatedAt >= ROTATE_AFTER) {
      rotatedToken = newToken();
      device.previousTokenHash = hash;
      device.tokenHash = hashToken(rotatedToken);
      device.rotatedAt = at;
    }
    this.store.save();
    return { device, rotatedToken };
  }

  isActive(id: string): boolean {
    this.prune();
    return this.store.data.devices.some((d) => d.id === id);
  }

  expiresAt(device: DeviceRecord): number {
    return Math.min(device.createdAt + MAX_AGE, device.lastSeenAt + MAX_IDLE);
  }

  touch(id: string): void {
    const device = this.store.data.devices.find((d) => d.id === id);
    if (device) device.lastSeenAt = this.now();
  }

  list(): DeviceRecord[] {
    this.prune();
    return this.store.data.devices;
  }

  revoke(id: string): boolean {
    const before = this.store.data.devices.length;
    this.store.data.devices = this.store.data.devices.filter((d) => d.id !== id);
    this.store.save();
    return this.store.data.devices.length < before;
  }

  private prune(): void {
    const live = this.store.data.devices.filter((d) => this.now() < this.expiresAt(d));
    if (live.length !== this.store.data.devices.length) {
      this.store.data.devices = live;
      this.store.save();
    }
  }
}
