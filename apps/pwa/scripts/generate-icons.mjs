/** Redraws the Home Screen icons from public/logo.svg. Run after changing the logo. */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../public');
for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  const logo = await sharp(join(dir, 'logo.svg'), { density: 600 })
    .resize(Math.round(size * 0.78))
    .toBuffer();
  await sharp({ create: { width: size, height: size, channels: 3, background: '#131314' } })
    .composite([{ input: logo }])
    .png({ compressionLevel: 9 })
    .toFile(join(dir, name));
}
