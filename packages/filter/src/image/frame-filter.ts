import type { FilterLayerResult, FrameHiddenReason } from '@kosher-bot/shared';
import type { TextFilterResult } from '../pipeline.js';
import { withTimeout } from '../timeout.js';
import { asSharp, clampBox, decodeFrame, fillBoxes, squareCrops, type Box, type Frame } from './frame.js';
import type { OcrProvider, OcrWord } from './ocr.js';
import { findPhotoRegions } from './photo-regions.js';

export interface ImageVerdict {
  safe: boolean;
  label?: string;
}

export interface ImageClassifier {
  name: string;
  /** Must look at every crop; each is a part of `frame`. */
  classify(frame: Frame, crops: Box[]): Promise<ImageVerdict>;
}

export interface FrameFilterOptions {
  ocr: OcrProvider | null;
  classifiers: ImageClassifier[];
  /** Names that must be among `classifiers` for any frame to pass. */
  requiredClassifiers: string[];
  checkText(text: string): Promise<TextFilterResult>;
  timeoutMs?: number;
  /** Width of the picture sent to the phone. */
  outputWidth?: number;
}

export type FrameResult =
  | {
      safe: true;
      jpeg: Buffer;
      width: number;
      height: number;
      /** Size of the original screenshot, for turning taps into screen positions. */
      source: { width: number; height: number };
      layers: FilterLayerResult[];
    }
  | { safe: false; reason: FrameHiddenReason; layers: FilterLayerResult[] };

const MASK_COLOUR: [number, number, number] = [38, 38, 41];
const MIN_CONFIDENCE = 45;

/**
 * Decides whether a screenshot may leave the machine. A frame passes only when every check ran
 * and every check approved; the caller gets no image bytes otherwise.
 */
export class FrameFilter {
  constructor(private opts: FrameFilterOptions) {}

  /** False while a required check is missing, in which case every frame is hidden. */
  get ready(): boolean {
    const names = new Set(this.opts.classifiers.map((c) => c.name));
    return (
      this.opts.ocr !== null &&
      this.opts.requiredClassifiers.length > 0 &&
      this.opts.requiredClassifiers.every((n) => names.has(n))
    );
  }

  async filter(screenshot: Buffer): Promise<FrameResult> {
    const layers: FilterLayerResult[] = [];
    if (!this.ready) {
      layers.push({ layer: 'image_checks', verdict: 'blur', detail: 'not_installed' });
      return { safe: false, reason: 'safety_check_unavailable', layers };
    }
    try {
      return await withTimeout(this.opts.timeoutMs ?? 15_000, (signal) =>
        this.run(screenshot, layers, signal),
      );
    } catch {
      layers.push({ layer: 'image_checks', verdict: 'blur', detail: 'error' });
      return { safe: false, reason: 'safety_check_unavailable', layers };
    }
  }

  private async run(
    screenshot: Buffer,
    layers: FilterLayerResult[],
    signal: AbortSignal,
  ): Promise<FrameResult> {
    const frame = await decodeFrame(screenshot);
    const ocr = this.opts.ocr!;
    const photos = findPhotoRegions(frame).map((b) => clampBox(b, frame));
    const crops = [...squareCrops(frame), ...photos];
    const [read, ...verdicts] = await Promise.all([
      ocr.read(frame, signal),
      ...this.opts.classifiers.map(async (c) => ({ name: c.name, ...(await c.classify(frame, crops)) })),
    ]);

    for (const v of verdicts) {
      layers.push({ layer: v.name, verdict: v.safe === true ? 'allow' : 'blur', detail: v.label });
    }
    const text = await this.opts.checkText(read.lines.join('\n'));
    layers.push({ layer: ocr.name, verdict: text.safe ? 'allow' : 'blur' });
    if (layers.some((l) => l.verdict !== 'allow')) {
      return { safe: false, reason: 'unsafe_content', layers };
    }

    fillBoxes(frame, [...photos, ...unreadableText(read.words)], MASK_COLOUR);
    const { data, info } = await asSharp(frame)
      .resize({ width: this.opts.outputWidth ?? 720, withoutEnlargement: true })
      .jpeg({ quality: 72 })
      .toBuffer({ resolveWithObject: true });
    return {
      safe: true,
      jpeg: data,
      width: info.width,
      height: info.height,
      source: { width: frame.width, height: frame.height },
      layers,
    };
  }
}

/** Boxes that hold text nobody could read, so nobody could check. */
export function unreadableText(words: OcrWord[]): Box[] {
  const readable = words.filter((w) => w.confidence >= MIN_CONFIDENCE);
  return words
    .filter((w) => w.confidence < MIN_CONFIDENCE && (w.text.match(/[\p{L}\p{N}]/gu) ?? []).length > 2)
    .filter((w) => !readable.some((r) => overlapShare(w.box, r.box) > 0.5))
    .map((w) => w.box);
}

/** How much of `a` is covered by `b`, from 0 to 1. */
function overlapShare(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / (a.width * a.height) : 0;
}
