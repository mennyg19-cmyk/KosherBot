import type { UiSnapshot } from './profile.js';

/**
 * The only things the host can do to the Android side. Anything not listed here (keys, shell
 * commands, intents, installs, file copies) cannot be reached from a phone because it has no code.
 */
export interface DeviceBridge {
  snapshot(): Promise<UiSnapshot>;
  screenshot(): Promise<Buffer>;
  tap(x: number, y: number): Promise<void>;
  typeText(text: string): Promise<void>;
  canType(text: string): boolean;
}
