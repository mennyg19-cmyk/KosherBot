import { useEffect, useRef, useState } from 'react';
import { MicIcon, PlusIcon, SendIcon } from './icons';
import type { HostView } from './useHost';

const REASONS: Record<NonNullable<HostView['lastInput']['reason']>, string> = {
  blocked_by_filter: 'That was not sent. It has something Kosher Bot does not allow.',
  stream_locked: 'The live screen is locked.',
  not_on_chat_screen: 'The app is showing something else right now, so nothing was sent.',
  stale_screen: 'The screen just changed. Look again, then tap.',
  unsupported_characters: 'Only English letters, numbers and punctuation can be typed for now.',
  device_unavailable: 'The app at home is not responding.',
};

interface Props {
  placeholder: string;
  lastInput: HostView['lastInput'];
  disabled?: boolean;
  onSend: (text: string) => void;
  actions: { label: string; run: () => void }[];
}

/** The pill at the bottom. Text stays in it until the host says it went through. */
export function Composer({ placeholder, lastInput, disabled, onSend, actions }: Props) {
  const [draft, setDraft] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [notice, setNotice] = useState('');
  const [menu, setMenu] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const seen = useRef(lastInput.n);

  useEffect(() => {
    if (lastInput.n === seen.current) return;
    seen.current = lastInput.n;
    setNotice(lastInput.reason ? REASONS[lastInput.reason] : '');
    if (waiting && lastInput.ok) setDraft('');
    setWaiting(false);
  }, [lastInput, waiting]);

  useEffect(() => {
    if (disabled) setWaiting(false);
  }, [disabled]);

  const submit = () => {
    const text = draft.trim();
    if (!text || waiting || disabled) return;
    setNotice('');
    setWaiting(true);
    onSend(text);
  };
  const paste = async () => {
    setMenu(false);
    try {
      const text = await navigator.clipboard.readText();
      setDraft((d) => (d + text).slice(0, 2000));
      field.current?.focus();
    } catch {
      setNotice('Press and hold in the box to paste.');
    }
  };

  return (
    <div className="composer">
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {menu && (
        <div className="popup">
          <button type="button" onClick={paste}>
            Paste
          </button>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => {
                setMenu(false);
                a.run();
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
      <form
        className="pill"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <button
          type="button"
          aria-label="More"
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
        >
          <PlusIcon />
        </button>
        <input
          ref={field}
          value={draft}
          maxLength={2000}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="send"
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
        />
        {draft.trim() ? (
          <button
            type="submit"
            className="send"
            aria-label="Send"
            disabled={waiting || disabled}
          >
            <SendIcon />
          </button>
        ) : (
          // Opens the keyboard, where the iPhone's own dictation key is.
          <button type="button" aria-label="Dictate" onClick={() => field.current?.focus()}>
            <MicIcon />
          </button>
        )}
      </form>
    </div>
  );
}
