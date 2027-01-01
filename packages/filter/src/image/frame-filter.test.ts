import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KEYWORDS } from '../default-keywords.js';
import { FilterPipeline } from '../pipeline.js';
import { decodeFrame } from './frame.js';
import { FrameFilter, unreadableText, type FrameFilterOptions, type ImageClassifier } from './frame-filter.js';
import { loadClassifiers, REQUIRED_CLASSIFIERS } from './models.js';
import { parseTsv, TesseractOcr, type OcrProvider } from './ocr.js';
import { findPhotoRegions } from './photo-regions.js';

const root = join(import.meta.dirname, '../../../..');
const screen = (name: string) => readFileSync(join(root, `fixtures/demo/screens/${name}.png`));
const pipeline = new FilterPipeline({ keywords: DEFAULT_KEYWORDS });
const checkText = (t: string) => pipeline.filterText(t);

const ocrOf = (...lines: string[]): OcrProvider => ({
  name: 'ocr',
  read: async () => ({ lines, words: [] }),
});
const classifier = (safe: boolean): ImageClassifier => ({
  name: 'vision',
  classify: async () => ({ safe }),
});
const build = (o: Partial<FrameFilterOptions> = {}) =>
  new FrameFilter({
    ocr: ocrOf('hello'),
    classifiers: [classifier(true)],
    requiredClassifiers: ['vision'],
    checkText,
    timeoutMs: 2000,
    ...o,
  });

/** Random noise stands in for a photograph: no two neighbouring pixels match. */
async function withPhoto(base: Buffer, left: number, top: number, w: number, h: number) {
  const noise = Buffer.alloc(w * h * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
  const input = await sharp(noise, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  return sharp(base).composite([{ input, left, top }]).png().toBuffer();
}

describe('FrameFilter', () => {
  it('passes a frame only when every check approves', async () => {
    const r = await build().filter(screen('approval'));
    expect(r.safe).toBe(true);
  });

  it.each<[string, Partial<FrameFilterOptions>]>([
    ['OCR is missing', { ocr: null }],
    ['a required classifier is missing', { classifiers: [] }],
    ['nothing is required', { requiredClassifiers: [] }],
    [
      'OCR crashes',
      { ocr: { name: 'ocr', read: () => Promise.reject(new Error('x')) } },
    ],
    [
      'a classifier crashes',
      { classifiers: [{ name: 'vision', classify: () => Promise.reject(new Error('x')) }] },
    ],
    [
      'a classifier hangs',
      { classifiers: [{ name: 'vision', classify: () => new Promise(() => {}) }], timeoutMs: 50 },
    ],
  ])('sends no image when %s', async (_name, options) => {
    const r = await build(options).filter(screen('approval'));
    expect(r).toMatchObject({ safe: false, reason: 'safety_check_unavailable' });
    expect(r).not.toHaveProperty('jpeg');
  });

  it.each<[string, Partial<FrameFilterOptions>]>([
    ['the classifier objects', { classifiers: [classifier(false)] }],
    ['OCR reads a blocked word', { ocr: ocrOf('a murder scene') }],
    ['OCR reads a split word', { ocr: ocrOf('f u', 'c k') }],
  ])('sends no image when %s', async (_name, options) => {
    const r = await build(options).filter(screen('approval'));
    expect(r).toMatchObject({ safe: false, reason: 'unsafe_content' });
    expect(r).not.toHaveProperty('jpeg');
  });

  it('sends no image for a corrupt screenshot', async () => {
    const r = await build().filter(screen('approval').subarray(0, 5000));
    expect(r.safe).toBe(false);
  });

  it('paints over photographs even when every check approves', async () => {
    const r = await build().filter(await withPhoto(screen('approval'), 200, 60, 600, 480));
    if (!r.safe) throw new Error('expected a frame');
    const scale = r.width / 1080;
    const region = await sharp(r.jpeg)
      .extract({
        left: Math.round(200 * scale),
        top: Math.round(60 * scale),
        width: Math.round(600 * scale),
        height: Math.round(480 * scale),
      })
      .toBuffer();
    const { channels } = await sharp(region).stats();
    for (const c of channels) expect(c.max - c.min).toBeLessThan(25);
  });

  it('shows the classifiers a close-up of each photograph', async () => {
    let crops = 0;
    const counting: ImageClassifier = {
      name: 'vision',
      classify: async (_f, c) => ((crops = c.length), { safe: true }),
    };
    await build({ classifiers: [counting] }).filter(screen('approval'));
    const plain = crops;
    await build({ classifiers: [counting] }).filter(
      await withPhoto(screen('approval'), 200, 60, 600, 480),
    );
    expect(crops).toBe(plain + 1);
  });
});

describe('findPhotoRegions', () => {
  it('leaves ordinary app screens alone', async () => {
    expect(findPhotoRegions(await decodeFrame(screen('approval')))).toEqual([]);
    expect(findPhotoRegions(await decodeFrame(screen('sign-in')))).toEqual([]);
  });
});

describe('unreadableText', () => {
  const box = { x: 10, y: 10, width: 100, height: 20 };
  it('covers words nobody could read, unless the other pass read them', () => {
    const vague = { text: 'xqzt', confidence: 12, box };
    expect(unreadableText([vague])).toEqual([box]);
    expect(unreadableText([vague, { text: 'Title', confidence: 90, box }])).toEqual([]);
  });
});

describe('parseTsv', () => {
  it('rejects output it does not recognise', () => {
    expect(() => parseTsv('')).toThrow();
  });
});

describe('model files', () => {
  it('refuses a model that fails its checksum', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kosher-models-'));
    await writeFile(join(dir, 'nudenet-320n.onnx'), 'not the model');
    await expect(loadClassifiers(dir)).rejects.toThrow(/checksum/);
  });
});

const installed = existsSync(join(root, 'models/nudenet-320n.onnx'));
describe.skipIf(!installed && !process.env.CI)('with the real OCR and models', () => {
  let filter: FrameFilter;
  beforeAll(async () => {
    filter = new FrameFilter({
      ocr: await TesseractOcr.create(),
      classifiers: await loadClassifiers(join(root, 'models')),
      requiredClassifiers: REQUIRED_CLASSIFIERS,
      checkText,
    });
  }, 30_000);

  it.each(['approval', 'sign-in'])('passes the harmless %s screen', async (name) => {
    expect((await filter.filter(screen(name))).safe).toBe(true);
  }, 30_000);

  it('reads a blocked word that exists only as pixels', async () => {
    const r = await filter.filter(screen('blocked-text'));
    expect(r).toMatchObject({ safe: false, reason: 'unsafe_content' });
  }, 30_000);
});
