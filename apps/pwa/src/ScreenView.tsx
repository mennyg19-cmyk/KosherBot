import type { MouseEvent } from 'react';
import type { Send } from './App';
import { Composer } from './Composer';
import type { HostView } from './useHost';

export function ScreenView({
  view,
  send,
  onParent,
}: {
  view: HostView;
  send: Send;
  onParent: () => void;
}) {
  const { lock, frame } = view;
  if (!lock || lock.locked) {
    return (
      <main className="centred">
        <h2>The live screen is locked</h2>
        {lock?.canResume ? (
          <>
            <p>It closed because nothing was happening. The app is still waiting for you.</p>
            <button
              type="button"
              className="primary"
              onClick={() => send({ type: 'resume_stream' })}
            >
              Open it again
            </button>
          </>
        ) : (
          <>
            <p>
              It opens by itself when the app shows something the chat cannot, like a sign-in or an
              approval. A parent can also open it with the PIN.
            </p>
            <button type="button" className="choice" onClick={onParent}>
              Parent controls
            </button>
          </>
        )}
      </main>
    );
  }

  const onTap = (e: MouseEvent<HTMLImageElement>) => {
    if (!frame?.image) return;
    const box = e.currentTarget.getBoundingClientRect();
    const fraction = (at: number, from: number, size: number) =>
      Math.min(1, Math.max(0, (at - from) / size));
    send({
      type: 'client_input',
      input: {
        type: 'ui_tap',
        frameId: frame.frameId,
        x: fraction(e.clientX, box.left, box.width),
        y: fraction(e.clientY, box.top, box.height),
      },
    });
  };

  return (
    <>
      <main className="screen">
        {frame?.image ? (
          <img
            src={`data:${frame.image.mimeType};base64,${frame.image.dataBase64}`}
            width={frame.image.width}
            height={frame.image.height}
            alt="Live screen of the app at home. Tap to press."
            draggable={false}
            onClick={onTap}
          />
        ) : (
          <p className="hint">
            {frame?.hidden === 'unsafe_content'
              ? 'This screen is hidden because it has something Kosher Bot does not allow.'
              : frame?.hidden
                ? 'This screen is hidden because the picture safety check is not working. Ask whoever set up the PC.'
                : 'Checking the screen…'}
          </p>
        )}
      </main>
      <Composer
        placeholder="Type into the app"
        lastInput={view.lastInput}
        disabled={!view.connected}
        onSend={(text) =>
          send({ type: 'client_input', input: { type: 'ui_text', target: 'screen', text } })
        }
        actions={[{ label: 'Lock live screen', run: () => send({ type: 'lock_stream' }) }]}
      />
    </>
  );
}
