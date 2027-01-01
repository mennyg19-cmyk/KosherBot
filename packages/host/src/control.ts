import { chmodSync, existsSync, unlinkSync } from 'node:fs';
import { createConnection, createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';
import { parsePublicOrigin } from './security.js';
import type { Host } from './server.js';
import type { StateStore } from './state.js';

/**
 * Commands for whoever is at the PC: pairing codes, the PIN and so on. They travel over a Unix
 * socket inside the host's private folder, so the tunnel and other local users cannot reach them.
 */
const Command = z.discriminatedUnion('command', [
  z.strictObject({ command: z.literal('pair') }),
  z.strictObject({ command: z.literal('devices') }),
  z.strictObject({ command: z.literal('revoke'), id: z.string() }),
  z.strictObject({ command: z.literal('set-pin'), pin: z.string() }),
  z.strictObject({ command: z.literal('set-url'), url: z.string() }),
  z.strictObject({ command: z.literal('reset-lockout') }),
]);
export type ControlCommand = z.infer<typeof Command>;
export type ControlReply = { ok: true; lines: string[] } | { ok: false; error: string };

const socketPath = (dir: string) => join(dir, 'control.sock');

export async function runCommand(
  host: Pick<Host, 'pins' | 'pairing' | 'devices'>,
  store: StateStore,
  input: unknown,
): Promise<ControlReply> {
  const parsed = Command.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Unknown command.' };
  const c = parsed.data;
  try {
    switch (c.command) {
      case 'pair': {
        if (!host.pins.isSet) return { ok: false, error: 'Set a parent PIN first.' };
        const { code } = host.pairing.create();
        return { ok: true, lines: [`Pairing code: ${code}`, 'Works once, for 5 minutes.'] };
      }
      case 'devices':
        return {
          ok: true,
          lines: host.devices
            .list()
            .map((d) => `${d.id}  ${d.name}  last seen ${new Date(d.lastSeenAt).toISOString()}`),
        };
      case 'revoke':
        return host.devices.revoke(c.id)
          ? { ok: true, lines: ['Phone removed.'] }
          : { ok: false, error: 'No phone with that id.' };
      case 'set-pin':
        await host.pins.set(c.pin);
        return { ok: true, lines: ['Parent PIN saved.'] };
      case 'set-url':
        store.data.publicOrigin = parsePublicOrigin(c.url);
        store.save();
        return { ok: true, lines: [`Phones may now connect at ${store.data.publicOrigin}`] };
      case 'reset-lockout':
        host.pins.resetLockout();
        return { ok: true, lines: ['PIN lockout cleared.'] };
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function serveControl(
  dir: string,
  run: (input: unknown) => Promise<ControlReply>,
): Promise<Server> {
  const path = socketPath(dir);
  if (existsSync(path)) {
    if (await isListening(path)) throw new Error('Kosher Bot is already running.');
    unlinkSync(path);
  }
  const server = createServer((socket) => {
    let body = '';
    socket.setTimeout(10_000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('data', (d) => {
      body += d.toString('utf8');
      if (body.length > 4096) return socket.destroy();
      const end = body.indexOf('\n');
      if (end < 0) return;
      const line = body.slice(0, end);
      body = '';
      let input: unknown;
      try {
        input = JSON.parse(line);
      } catch {
        input = null;
      }
      void run(input).then((reply) => socket.end(`${JSON.stringify(reply)}\n`));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  chmodSync(path, 0o600);
  return server;
}

function isListening(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createConnection(path);
    probe.once('connect', () => (probe.destroy(), resolve(true)));
    probe.once('error', () => resolve(false));
  });
}

/** Sends a command to the running host. Resolves to null when none is running. */
export function sendCommand(dir: string, command: ControlCommand): Promise<ControlReply | null> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(socketPath(dir));
    let body = '';
    socket.on('connect', () => socket.write(`${JSON.stringify(command)}\n`));
    socket.on('data', (d) => (body += d.toString('utf8')));
    socket.on('end', () => {
      try {
        resolve(JSON.parse(body) as ControlReply);
      } catch {
        reject(new Error('The host did not answer.'));
      }
    });
    socket.on('error', (e: NodeJS.ErrnoException) =>
      e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? resolve(null) : reject(e),
    );
  });
}
