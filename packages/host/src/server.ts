import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { FilterPipeline } from '@kosher-bot/filter';
import { DEFAULT_KEYWORDS } from '@kosher-bot/filter';
import type { KeywordRule } from '@kosher-bot/filter';
import type { ClientMessage, ServerMessage } from '@kosher-bot/shared';
import { randomBytes } from 'node:crypto';
import { PairingManager, SessionStore, verifyPin, hashPin } from './auth.js';
import { FilterLog } from './filter-log.js';
import { buildDemoChatState, demoHostStatus, demoStreamFrame, loadDemoFixture } from './demo.js';
import { loadProfile, listProfiles } from './profile.js';

export interface HostConfig {
  hostName: string;
  port: number;
  repoRoot: string;
  pwaDist: string;
  profilesDir: string;
  mode: 'live' | 'demo';
  adminPinSalt: string;
  adminPinHash: string;
  sessionTtlMs: number;
}

export async function createHost(config: HostConfig) {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true, credentials: true });
  await app.register(rateLimit, {
    max: 120,
    timeWindow: '1 minute',
  });
  await app.register(websocket);

  const pairing = new PairingManager();
  const sessions = new SessionStore();
  const filterLog = new FilterLog();
  let keywords: KeywordRule[] = [...DEFAULT_KEYWORDS];
  const blocklistPath = join(config.repoRoot, 'config', 'blocklist.json');

  try {
    const stored = JSON.parse(await readFile(blocklistPath, 'utf8')) as KeywordRule[];
    keywords = stored;
  } catch {
    /* use defaults */
  }

  const filter = new FilterPipeline({ keywords });
  let activeProfileId = 'grok-bot';

  pairing.refresh();

  async function send(ws: { send: (d: string) => void }, msg: ServerMessage) {
    ws.send(JSON.stringify(msg));
  }

  function authToken(headers: Record<string, string | string[] | undefined>): string | undefined {
    const h = headers.authorization;
    if (typeof h === 'string' && h.startsWith('Bearer ')) return h.slice(7);
    return undefined;
  }

  app.get('/health', async () => ({ ok: true, mode: config.mode }));

  app.get('/api/pairing', async () => {
    const { code, expiresAt } = pairing.refresh();
    return {
      code,
      expiresAt: new Date(expiresAt).toISOString(),
      hostName: config.hostName,
    };
  });

  app.post<{ Body: { code: string; deviceName: string } }>('/api/pair', async (req, reply) => {
    const { code, deviceName } = req.body ?? {};
    if (!pairing.validate(code ?? '')) {
      return reply.code(401).send({ error: 'invalid_code' });
    }
    const session = sessions.create(deviceName || 'iPhone', 'user', config.sessionTtlMs);
    pairing.refresh();
    return {
      sessionToken: session.token,
      expiresAt: new Date(session.expiresAt).toISOString(),
      hostName: config.hostName,
    };
  });

  app.get('/api/ws', { websocket: true }, (socket, req) => {
      const q = req.query as { token?: string };
      let session =
        sessions.get(q.token) ?? sessions.get(authToken(req.headers as Record<string, string | string[] | undefined>));
      let streamEnabled = false;

      void (async () => {
        if (!session) {
          await send(socket, {
            type: 'pairing_failure',
            reason: 'Authenticate via /api/pair first, then reconnect with token',
          } as ServerMessage);
          return;
        }
        if (config.mode === 'demo') {
          const chat = await buildDemoChatState(config.repoRoot, config.profilesDir, filter);
          await send(socket, demoHostStatus(activeProfileId));
          await send(socket, chat);
          const fixture = await loadDemoFixture(config.repoRoot);
          const frame = demoStreamFrame(fixture);
          if (frame && streamEnabled) await send(socket, frame);
        } else {
          await send(socket, {
            type: 'host_status',
            mode: 'live',
            profileId: activeProfileId,
            emulatorConnected: false,
            tunnelHint: 'Configure adb/scrcpy capture pipeline (see docs)',
          });
        }
      })();

      socket.on('message', async (raw) => {
        let msg: ClientMessage;
        try {
          msg = JSON.parse(String(raw)) as ClientMessage;
        } catch {
          return;
        }

        if (msg.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong' }));
          return;
        }

        if (msg.type === 'pairing_request') {
          if (pairing.validate(msg.code)) {
            session = sessions.create(msg.deviceName, 'user', config.sessionTtlMs);
            await send(socket, {
              type: 'pairing_success',
              sessionToken: session.token,
              expiresAt: new Date(session.expiresAt).toISOString(),
              hostName: config.hostName,
            });
          } else {
            await send(socket, { type: 'pairing_failure', reason: 'Invalid or expired code' });
          }
          return;
        }

        const token = session?.token;
        if (!sessions.get(token)) {
          socket.close();
          return;
        }

        if (msg.type === 'admin_pin') {
          const ok = verifyPin(msg.pin, config.adminPinSalt, config.adminPinHash);
          if (ok && token) {
            sessions.elevateToAdmin(token);
            session = sessions.get(token)!;
          }
          await send(socket, {
            type: 'admin_pin_result',
            ok,
            role: session?.role ?? 'user',
          });
          return;
        }

        if (msg.type === 'blocklist_update') {
          if (session?.role !== 'admin') return;
          keywords = msg.entries.map((term) => ({ term }));
          filter.updateKeywords(keywords);
          await writeFile(blocklistPath, JSON.stringify(keywords, null, 2));
          return;
        }

        if (msg.type === 'select_profile') {
          if (session?.role !== 'admin') return;
          activeProfileId = msg.profileId;
          return;
        }

        if (msg.type === 'subscribe_stream') {
          streamEnabled = msg.enabled;
          if (config.mode === 'demo' && msg.enabled) {
            const fixture = await loadDemoFixture(config.repoRoot);
            const frame = demoStreamFrame(fixture);
            if (frame) await send(socket, frame);
          }
          return;
        }

        if (msg.type === 'client_input') {
          const direction = 'inbound' as const;
          if (msg.input.type === 'ui_text') {
            const result = await filter.filterText(msg.input.text);
            filterLog.append(direction, result.verdict, result.layers, msg.input.text);
            await send(socket, {
              type: 'filtered_text',
              direction,
              originalHash: 'redacted',
              text: result.text,
              safe: result.safe,
              layers: result.layers,
            });
            if (config.mode === 'demo' && result.safe) {
              const chat = await buildDemoChatState(config.repoRoot, config.profilesDir, filter);
              const userMsg = {
                id: `u-${Date.now()}`,
                role: 'user' as const,
                text: result.text,
                safe: true,
                timestamp: new Date().toISOString(),
              };
              chat.messages.push(userMsg);
              const replyText = await filter.filterText(
                'This is a demo reply from Kosher Bot. Live mode relays to the emulator.',
              );
              chat.messages.push({
                id: `a-${Date.now()}`,
                role: 'assistant',
                text: replyText.text,
                safe: replyText.safe,
                timestamp: new Date().toISOString(),
              });
              await send(socket, chat);
            }
          }
        }
      });
  });

  await app.register(fastifyStatic, {
    root: config.pwaDist,
    prefix: '/',
    decorateReply: false,
  });

  app.setNotFoundHandler((req, reply) => {
    if (req.method === 'GET' && !req.url.startsWith('/api')) {
      return reply.sendFile('index.html');
    }
    reply.code(404).send({ error: 'not_found' });
  });

  app.get('/api/profiles', async (req, reply) => {
    const token = authToken(req.headers as Record<string, string | string[] | undefined>);
    if (!sessions.get(token)) return reply.code(401).send({ error: 'unauthorized' });
    const profiles = await listProfiles(config.profilesDir);
    return profiles.map((p) => ({ id: p.id, displayName: p.displayName, mode: p.mode }));
  });

  app.get('/api/filter-log', async (req, reply) => {
    const token = authToken(req.headers as Record<string, string | string[] | undefined>);
    const s = sessions.get(token);
    if (!s || s.role !== 'admin') return reply.code(403).send({ error: 'forbidden' });
    return { type: 'filter_log', entries: filterLog.list() };
  });

  return app;
}

export function defaultAdminPinSetup(pin: string): { salt: string; hash: string } {
  const salt = cryptoRandomSalt();
  return { salt, hash: hashPin(pin, salt) };
}

function cryptoRandomSalt(): string {
  return randomBytes(16).toString('hex');
}