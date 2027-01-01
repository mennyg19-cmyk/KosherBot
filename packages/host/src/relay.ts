import { randomUUID } from 'node:crypto';
import type { FilterPipeline, FrameFilter } from '@kosher-bot/filter';
import type {
  ChatMessage,
  ClientInput,
  InputRejection,
  ScreenKind,
  ServerMessage,
} from '@kosher-bot/shared';
import type { DeviceBridge } from './device-bridge.js';
import type { FilterLog } from './filter-log.js';
import {
  classifyScreen,
  extractChat,
  flatten,
  matches,
  type AppProfile,
  type Bounds,
  type RawMessage,
  type UiSnapshot,
} from './profile.js';
import type { StreamGate } from './stream-gate.js';

export interface RelayClient {
  id: string;
  wantsStream: boolean;
  send(msg: ServerMessage): void;
}

export interface RelayOptions {
  mode: 'live' | 'demo';
  bridge: DeviceBridge;
  profile: AppProfile;
  filter: FilterPipeline;
  frameFilter: FrameFilter;
  gate: StreamGate;
  log: FilterLog;
}

/** Reading the screen fails now and then during animations; this many in a row means trouble. */
const FAILURES_BEFORE_LOCK = 3;
const MAX_MESSAGES = 60;
const CACHE_SIZE = 2000;
/** Shorter messages are also checked together, in case a word is spread across several. */
const SHORT_MESSAGE = 12;

const centre = (b: Bounds): [number, number] => [
  Math.round(b.x + b.width / 2),
  Math.round(b.y + b.height / 2),
];

/**
 * Moves content between the emulator and the phones. Every message, label and picture sent to a
 * phone is produced here, after filtering, and every action on the emulator starts here.
 */
export class Relay {
  private clients = new Set<RelayClient>();
  private busy: Promise<unknown> = Promise.resolve();
  private failures = 0;
  private connected = false;
  private chat: ServerMessage | null = null;
  private chatJson = '';
  private lockJson = '';
  private frames: { id: string; epoch: number; width: number; height: number }[] = [];
  private verdicts = new Map<string, boolean>();

  constructor(private opts: RelayOptions) {}

  get profile(): AppProfile {
    return this.opts.profile;
  }

  get hasClients(): boolean {
    return this.clients.size > 0;
  }

  addClient(client: RelayClient): void {
    this.clients.add(client);
    client.send(this.status());
    client.send(this.lockMessage(client));
    if (this.chat) client.send(this.chat);
  }

  removeClient(client: RelayClient): void {
    this.clients.delete(client);
    this.opts.gate.releaseAdmin(client.id);
    if (this.clients.size === 0) this.opts.gate.observe('unavailable');
    this.announceLock();
  }

  setProfile(profile: AppProfile): void {
    this.opts.profile = profile;
    this.opts.gate.observe('unavailable');
    this.chat = { type: 'chat_state', profileId: profile.id, messages: [] };
    this.chatJson = '';
    this.broadcast(this.chat);
    this.broadcast(this.status());
    this.announceLock();
  }

  /** Call after the word list changes, so nothing approved under the old list is reused. */
  forgetVerdicts(): void {
    this.verdicts.clear();
    this.chatJson = '';
  }

  /** One round: read the screen, update the lock, then send whatever is allowed. */
  async tick(): Promise<void> {
    if (!this.hasClients) return;
    const snapshot = await this.exclusive(() => this.observe());
    this.announceLock();
    if (snapshot && this.opts.gate.screen === 'chat') await this.sendChat(snapshot);
    await this.sendFrame();
  }

  announceLock(): void {
    for (const c of this.clients) if (!this.opts.gate.canView(c.id)) c.wantsStream = false;
    const { gate } = this.opts;
    const json = JSON.stringify([gate.epoch, gate.isOpen, gate.screen, gate.canResume]);
    if (json === this.lockJson) return;
    this.lockJson = json;
    // A tap aimed at the previous screen must not land on this one.
    this.frames = [];
    for (const c of this.clients) c.send(this.lockMessage(c));
  }

  /** Returns why the input was refused, or null when it was carried out. */
  async handleInput(client: RelayClient, input: ClientInput): Promise<InputRejection | null> {
    try {
      switch (input.type) {
        case 'ui_tap':
          return await this.tapScreen(client, input);
        case 'ui_text':
          return input.target === 'screen'
            ? await this.typeOnScreen(client, input.text)
            : await this.sendMessage(input.text);
        case 'ui_choice':
          return await this.pressChoice(input.choiceId);
      }
    } catch {
      return 'device_unavailable';
    } finally {
      this.announceLock();
    }
  }

  private tapScreen(client: RelayClient, input: { frameId: string; x: number; y: number }) {
    return this.exclusive(async (): Promise<InputRejection | null> => {
      const { gate, bridge } = this.opts;
      if (!gate.canView(client.id)) return 'stream_locked';
      // Only a picture the user was actually shown may be tapped, so nothing is approved blind.
      const frame = this.frames.find((f) => f.id === input.frameId && f.epoch === gate.epoch);
      if (!frame) return 'stale_screen';
      gate.touch();
      await bridge.tap(
        Math.min(frame.width - 1, Math.floor(input.x * frame.width)),
        Math.min(frame.height - 1, Math.floor(input.y * frame.height)),
      );
      return null;
    });
  }

  private async typeOnScreen(client: RelayClient, text: string): Promise<InputRejection | null> {
    const { gate, bridge, filter, log } = this.opts;
    if (!gate.canView(client.id)) return 'stream_locked';
    if (!bridge.canType(text)) return 'unsupported_characters';
    const checked = await filter.filterText(text, { localOnly: true });
    if (!checked.safe) {
      log.blocked('inbound', checked.layers);
      return 'blocked_by_filter';
    }
    return this.exclusive(async () => {
      if (!gate.canView(client.id)) return 'stream_locked';
      gate.touch();
      await bridge.typeText(text);
      return null;
    });
  }

  private async sendMessage(text: string): Promise<InputRejection | null> {
    const { bridge, filter, log } = this.opts;
    if (!bridge.canType(text)) return 'unsupported_characters';
    const checked = await filter.filterText(text);
    if (!checked.safe) {
      log.blocked('inbound', checked.layers);
      return 'blocked_by_filter';
    }
    return this.exclusive(async () => {
      const field = await this.findOnChat(this.profile.selectors?.inputField);
      if (!field) return 'not_on_chat_screen';
      await bridge.tap(...centre(field));
      await bridge.typeText(text);
      const send = await this.findOnChat(this.profile.selectors?.sendButton);
      if (!send) return 'not_on_chat_screen';
      await bridge.tap(...centre(send));
      return null;
    });
  }

  private pressChoice(choiceId: string): Promise<InputRejection | null> {
    return this.exclusive(async () => {
      const snapshot = await this.observe();
      if (!snapshot || this.opts.gate.screen !== 'chat') return 'not_on_chat_screen';
      const message = extractChat(this.profile, snapshot).find((m) =>
        m.choices.some((c) => c.id === choiceId),
      );
      const choice = message?.choices.find((c) => c.id === choiceId);
      if (!message || !choice) return 'stale_screen';
      if (!(await this.safeChoices(message)).has(choice)) return 'blocked_by_filter';
      await this.opts.bridge.tap(...centre(choice.bounds));
      return null;
    });
  }

  private async findOnChat(selector: string | undefined): Promise<Bounds | undefined> {
    const snapshot = await this.observe();
    if (!snapshot || this.opts.gate.screen !== 'chat') return undefined;
    return flatten(snapshot.nodes).find((n) => matches(n, selector) && n.bounds)?.bounds;
  }

  private async observe(): Promise<UiSnapshot | null> {
    const { gate, bridge } = this.opts;
    let snapshot: UiSnapshot | null = null;
    let screen: ScreenKind = 'unavailable';
    try {
      snapshot = await bridge.snapshot();
      screen = classifyScreen(this.profile, snapshot);
    } catch {
      snapshot = null;
    }
    this.failures = screen === 'unavailable' ? this.failures + 1 : 0;
    if (this.failures === 0 || this.failures >= FAILURES_BEFORE_LOCK) {
      gate.observe(screen);
      this.setConnected(this.failures === 0);
    }
    return screen === 'unavailable' ? null : snapshot;
  }

  private async sendChat(snapshot: UiSnapshot): Promise<void> {
    const raw = extractChat(this.profile, snapshot).slice(-MAX_MESSAGES);
    const messages: ChatMessage[] = [];
    const spread = await this.spreadAcrossMessages(raw);
    for (const m of raw) {
      const safe = !spread.has(m) && (await this.isSafe(m.text));
      const shown = await this.safeChoices(m);
      const choices = m.choices.map((c) => ({
        id: c.id,
        label: shown.has(c) ? c.label : 'Hidden',
        safe: shown.has(c),
      }));
      messages.push({
        id: m.id,
        role: m.role,
        text: safe ? m.text : 'Hidden by Kosher Bot',
        safe,
        blocked: !safe,
        ...(choices.length ? { choices } : {}),
      });
    }
    const json = JSON.stringify(messages);
    if (json === this.chatJson) return;
    this.chatJson = json;
    this.chat = { type: 'chat_state', profileId: this.profile.id, messages };
    this.broadcast(this.chat);
  }

  /** Labels that are fine alone and also fine read one after another. */
  private async safeChoices(m: RawMessage): Promise<Set<RawMessage['choices'][number]>> {
    const alone = [];
    for (const c of m.choices) if (await this.isSafe(c.label)) alone.push(c);
    return new Set((await this.isSafe(alone.map((c) => c.label).join(' '))) ? alone : []);
  }

  private async spreadAcrossMessages(raw: RawMessage[]): Promise<Set<RawMessage>> {
    const hidden = new Set<RawMessage>();
    let run: RawMessage[] = [];
    const finish = async () => {
      if (run.length > 1 && !(await this.isSafe(run.map((m) => m.text).join('\n')))) {
        run.forEach((m) => hidden.add(m));
      }
      run = [];
    };
    for (const m of raw) {
      if (m.text.length > SHORT_MESSAGE) await finish();
      // One that is hidden anyway must not take its harmless neighbours with it.
      else if (await this.isSafe(m.text)) run.push(m);
    }
    await finish();
    return hidden;
  }

  private async isSafe(text: string): Promise<boolean> {
    const known = this.verdicts.get(text);
    if (known !== undefined) return known;
    const result = await this.opts.filter.filterText(text);
    if (!result.safe) this.opts.log.blocked('outbound', result.layers);
    // A failed check is retried next time rather than remembered.
    if (!result.layers.some((l) => l.detail === 'error')) {
      if (this.verdicts.size >= CACHE_SIZE) this.verdicts.clear();
      this.verdicts.set(text, result.safe);
    }
    return result.safe;
  }

  private async sendFrame(): Promise<void> {
    const { gate, bridge, frameFilter, log } = this.opts;
    const viewers = () => [...this.clients].filter((c) => c.wantsStream && gate.canView(c.id));
    if (this.failures > 0 || viewers().length === 0) return;
    const epoch = gate.epoch;

    let screenshot: Buffer;
    try {
      screenshot = await this.exclusive(() => bridge.screenshot());
    } catch {
      return;
    }
    const result = await frameFilter.filter(screenshot);
    // Filtering takes around a second. If the lock moved meanwhile, the picture is thrown away.
    if (gate.epoch !== epoch || !gate.isOpen) return;

    const frameId = randomUUID();
    if (!result.safe) {
      this.frames = [];
      log.blocked('outbound', result.layers);
      for (const c of viewers()) c.send({ type: 'stream_frame', frameId, hidden: result.reason });
      return;
    }
    this.frames = [{ id: frameId, epoch, ...result.source }, ...this.frames].slice(0, 2);
    const image = {
      mimeType: 'image/jpeg' as const,
      dataBase64: result.jpeg.toString('base64'),
      width: result.width,
      height: result.height,
    };
    for (const c of viewers()) c.send({ type: 'stream_frame', frameId, image });
  }

  private setConnected(connected: boolean): void {
    if (connected === this.connected) return;
    this.connected = connected;
    this.broadcast(this.status());
  }

  private status(): ServerMessage {
    return {
      type: 'host_status',
      mode: this.opts.mode,
      profileId: this.profile.id,
      emulatorConnected: this.connected,
      imageSafetyReady: this.opts.frameFilter.ready,
    };
  }

  private lockMessage(client: RelayClient): ServerMessage {
    const { gate } = this.opts;
    const open = gate.canView(client.id);
    return {
      type: 'stream_lock',
      locked: !open,
      reason: open ? gate.reason : null,
      screen: gate.screen,
      canResume: gate.canResume,
    };
  }

  private broadcast(msg: ServerMessage): void {
    for (const c of this.clients) c.send(msg);
  }

  /** The device does one thing at a time, so a tap cannot land between a check and its action. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = this.busy.then(work);
    this.busy = result.catch(() => {});
    return result;
  }
}
