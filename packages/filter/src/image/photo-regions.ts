import type { Box, Frame } from './frame.js';

const TILE = 24;
/** An app surface repeats one exact colour; camera noise and shading do not. */
const FLAT_SHARE = 0.3;
/** Regions smaller than this many tiles on either side are icons. */
const MIN_TILES = 4;

/**
 * Finds areas that look like photographs or detailed artwork rather than app controls and text.
 *
 * This needs no model and does not care what the picture shows, so it also covers what the
 * classifiers miss. Flat cartoons can pass it; those are left to the classifiers.
 */
export function findPhotoRegions(frame: Frame): Box[] {
  const cols = Math.ceil(frame.width / TILE);
  const rows = Math.ceil(frame.height / TILE);
  const busy = new Uint8Array(cols * rows);
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      if (isBusy(frame, tx * TILE, ty * TILE)) busy[ty * cols + tx] = 1;
    }
  }

  const seen = new Uint8Array(cols * rows);
  const regions: Box[] = [];
  for (let i = 0; i < busy.length; i++) {
    if (!busy[i] || seen[i]) continue;
    let minX = cols;
    let minY = rows;
    let maxX = 0;
    let maxY = 0;
    const queue = [i];
    seen[i] = 1;
    while (queue.length) {
      const at = queue.pop()!;
      const x = at % cols;
      const y = (at - x) / cols;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      // Two tiles of reach, so smooth skin or sky inside a photo does not break it apart.
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const n = ny * cols + nx;
          if (busy[n] && !seen[n]) {
            seen[n] = 1;
            queue.push(n);
          }
        }
      }
    }
    if (maxX - minX + 1 < MIN_TILES || maxY - minY + 1 < MIN_TILES) continue;
    regions.push({
      x: (minX - 2) * TILE,
      y: (minY - 2) * TILE,
      width: (maxX - minX + 5) * TILE,
      height: (maxY - minY + 5) * TILE,
    });
  }
  return regions;
}

function isBusy(frame: Frame, left: number, top: number): boolean {
  const counts = new Map<number, number>();
  let total = 0;
  let most = 0;
  const right = Math.min(frame.width, left + TILE);
  const bottom = Math.min(frame.height, top + TILE);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const o = (y * frame.width + x) * 3;
      const colour = (frame.data[o]! << 16) | (frame.data[o + 1]! << 8) | frame.data[o + 2]!;
      const n = (counts.get(colour) ?? 0) + 1;
      counts.set(colour, n);
      if (n > most) most = n;
      total++;
    }
  }
  return most / total < FLAT_SHARE;
}
