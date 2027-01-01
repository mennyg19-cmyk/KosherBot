#!/usr/bin/env node
import { randomInt } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  FrameFilter,
  loadClassifiers,
  moderationFromEnv,
  REQUIRED_CLASSIFIERS,
  TesseractOcr,
  type FilterPipeline,
} from '@kosher-bot/filter';
import { AdbBridge, adbRunner } from './adb-bridge.js';
import { DeviceManager, PairingManager, pinProblem, PinManager } from './auth.js';
import { runCommand, sendCommand, serveControl, type ControlCommand } from './control.js';
import { DemoBridge } from './demo-bridge.js';
import { loadProfiles } from './profile.js';
import { createHost } from './server.js';
import { StateStore } from './state.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const dataDir = process.env.KOSHER_DATA_DIR ?? join(homedir(), '.local/share/kosher-bot');
/** Tells systemd not to restart: nothing will improve until a person acts. */
const EXIT_NEEDS_SETUP = 78;

const USAGE = `Usage: kosher-host <command>

  start           run the host (default)
  set-pin         choose the parent PIN
  set-url URL     the https address phones use to reach this PC
  pair            show a one-time pairing code
  devices         list paired phones
  revoke ID       remove a phone
  reset-lockout   allow PIN entry again after too many wrong tries`;

class SetupNeeded extends Error {}

function numberFromEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new SetupNeeded(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return n;
}

async function buildFrameFilter(): Promise<(filter: FilterPipeline) => FrameFilter> {
  const attempt = async <T>(what: string, load: () => Promise<T>): Promise<T | null> => {
    try {
      return await load();
    } catch (e) {
      console.error(`WARNING: ${what} unavailable: ${(e as Error).message}`);
      return null;
    }
  };
  const ocr = await attempt('OCR', () =>
    TesseractOcr.create('tesseract', process.env.KOSHER_OCR_LANGUAGES || 'eng'),
  );
  const classifiers = await attempt('Image models', () =>
    loadClassifiers(process.env.KOSHER_MODELS_DIR ?? join(repoRoot, 'models')),
  );
  if (!ocr || !classifiers) {
    console.error(
      'WARNING: live screen pictures stay hidden until this is fixed.\n' +
        '         Install tesseract-ocr and run: npm run fetch-models',
    );
  }
  return (filter) =>
    new FrameFilter({
      ocr,
      classifiers: classifiers ?? [],
      requiredClassifiers: REQUIRED_CLASSIFIERS,
      // Screens can hold passwords and codes, so their text is never sent to a remote service.
      checkText: (text) => filter.filterText(text, { localOnly: true }),
    });
}

async function start(): Promise<void> {
  const demo = process.env.KOSHER_MODE === 'demo';
  const port = numberFromEnv('KOSHER_PORT', 8787, 1, 65535);
  const idleSeconds = numberFromEnv('KOSHER_STREAM_IDLE_SECONDS', 90, 15, 600);
  const store = demo ? StateStore.inMemory() : StateStore.open(dataDir);
  if (process.env.KOSHER_ADMIN_PIN || process.env.KOSHER_ADMIN_PIN_HASH) {
    throw new SetupNeeded('KOSHER_ADMIN_PIN is no longer used. Remove it and run: kosher-host set-pin');
  }
  if (!demo && !store.data.pin) {
    throw new SetupNeeded('No parent PIN is set. Run: kosher-host set-pin');
  }

  const profiles = await loadProfiles(join(repoRoot, 'profiles'));
  const moderation = demo ? null : moderationFromEnv(process.env);
  const host = await createHost({
    hostName: process.env.KOSHER_HOST_NAME ?? 'kosher-home',
    mode: demo ? 'demo' : 'live',
    pwaDist: join(repoRoot, 'apps/pwa/dist'),
    store,
    profiles,
    bridge: demo
      ? await DemoBridge.load(join(repoRoot, 'fixtures/demo'), profiles.get('grok-bot')!)
      : new AdbBridge(
          adbRunner(process.env.KOSHER_ADB_PATH ?? 'adb'),
          process.env.KOSHER_ADB_SERIAL ?? 'emulator-5554',
        ),
    frameFilter: await buildFrameFilter(),
    extraTextChecks: moderation ? [moderation] : [],
    streamIdleMs: idleSeconds * 1000,
    pollMs: demo ? 400 : 1000,
    logger: !demo,
  });

  const control = demo
    ? null
    : await serveControl(dataDir, (input) => runCommand(host, store, input));
  const stop = () => {
    control?.close();
    void host.app.close().then(() => process.exit(0));
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  // Loopback only. Phones arrive through the tunnel, which runs on this machine.
  await host.app.listen({ port, host: '127.0.0.1' });
  console.log(`Kosher Bot is running at http://127.0.0.1:${port}${demo ? ' (demo)' : ''}`);
  if (demo) {
    let pin: string;
    do pin = randomInt(1_000_000).toString().padStart(6, '0');
    while (pinProblem(pin));
    await host.pins.set(pin);
    console.log(`Pairing code: ${host.pairing.create().code}   Parent PIN: ${pin}`);
  } else {
    console.log('To add a phone, run: kosher-host pair');
  }
}

/** Reads a line without echoing it. The PIN is never taken from the command line or environment. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    const internals = rl as unknown as { _writeToOutput(text: string): void };
    const write = internals._writeToOutput.bind(rl);
    internals._writeToOutput = (text) => {
      if (!muted) write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
    muted = true;
  });
}

async function choosePin(): Promise<string> {
  if (!process.stdin.isTTY) throw new SetupNeeded('Run set-pin in a terminal.');
  for (;;) {
    const pin = await askHidden('New parent PIN (6 to 12 digits): ');
    const problem = pinProblem(pin);
    if (problem) {
      console.log(problem);
      continue;
    }
    if ((await askHidden('Type it again: ')) === pin) return pin;
    console.log('Those did not match.');
  }
}

async function command(c: ControlCommand): Promise<void> {
  let reply = await sendCommand(dataDir, c);
  if (!reply) {
    if (c.command === 'pair') throw new SetupNeeded('The host is not running, so it cannot pair.');
    const store = StateStore.open(dataDir);
    const offline = {
      pins: new PinManager(store),
      pairing: new PairingManager(),
      devices: new DeviceManager(store),
    };
    reply = await runCommand(offline, store, c);
  }
  if (!reply.ok) throw new SetupNeeded(reply.error);
  reply.lines.forEach((l) => console.log(l));
}

async function main(): Promise<void> {
  const [name = 'start', arg] = process.argv.slice(2);
  switch (name) {
    case 'start':
      return start();
    case 'set-pin':
      return command({ command: 'set-pin', pin: await choosePin() });
    case 'set-url':
      return command({ command: 'set-url', url: arg ?? '' });
    case 'revoke':
      return command({ command: 'revoke', id: arg ?? '' });
    case 'pair':
    case 'devices':
    case 'reset-lockout':
      return command({ command: name });
    default:
      console.log(USAGE);
      process.exitCode = name === 'help' || name === '--help' ? 0 : 2;
  }
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exit(e instanceof SetupNeeded ? EXIT_NEEDS_SETUP : 1);
});
