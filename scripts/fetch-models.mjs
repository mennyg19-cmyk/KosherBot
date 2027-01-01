#!/usr/bin/env node
/**
 * Downloads the image-safety models into models/ and checks them against the SHA-256 sums
 * pinned in packages/filter/assets/models.json.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2] ?? join(root, 'models');
const MODELS = Object.values(
  JSON.parse(readFileSync(join(root, 'packages/filter/assets/models.json'), 'utf8')),
);

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function download(url, expected) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (sha256(body) !== expected) throw new Error(`Checksum mismatch for ${url}`);
  return body;
}

mkdirSync(outDir, { recursive: true });
for (const m of MODELS) {
  const target = join(outDir, m.file);
  if (existsSync(target) && sha256(readFileSync(target)) === m.sha256) {
    console.log(`ok       ${m.file}`);
    continue;
  }
  let body = await download(m.url, m.archiveSha256 ?? m.sha256);
  if (m.member) {
    const dir = mkdtempSync(join(tmpdir(), 'kosher-model-'));
    try {
      const archive = join(dir, 'archive.zip');
      writeFileSync(archive, body);
      body = execFileSync('unzip', ['-p', archive, m.member], { maxBuffer: 64 * 1024 * 1024 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    if (sha256(body) !== m.sha256) throw new Error(`Checksum mismatch for ${m.member}`);
  }
  writeFileSync(`${target}.part`, body);
  renameSync(`${target}.part`, target);
  console.log(`fetched  ${m.file}`);
}
