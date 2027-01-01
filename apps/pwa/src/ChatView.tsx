import type { ChatMessage } from '@kosher-bot/shared';
import { useEffect, useRef } from 'react';
import type { Send } from './App';
import { Composer } from './Composer';
import type { HostView } from './useHost';

const SCREEN_NAMES: Record<string, string> = {
  sign_in: 'The app needs you to sign in.',
  approval: 'The app is asking for your approval.',
  vault: 'The app is showing the vault.',
  permission: 'The app is asking for a permission.',
  unknown: 'The app is showing something the chat cannot.',
};

export function ChatView({
  view,
  send,
  onScreen,
}: {
  view: HostView;
  send: Send;
  onScreen: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const messages = view.chat?.messages ?? [];
  const last = messages.at(-1)?.id;
  const needsScreen = view.lock && (!view.lock.locked || view.lock.canResume);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [last, messages.length, needsScreen]);

  return (
    <>
      <main className="chat">
        {messages.length === 0 && view.connected && (
          <p className="hint">
            {view.status && !view.status.emulatorConnected
              ? 'Waiting for the app at home to start.'
              : 'Nothing here yet. Say hello below.'}
          </p>
        )}
        {messages.map((m) => (
          <Bubble
            key={m.id}
            message={m}
            onChoice={(choiceId) =>
              send({ type: 'client_input', input: { type: 'ui_choice', choiceId } })
            }
          />
        ))}
        {needsScreen && (
          <div className="card attention">
            <p>{SCREEN_NAMES[view.lock!.screen] ?? 'The live screen is open.'}</p>
            <button
              type="button"
              className="choice"
              onClick={() => {
                if (view.lock!.locked) send({ type: 'resume_stream' });
                onScreen();
              }}
            >
              Open live screen
            </button>
          </div>
        )}
        <div ref={end} className="end" />
      </main>
      <Composer
        placeholder="Message"
        lastInput={view.lastInput}
        disabled={!view.connected}
        onSend={(text) =>
          send({ type: 'client_input', input: { type: 'ui_text', target: 'chat', text } })
        }
        actions={[{ label: 'Live screen', run: onScreen }]}
      />
    </>
  );
}

function Bubble({
  message,
  onChoice,
}: {
  message: ChatMessage;
  onChoice: (id: string) => void;
}) {
  const kind = message.role === 'user' ? 'mine' : 'card';
  return (
    <div className={`row ${kind === 'mine' ? 'right' : ''}`}>
      <div className={`${kind} ${message.blocked ? 'blocked' : ''}`}>
        {message.text.split(/\n{2,}/).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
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
