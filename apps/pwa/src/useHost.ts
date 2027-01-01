import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatState,
  HostStatus,
  ServerMessage,
  StreamFrame,
  ClientMessage,
} from '@kosher-bot/shared';

const TOKEN_KEY = 'kosher_session_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function storeToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

export interface HostState {
  connected: boolean;
  status: HostStatus | null;
  chat: ChatState | null;
  streamFrame: StreamFrame | null;
  role: 'user' | 'admin';
  lastError: string | null;
}

export function useHost(enabled: boolean) {
  const wsRef = useRef<WebSocket | null>(null);
  const [state, setState] = useState<HostState>({
    connected: false,
    status: null,
    chat: null,
    streamFrame: null,
    role: 'user',
    lastError: null,
  });

  const send = useCallback((msg: ClientMessage) => {
    wsRef.current?.send(JSON.stringify(msg));
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const token = getStoredToken();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = token
      ? `${proto}://${location.host}/api/ws?token=${encodeURIComponent(token)}`
      : `${proto}://${location.host}/api/ws`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setState((s) => ({ ...s, connected: true, lastError: null }));
      if (token) {
        /* Token sent via REST pairing; reconnect uses Authorization header — upgrade via query in demo */
      }
      send({ type: 'ping' });
    };

    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as ServerMessage | { type: 'pong' };
      if (msg.type === 'pong') return;
      if (msg.type === 'pairing_success') {
        storeToken(msg.sessionToken);
      }
      if (msg.type === 'host_status') {
        setState((s) => ({ ...s, status: msg }));
      }
      if (msg.type === 'chat_state') {
        setState((s) => ({ ...s, chat: msg }));
      }
      if (msg.type === 'stream_frame') {
        setState((s) => ({ ...s, streamFrame: msg }));
      }
      if (msg.type === 'admin_pin_result' && msg.ok) {
        setState((s) => ({ ...s, role: msg.role }));
      }
      if (msg.type === 'pairing_failure') {
        setState((s) => ({ ...s, lastError: msg.reason }));
      }
    };

    ws.onclose = () => {
      setState((s) => ({ ...s, connected: false }));
    };

    return () => {
      ws.close();
    };
  }, [enabled, send]);

  return { state, send };
}

export async function pairWithCode(code: string, deviceName: string) {
  const res = await fetch('/api/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, deviceName }),
  });
  if (!res.ok) throw new Error('Pairing failed');
  const data = (await res.json()) as { sessionToken: string };
  storeToken(data.sessionToken);
  return data.sessionToken;
}

export async function fetchPairingCode() {
  const res = await fetch('/api/pairing');
  return (await res.json()) as { code: string; hostName: string };
}