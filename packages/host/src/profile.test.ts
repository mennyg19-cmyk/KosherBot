import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { classifyScreen, extractChat, loadProfiles, type AppProfile, type UiNode } from './profile.js';
import { parseUiXml } from './ui-xml.js';

const APP = 'ai.x.grok.bot';
let grok: AppProfile;
let generic: AppProfile;
beforeAll(async () => {
  const profiles = await loadProfiles(join(import.meta.dirname, '../../../profiles'));
  grok = profiles.get('grok-bot')!;
  generic = profiles.get('generic-stream')!;
});

const id = (name: string) => `${APP}:id/${name}`;
const input: UiNode = { resourceId: id('input') };
const screen = (children: UiNode[], packageName = APP) => ({ nodes: [{ packageName, children }] });
const list = (...children: UiNode[]): UiNode => ({ resourceId: id('chat_list'), children });
const said = (text: string): UiNode => ({ resourceId: id('assistant_message'), text });
const button = (text: string, y = 0): UiNode => ({
  className: 'android.widget.Button',
  text,
  bounds: { x: 0, y, width: 10, height: 10 },
});

describe('classifyScreen', () => {
  it('recognises chat', () => {
    expect(classifyScreen(grok, screen([list(said('Hi')), input]))).toBe('chat');
  });

  it.each([
    ['sign_in', screen([{ text: 'Sign in with Google' }])],
    ['sign_in', screen([{ text: 'Choose an account' }], 'com.google.android.gms')],
    ['permission', screen([{ text: 'Allow' }], 'com.google.android.permissioncontroller')],
    ['vault', screen([{ text: 'Your vault' }])],
    ['approval', screen([{ text: 'Approve' }])],
    ['approval', screen([list(said('Ready?')), button('Approve'), input])],
    ['unknown', screen([{ text: 'Something new' }])],
  ] as const)('recognises %s', (kind, snapshot) => {
    expect(classifyScreen(grok, snapshot)).toBe(kind);
  });

  it('is not fooled by what a message says', () => {
    for (const text of ['Sign in', 'Approve', 'Vault', 'Allow']) {
      expect(classifyScreen(grok, screen([list(said(text)), input]))).toBe('chat');
    }
  });

  it('does not treat a menu entry beside the message box as the vault', () => {
    expect(classifyScreen(grok, screen([{ text: 'Vault' }, list(), input]))).toBe('chat');
  });

  it.each(['com.android.chrome', 'com.google.android.youtube', 'com.android.launcher3'])(
    'treats %s as another app',
    (pkg) => expect(classifyScreen(grok, screen([{ text: 'Sign in' }], pkg))).toBe('foreign'),
  );

  it('treats an empty or system-only screen as unavailable', () => {
    expect(classifyScreen(grok, { nodes: [] })).toBe('unavailable');
    expect(classifyScreen(grok, screen([], 'com.android.systemui'))).toBe('unavailable');
  });

  it('never opens by itself for a stream-only profile', () => {
    expect(classifyScreen(generic, screen([{ text: 'Sign in' }]))).toBe('foreign');
  });
});

describe('extractChat', () => {
  it('puts buttons under the message they follow and ignores the rest', () => {
    const chat = extractChat(
      grok,
      screen([
        button('Menu'),
        list(said('One'), button('A', 1), said('Two'), button('B', 2), button('C', 3)),
        input,
        button('Attach'),
      ]),
    );
    expect(chat.map((m) => [m.text, m.choices.map((c) => c.label)])).toEqual([
      ['One', ['A']],
      ['Two', ['B', 'C']],
    ]);
  });

  it('gives a button a new id when it moves or its message changes', () => {
    const idOf = (text: string, y: number) =>
      extractChat(grok, screen([list(said(text), button('Yes', y))]))[0]!.choices[0]!.id;
    expect(idOf('Delete it?', 1)).toBe(idOf('Delete it?', 1));
    expect(idOf('Delete it?', 1)).not.toBe(idOf('Keep it?', 1));
    expect(idOf('Delete it?', 1)).not.toBe(idOf('Delete it?', 2));
  });
});

describe('parseUiXml', () => {
  const wrap = (body: string) =>
    `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${body}</hierarchy>UI hierchary dumped to: /dev/tty`;

  it('reads nodes, entities and bounds, and drops password text', () => {
    const { nodes } = parseUiXml(
      wrap(
        `<node text="Tom &amp; &#128512;" package="a.b" bounds="[0,10][100,60]"><node text="hunter2" password="true" class="X" /></node>`,
      ),
    );
    expect(nodes[0]).toMatchObject({
      text: 'Tom & \u{1f600}',
      bounds: { x: 0, y: 10, width: 100, height: 50 },
    });
    expect(nodes[0]!.children![0]!.text).toBeUndefined();
  });

  it.each([
    'ERROR: could not get idle state.',
    wrap('<node text="a">'),
    wrap('</node>'),
    wrap('<node text="a" /><other/>'),
  ])('rejects %j', (xml) => expect(() => parseUiXml(xml)).toThrow());
});
