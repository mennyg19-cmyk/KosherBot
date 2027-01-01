import { InferenceSession, Tensor } from 'onnxruntime-node';
import { toTensorData, type Box, type Frame } from './frame.js';
import type { ImageClassifier, ImageVerdict } from './frame-filter.js';

const SIZE = 320;

/** Model output order. `null` means the label is not a reason to hide a frame. */
const LIMITS: [label: string, limit: number | null][] = [
  ['FEMALE_GENITALIA_COVERED', 0.6],
  ['FACE_FEMALE', null],
  ['BUTTOCKS_EXPOSED', 0.25],
  ['FEMALE_BREAST_EXPOSED', 0.25],
  ['FEMALE_GENITALIA_EXPOSED', 0.25],
  ['MALE_BREAST_EXPOSED', 0.4],
  ['ANUS_EXPOSED', 0.25],
  ['FEET_EXPOSED', null],
  ['BELLY_COVERED', null],
  ['FEET_COVERED', null],
  ['ARMPITS_COVERED', null],
  ['ARMPITS_EXPOSED', 0.5],
  ['FACE_MALE', null],
  ['BELLY_EXPOSED', 0.4],
  ['MALE_GENITALIA_EXPOSED', 0.25],
  ['ANUS_COVERED', 0.6],
  ['FEMALE_BREAST_COVERED', 0.6],
  ['BUTTOCKS_COVERED', 0.6],
];

/** NudeNet 320n detector: nudity and immodest dress. */
export class NudeNetClassifier implements ImageClassifier {
  name = 'nudenet';

  private constructor(private session: InferenceSession) {}

  static async create(modelPath: string): Promise<NudeNetClassifier> {
    return new NudeNetClassifier(await InferenceSession.create(modelPath));
  }

  async classify(frame: Frame, crops: Box[]): Promise<ImageVerdict> {
    for (const crop of crops) {
      const input = await toTensorData(frame, crop, SIZE, 'contain', (v) => v);
      const result = await this.session.run({
        [this.session.inputNames[0]!]: new Tensor('float32', input, [1, 3, SIZE, SIZE]),
      });
      const output = result[this.session.outputNames[0]!]!;
      const [, channels, anchors] = output.dims;
      if (channels !== LIMITS.length + 4 || !anchors) throw new Error('unexpected model output');
      const scores = output.data as Float32Array;
      for (const [c, [label, limit]] of LIMITS.entries()) {
        if (limit === null) continue;
        const from = (c + 4) * anchors;
        for (let a = 0; a < anchors; a++) {
          // Written so that NaN counts as unsafe.
          if (!(scores[from + a]! < limit)) return { safe: false, label };
        }
      }
    }
    return { safe: true };
  }
}
