import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import YAML from 'yaml';
import type { ChatChoice, ChatMessage } from '@kosher-bot/shared';

export interface AppProfile {
  id: string;
  displayName: string;
  packageName?: string;
  mode: 'chat' | 'stream-only';
  /** uiautomator / accessibility selectors for chat extraction */
  selectors?: {
    messageList?: string;
    messageText?: string;
    userBubble?: string;
    assistantBubble?: string;
    choiceButton?: string;
    inputField?: string;
    sendButton?: string;
  };
  choiceIdAttribute?: string;
}

export interface UiSnapshot {
  nodes: UiNode[];
}

export interface UiNode {
  resourceId?: string;
  text?: string;
  contentDescription?: string;
  className?: string;
  bounds?: string;
  clickable?: boolean;
  children?: UiNode[];
}

export async function loadProfile(dir: string, id: string): Promise<AppProfile> {
  const path = join(dir, `${id}.yaml`);
  const raw = await readFile(path, 'utf8');
  const doc = YAML.parse(raw) as AppProfile;
  if (!doc.id) doc.id = id;
  return doc;
}

export async function listProfiles(dir: string): Promise<AppProfile[]> {
  const { readdir } = await import('node:fs/promises');
  const files = await readdir(dir);
  const profiles: AppProfile[] = [];
  for (const f of files) {
    if (!f.endsWith('.yaml')) continue;
    profiles.push(await loadProfile(dir, f.replace(/\.yaml$/, '')));
  }
  return profiles;
}

/** Maps a UI accessibility dump to chat messages (Grok-style). */
export function snapshotToChat(
  profile: AppProfile,
  snapshot: UiSnapshot,
  parseChoice: (node: UiNode, index: number) => ChatChoice | null,
): ChatMessage[] {
  const messages: ChatMessage[] = [];
  const flat = flattenNodes(snapshot.nodes);
  const bubbles = flat.filter(
    (n) =>
      n.text &&
      (matchesSelector(n, profile.selectors?.assistantBubble) ||
        matchesSelector(n, profile.selectors?.userBubble) ||
        matchesSelector(n, profile.selectors?.messageText)),
  );
  let i = 0;
  for (const node of bubbles) {
    const isUser = matchesSelector(node, profile.selectors?.userBubble);
    const choices: ChatChoice[] = [];
    const choiceNodes = flat.filter((n) =>
      matchesSelector(n, profile.selectors?.choiceButton),
    );
    choiceNodes.forEach((cn, idx) => {
      const c = parseChoice(cn, idx);
      if (c) choices.push(c);
    });
    messages.push({
      id: `m-${i++}`,
      role: isUser ? 'user' : 'assistant',
      text: node.text ?? '',
      safe: true,
      timestamp: new Date().toISOString(),
      choices: choices.length ? choices : undefined,
    });
  }
  return messages;
}

function flattenNodes(nodes: UiNode[]): UiNode[] {
  const out: UiNode[] = [];
  const walk = (n: UiNode) => {
    out.push(n);
    n.children?.forEach(walk);
  };
  nodes.forEach(walk);
  return out;
}

function matchesSelector(node: UiNode, selector?: string): boolean {
  if (!selector) return false;
  if (selector.startsWith('id:')) {
    return node.resourceId?.includes(selector.slice(3)) ?? false;
  }
  if (selector.startsWith('class:')) {
    return node.className?.includes(selector.slice(6)) ?? false;
  }
  return false;
}