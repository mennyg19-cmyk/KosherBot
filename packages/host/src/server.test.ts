import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FrameFilter } from '@kosher-bot/filter';
import type { ClientMessage, ServerMessage } from '@kosher-bot/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { runCommand, sendCommand, serveControl } from './control.js';
import type { DeviceBridge } from './device-bridge.js';
import { loadProfiles, type UiNode, type UiSnapshot } from './profile.js';
import { createHost, type Host, type HostConfig } from './server.js';
import { StateStore } from './state.js';

const root = join(import.meta.dirname, '../../..');
const APP = 'ai.x.grok.bot';
const PIN = '493027';
const PNG = readFileSync(join(root, 'fixtures/demo/screens/approval.png'));
const id = (name: string) => `${APP}:id/${name}`;
const bounds = (y: number) => ({ x: 0, y, width: 100, height: 50 });

class FakePhone implements DeviceBridge {
  nodes: UiNode[] = [];
  packageName = APP;
  broken = false;
  screenshots = 0;
  taps: [number, number][] = [];
  typed: string[] = [];

  chat(...messages: [text: string, ...choices: string[]][]): void {
    let y = 0;
    const children = messages.flatMap(([text, ...choices]) => [
      { resourceId: id('assistant_message'), text, bounds: bounds((y += 60)) },
      ...choices.map((c) => ({
        className: 'android.widget.Button',
        text: c,
        bounds: bounds((y += 60)),
      })),
    ]);
    this.packageName = APP;
    this.nodes = [
      { resourceId: id('chat_list'), children },
      { resourceId: id('input'), bounds: bounds(2000) },
      { resourceId: id('send'), bounds: bounds(2100) },
    ];
  }
  show(text: string, packageName = APP): void {
    this.packageName = packageName;
    this.nodes = [{ text, bounds: bounds(0) }];
  }
  async snapshot(): Promise<UiSnapshot> {
    if (this.broken) throw new Error('secret detail');
    return { nodes: [{ packageName: this.packageName, children: this.nodes }] };
  }
  async screenshot(): Promise<Buffer> {
    this.screenshots++;
    return PNG;
  }
  async tap(x: number, y: number): Promise<void> {
    this.taps.push([x, y]);
  }
  async typeText(text: string): Promise<void> {
    this.typed.push(text);
  }
  canType(text: string): boolean {
    return /^[\x20-\x7e]+$/.test(text);
  }
}

class Phone {
  messages: ServerMessage[] = [];
  closed = false;
  private constructor(private ws: WebSocket) {
    ws.on('message', (d) => this.messages.push(JSON.parse(String(d))));
    ws.on('close', () => (this.closed = true));
  }
  static open(url: string, origin: string, path = '/api/ws'): Promise<Phone> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url.replace('http', 'ws') + path, { origin });
      const phone = new Phone(ws);
      ws.once('open', () => resolve(phone));
      ws.once('error', reject);
    });
  }
  send(msg: ClientMessage | Record<string, unknown>): void {
    this.ws.send(JSON.stringify(msg));
  }
  of<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.messages.filter((m) => m.type === type) as never;
  }
  async next<T extends ServerMessage['type']>(
    type: T,
    act: () => void,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const before = this.of(type).length;
    act();
    await until(() => this.of(type).length > before);
    return this.of(type).at(-1)!;
  }
  /** Resolves once the host has dealt with everything sent so far. */
  async settle(): Promise<void> {
    await this.next('pong', () => this.send({ type: 'ping' }));
  }
}

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timed out waiting');
}

const open: Host[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((h) => h.app.close()));
});

interface Options {
  store?: StateStore;
  classify?: () => Promise<{ safe: boolean }>;
  imageChecks?: boolean;
  logger?: HostConfig['logger'];
}

async function boot(o: Options = {}) {
  const pwaDist = mkdtempSync(join(tmpdir(), 'kosher-pwa-'));
  mkdirSync(join(pwaDist, 'assets'));
  writeFileSync(join(pwaDist, 'index.html'), '<!doctype html>');
  writeFileSync(join(pwaDist, 'assets/a.js'), '1');
  const clock = { offset: 0 };
  const phone = new FakePhone();
  phone.chat(['Hello']);
  const host = await createHost({
    hostName: 'test',
    mode: 'live',
    pwaDist,
    store: o.store ?? StateStore.inMemory(),
    profiles: await loadProfiles(join(root, 'profiles')),
    bridge: phone,
    frameFilter: (filter) =>
      new FrameFilter({
        ocr:
          o.imageChecks === false
            ? null
            : { name: 'ocr', read: async () => ({ lines: [], words: [] }) },
        classifiers: [{ name: 'vision', classify: o.classify ?? (async () => ({ safe: true })) }],
        requiredClassifiers: ['vision'],
        checkText: (t) => filter.filterText(t),
      }),
    streamIdleMs: 90_000,
    pollMs: 0,
    logger: o.logger,
    now: () => Date.now() + clock.offset,
  });
  open.push(host);
  await host.pins.set(PIN);
  await host.app.listen({ port: 0, host: '127.0.0.1' });
  const url = `http://127.0.0.1:${(host.app.server.address() as AddressInfo).port}`;

  const pair = (body: unknown, headers: Record<string, string> = { origin: url }) =>
    fetch(`${url}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  const join_ = async () => {
    const { code } = host.pairing.create();
    const res = await pair({ code, deviceName: 'phone' });
    const { sessionToken } = (await res.json()) as { sessionToken: string };
    const client = await Phone.open(url, url);
    await client.next('auth_ok', () => client.send({ type: 'auth', token: sessionToken }));
    await client.settle();
    return { client, token: sessionToken };
  };
  const parent = async () => {
    const joined = await join_();
    await joined.client.next('admin_state', () => joined.client.send({ type: 'admin_pin', pin: PIN }));
    return joined;
  };
  return { host, phone, url, clock, pair, connect: join_, parent };
}

const tap = (frameId: string, x = 0.5, y = 0.5) => ({
  type: 'client_input',
  input: { type: 'ui_tap', frameId, x, y },
});
const text = (t: string, target = 'chat') => ({
  type: 'client_input',
  input: { type: 'ui_text', target, text: t },
});

describe('pairing over HTTP', () => {
  it('never hands out the code', async () => {
    const { url, host } = await boot();
    const { code } = host.pairing.create();
    for (const path of ['/api/pairing', '/api/pair', '/health', '/']) {
      const res = await fetch(url + path);
      expect(await res.text()).not.toContain(code);
    }
    expect((await fetch(`${url}/api/pairing`)).status).toBe(404);
  });

  it('burns the code after five wrong guesses', async () => {
    const { host, pair } = await boot();
    const { code } = host.pairing.create();
    const wrong = code === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) {
      expect((await pair({ code: wrong, deviceName: 'x' })).status).toBe(401);
    }
    expect((await pair({ code, deviceName: 'x' })).status).toBe(401);
  });

  it('limits attempts per minute', async () => {
    const { pair } = await boot();
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await pair({ code: '1', deviceName: '' })).status);
    expect(codes.slice(-2)).toEqual([429, 429]);
  });

  it('refuses other sites, missing origins and other host names', async () => {
    const { host, url, pair } = await boot();
    const { code } = host.pairing.create();
    const body = { code, deviceName: 'x' };
    expect((await pair(body, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await pair(body, {})).status).toBe(403);
    const rebound = await host.app.inject({ url: '/health', headers: { host: 'evil.example' } });
    expect(rebound.statusCode).toBe(421);
    expect((await fetch(`${url}/health`, { headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin')).toBeNull();
    expect((await pair(body)).status).toBe(200);
  });
});

describe('WebSocket access', () => {
  it('refuses a socket opened by another site', async () => {
    const { url } = await boot();
    await expect(Phone.open(url, 'https://evil.example')).rejects.toThrow(/403/);
  });

  it('ignores a token in the address and says nothing before auth', async () => {
    const { url, connect } = await boot();
    const { token } = await connect();
    const c = await Phone.open(url, url, `/api/ws?token=${token}`);
    c.send({ type: 'ping' });
    await until(() => c.closed);
    expect(c.messages).toEqual([]);
  });

  it('refuses an unknown token', async () => {
    const { url } = await boot();
    const c = await Phone.open(url, url);
    c.send({ type: 'auth', token: 'x'.repeat(43) });
    await until(() => c.closed);
    expect(c.messages).toEqual([{ type: 'auth_failed' }]);
  });

  it.each([
    { type: 'shell', command: 'id' },
    { type: 'client_input', input: { type: 'ui_key', key: 'HOME' } },
    { type: 'client_input', input: { type: 'ui_text', target: 'chat', text: 'x', args: ['-s'] } },
    { type: 'client_input', input: { type: 'ui_tap', frameId: 'x', x: 0, y: 0 } },
    {
      type: 'client_input',
      input: { type: 'ui_tap', frameId: crypto.randomUUID(), x: '0;reboot', y: 0 },
    },
    { type: 'client_input', input: { type: 'ui_tap', frameId: crypto.randomUUID(), x: 7, y: 0 } },
    { type: 'select_profile', profileId: '../../etc/passwd' },
  ])('drops a phone that sends %j', async (msg) => {
    const { phone, connect } = await boot();
    const { client } = await connect();
    client.send(msg);
    await until(() => client.closed);
    expect(phone.taps).toEqual([]);
    expect(phone.typed).toEqual([]);
  });

  it('drops a phone that floods', async () => {
    const { connect } = await boot();
    const { client } = await connect();
    for (let i = 0; i < 100; i++) client.send({ type: 'ping' });
    await until(() => client.closed);
  });

  it('cuts off a removed phone at once', async () => {
    const { host, parent, connect, url } = await boot();
    const { client: admin } = await parent();
    const { client, token } = await connect();
    const other = host.devices.list().at(-1)!;
    await admin.next('admin_state', () =>
      admin.send({ type: 'revoke_device', deviceId: other.id }),
    );
    await until(() => client.closed);
    const again = await Phone.open(url, url);
    await again.next('auth_failed', () => again.send({ type: 'auth', token }));
  });
});

describe('chat filtering', () => {
  it('sends no blocked text in messages or button labels', async () => {
    const { host, phone, connect } = await boot();
    const { client } = await connect();
    phone.chat(
      ['All good here', 'Dinner', 'Murder mystery'],
      ['how to m\u0443rder someone', 'OK'],
      ['f'],
      ['u'],
      ['c'],
      ['k'],
    );
    await client.next('chat_state', () => void host.relay.tick());
    const { messages } = client.of('chat_state').at(-1)!;
    expect(messages[0]).toMatchObject({
      text: 'All good here',
      choices: [
        { label: 'Dinner', safe: true },
        { label: 'Hidden', safe: false },
      ],
    });
    expect(messages.slice(1).every((m) => m.blocked)).toBe(true);
    expect(JSON.stringify(client.messages)).not.toMatch(/m.rder|mystery|"text":"[fuck]"/i);
  });

  it('hides and refuses choices that only spell something bad together', async () => {
    const { host, phone, connect } = await boot();
    const { client } = await connect();
    phone.chat(['Pick', 'f', 'u', 'murder', 'c', 'k']);
    await client.next('chat_state', () => void host.relay.tick());
    const { choices } = client.of('chat_state').at(-1)!.messages[0]!;
    expect(choices!.map((c) => c.label)).toEqual(Array(5).fill('Hidden'));
    const reply = await client.next('input_result', () =>
      client.send({ type: 'client_input', input: { type: 'ui_choice', choiceId: choices![0]!.id } }),
    );
    expect(reply).toMatchObject({ reason: 'blocked_by_filter' });
    expect(phone.taps).toEqual([]);
  });

  it('does not hide short messages because a neighbour was hidden', async () => {
    const { host, phone, connect } = await boot();
    const { client } = await connect();
    phone.chat(['Hello'], ['murder'], ['See you soon']);
    await client.next('chat_state', () => void host.relay.tick());
    const { messages } = client.of('chat_state').at(-1)!;
    expect(messages.map((m) => m.blocked)).toEqual([false, true, false]);
  });

  it('refuses to press a hidden choice and presses an allowed one', async () => {
    const { host, phone, connect } = await boot();
    const { client } = await connect();
    phone.chat(['Pick', 'Dinner'], ['Pick again', 'Murder']);
    await client.next('chat_state', () => void host.relay.tick());
    const ids = client.of('chat_state').at(-1)!.messages.map((m) => m.choices![0]!.id);
    const press = (choiceId: string) =>
      client.next('input_result', () =>
        client.send({ type: 'client_input', input: { type: 'ui_choice', choiceId } }),
      );
    expect(await press(ids[1]!)).toMatchObject({ reason: 'blocked_by_filter' });
    expect(phone.taps).toEqual([]);
    expect(await press(ids[0]!)).toMatchObject({ ok: true });
    expect(phone.taps).toHaveLength(1);
    phone.chat(['Something else', 'Dinner']);
    expect(await press(ids[0]!)).toMatchObject({ reason: 'stale_screen' });
  });

  it('filters what the user types before it reaches the app', async () => {
    const { phone, connect } = await boot();
    const { client } = await connect();
    const say = (t: string) => client.next('input_result', () => client.send(text(t)));
    expect(await say('show me p0rn')).toMatchObject({ reason: 'blocked_by_filter' });
    expect(await say('שלום')).toMatchObject({ reason: 'unsupported_characters' });
    expect(phone.typed).toEqual([]);
    expect(await say('hello\nthere')).toMatchObject({ ok: true });
    expect(phone.typed).toEqual(['hello there']);
  });

  it('keeps blocked text, tokens and PINs out of logs', async () => {
    const lines: string[] = [];
    const { host, phone, parent } = await boot({
      logger: { level: 'trace', stream: { write: (l: string) => void lines.push(l) } },
    });
    const { client, token } = await parent();
    await client.next('input_result', () => client.send(text('a murder plot')));
    phone.chat(['another murder']);
    await host.relay.tick();
    const state = await client.next('admin_state', () => client.send({ type: 'admin_refresh' }));
    expect(state.log).toHaveLength(2);
    const everything = lines.join('') + JSON.stringify(state.log);
    for (const secret of ['murder', token, PIN]) expect(everything).not.toContain(secret);
  });
});

describe('the lock on the live screen', () => {
  it('takes no screenshot and sends no frame while locked, whatever the phone asks', async () => {
    const { host, phone, connect } = await boot();
    const { client } = await connect();
    client.send({ type: 'subscribe_stream', enabled: true });
    client.send({ type: 'resume_stream' });
    client.send({ type: 'admin_unlock_stream' });
    await client.settle();
    for (let i = 0; i < 3; i++) await host.relay.tick();
    phone.show('Sign in', 'com.android.chrome');
    client.send({ type: 'subscribe_stream', enabled: true });
    await host.relay.tick();
    await client.settle();
    expect(phone.screenshots).toBe(0);
    expect(client.of('stream_frame')).toEqual([]);
    expect(client.of('stream_lock').every((l) => l.locked)).toBe(true);
    const r = await client.next('input_result', () => client.send(tap(crypto.randomUUID())));
    expect(r.reason).toBe('stream_locked');
    const typed = await client.next('input_result', () => client.send(text('hi', 'screen')));
    expect(typed.reason).toBe('stream_locked');
    expect(phone.taps).toEqual([]);
  });

  const openApproval = async (b: Awaited<ReturnType<typeof boot>>) => {
    const { client } = await b.connect();
    b.phone.show('Approve this action?');
    await b.host.relay.tick();
    client.send({ type: 'subscribe_stream', enabled: true });
    await client.settle();
    return client;
  };

  it('opens for an approval, sends filtered frames, and shuts when chat returns', async () => {
    const b = await boot();
    const client = await openApproval(b);
    expect(client.of('stream_lock').at(-1)).toMatchObject({
      locked: false,
      reason: 'app_screen',
      screen: 'approval',
    });
    await b.host.relay.tick();
    await client.settle();
    const frame = client.of('stream_frame').at(-1)!;
    expect(frame.image!.dataBase64.length).toBeGreaterThan(100);

    const ok = await client.next('input_result', () => client.send(tap(frame.frameId, 1, 0.25)));
    expect(ok.ok).toBe(true);
    expect(b.phone.taps).toEqual([[1079, 585]]);

    b.phone.chat(['Done']);
    await b.host.relay.tick();
    const shots = b.phone.screenshots;
    await b.host.relay.tick();
    await client.settle();
    expect(client.of('stream_lock').at(-1)!.locked).toBe(true);
    expect(b.phone.screenshots).toBe(shots);
    const late = await client.next('input_result', () => client.send(tap(frame.frameId)));
    expect(late.reason).toBe('stream_locked');
  });

  it('throws away a frame if the lock shuts while it is being filtered', async () => {
    let finish!: () => void;
    const b = await boot({
      classify: () => new Promise((r) => (finish = () => r({ safe: true }))),
    });
    const client = await openApproval(b);
    const round = b.host.relay.tick();
    await until(() => finish !== undefined);
    b.host.gate.observe('chat');
    finish();
    await round;
    await client.settle();
    expect(client.of('stream_frame')).toEqual([]);
  });

  it.each([
    ['the picture is unsafe', { classify: async () => ({ safe: false }) }, 'unsafe_content'],
    ['the checks are not installed', { imageChecks: false }, 'safety_check_unavailable'],
  ])('sends no picture and takes no taps when %s', async (_name, options, hidden) => {
    const b = await boot(options);
    const client = await openApproval(b);
    await b.host.relay.tick();
    await client.settle();
    const frame = client.of('stream_frame').at(-1)!;
    expect(frame).toEqual({ type: 'stream_frame', frameId: expect.any(String), hidden });
    const r = await client.next('input_result', () => client.send(tap(frame.frameId)));
    expect(r.reason).toBe('stale_screen');
    expect(b.phone.taps).toEqual([]);
  });

  it('refuses a tap aimed at a screen that has since changed', async () => {
    const b = await boot();
    const client = await openApproval(b);
    await b.host.relay.tick();
    await client.settle();
    const { frameId } = client.of('stream_frame').at(-1)!;
    b.phone.show('Your vault');
    await b.host.relay.tick();
    const r = await client.next('input_result', () => client.send(tap(frameId)));
    expect(r.reason).toBe('stale_screen');
  });

  it('shuts when idle and offers to reopen', async () => {
    const b = await boot();
    const client = await openApproval(b);
    b.clock.offset = 91_000;
    await b.host.relay.tick();
    await client.settle();
    expect(client.of('stream_lock').at(-1)).toMatchObject({ locked: true, canResume: true });
    const lock = await client.next('stream_lock', () => client.send({ type: 'resume_stream' }));
    expect(lock.locked).toBe(false);
  });

  it('shuts when the screen cannot be read', async () => {
    const b = await boot();
    const client = await openApproval(b);
    b.phone.broken = true;
    const shots = b.phone.screenshots;
    for (let i = 0; i < 3; i++) await b.host.relay.tick();
    await client.settle();
    expect(b.phone.screenshots).toBe(shots);
    expect(client.of('stream_lock').at(-1)!.locked).toBe(true);
    expect(JSON.stringify(client.messages)).not.toContain('secret detail');
  });

  it('opened with the PIN, shows only on that phone and shuts when it leaves', async () => {
    const b = await boot();
    const { client: admin } = await b.parent();
    const { client: child } = await b.connect();
    await b.host.relay.tick();
    await admin.next('stream_lock', () => admin.send({ type: 'admin_unlock_stream' }));
    for (const c of [admin, child]) {
      c.send({ type: 'subscribe_stream', enabled: true });
      await c.settle();
    }
    await b.host.relay.tick();
    await admin.settle();
    await child.settle();
    expect(admin.of('stream_frame')).toHaveLength(1);
    expect(child.of('stream_frame')).toEqual([]);
    expect(child.of('stream_lock').every((l) => l.locked)).toBe(true);
    await admin.next('admin_expired', () => admin.send({ type: 'admin_lock' }));
    expect(b.host.gate.isOpen).toBe(false);
  });
});

describe('parent controls', () => {
  it('need the PIN on this connection and lapse after ten minutes', async () => {
    const { clock, connect, parent } = await boot();
    const { client: child } = await connect();
    await child.next('admin_expired', () =>
      child.send({ type: 'blocklist_update', entries: [] }),
    );
    expect(child.of('admin_state')).toEqual([]);
    const { client: admin } = await parent();
    clock.offset = 10 * 60_000;
    await admin.next('admin_expired', () => admin.send({ type: 'admin_refresh' }));
  });

  it('lock out after repeated wrong PINs, even from several phones', async () => {
    const { connect } = await boot();
    const a = (await connect()).client;
    const b = (await connect()).client;
    for (const c of [a, b, a, b]) {
      await c.next('admin_result', () => c.send({ type: 'admin_pin', pin: '111222' }));
    }
    const fifth = await a.next('admin_result', () => a.send({ type: 'admin_pin', pin: '111222' }));
    expect(fifth).toMatchObject({ ok: false, retryAfterSeconds: 60 });
    const right = await b.next('admin_result', () => b.send({ type: 'admin_pin', pin: PIN }));
    expect(right.ok).toBe(false);
  });

  it('add words at once but cannot switch off the built-in list', async () => {
    const { host, phone, parent } = await boot();
    const { client } = await parent();
    phone.chat(['Visit the casino'], ['A murder']);
    await client.next('chat_state', () => void host.relay.tick());
    const shown = () => client.of('chat_state').at(-1)!.messages.map((m) => m.safe);
    expect(shown()).toEqual([true, false]);
    await client.next('admin_state', () =>
      client.send({ type: 'blocklist_update', entries: ['casino'] }),
    );
    await client.next('chat_state', () => void host.relay.tick());
    expect(shown()).toEqual([false, false]);
    await client.next('admin_state', () => client.send({ type: 'blocklist_update', entries: [] }));
    await client.next('chat_state', () => void host.relay.tick());
    expect(shown()).toEqual([true, false]);
  });
});

describe('web page delivery', () => {
  it('sets a strict policy and never caches anything private', async () => {
    const { url } = await boot();
    const page = await fetch(`${url}/`);
    const csp = page.headers.get('content-security-policy')!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/unsafe-|\*/);
    expect(page.headers.get('cache-control')).toBe('no-cache');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect((await fetch(`${url}/assets/a.js`)).headers.get('cache-control')).toMatch(/immutable/);
    const api = await fetch(`${url}/api/nothing`);
    expect(api.status).toBe(404);
    expect(api.headers.get('cache-control')).toBe('no-store');
  });

  it('serves nothing outside the web folder', async () => {
    const { host } = await boot();
    for (const path of ['/../state.json', '/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2f..%2fx']) {
      const port = (host.app.server.address() as AddressInfo).port;
      const res = await host.app.inject({ url: path, headers: { host: `127.0.0.1:${port}` } });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
    }
  });
});

describe('local control socket', () => {
  it('is private to its user and is the only source of pairing codes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kosher-ctl-'));
    const store = StateStore.open(dir);
    const { host, pair } = await boot({ store });
    expect(await sendCommand(dir, { command: 'pair' })).toBeNull();
    const server = await serveControl(dir, (c) => runCommand(host, store, c));
    try {
      expect(statSync(join(dir, 'control.sock')).mode & 0o777).toBe(0o600);
      await expect(serveControl(dir, async () => ({ ok: true, lines: [] }))).rejects.toThrow();
      const reply = await sendCommand(dir, { command: 'pair' });
      const code = reply?.ok && reply.lines[0]!.match(/\d{6}/)![0];
      expect((await pair({ code, deviceName: 'x' })).status).toBe(200);
      for (const url of ['http://a.example', 'https://a.example/path', 'nonsense']) {
        expect(await sendCommand(dir, { command: 'set-url', url })).toMatchObject({ ok: false });
      }
      expect(await sendCommand(dir, { command: 'set-url', url: 'https://a.example' })).toMatchObject({ ok: true });
      const ok = await host.app.inject({ url: '/health', headers: { host: 'a.example' } });
      expect(ok.statusCode).toBe(200);
    } finally {
      server.close();
    }
  });

  it('will not pair until a parent PIN exists', async () => {
    const store = StateStore.inMemory();
    const { host } = await boot({ store });
    store.data.pin = null;
    expect(await runCommand(host, store, { command: 'pair' })).toMatchObject({ ok: false });
  });
});
