import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { DeviceBridge } from './device-bridge.js';
import type { AppProfile, Bounds, UiNode, UiSnapshot } from './profile.js';

const ScriptSchema = z.object({
  messages: z.array(
    z.object({
      role: z.enum(['user', 'assistant']),
      text: z.string(),
      choices: z.array(z.string()).optional(),
    }),
  ),
  /** What tapping a choice does: open a screen, or get a reply. */
  actions: z.record(
    z.string(),
    z.union([z.object({ screen: z.string() }), z.object({ reply: z.string() })]),
  ),
  screens: z.record(
    z.string(),
    z.object({
      package: z.string().optional(),
      nodes: z.array(
        z.object({
          text: z.string(),
          bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
          closes: z.string().optional(),
        }),
      ),
    }),
  ),
  defaultReply: z.string(),
});
type Script = z.infer<typeof ScriptSchema>;

const box = ([x, y, width, height]: [number, number, number, number]): Bounds => ({
  x,
  y,
  width,
  height,
});
const inside = (b: Bounds, x: number, y: number) =>
  x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height;
const INPUT = box([40, 2160, 860, 120]);
const SEND = box([920, 2160, 120, 120]);

/**
 * A pretend phone. It stands in for the emulator behind the same interface, so demo mode runs
 * the same filtering, lock and input code as the real thing.
 */
export class DemoBridge implements DeviceBridge {
  private screen: string | null = null;
  private draft = '';

  private constructor(
    private script: Script,
    private profile: AppProfile,
    private fixtures: string,
  ) {}

  static async load(fixtures: string, profile: AppProfile): Promise<DemoBridge> {
    const raw = JSON.parse(await readFile(join(fixtures, 'script.json'), 'utf8'));
    return new DemoBridge(ScriptSchema.parse(raw), profile, fixtures);
  }

  /** Jumps to a screen in the script, or back to chat with null. */
  show(screen: string | null): void {
    if (screen !== null && !this.script.screens[screen]) throw new Error('no such demo screen');
    this.screen = screen;
  }

  async snapshot(): Promise<UiSnapshot> {
    if (this.screen === null) return this.chatSnapshot();
    const s = this.script.screens[this.screen]!;
    return {
      nodes: [
        {
          packageName: s.package ?? this.profile.packageName,
          children: s.nodes.map((n) => ({ text: n.text, bounds: box(n.bounds) })),
        },
      ],
    };
  }

  async screenshot(): Promise<Buffer> {
    return readFile(join(this.fixtures, 'screens', `${this.screen ?? 'chat'}.png`));
  }

  async tap(x: number, y: number): Promise<void> {
    if (this.screen !== null) {
      const hit = this.script.screens[this.screen]!.nodes.find((n) => inside(box(n.bounds), x, y));
      if (hit?.closes === undefined) return;
      this.screen = null;
      this.reply(hit.closes);
      return;
    }
    if (inside(SEND, x, y) && this.draft) {
      this.script.messages.push({ role: 'user', text: this.draft });
      this.draft = '';
      this.reply(this.script.defaultReply);
      return;
    }
    const choice = this.layout().find((n) => n.choice && inside(n.bounds, x, y));
    if (!choice) return;
    this.script.messages.push({ role: 'user', text: choice.text });
    const action = this.script.actions[choice.text];
    if (action && 'screen' in action) this.show(action.screen);
    else this.reply(action?.reply ?? this.script.defaultReply);
  }

  canType(): boolean {
    return true;
  }

  async typeText(text: string): Promise<void> {
    if (this.screen === null) this.draft += text;
  }

  private reply(text: string): void {
    this.script.messages.push({ role: 'assistant', text });
  }

  private layout(): { text: string; bounds: Bounds; role: 'user' | 'assistant'; choice: boolean }[] {
    let y = 200;
    const next = (height: number) => box([40, (y += height + 10) - height, 1000, height]);
    return this.script.messages.flatMap((m) => [
      { text: m.text, role: m.role, choice: false, bounds: next(60) },
      ...(m.choices ?? []).map((c) => ({
        text: c,
        role: m.role,
        choice: true,
        bounds: next(40),
      })),
    ]);
  }

  private chatSnapshot(): UiSnapshot {
    const s = this.profile.selectors!;
    const as = (selector: string): Partial<UiNode> =>
      selector.startsWith('id:')
        ? { resourceId: selector.slice(3) }
        : { className: selector.slice(6) };
    const children = this.layout().map((n) => ({
      ...as(n.choice ? s.choiceButton! : n.role === 'user' ? s.userBubble : s.assistantBubble),
      text: n.text,
      bounds: n.bounds,
    }));
    return {
      nodes: [
        {
          packageName: this.profile.packageName,
          children: [
            { ...as(s.messageList), children },
            { ...as(s.inputField), text: this.draft, bounds: INPUT },
            { ...as(s.sendButton), bounds: SEND },
          ],
        },
      ],
    };
  }
}
