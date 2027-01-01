import { useEffect, useState } from 'react';
import type { ChatMessage } from '@kosher-bot/shared';
import {
  useHost,
  getStoredToken,
  pairWithCode,
  storeToken,
} from './useHost';

type Tab = 'chat' | 'stream' | 'admin';

export function App() {
  const token = getStoredToken();
  const [paired, setPaired] = useState(!!token);
  const [pairCode, setPairCode] = useState('');
  const [tab, setTab] = useState<Tab>('chat');
  const [draft, setDraft] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [blocklist, setBlocklist] = useState('');
  const { state, send } = useHost(paired);

  useEffect(() => {
    if (tab === 'stream' && paired) {
      send({ type: 'subscribe_stream', enabled: true });
    }
  }, [tab, paired, send]);

  const onPair = async () => {
    try {
      await pairWithCode(pairCode.trim(), 'iPhone');
      setPaired(true);
      location.reload();
    } catch {
      alert('Invalid pairing code. Check the code on your home PC.');
    }
  };

  const onSend = () => {
    const text = draft.trim();
    if (!text) return;
    send({
      type: 'client_input',
      sessionId: 'local',
      input: { type: 'ui_text', text },
    });
    setDraft('');
  };

  const onChoice = (choiceId: string) => {
    send({
      type: 'client_input',
      sessionId: 'local',
      input: { type: 'ui_choice', choiceId },
    });
  };

  if (!paired) {
    return (
      <div className="app">
        <header className="header">
          <img src="/icon.svg" alt="" />
          <div className="header-titles">
            <h1>Kosher Bot</h1>
            <p>for Grok Bot</p>
          </div>
        </header>
        <PairingScreen pairCode={pairCode} setPairCode={setPairCode} onPair={onPair} />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="header">
        <img src="/icon.svg" alt="" />
        <div className="header-titles">
          <h1>Kosher Bot</h1>
          <p>for Grok Bot</p>
        </div>
        <span className="status-pill">
          {state.connected ? state.status?.mode ?? '…' : 'offline'}
        </span>
      </header>

      <div className="tabs">
        <button
          type="button"
          className={`tab ${tab === 'chat' ? 'active' : ''}`}
          onClick={() => setTab('chat')}
        >
          Chat
        </button>
        <button
          type="button"
          className={`tab ${tab === 'stream' ? 'active' : ''}`}
          onClick={() => setTab('stream')}
        >
          Stream
        </button>
        <button
          type="button"
          className={`tab ${tab === 'admin' ? 'active' : ''}`}
          onClick={() => setTab('admin')}
        >
          Admin
        </button>
      </div>

      {tab === 'chat' && (
        <>
          <div className="chat">
            {(state.chat?.messages ?? []).map((m) => (
              <MessageBubble key={m.id} message={m} onChoice={onChoice} />
            ))}
            {!state.chat?.messages?.length && (
              <p className="muted">Waiting for safe messages from the host…</p>
            )}
          </div>
          <div className="input-bar">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message"
              onKeyDown={(e) => e.key === 'Enter' && onSend()}
            />
            <button type="button" onClick={onSend}>
              Send
            </button>
          </div>
        </>
      )}

      {tab === 'stream' && (
        <div className="stream-view">
          {state.streamFrame ? (
            <img
              src={`data:${state.streamFrame.mimeType};base64,${state.streamFrame.dataBase64}`}
              alt="Filtered live screen"
            />
          ) : (
            <p className="muted">Stream activates for sign-in, vault, and unsupported UI.</p>
          )}
        </div>
      )}

      {tab === 'admin' && (
        <AdminScreen
          adminPin={adminPin}
          setAdminPin={setAdminPin}
          blocklist={blocklist}
          setBlocklist={setBlocklist}
          role={state.role}
          onUnlock={() => send({ type: 'admin_pin', pin: adminPin })}
          onSaveBlocklist={() =>
            send({
              type: 'blocklist_update',
              entries: blocklist.split('\n').map((l) => l.trim()).filter(Boolean),
            })
          }
          onLogout={() => {
            storeToken(null);
            location.reload();
          }}
        />
      )}
    </div>
  );
}

function MessageBubble({
  message,
  onChoice,
}: {
  message: ChatMessage;
  onChoice: (id: string) => void;
}) {
  return (
    <div
      className={`bubble ${message.role === 'user' ? 'user' : 'assistant'} ${
        message.blocked ? 'blocked' : ''
      }`}
    >
      {message.text}
      {message.choices && (
        <div className="choices">
          {message.choices.map((c) => (
            <button
              key={c.id}
              type="button"
              className="choice"
              disabled={!c.safe}
              onClick={() => onChoice(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PairingScreen({
  pairCode,
  setPairCode,
  onPair,
}: {
  pairCode: string;
  setPairCode: (v: string) => void;
  onPair: () => void;
}) {
  return (
    <p className="pairing">
      <span className="muted">
        Enter the 6-digit pairing code shown on your Kosher Bot home PC (or in demo mode, use the
        code from the terminal).
      </span>
      <input
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="Pairing code"
        value={pairCode}
        onChange={(e) => setPairCode(e.target.value)}
      />
      <button type="button" className="primary" onClick={onPair}>
        Pair securely
      </button>
    </p>
  );
}

function AdminScreen({
  adminPin,
  setAdminPin,
  blocklist,
  setBlocklist,
  role,
  onUnlock,
  onSaveBlocklist,
  onLogout,
}: {
  adminPin: string;
  setAdminPin: (v: string) => void;
  blocklist: string;
  setBlocklist: (v: string) => void;
  role: 'user' | 'admin';
  onUnlock: () => void;
  onSaveBlocklist: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="admin">
      <p className="muted">Parent / admin mode requires the PIN set on the host.</p>
      <input
        type="password"
        inputMode="numeric"
        placeholder="Admin PIN"
        value={adminPin}
        onChange={(e) => setAdminPin(e.target.value)}
      />
      <button type="button" className="primary" onClick={onUnlock}>
        Unlock
      </button>
      {role === 'admin' && (
        <>
          <h3>Blocked keywords (one per line)</h3>
          <textarea
            rows={8}
            value={blocklist}
            onChange={(e) => setBlocklist(e.target.value)}
            placeholder="murder&#10;porn"
          />
          <button type="button" className="primary" onClick={onSaveBlocklist}>
            Save blocklist
          </button>
        </>
      )}
      <button type="button" style={{ marginTop: 16 }} onClick={onLogout}>
        Forget this device
      </button>
    </div>
  );
}