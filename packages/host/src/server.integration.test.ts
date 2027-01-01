import { describe, it, expect, afterAll } from 'vitest';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createHost, defaultAdminPinSetup } from './server.js';

describe('host HTTP', () => {
  const repoRoot = join(import.meta.dirname, '../../..');
  const pin = defaultAdminPinSetup('1234');

  const appPromise = (async () => {
    await mkdir(join(repoRoot, 'config'), { recursive: true });
    return createHost({
      hostName: 'test',
      port: 0,
      repoRoot,
      pwaDist: join(repoRoot, 'apps/pwa/dist'),
      profilesDir: join(repoRoot, 'profiles'),
      mode: 'demo',
      adminPinSalt: pin.salt,
      adminPinHash: pin.hash,
      sessionTtlMs: 60_000,
    });
  })();

  afterAll(async () => {
    const app = await appPromise;
    await app.close();
  });

  it('pairs with valid code', async () => {
    const app = await appPromise;
    const pairing = await app.inject({ method: 'GET', url: '/api/pairing' });
    const { code } = pairing.json() as { code: string };
    const res = await app.inject({
      method: 'POST',
      url: '/api/pair',
      payload: { code, deviceName: 'test-phone' },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { sessionToken: string }).sessionToken.length).toBeGreaterThan(10);
  });

  it('rejects wrong code', async () => {
    const app = await appPromise;
    const res = await app.inject({
      method: 'POST',
      url: '/api/pair',
      payload: { code: '000000', deviceName: 'x' },
    });
    expect(res.statusCode).toBe(401);
  });
});