import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { AdbBridge, quoteForDeviceShell } from './adb-bridge.js';

const record = () => {
  const calls: string[][] = [];
  const bridge = new AdbBridge(async (args) => (calls.push(args), Buffer.alloc(0)), 'emulator-5554');
  return { calls, bridge };
};

const HOSTILE = [
  `'; rm -rf / #`,
  `$(reboot)`,
  '`reboot`',
  `a && b || c | d > /sdcard/x`,
  `"; am start -a android.intent.action.VIEW`,
  `\\'; id; '`,
  `-e KEYCODE_HOME`,
  `it's "fine" & 100% ok $HOME ~ * ?`,
];

describe('AdbBridge', () => {
  it.each(HOSTILE)('hands %j to the device shell as one plain word', async (text) => {
    // A real shell parses the quoting, exactly as the one on the device would.
    const printed = execFileSync('sh', ['-c', `printf '%s' ${quoteForDeviceShell(text)}`]);
    expect(printed.toString()).toBe(text);

    const { calls, bridge } = record();
    await bridge.typeText(text);
    for (const [flag, serial, mode, command, ...rest] of calls) {
      expect([flag, serial, mode]).toEqual(['-s', 'emulator-5554', 'shell']);
      expect(rest).toEqual([]);
      const words = execFileSync('sh', ['-c', `printf '%s\\n' ${command}`]).toString().split('\n');
      expect(words.slice(0, 2)).toEqual(['input', 'text']);
      expect(words).toHaveLength(4);
    }
  });

  it('types a literal %s instead of letting it become a space', async () => {
    const { calls, bridge } = record();
    await bridge.typeText('100%sure thing');
    expect(calls.map((c) => c[3])).toEqual([`input text '100%'`, `input text 'sure%sthing'`]);
  });

  it.each(['line\nbreak', 'nul\0', 'שלום', '\u{1f600}', ''])('refuses %j', async (text) => {
    const { calls, bridge } = record();
    expect(bridge.canType(text)).toBe(false);
    await expect(bridge.typeText(text)).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it.each([NaN, -1, 1.5, Infinity, 1e9, '1; reboot' as unknown as number])(
    'refuses to tap at %s',
    async (x) => {
      const { calls, bridge } = record();
      await expect(bridge.tap(x, 5)).rejects.toThrow();
      expect(calls).toEqual([]);
    },
  );

  it.each(['-a', 'x y', 'x;id', ''])('refuses the serial %j', (serial) => {
    expect(() => new AdbBridge(async () => Buffer.alloc(0), serial)).toThrow();
  });
});
