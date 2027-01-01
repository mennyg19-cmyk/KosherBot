import { useState } from 'react';
import type { Send } from './App';
import type { HostView } from './useHost';

const LAYER_NAMES: Record<string, string> = {
  keywords: 'blocked word',
  local_heuristic: 'blocked phrase',
  http_moderation: 'moderation service',
  ocr: 'words in a picture',
  nudenet: 'picture check',
  clip: 'picture check',
  image_checks: 'picture check not working',
  pipeline: 'text check not working',
};

export function ParentView({ view, send }: { view: HostView; send: Send }) {
  const [pin, setPin] = useState('');
  const [word, setWord] = useState('');
  const { admin } = view;

  if (!admin) {
    return (
      <main className="centred">
        <h2>Parent controls</h2>
        <p>Enter the parent PIN chosen on the home PC.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send({ type: 'admin_pin', pin });
            setPin('');
          }}
        >
          <input
            className="code"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            aria-label="Parent PIN"
            maxLength={12}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
          {view.adminError && (
            <p className="error" role="alert">
              {view.adminError}
            </p>
          )}
          <button type="submit" className="primary" disabled={pin.length < 6 || !view.connected}>
            Unlock
          </button>
        </form>
      </main>
    );
  }

  const saveWords = (entries: string[]) => send({ type: 'blocklist_update', entries });

  return (
    <main className="settings">
      <section>
        <h2>Live screen</h2>
        <p>Opens on this phone only. It locks after a short time without a tap.</p>
        <button
          type="button"
          className="primary"
          onClick={() => send({ type: 'admin_unlock_stream' })}
        >
          Open live screen
        </button>
      </section>

      <section>
        <h2>Blocked words</h2>
        <p>
          {admin.builtInCount} words are always blocked. Add your own here. Words of four letters
          or fewer match only on their own.
        </p>
        <form
          className="inline"
          onSubmit={(e) => {
            e.preventDefault();
            const next = word.trim();
            if (next.length < 2) return;
            saveWords([...admin.blocklist, next]);
            setWord('');
          }}
        >
          <input
            aria-label="Word to block"
            placeholder="Add a word"
            maxLength={60}
            autoCapitalize="none"
            value={word}
            onChange={(e) => setWord(e.target.value)}
          />
          <button type="submit" className="choice">
            Add
          </button>
        </form>
        <ul>
          {admin.blocklist.map((w) => (
            <li key={w}>
              {w}
              <button
                type="button"
                className="link"
                aria-label={`Remove ${w}`}
                onClick={() => saveWords(admin.blocklist.filter((x) => x !== w))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>App</h2>
        <select
          aria-label="App"
          value={admin.activeProfileId}
          onChange={(e) => send({ type: 'select_profile', profileId: e.target.value })}
        >
          {admin.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.displayName}
            </option>
          ))}
        </select>
      </section>

      <section>
        <h2>Paired phones</h2>
        <ul>
          {admin.devices.map((d) => (
            <li key={d.id}>
              <span>
                {d.name}
                <small>
                  {d.current
                    ? 'This phone'
                    : `Last used ${new Date(d.lastSeenAt).toLocaleDateString()}`}
                </small>
              </span>
              {!d.current && (
                <button
                  type="button"
                  className="link"
                  onClick={() => send({ type: 'revoke_device', deviceId: d.id })}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Recently blocked</h2>
        <p>Shows when something was blocked and why, never what it said.</p>
        <ul>
          {admin.log.map((e) => (
            <li key={e.id}>
              <span>
                {e.direction === 'inbound' ? 'Typed on a phone' : 'From the app'}
                <small>
                  {[...new Set(e.layers.map((l) => LAYER_NAMES[l] ?? l))].join(', ')}
                </small>
              </span>
              <time>{new Date(e.at).toLocaleTimeString([], { timeStyle: 'short' })}</time>
            </li>
          ))}
          {admin.log.length === 0 && <li>Nothing yet</li>}
        </ul>
        <button type="button" className="choice" onClick={() => send({ type: 'admin_refresh' })}>
          Refresh
        </button>
      </section>

      <button type="button" className="choice" onClick={() => send({ type: 'admin_lock' })}>
        Lock parent controls
      </button>
    </main>
  );
}
