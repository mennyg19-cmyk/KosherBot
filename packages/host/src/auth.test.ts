import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DeviceManager, PairingManager, pinProblem, PinManager } from './auth.js';
import { StateStore } from './state.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const clock = () => {
  const c = { at: 1_000_000, now: () => c.at };
  return c;
};

describe('PIN rules', () => {
  it.each(['0000', '12345', '000000', '123456', '987654', '121212', '112211', 'abcdef', ''])(
    'rejects %j',
    (pin) => expect(pinProblem(pin)).not.toBeNull(),
  );
  it('accepts an ordinary PIN', () => expect(pinProblem('493027')).toBeNull());
});

describe('PinManager', () => {
  const setup = async () => {
    const c = clock();
    const store = StateStore.inMemory();
    const pins = new PinManager(store, c.now);
    await pins.set('493027');
    return { c, store, pins };
  };

  it('has no default PIN', async () => {
    const pins = new PinManager(StateStore.inMemory());
    expect(pins.isSet).toBe(false);
    expect((await pins.verify('0000')).ok).toBe(false);
  });

  it('stores a salted slow hash, not the PIN', async () => {
    const { store } = await setup();
    expect(JSON.stringify(store.data)).not.toContain('493027');
    expect(store.data.pin!.salt).toHaveLength(32);
  });

  it('locks after five wrong tries and refuses even the right PIN until it ends', async () => {
    const { c, pins } = await setup();
    for (let i = 0; i < 4; i++) {
      expect(await pins.verify('111222')).toEqual({ ok: false, retryAfterMs: 0 });
    }
    expect(await pins.verify('111222')).toEqual({ ok: false, retryAfterMs: MINUTE });
    expect((await pins.verify('493027')).ok).toBe(false);
    c.at += MINUTE;
    expect((await pins.verify('493027')).ok).toBe(true);
  });

  it('waits longer after each further miss', async () => {
    const { c, pins } = await setup();
    const waits: number[] = [];
    for (let i = 0; i < 11; i++) {
      const r = await pins.verify('111222');
      const wait = r.ok ? 0 : r.retryAfterMs;
      waits.push(wait / MINUTE);
      c.at += wait;
    }
    expect(waits).toEqual([0, 0, 0, 0, 1, 5, 15, 60, 360, 360, 360]);
  });

  it('does not let a burst of parallel guesses past the limit', async () => {
    const { store, pins } = await setup();
    await Promise.all(Array.from({ length: 30 }, () => pins.verify('111222')));
    expect(store.data.pinFailures.count).toBe(5);
  });

  it('keeps the lockout across a restart', async () => {
    const { c, store, pins } = await setup();
    for (let i = 0; i < 5; i++) await pins.verify('111222');
    expect((await new PinManager(store, c.now).verify('493027')).ok).toBe(false);
  });
});

describe('PairingManager', () => {
  it('has no code until one is asked for', () => {
    const p = new PairingManager();
    expect(p.consume('000000')).toBe(false);
  });

  it('works once', () => {
    const p = new PairingManager();
    const { code } = p.create();
    expect(p.consume(code)).toBe(true);
    expect(p.consume(code)).toBe(false);
  });

  it('expires after five minutes', () => {
    const c = clock();
    const p = new PairingManager(c.now);
    const { code } = p.create();
    c.at += 5 * MINUTE;
    expect(p.consume(code)).toBe(false);
  });

  it('is thrown away after five wrong guesses', () => {
    const p = new PairingManager();
    const { code } = p.create();
    const wrong = code === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) expect(p.consume(wrong)).toBe(false);
    expect(p.consume(code)).toBe(false);
  });
});

describe('DeviceManager', () => {
  it('stores only a hash of the token', () => {
    const store = StateStore.inMemory();
    const { token } = new DeviceManager(store).register('phone');
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(JSON.stringify(store.data)).not.toContain(token);
  });

  it('rotates daily and retires the old token once the new one is used', () => {
    const c = clock();
    const d = new DeviceManager(StateStore.inMemory(), c.now);
    const { token } = d.register('phone');
    expect(d.authenticate(token)!.rotatedToken).toBeUndefined();
    c.at += DAY;
    const lost = d.authenticate(token)!.rotatedToken!;
    expect(lost).toBeTruthy();
    // The reply was lost, so the phone comes back with the old token and gets another.
    const next = d.authenticate(token)!.rotatedToken!;
    expect(d.authenticate(next)).not.toBeNull();
    expect(d.authenticate(token)).toBeNull();
    expect(d.authenticate(lost)).toBeNull();
  });

  it('expires idle phones after 14 days and all phones after 90', () => {
    const c = clock();
    const d = new DeviceManager(StateStore.inMemory(), c.now);
    let { token } = d.register('phone');
    for (let day = 0; day < 89; day += 10) {
      token = d.authenticate(token)?.rotatedToken ?? token;
      c.at += 10 * DAY;
    }
    expect(d.authenticate(token)).toBeNull();
    const idle = d.register('tablet').token;
    c.at += 14 * DAY;
    expect(d.authenticate(idle)).toBeNull();
  });

  it('revokes', () => {
    const d = new DeviceManager(StateStore.inMemory());
    const { device, token } = d.register('phone');
    expect(d.revoke(device.id)).toBe(true);
    expect(d.authenticate(token)).toBeNull();
  });
});

describe('StateStore', () => {
  it('keeps its file private and survives a restart', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'kosher-')), 'data');
    const store = StateStore.open(dir);
    store.data.blocklist = ['casino'];
    store.save();
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, 'state.json')).mode & 0o777).toBe(0o600);
    expect(StateStore.open(dir).data.blocklist).toEqual(['casino']);
    expect(readFileSync(join(dir, 'state.json'), 'utf8')).toContain('casino');
  });

  it('refuses to start from a damaged file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kosher-'));
    writeFileSync(join(dir, 'state.json'), '{"version":1}');
    expect(() => StateStore.open(dir)).toThrow(/damaged/);
  });
});
