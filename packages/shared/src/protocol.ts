/** Wire protocol between Kosher Bot host and PWA client. */

export const PROTOCOL_VERSION = 1;

export type ClientRole = 'user' | 'admin';

export interface PairingChallenge {
  type: 'pairing_challenge';
  code: string;
  expiresAt: string;
  hostName: string;
}

export interface PairingRequest {
  type: 'pairing_request';
  code: string;
  deviceName: string;
  clientPublicKey?: string;
}

export interface PairingSuccess {
  type: 'pairing_success';
  sessionToken: string;
  expiresAt: string;
  hostName: string;
}

export interface PairingFailure {
  type: 'pairing_failure';
  reason: string;
}

export type FilterVerdict = 'allow' | 'block' | 'redact' | 'blur';

export interface FilterLayerResult {
  layer: string;
  verdict: FilterVerdict;
  detail?: string;
}

export interface FilteredTextPayload {
  type: 'filtered_text';
  direction: 'inbound' | 'outbound';
  originalHash: string;
  text: string;
  safe: boolean;
  layers: FilterLayerResult[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  safe: boolean;
  blocked?: boolean;
  timestamp: string;
  choices?: ChatChoice[];
}

export interface ChatChoice {
  id: string;
  label: string;
  safe: boolean;
}

export interface ChatState {
  type: 'chat_state';
  profileId: string;
  messages: ChatMessage[];
}

export interface StreamFrame {
  type: 'stream_frame';
  frameId: string;
  mimeType: 'image/jpeg' | 'image/png';
  /** Base64 payload; may be blurred regions applied server-side in production */
  dataBase64: string;
  safe: boolean;
  capturedAt: string;
}

export interface UiTap {
  type: 'ui_tap';
  x: number;
  y: number;
  relative?: boolean;
}

export interface UiText {
  type: 'ui_text';
  text: string;
}

export interface UiChoiceTap {
  type: 'ui_choice';
  choiceId: string;
}

export type ClientInput = UiTap | UiText | UiChoiceTap;

export interface ClientInputEnvelope {
  type: 'client_input';
  sessionId: string;
  input: ClientInput;
}

export interface AdminPinRequest {
  type: 'admin_pin';
  pin: string;
}

export interface AdminPinResult {
  type: 'admin_pin_result';
  ok: boolean;
  role: ClientRole;
}

export interface BlocklistUpdate {
  type: 'blocklist_update';
  entries: string[];
}

export interface FilterLogEntry {
  id: string;
  at: string;
  direction: 'inbound' | 'outbound';
  verdict: FilterVerdict;
  layers: string[];
  /** Redacted snippet only */
  snippet?: string;
}

export interface FilterLogPage {
  type: 'filter_log';
  entries: FilterLogEntry[];
}

export interface HostStatus {
  type: 'host_status';
  mode: 'live' | 'demo';
  profileId: string;
  emulatorConnected: boolean;
  tunnelHint?: string;
}

export type ServerMessage =
  | PairingChallenge
  | PairingSuccess
  | PairingFailure
  | ChatState
  | StreamFrame
  | FilteredTextPayload
  | AdminPinResult
  | FilterLogPage
  | HostStatus;

export type ClientMessage =
  | PairingRequest
  | ClientInputEnvelope
  | AdminPinRequest
  | BlocklistUpdate
  | { type: 'ping' }
  | { type: 'subscribe_stream'; enabled: boolean }
  | { type: 'select_profile'; profileId: string };