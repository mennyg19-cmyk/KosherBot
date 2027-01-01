/** Wire protocol between Kosher Bot host and PWA client. */

export const PROTOCOL_VERSION = 2;

export type FilterVerdict = 'allow' | 'block' | 'blur';

/** Internal to the host. `detail` must never be sent to a client or logged with message text. */
export interface FilterLayerResult {
  layer: string;
  verdict: FilterVerdict;
  detail?: string;
}

export interface ChatChoice {
  id: string;
  label: string;
  safe: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  safe: boolean;
  blocked?: boolean;
  choices?: ChatChoice[];
}

/**
 * What the host believes is on the emulator screen.
 * `foreign` is another app; `unavailable` means the screen could not be read.
 */
export type ScreenKind =
  | 'chat'
  | 'sign_in'
  | 'approval'
  | 'vault'
  | 'permission'
  | 'unknown'
  | 'foreign'
  | 'unavailable';

export type FrameHiddenReason = 'unsafe_content' | 'safety_check_unavailable';

export interface FilterLogEntry {
  id: string;
  at: string;
  direction: 'inbound' | 'outbound';
  verdict: FilterVerdict;
  /** Names of the layers that objected. Message text is never stored. */
  layers: string[];
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface ProfileInfo {
  id: string;
  displayName: string;
  mode: 'chat' | 'stream-only';
}

export interface StreamLock {
  type: 'stream_lock';
  locked: boolean;
  /** Why the stream is open; null while locked. */
  reason: 'app_screen' | 'admin' | null;
  screen: ScreenKind;
  /** Locked by the idle timer while a screen that needs the stream is still showing. */
  canResume: boolean;
}

export type ServerMessage =
  | {
      type: 'auth_ok';
      hostName: string;
      expiresAt: string;
      /** Present when the token was rotated; replaces the stored one. */
      sessionToken?: string;
    }
  | { type: 'auth_failed' }
  | { type: 'pong' }
  | {
      type: 'host_status';
      mode: 'live' | 'demo';
      profileId: string;
      emulatorConnected: boolean;
      imageSafetyReady: boolean;
    }
  | { type: 'chat_state'; profileId: string; messages: ChatMessage[] }
  | StreamLock
  | StreamFrame
  | { type: 'input_result'; ok: boolean; reason?: InputRejection }
  | { type: 'admin_result'; ok: boolean; retryAfterSeconds?: number }
  | AdminState
  | { type: 'admin_expired' };

export interface StreamFrame {
  type: 'stream_frame';
  frameId: string;
  /** Absent when the frame was hidden; the host never sends the bytes of a hidden frame. */
  image?: { mimeType: 'image/jpeg'; dataBase64: string; width: number; height: number };
  hidden?: FrameHiddenReason;
}

export type InputRejection =
  | 'blocked_by_filter'
  | 'stream_locked'
  | 'not_on_chat_screen'
  | 'stale_screen'
  | 'unsupported_characters'
  | 'device_unavailable';

export interface AdminState {
  type: 'admin_state';
  expiresAt: string;
  /** Words added by the parent on top of the built-in list. */
  blocklist: string[];
  builtInCount: number;
  devices: DeviceInfo[];
  profiles: ProfileInfo[];
  activeProfileId: string;
  log: FilterLogEntry[];
}

/** Everything a phone may ask the emulator to do. There is deliberately no key, shell or intent input. */
export type ClientInput =
  | { type: 'ui_tap'; frameId: string; x: number; y: number }
  | { type: 'ui_text'; target: 'chat' | 'screen'; text: string }
  | { type: 'ui_choice'; choiceId: string };

export type ClientMessage =
  | { type: 'auth'; token: string }
  | { type: 'ping' }
  | { type: 'client_input'; input: ClientInput }
  | { type: 'subscribe_stream'; enabled: boolean }
  | { type: 'resume_stream' }
  | { type: 'lock_stream' }
  | { type: 'forget_device' }
  | { type: 'admin_pin'; pin: string }
  | { type: 'admin_lock' }
  | { type: 'admin_unlock_stream' }
  | { type: 'admin_refresh' }
  | { type: 'blocklist_update'; entries: string[] }
  | { type: 'revoke_device'; deviceId: string }
  | { type: 'select_profile'; profileId: string };

export interface PairRequest {
  code: string;
  deviceName: string;
}

export interface PairResponse {
  sessionToken: string;
  expiresAt: string;
  hostName: string;
}
