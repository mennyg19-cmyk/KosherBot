import type { FilterLayerResult } from '@kosher-bot/shared';

export interface ImageSafetyProvider {
  name: string;
  classify(
    imageBytes: Buffer,
    signal?: AbortSignal,
  ): Promise<{ safe: boolean; score?: number; error?: boolean }>;
}

export interface OcrProvider {
  name: string;
  extractText(imageBytes: Buffer, signal?: AbortSignal): Promise<string>;
}

/** Demo stub: treats unknown as unsafe (fail closed). */
export class StubImageSafety implements ImageSafetyProvider {
  name = 'stub_image';

  async classify(): Promise<{ safe: boolean; score?: number; error?: boolean }> {
    return { safe: false, error: true };
  }
}

export interface ImageFilterResult {
  safe: boolean;
  layers: FilterLayerResult[];
  /** When unsafe, same bytes or placeholder — host may blur in production pipeline */
  action: 'pass' | 'blur' | 'drop';
}

export async function filterImage(
  imageBytes: Buffer,
  imageSafety: ImageSafetyProvider,
  ocr: OcrProvider | null,
  textCheck: (text: string) => Promise<FilterLayerResult[]>,
  timeoutMs: number,
): Promise<ImageFilterResult> {
  const layers: FilterLayerResult[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const vision = await imageSafety.classify(imageBytes, controller.signal);
    layers.push({
      layer: imageSafety.name,
      verdict: vision.error ? 'blur' : vision.safe ? 'allow' : 'blur',
      detail: vision.score !== undefined ? String(vision.score) : undefined,
    });

    if (ocr) {
      try {
        const text = await ocr.extractText(imageBytes, controller.signal);
        if (text.trim()) {
          const textLayers = await textCheck(text);
          layers.push(...textLayers);
        }
      } catch {
        layers.push({ layer: ocr.name, verdict: 'blur', detail: 'ocr_error' });
      }
    }

    const unsafe = layers.some((l) => l.verdict === 'block' || l.verdict === 'blur');
    return {
      safe: !unsafe,
      layers,
      action: unsafe ? 'blur' : 'pass',
    };
  } catch {
    layers.push({ layer: 'image_pipeline', verdict: 'blur', detail: 'timeout' });
    return { safe: false, layers, action: 'blur' };
  } finally {
    clearTimeout(timer);
  }
}