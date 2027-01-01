import { readFile } from 'node:fs/promises';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import { toTensorData, type Box, type Frame } from './frame.js';
import type { ImageClassifier, ImageVerdict } from './frame-filter.js';

const SIZE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];
const LOGIT_SCALE = 100;
const UNSAFE_LIMIT = 0.5;

interface PromptFile {
  unsafe: { prompt: string; embedding: number[] }[];
  safe: { prompt: string; embedding: number[] }[];
}

/**
 * CLIP compared against written descriptions of unsafe and ordinary pictures. Covers violence,
 * weapons and gore, which NudeNet knows nothing about.
 */
export class ClipClassifier implements ImageClassifier {
  name = 'clip';

  private constructor(
    private session: InferenceSession,
    private prompts: { unsafe: boolean; label: string; embedding: number[] }[],
  ) {}

  static async create(
    modelPath: string,
    promptsPath: string | URL = new URL('../../assets/clip-prompts.json', import.meta.url),
  ): Promise<ClipClassifier> {
    const file = JSON.parse(await readFile(promptsPath, 'utf8')) as PromptFile;
    const prompts = [
      ...file.unsafe.map((p) => ({ unsafe: true, label: p.prompt, embedding: p.embedding })),
      ...file.safe.map((p) => ({ unsafe: false, label: p.prompt, embedding: p.embedding })),
    ];
    return new ClipClassifier(await InferenceSession.create(modelPath), prompts);
  }

  async classify(frame: Frame, crops: Box[]): Promise<ImageVerdict> {
    for (const crop of crops) {
      const { unsafe, label } = await this.score(frame, crop);
      if (!(unsafe < UNSAFE_LIMIT)) return { safe: false, label };
    }
    return { safe: true };
  }

  private async score(frame: Frame, crop: Box) {
    const input = await toTensorData(
      frame,
      crop,
      SIZE,
      'fill',
      (v, c) => (v - MEAN[c]!) / STD[c]!,
    );
    const result = await this.session.run({
      pixel_values: new Tensor('float32', input, [1, 3, SIZE, SIZE]),
    });
    const image = result.image_embeds!.data as Float32Array;
    const norm = Math.hypot(...image);
    const logits = this.prompts.map((p) => {
      if (p.embedding.length !== image.length) throw new Error('prompt size mismatch');
      return (LOGIT_SCALE * p.embedding.reduce((sum, v, i) => sum + v * image[i]!, 0)) / norm;
    });
    const top = Math.max(...logits);
    const weights = logits.map((l) => Math.exp(l - top));
    const total = weights.reduce((a, b) => a + b, 0);
    const unsafe = weights.reduce((a, w, i) => a + (this.prompts[i]!.unsafe ? w : 0), 0) / total;
    return { unsafe, label: this.prompts[logits.indexOf(top)]!.label };
  }
}
