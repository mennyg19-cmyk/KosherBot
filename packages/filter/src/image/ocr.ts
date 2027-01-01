import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { asSharp, type Box, type Frame } from './frame.js';

export interface OcrWord {
  text: string;
  /** 0–100 */
  confidence: number;
  box: Box;
}

export interface OcrResult {
  /** One entry per line of text on screen. */
  lines: string[];
  words: OcrWord[];
}

export interface OcrProvider {
  name: string;
  read(frame: Frame, signal: AbortSignal): Promise<OcrResult>;
}

const LANG = /^[a-z]{3}(?:_[a-z]+)?(?:\+[a-z]{3}(?:_[a-z]+)?)*$/;

/** Local Tesseract, run as a child process with the image on stdin. */
export class TesseractOcr implements OcrProvider {
  name = 'ocr';

  private constructor(
    private binary: string,
    private languages: string,
  ) {}

  /** Rejects when Tesseract or a requested language is missing. */
  static async create(binary = 'tesseract', languages = 'eng'): Promise<TesseractOcr> {
    if (!LANG.test(languages)) throw new Error('bad OCR language list');
    const { stdout } = await promisify(execFile)(binary, ['--list-langs'], { timeout: 10_000 });
    const installed = new Set(stdout.split('\n').map((l) => l.trim()));
    for (const lang of languages.split('+')) {
      if (!installed.has(lang)) throw new Error(`Tesseract language not installed: ${lang}`);
    }
    return new TesseractOcr(binary, languages);
  }

  async read(frame: Frame, signal: AbortSignal): Promise<OcrResult> {
    const grey = await asSharp(frame).greyscale().png({ compressionLevel: 1 }).toBuffer();
    const inverted = await asSharp(frame)
      .greyscale()
      .negate()
      .png({ compressionLevel: 1 })
      .toBuffer();
    // Apps mix light text on dark with dark on light, and Tesseract favours one per image.
    const passes = await Promise.all([this.run(grey, signal), this.run(inverted, signal)]);
    return {
      lines: passes.flatMap((p) => p.lines),
      words: passes.flatMap((p) => p.words),
    };
  }

  private run(png: Buffer, signal: AbortSignal): Promise<OcrResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        this.binary,
        ['stdin', 'stdout', '-l', this.languages, '--dpi', '300', '--psm', '11', 'tsv'],
        {
          signal,
          stdio: ['pipe', 'pipe', 'ignore'],
          env: { PATH: process.env.PATH, OMP_THREAD_LIMIT: '1' },
        },
      );
      const out: Buffer[] = [];
      child.stdout.on('data', (d: Buffer) => out.push(d));
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) return reject(new Error(`tesseract exited with ${code}`));
        try {
          resolve(parseTsv(Buffer.concat(out).toString('utf8')));
        } catch (e) {
          reject(e);
        }
      });
      child.stdin.end(png);
    });
  }
}

export function parseTsv(tsv: string): OcrResult {
  const [header, ...rows] = tsv.split('\n');
  if (!header?.startsWith('level\t')) throw new Error('unexpected OCR output');
  const lines = new Map<string, string[]>();
  const words: OcrWord[] = [];
  for (const row of rows) {
    const f = row.split('\t');
    if (f[0] !== '5' || f.length < 12) continue;
    const text = f.slice(11).join(' ').trim();
    if (!text) continue;
    const key = f.slice(1, 5).join('.');
    lines.set(key, [...(lines.get(key) ?? []), text]);
    words.push({
      text,
      confidence: Number(f[10]),
      box: { x: Number(f[6]), y: Number(f[7]), width: Number(f[8]), height: Number(f[9]) },
    });
  }
  return { lines: [...lines.values()].map((w) => w.join(' ')), words };
}
