import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import {
  DEFAULT_KEYWORDS,
  FilterPipeline,
  type FrameFilter,
  type ModerationProvider,
} from '@kosher-bot/filter';
import type {
  AdminState,
  ClientMessage,
  PairResponse,

} from '@kosher-bot/shared';
import Fastify, { LogController, type FastifyServerOptions } from 'fastify';
import { DeviceManager, PairingManager, PinManager } from './auth.js';
import type { DeviceBridge } from './device-bridge.js';
import { FilterLog } from './filter-log.js';
import { parseClientMessage, parsePairRequest } from './messages.js';
import type { AppProfile } from './profile.js';
import { Relay, type RelayClient } from './relay.js';
import { addSecurityHeaders, OriginPolicy } from './security.js';
import type { StateStore } from './state.js';
import { StreamGate } from './stream-gate.js';

const MINUTE = 60_000;
const ADMIN_TTL = 10 * MINUTE;
const AUTH_DEADLINE = 5_000;
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_UNAUTHENTICATED_BYTES = 1024;
const MAX_SOCKETS = 40;
const MAX_SOCKETS_PER_DEVICE = 4;
/** A phone that stops reading must not make the host hoard frames in memory. */
const MAX_BACKLOG_BYTES = 4 * 1024 * 1024;
const BURST = 40;
const MESSAGES_PER_SECOND = 10;

export interface HostConfig {
  hostName: string;
  mode: 'live' | 'demo';
  pwaDist: string;
  store: StateStore;
  profiles: Map<string, AppProfile>;
  bridge: DeviceBridge;
  frameFilter: (filter: FilterPipeline) => FrameFilter;
  extraTextChecks?: ModerationProvider[];
  streamIdleMs: number;
  /** Time between looks at the screen. 0 leaves it to the caller to drive `relay.tick()`. */
  pollMs: number;
  logger?: FastifyServerOptions['logger'];
  now?: () => number;
}

interface Connection extends RelayClient {
  deviceId: string | null;
  adminUntil: number;
  tokens: number;
  refilledAt: number;
  close(): void;
}

export async function createHost(config: HostConfig) {
  const now = config.now ?? Date.now;
  const { store } = config;

  // Request logging is off: lines would hold addresses and device activity for no benefit.
  const app = Fastify({
    logger: config.logger ?? false,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 4 * 1024,
  });

  const pins = new PinManager(store, now);
  const pairing = new PairingManager(now);
  const devices = new DeviceManager(store, now);
  const log = new FilterLog();
  const keywords = () => [
    ...DEFAULT_KEYWORDS,
    ...store.data.blocklist.map((term) => ({ term, category: 'parent' })),
  ];
  const filter = new FilterPipeline({ keywords: keywords(), extraChecks: config.extraTextChecks });
  const gate = new StreamGate({
    idleMs: config.streamIdleMs,
    adminMaxMs: 15 * MINUTE,
    now,
  });
  const profile = config.profiles.get(store.data.activeProfileId);
  if (!profile) throw new Error(`No such profile: ${store.data.activeProfileId}`);
  const relay = new Relay({
    mode: config.mode,
    bridge: config.bridge,
    profile,
    filter,
    frameFilter: config.frameFilter(filter),
    gate,
    log,
  });

  const port = () => (app.server.address() as AddressInfo | null)?.port ?? 0;
  const origins = new OriginPolicy(port, () => store.data.publicOrigin);
  const connections = new Set<Connection>();

  addSecurityHeaders(app);
  app.addHook('onRequest', async (req, reply) => {
    if (!origins.hostAllowed(req)) return reply.code(421).send({ error: 'wrong_host' });
  });
  app.setErrorHandler((error, _req, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error({ name: (error as Error).name }, 'request failed');
    return reply.code(status).send({ error: status === 429 ? 'too_many_requests' : 'rejected' });
  });

  // Behind a tunnel every request comes from 127.0.0.1, so these limits are shared by everyone.
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  await app.register(websocket, { options: { maxPayload: MAX_MESSAGE_BYTES } });
  await app.register(fastifyStatic, {
    root: config.pwaDist,
    wildcard: false,
    dotfiles: 'ignore',
    cacheControl: false,
    setHeaders: (res, path) => {
      const hashed = /[\\/]assets[\\/]/.test(path);
      res.header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });

  app.get('/health', async () => ({ ok: true }));

  app.post(
    '/api/pair',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      if (!origins.originAllowed(req)) return reply.code(403).send({ error: 'wrong_origin' });
      const body = parsePairRequest(req.body);
      if (!body || !pairing.consume(body.code)) {
        return reply.code(401).send({ error: 'invalid_code' });
      }
      let paired;
      try {
        paired = devices.register(body.deviceName);
      } catch {
        return reply.code(409).send({ error: 'too_many_devices' });
      }
      const response: PairResponse = {
        sessionToken: paired.token,
        expiresAt: new Date(devices.expiresAt(paired.device)).toISOString(),
        hostName: config.hostName,
      };
      return response;
    },
  );

  app.get(
    '/api/ws',
    {
      websocket: true,
      preValidation: async (req, reply) => {
        if (!origins.originAllowed(req)) return reply.code(403).send({ error: 'wrong_origin' });
        if (connections.size >= MAX_SOCKETS) return reply.code(503).send({ error: 'busy' });
      },
    },
    (socket) => {
      const conn: Connection = {
        id: randomUUID(),
        deviceId: null,
        wantsStream: false,
        adminUntil: 0,
        tokens: BURST,
        refilledAt: now(),
        send: (msg) => {
          if (socket.readyState !== socket.OPEN) return;
          if (socket.bufferedAmount > MAX_BACKLOG_BYTES) return socket.terminate();
          socket.send(JSON.stringify(msg));
        },
        close: () => socket.close(1008),
      };
      connections.add(conn);
      const deadline = setTimeout(() => {
        if (!conn.deviceId) conn.close();
      }, AUTH_DEADLINE);

      let queue: Promise<void> = Promise.resolve();
      socket.on('message', (raw: Buffer, isBinary: boolean) => {
        if (!takeToken(conn)) return conn.close();
        if (isBinary || (!conn.deviceId && raw.length > MAX_UNAUTHENTICATED_BYTES)) {
          return conn.close();
        }
        const msg = parseClientMessage(raw.toString('utf8'));
        if (!msg) return conn.close();
        queue = queue
          .then(() => handle(conn, msg))
          .catch((e: Error) => {
            app.log.error({ name: e.name }, 'message failed');
            conn.close();
          });
      });
      const forget = () => {
        clearTimeout(deadline);
        if (connections.delete(conn) && conn.deviceId) relay.removeClient(conn);
      };
      socket.on('close', forget);
      socket.on('error', () => socket.terminate());
    },
  );

  function takeToken(conn: Connection): boolean {
    const at = now();
    conn.tokens = Math.min(
      BURST,
      conn.tokens + ((at - conn.refilledAt) / 1000) * MESSAGES_PER_SECOND,
    );
    conn.refilledAt = at;
    return --conn.tokens >= 0;
  }

  function isAdmin(conn: Connection): boolean {
    if (conn.adminUntil === 0) return false;
    if (now() < conn.adminUntil) return true;
    endAdmin(conn);
    return false;
  }

  function endAdmin(conn: Connection): void {
    conn.adminUntil = 0;
    gate.releaseAdmin(conn.id);
    relay.announceLock();
    conn.send({ type: 'admin_expired' });
  }

  function closeDevice(deviceId: string): void {
    for (const c of [...connections]) if (c.deviceId === deviceId) c.close();
  }

  function adminState(conn: Connection): AdminState {
    return {
      type: 'admin_state',
      expiresAt: new Date(conn.adminUntil).toISOString(),
      blocklist: store.data.blocklist,
      builtInCount: DEFAULT_KEYWORDS.length,
      devices: devices.list().map((d) => ({
        id: d.id,
        name: d.name,
        createdAt: new Date(d.createdAt).toISOString(),
        lastSeenAt: new Date(d.lastSeenAt).toISOString(),
        current: d.id === conn.deviceId,
      })),
      profiles: [...config.profiles.values()].map(({ id, displayName, mode }) => ({
        id,
        displayName,
        mode,
      })),
      activeProfileId: relay.profile.id,
      log: log.list(),
    };
  }

  function authenticate(conn: Connection, token: string): void {
    const result = devices.authenticate(token);
    if (!result) {
      conn.send({ type: 'auth_failed' });
      return conn.close();
    }
    const { device, rotatedToken } = result;
    const same = [...connections].filter((c) => c.deviceId === device.id);
    if (same.length >= MAX_SOCKETS_PER_DEVICE) same[0]!.close();
    conn.deviceId = device.id;
    conn.send({
      type: 'auth_ok',
      hostName: config.hostName,
      expiresAt: new Date(devices.expiresAt(device)).toISOString(),
      ...(rotatedToken ? { sessionToken: rotatedToken } : {}),
    });
    relay.addClient(conn);
  }

  async function handle(conn: Connection, msg: ClientMessage): Promise<void> {
    if (!connections.has(conn)) return;
    if (!conn.deviceId) {
      if (msg.type !== 'auth') return conn.close();
      return authenticate(conn, msg.token);
    }
    // Checked on every message, so a revoked or expired phone loses access at once.
    if (!devices.isActive(conn.deviceId)) return conn.close();
    devices.touch(conn.deviceId);

    switch (msg.type) {
      case 'auth':
        return conn.close();
      case 'ping':
        return conn.send({ type: 'pong' });
      case 'client_input': {
        const reason = await relay.handleInput(conn, msg.input);
        return conn.send({ type: 'input_result', ok: !reason, ...(reason ? { reason } : {}) });
      }
      case 'subscribe_stream':
        conn.wantsStream = msg.enabled && gate.canView(conn.id);
        return;
      case 'resume_stream':
        gate.resume();
        return relay.announceLock();
      case 'lock_stream':
        if (gate.canView(conn.id)) gate.lock();
        return relay.announceLock();
      case 'forget_device': {
        const id = conn.deviceId;
        devices.revoke(id);
        return closeDevice(id);
      }
      case 'admin_pin': {
        const result = await pins.verify(msg.pin);
        if (!result.ok) {
          return conn.send({
            type: 'admin_result',
            ok: false,
            retryAfterSeconds: Math.ceil(result.retryAfterMs / 1000),
          });
        }
        conn.adminUntil = now() + ADMIN_TTL;
        conn.send({ type: 'admin_result', ok: true });
        return conn.send(adminState(conn));
      }
      default:
        return handleAdmin(conn, msg);
    }
  }

  function handleAdmin(
    conn: Connection,
    msg: Extract<
      ClientMessage,
      {
        type:
          | 'admin_lock'
          | 'admin_unlock_stream'
          | 'admin_refresh'
          | 'blocklist_update'
          | 'revoke_device'
          | 'select_profile';
      }
    >,
  ): void {
    if (!isAdmin(conn)) return conn.send({ type: 'admin_expired' });
    switch (msg.type) {
      case 'admin_lock':
        return endAdmin(conn);
      case 'admin_unlock_stream':
        gate.openForAdmin(conn.id);
        return relay.announceLock();
      case 'admin_refresh':
        break;
      case 'blocklist_update':
        store.data.blocklist = [...new Set(msg.entries)];
        store.save();
        filter.updateKeywords(keywords());
        relay.forgetVerdicts();
        break;
      case 'revoke_device':
        devices.revoke(msg.deviceId);
        closeDevice(msg.deviceId);
        break;
      case 'select_profile': {
        const next = config.profiles.get(msg.profileId);
        if (!next) break;
        store.data.activeProfileId = next.id;
        store.save();
        relay.setProfile(next);
        break;
      }
    }
    conn.send(adminState(conn));
  }

  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const loop = async () => {
    try {
      for (const c of [...connections]) {
        isAdmin(c);
        if (c.deviceId && !devices.isActive(c.deviceId)) c.close();
      }
      await relay.tick();
    } catch (e) {
      app.log.error({ name: (e as Error).name }, 'screen round failed');
      gate.observe('unavailable');
      relay.announceLock();
    }
    if (!stopped) timer = setTimeout(loop, config.pollMs);
  };
  if (config.pollMs > 0) app.addHook('onListen', async () => void loop());
  app.addHook('onClose', async () => {
    stopped = true;
    clearTimeout(timer);
    store.save();
  });

  return {
    app,
    relay,
    gate,
    pins,
    pairing,
    devices: {
      list: () => devices.list(),
      revoke: (id: string) => {
        const found = devices.revoke(id);
        closeDevice(id);
        return found;
      },
    },
  };
}

export type Host = Awaited<ReturnType<typeof createHost>>;
