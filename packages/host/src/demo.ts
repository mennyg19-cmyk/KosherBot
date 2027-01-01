import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChatState, StreamFrame, HostStatus } from '@kosher-bot/shared';
import { snapshotToChat, loadProfile, type UiSnapshot } from './profile.js';
import type { FilterPipeline } from '@kosher-bot/filter';

export interface DemoFixture {
  profileId: string;
  uiSnapshot: UiSnapshot;
  streamFrameBase64?: string;
}

export async function loadDemoFixture(root: string): Promise<DemoFixture> {
  const ui = JSON.parse(
    await readFile(join(root, 'fixtures', 'demo', 'grok-ui-snapshot.json'), 'utf8'),
  ) as UiSnapshot;
  let frame: string | undefined;
  try {
    frame = await readFile(join(root, 'fixtures', 'demo', 'stream-frame.b64'), 'utf8');
  } catch {
    frame = undefined;
  }
  return { profileId: 'grok-bot', uiSnapshot: ui, streamFrameBase64: frame?.trim() };
}

export async function buildDemoChatState(
  repoRoot: string,
  profilesDir: string,
  filter: FilterPipeline,
): Promise<ChatState> {
  const fixture = await loadDemoFixture(repoRoot);
  const profile = await loadProfile(profilesDir, fixture.profileId);
  const rawMessages = snapshotToChat(profile, fixture.uiSnapshot, (node, idx) => ({
    id: `c-${idx}`,
    label: node.text ?? node.contentDescription ?? 'Choice',
    safe: true,
  }));

  const messages = await Promise.all(
    rawMessages.map(async (m) => {
      const filtered = await filter.filterText(m.text);
      return {
        ...m,
        text: filtered.text,
        safe: filtered.safe,
        blocked: !filtered.safe,
        choices: m.choices
          ? await Promise.all(
              m.choices.map(async (c) => {
                const fc = await filter.filterText(c.label);
                return { ...c, label: fc.text, safe: fc.safe };
              }),
            )
          : undefined,
      };
    }),
  );

  return {
    type: 'chat_state',
    profileId: profile.id,
    messages,
  };
}

export function demoStreamFrame(fixture: DemoFixture): StreamFrame | null {
  if (!fixture.streamFrameBase64) return null;
  return {
    type: 'stream_frame',
    frameId: 'demo-1',
    mimeType: 'image/jpeg',
    dataBase64: fixture.streamFrameBase64,
    safe: true,
    capturedAt: new Date().toISOString(),
  };
}

export function demoHostStatus(profileId: string): HostStatus {
  return {
    type: 'host_status',
    mode: 'demo',
    profileId,
    emulatorConnected: false,
    tunnelHint: 'Demo mode — no tunnel required',
  };
}