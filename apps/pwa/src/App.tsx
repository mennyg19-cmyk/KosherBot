import type { ClientMessage } from '@kosher-bot/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { ChatView } from './ChatView';
import { CloseIcon, MenuIcon, ScreenLockedIcon, ScreenOpenIcon } from './icons';
import { PairView } from './PairView';
import { ParentView } from './ParentView';
import { ScreenView } from './ScreenView';
import { clearToken, getToken, useHost } from './useHost';

export type Send = (msg: ClientMessage) => void;
type Page = 'chat' | 'screen' | 'parent';

export function App() {
  const [paired, setPaired] = useState(() => getToken() !== null);
  const { view, send } = useHost(paired);
  const [page, setPage] = useState<Page>('chat');
  const [menuOpen, setMenuOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const unlocked = view.lock?.locked === false;
  const canResume = view.lock?.canResume ?? false;
  const messageCount = view.chat?.messages.length ?? 0;

  useEffect(() => {
    if (view.unpaired) setPaired(false);
  }, [view.unpaired]);

  // The host decides when the live screen opens and shuts; the page just follows.
  useEffect(() => {
    if (unlocked) setPage('screen');
    else if (!canResume) setPage((p) => (p === 'screen' ? 'chat' : p));
  }, [unlocked, canResume]);

  useEffect(() => {
    if (page === 'chat') setSeen(messageCount);
  }, [page, messageCount]);

  useEffect(() => {
    if (!unlocked) return;
    const visible = () => document.visibilityState === 'visible';
    const update = () =>
      send({ type: 'subscribe_stream', enabled: page === 'screen' && visible() });
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [unlocked, page, send]);

  if (!paired) {
    return (
      <div className="app">
        <Header />
        <PairView onPaired={() => setPaired(true)} />
      </div>
    );
  }

  const go = (next: Page) => {
    setPage(next);
    setMenuOpen(false);
  };
  const attention = page !== 'screen' && (unlocked || canResume);
  const unread = page !== 'chat' && messageCount > seen;

  return (
    <div className="app">
      <Header
        left={
          <button
            type="button"
            className="round"
            aria-label={attention || unread ? 'Menu, something needs you' : 'Menu'}
            onClick={() => setMenuOpen(true)}
          >
            <MenuIcon />
            {(attention || unread) && <span className="dot" />}
          </button>
        }
        right={
          page === 'chat' ? (
            <button
              type="button"
              className="round"
              aria-label={unlocked ? 'Live screen' : 'Live screen, locked'}
              onClick={() => go('screen')}
            >
              {unlocked ? <ScreenOpenIcon /> : <ScreenLockedIcon />}
            </button>
          ) : (
            <button
              type="button"
              className="round"
              aria-label="Back to chat"
              onClick={() => {
                if (page === 'screen' && unlocked) send({ type: 'lock_stream' });
                go('chat');
              }}
            >
              <CloseIcon />
            </button>
          )
        }
      />
      {!view.connected && <p className="banner">Connecting to your home PC…</p>}
      {page === 'chat' && <ChatView view={view} send={send} onScreen={() => go('screen')} />}
      {page === 'screen' && <ScreenView view={view} send={send} onParent={() => go('parent')} />}
      {page === 'parent' && <ParentView view={view} send={send} />}
      {menuOpen && (
        <Menu onClose={() => setMenuOpen(false)}>
          <button type="button" onClick={() => go('chat')}>
            Chat
          </button>
          <button type="button" onClick={() => go('screen')}>
            Live screen <small>{unlocked ? 'Open' : 'Locked'}</small>
          </button>
          <button type="button" onClick={() => go('parent')}>
            Parent controls
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (!confirm('Unpair this phone? You will need a new code from the PC.')) return;
              send({ type: 'forget_device' });
              clearToken();
              setPaired(false);
              setMenuOpen(false);
            }}
          >
            Unpair this phone
          </button>
        </Menu>
      )}
    </div>
  );
}

function Header({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="header">
      <div className="side">{left}</div>
      <div className="identity">
        <img src="/logo.svg" alt="" width="64" height="64" />
        <div className="name">
          <h1>Kosher Bot</h1>
          <p>for Grok Bot</p>
        </div>
      </div>
      <div className="side">{right}</div>
    </header>
  );
}

function Menu({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="scrim" onClick={onClose}>
      <nav className="menu" aria-label="Menu" onClick={(e) => e.stopPropagation()}>
        {children}
      </nav>
    </div>
  );
}
