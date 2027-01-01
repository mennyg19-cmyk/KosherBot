import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ScreenKind } from '@kosher-bot/shared';
import YAML from 'yaml';
import { z } from 'zod';

export const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const Package = z.string().regex(/^[A-Za-z][\w]*(\.[\w]+)+$/);
const Selector = z.string().regex(/^(id|class):.+$/);

const ScreenRule = z
  .strictObject({
    kind: z.enum(['sign_in', 'approval', 'vault', 'permission']),
    /** The app in front is one of these. */
    packages: z.array(Package).min(1).optional(),
    /** A matching element is on screen. */
    selector: Selector.optional(),
    /** A control or heading outside the messages reads exactly like this (case-insensitive regex). */
    text: z.string().optional(),
  })
  .refine((r) => r.packages || r.selector || r.text, 'a screen rule needs a condition');

const ProfileSchema = z.strictObject({
  id: z.string().regex(PROFILE_ID),
  displayName: z.string().min(1).max(60),
  packageName: Package.optional(),
  mode: z.enum(['chat', 'stream-only']),
  selectors: z
    .strictObject({
      messageList: Selector,
      userBubble: Selector,
      assistantBubble: Selector,
      choiceButton: Selector.optional(),
      inputField: Selector,
      sendButton: Selector,
    })
    .optional(),
  screens: z.array(ScreenRule).default([]),
});
export type AppProfile = z.infer<typeof ProfileSchema>;

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface UiNode {
  packageName?: string;
  resourceId?: string;
  className?: string;
  text?: string;
  contentDescription?: string;
  bounds?: Bounds;
  enabled?: boolean;
  children?: UiNode[];
}

export interface UiSnapshot {
  nodes: UiNode[];
}

export async function loadProfiles(dir: string): Promise<Map<string, AppProfile>> {
  const profiles = new Map<string, AppProfile>();
  for (const file of await readdir(dir)) {
    if (!file.endsWith('.yaml')) continue;
    const parsed = ProfileSchema.parse(YAML.parse(await readFile(join(dir, file), 'utf8')));
    if (`${parsed.id}.yaml` !== file) throw new Error(`Profile id must match its file: ${file}`);
    if (parsed.mode === 'chat' && !(parsed.selectors && parsed.packageName)) {
      throw new Error(`Chat profile needs packageName and selectors: ${file}`);
    }
    profiles.set(parsed.id, parsed);
  }
  return profiles;
}

export function flatten(nodes: UiNode[]): UiNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);
}

export function matches(node: UiNode, selector: string | undefined): boolean {
  if (!selector) return false;
  const colon = selector.indexOf(':');
  const value = selector.slice(colon + 1);
  return selector.startsWith('id:') ? node.resourceId === value : node.className === value;
}

const SYSTEM_UI = 'com.android.systemui';

/**
 * Decides what is on screen. Only screens a rule or the app itself accounts for are ever treated
 * as needing the stream; a different app is `foreign`, which does not open it.
 */
export function classifyScreen(profile: AppProfile, snapshot: UiSnapshot): ScreenKind {
  const nodes = flatten(snapshot.nodes).filter((n) => n.packageName !== SYSTEM_UI);
  const front = nodes.find((n) => n.packageName)?.packageName;
  if (!front) return 'unavailable';

  const byPackage = profile.screens.find((r) => r.packages?.includes(front));
  if (byPackage) return byPackage.kind;
  if (front !== profile.packageName) return 'foreign';

  const s = profile.selectors;
  const inMessages = new Set(
    flatten(nodes.filter((n) => matches(n, s?.userBubble) || matches(n, s?.assistantBubble))),
  );
  // Message text must not count, or a reply that says "Sign in" could open the stream.
  const chrome = nodes.filter((n) => !inMessages.has(n) && !matches(n, s?.inputField));
  const hasMessageBox = nodes.some((n) => matches(n, s?.inputField));
  for (const rule of profile.screens) {
    if (rule.packages) continue;
    // Approval cards can appear above the message box. A "Vault" or "Sign in" label there is
    // only a menu entry.
    if (hasMessageBox && rule.kind !== 'approval') continue;
    const pattern = rule.text ? new RegExp(`^(?:${rule.text})$`, 'i') : null;
    const hit = chrome.some(
      (n) =>
        matches(n, rule.selector) ||
        (pattern !== null &&
          [n.text, n.contentDescription].some((t) => t !== undefined && pattern.test(t.trim()))),
    );
    if (hit) return rule.kind;
  }

  return hasMessageBox ? 'chat' : 'unknown';
}

export interface RawChoice {
  id: string;
  label: string;
  bounds: Bounds;
}

export interface RawMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  choices: RawChoice[];
}

/** Reads messages and their buttons. The result is unfiltered and must not leave the host as is. */
export function extractChat(profile: AppProfile, snapshot: UiSnapshot): RawMessage[] {
  const s = profile.selectors;
  if (!s) return [];
  const list = flatten(snapshot.nodes).find((n) => matches(n, s.messageList));
  const messages: RawMessage[] = [];
  const idCounts = new Map<string, number>();
  const makeId = (...parts: string[]) => {
    const base = createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
    const n = idCounts.get(base) ?? 0;
    idCounts.set(base, n + 1);
    return n ? `${base}-${n}` : base;
  };

  for (const node of flatten(list?.children ?? [])) {
    const isUser = matches(node, s.userBubble);
    if (isUser || matches(node, s.assistantBubble)) {
      const text = (node.text || textWithin(node)).trim();
      if (!text) continue;
      const role = isUser ? 'user' : 'assistant';
      messages.push({ id: makeId(role, text), role, text, choices: [] });
    } else if (matches(node, s.choiceButton) && node.bounds && node.enabled !== false) {
      const label = (node.text || node.contentDescription || textWithin(node)).trim();
      const owner = messages.at(-1);
      if (!label || owner?.role !== 'assistant') continue;
      // The id covers the message, label and position, so a stale tap cannot land on a new button.
      const id = makeId(owner.id, label, JSON.stringify(node.bounds));
      owner.choices.push({ id, label, bounds: node.bounds });
    }
  }
  return messages;
}

function textWithin(node: UiNode): string {
  return flatten(node.children ?? [])
    .map((n) => n.text)
    .filter(Boolean)
    .join('\n');
}
