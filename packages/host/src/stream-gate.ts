import type { ScreenKind } from '@kosher-bot/shared';

const OPENS_STREAM = new Set<ScreenKind>(['sign_in', 'approval', 'vault', 'permission', 'unknown']);

type GateState =
  | { open: false }
  | { open: true; reason: 'app_screen'; lastUsed: number }
  | {
      open: true;
      reason: 'admin';
      owner: string;
      openedAt: number;
      lastUsed: number;
      leftChat: boolean;
    };

export interface StreamGateOptions {
  idleMs: number;
  adminMaxMs: number;
  now?: () => number;
}

/**
 * The lock on the live screen. Shut unless the app is showing something chat cannot, or a parent
 * opened it, and it shuts itself again. The relay asks this class before it takes a screenshot,
 * before it sends one and before it passes on a tap; the phone has no say.
 */
export class StreamGate {
  private state: GateState = { open: false };
  private current: ScreenKind = 'unavailable';
  /** The screen that was showing when the gate shut early; it does not reopen for that one. */
  private dismissed: ScreenKind | null = null;
  private generation = 0;
  private now: () => number;

  constructor(private opts: StreamGateOptions) {
    this.now = opts.now ?? Date.now;
  }

  /** Changes every time the gate opens or shuts, so work begun before a change can be dropped. */
  get epoch(): number {
    return this.generation;
  }

  get screen(): ScreenKind {
    return this.current;
  }

  get isOpen(): boolean {
    this.expire();
    return this.state.open;
  }

  get reason(): 'app_screen' | 'admin' | null {
    return this.isOpen && this.state.open ? this.state.reason : null;
  }

  get canResume(): boolean {
    return !this.isOpen && OPENS_STREAM.has(this.current);
  }

  /** A parent-opened stream belongs to the phone where the PIN was entered. */
  canView(clientId: string): boolean {
    if (!this.isOpen || !this.state.open) return false;
    return this.state.reason === 'app_screen' || this.state.owner === clientId;
  }

  observe(screen: ScreenKind): void {
    this.expire();
    this.current = screen;
    if (screen !== this.dismissed) this.dismissed = null;

    if (this.state.open && this.state.reason === 'admin') {
      if (screen === 'unavailable') this.shut();
      else if (screen !== 'chat') this.state.leftChat = true;
      else if (this.state.leftChat) this.shut();
      return;
    }
    if (!OPENS_STREAM.has(screen)) {
      if (this.state.open) this.shut();
    } else if (!this.state.open && this.dismissed === null) {
      this.state = { open: true, reason: 'app_screen', lastUsed: this.now() };
      this.generation++;
    }
  }

  openForAdmin(clientId: string): void {
    const at = this.now();
    this.state = {
      open: true,
      reason: 'admin',
      owner: clientId,
      openedAt: at,
      lastUsed: at,
      leftChat: this.current !== 'chat' && this.current !== 'unavailable',
    };
    this.generation++;
  }

  /** Reopens after the idle lock, only while a screen that needs it is still showing. */
  resume(): boolean {
    if (!this.canResume) return false;
    this.dismissed = null;
    this.observe(this.current);
    return true;
  }

  /** Call when a permitted tap or text goes through. */
  touch(): void {
    if (this.state.open) this.state.lastUsed = this.now();
  }

  lock(): void {
    if (!this.state.open) return;
    this.dismissed = this.current;
    this.shut();
  }

  /** The parent's phone disconnected or its admin access ran out. */
  releaseAdmin(clientId: string): void {
    if (this.state.open && this.state.reason === 'admin' && this.state.owner === clientId) {
      this.lock();
    }
  }

  private expire(): void {
    if (!this.state.open) return;
    const at = this.now();
    const idle = at - this.state.lastUsed >= this.opts.idleMs;
    const tooLong =
      this.state.reason === 'admin' && at - this.state.openedAt >= this.opts.adminMaxMs;
    if (idle || tooLong) this.lock();
  }

  private shut(): void {
    this.state = { open: false };
    this.generation++;
  }
}
