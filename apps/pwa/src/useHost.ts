import type {
  AdminState,
  ClientMessage,
  InputRejection,
  PairResponse,
  ServerMessage,
  StreamLock,
} from '@kosher-bot/shared';
import { useCallback, useEffect, useReducer, useRef } from 'react';

/** The only thing kept on the phone. Messages and pictures live in memory until the app closes. */
const TOKEN_KEY = 'kosher_session_token';

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token: string) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

type Message<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

export interface HostView {
  connected: boolean;
  unpaired: boolean;
  status: Message<'host_status'> | null;
  chat: Message<'chat_state'> | null;
  lock: StreamLock | null;
  frame: Message<'stream_frame'> | null;
  admin: AdminState | null;
  adminError: string | null;
  /** The reply to the last thing sent to the app. `n` tells two equal replies apart. */
  lastInput: { ok: boolean; reason?: InputRejection; n: number };
}

const INITIAL: HostView = {
  connected: false,
  unpaired: false,
  status: null,
  chat: null,
  lock: null,
  frame: null,
  admin: null,
  adminError: null,
  lastInput: { ok: true, n: 0 },
};

type Action = ServerMessage | { type: 'disconnected' | 'hide_frame' | 'reset' };

function reduce(s: HostView, a: Action): HostView {
  switch (a.type) {
    case 'auth_ok':
      return { ...s, connected: true };
    case 'auth_failed':
      return { ...INITIAL, unpaired: true };
    case 'reset':
      return INITIAL;
    case 'disconnected':
      return { ...s, connected: false, lock: null, frame: null, admin: null };
    case 'hide_frame':
      return { ...s, frame: null };
    case 'host_status':
      return { ...s, status: a };
    case 'chat_state':
      return { ...s, chat: a };
    case 'stream_lock':
      return { ...s, lock: a, frame: null };
    case 'stream_frame':
      return { ...s, frame: a };
    case 'input_result':
      return { ...s, lastInput: { ok: a.ok, reason: a.reason, n: s.lastInput.n + 1 } };
    case 'admin_result':
      return { ...s, adminError: a.ok ? null : wrongPin(a.retryAfterSeconds ?? 0) };
    case 'admin_state':
      return { ...s, admin: a };
    case 'admin_expired':
      return { ...s, admin: null };
    case 'pong':
      return s;
  }
}

function wrongPin(seconds: number): string {
  if (seconds <= 0) return 'That PIN is not right.';
  const wait = seconds < 120 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
  return `Too many wrong tries. Wait ${wait}.`;
}

export function useHost(enabled: boolean) {
  const [view, dispatch] = useReducer(reduce, INITIAL);
  const socket = useRef<WebSocket | null>(null);

  const send = useCallback((msg: ClientMessage) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(msg));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    dispatch({ type: 'reset' });
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;

    const connect = () => {
      const token = getToken();
      if (stopped || !token) return;
      const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api/ws`);
      socket.current = ws;
      // The token goes in the first message, never in the address, where logs would record it.
      ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
      ws.onmessage = (event) => {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        if (msg.type === 'auth_ok') {
          delay = 1000;
          if (msg.sessionToken) setToken(msg.sessionToken);
        }
        if (msg.type === 'auth_failed') {
          stopped = true;
          clearToken();
        }
        dispatch(msg);
      };
      ws.onclose = () => {
        if (socket.current !== ws) return;
        dispatch({ type: 'disconnected' });
        if (stopped) return;
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30_000);
      };
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        // Keeps the live screen out of the picture iOS takes for the app switcher.
        dispatch({ type: 'hide_frame' });
      } else if (!stopped && socket.current?.readyState === WebSocket.CLOSED) {
        clearTimeout(retry);
        connect();
      }
    };

    connect();
    const heartbeat = setInterval(() => send({ type: 'ping' }), 25_000);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', onVisibility);
      socket.current?.close();
    };
  }, [enabled, send]);

  return { view, send };
}

export async function pair(code: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch('/api/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, deviceName: 'iPhone' }),
    });
  } catch {
    throw new Error('Your home PC did not answer. Check that it is on.');
  }
  if (res.status === 429) throw new Error('Too many tries. Wait a minute, then try again.');
  if (res.status === 409) throw new Error('Too many phones are paired. Remove one on the PC first.');
  if (res.status === 403) {
    throw new Error('This address is not set up on the PC yet. Run “kosher set-url” there.');
  }
  if (!res.ok) throw new Error('That code did not work. Get a new one on the PC.');
  setToken(((await res.json()) as PairResponse).sessionToken);
}
