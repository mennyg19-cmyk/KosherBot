import { execFile } from 'node:child_process';
import type { DeviceBridge } from './device-bridge.js';
import type { UiSnapshot } from './profile.js';
import { parseUiXml } from './ui-xml.js';

export type AdbRunner = (args: string[], timeoutMs: number) => Promise<Buffer>;

/** Runs adb without a local shell. */
export function adbRunner(adbPath: string): AdbRunner {
  return (args, timeoutMs) =>
    new Promise((resolve, reject) => {
      execFile(
        adbPath,
        args,
        { encoding: 'buffer', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 },
        // The raw error holds the command line, which may contain what the user typed.
        (error, stdout) => (error ? reject(new Error('adb command failed')) : resolve(stdout)),
      );
    });
}

const SERIAL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
/** Printable ASCII: what Android's `input text` can type. */
const TYPEABLE = /^[\x20-\x7e]+$/;
const MAX_COORDINATE = 20_000;

/**
 * `adb shell` hands its argument to a shell on the device, so text must be quoted for it.
 * Inside single quotes nothing is special except the closing quote itself.
 */
export function quoteForDeviceShell(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

export class AdbBridge implements DeviceBridge {
  constructor(
    private run: AdbRunner,
    private serial: string,
  ) {
    if (!SERIAL.test(serial)) throw new Error('KOSHER_ADB_SERIAL is not a valid device serial');
  }

  async snapshot(): Promise<UiSnapshot> {
    const out = await this.adb(['exec-out', 'uiautomator dump /dev/tty'], 15_000);
    return parseUiXml(out.toString('utf8'));
  }

  screenshot(): Promise<Buffer> {
    return this.adb(['exec-out', 'screencap -p'], 10_000);
  }

  async tap(x: number, y: number): Promise<void> {
    const valid = (n: number) => Number.isInteger(n) && n >= 0 && n <= MAX_COORDINATE;
    if (!valid(x) || !valid(y)) throw new Error('bad tap position');
    await this.adb(['shell', `input tap ${x} ${y}`], 10_000);
  }

  canType(text: string): boolean {
    return TYPEABLE.test(text);
  }

  async typeText(text: string): Promise<void> {
    if (!this.canType(text)) throw new Error('text has characters that cannot be typed');
    // `input` turns %s into a space, so a literal "%s" is sent in two halves.
    for (const part of text.split(/(?<=%)(?=s)/)) {
      const escaped = quoteForDeviceShell(part.replaceAll(' ', '%s'));
      await this.adb(['shell', `input text ${escaped}`], 20_000);
    }
  }

  private adb(args: string[], timeoutMs: number): Promise<Buffer> {
    return this.run(['-s', this.serial, ...args], timeoutMs);
  }
}
