#!/usr/bin/env node
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { createHost, defaultAdminPinSetup } from './server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '../../..');

async function main() {
  const mode = process.env.KOSHER_MODE === 'demo' ? 'demo' : 'live';
  const port = Number(process.env.KOSHER_PORT ?? 8787);
  const hostName = process.env.KOSHER_HOST_NAME ?? 'kosher-home';
  const pin = process.env.KOSHER_ADMIN_PIN ?? '0000';
  const preset = defaultAdminPinSetup(pin);
  const adminPinSalt = process.env.KOSHER_ADMIN_PIN_SALT ?? preset.salt;
  const adminPinHash = process.env.KOSHER_ADMIN_PIN_HASH ?? preset.hash;

  await mkdir(join(repoRoot, 'config'), { recursive: true });

  const pwaDist = join(repoRoot, 'apps/pwa/dist');
  const profilesDir = join(repoRoot, 'profiles');

  const app = await createHost({
    hostName,
    port,
    repoRoot,
    pwaDist,
    profilesDir,
    mode,
    adminPinSalt,
    adminPinHash,
    sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
  });

  await app.listen({ port, host: '0.0.0.0' });
  console.log(`Kosher Bot host listening on :${port} (${mode})`);
  const pairingRes = await fetch(`http://127.0.0.1:${port}/api/pairing`);
  const pairing = (await pairingRes.json()) as { code: string };
  console.log(`Pairing code (10 min): ${pairing.code}`);
  if (mode === 'demo') {
    console.log('Open http://127.0.0.1:' + port + ' — pair with the code above');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});