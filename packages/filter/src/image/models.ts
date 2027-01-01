import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ImageClassifier } from './frame-filter.js';
import { ClipClassifier } from './clip.js';
import { NudeNetClassifier } from './nudenet.js';

interface PinnedModel {
  file: string;
  sha256: string;
}

/** `scripts/fetch-models.mjs` downloads exactly these. */
const MODEL_FILES = JSON.parse(
  readFileSync(new URL('../../assets/models.json', import.meta.url), 'utf8'),
) as { nudenet: PinnedModel; clip: PinnedModel };

export const REQUIRED_CLASSIFIERS = Object.keys(MODEL_FILES);

async function verifiedPath(dir: string, model: PinnedModel): Promise<string> {
  const path = join(dir, model.file);
  const digest = createHash('sha256').update(await readFile(path)).digest('hex');
  if (digest !== model.sha256) throw new Error(`Model file failed its checksum: ${model.file}`);
  return path;
}

/** Rejects if any model is missing or altered. */
export async function loadClassifiers(dir: string): Promise<ImageClassifier[]> {
  return [
    await NudeNetClassifier.create(await verifiedPath(dir, MODEL_FILES.nudenet)),
    await ClipClassifier.create(await verifiedPath(dir, MODEL_FILES.clip)),
  ];
}
