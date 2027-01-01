import sharp, { type Sharp } from 'sharp';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A decoded screenshot: 8-bit RGB, no padding. */
export interface Frame {
  data: Buffer;
  width: number;
  height: number;
}

const MAX_PIXELS = 4096 * 4096;

export async function decodeFrame(image: Buffer): Promise<Frame> {
  const { data, info } = await sharp(image, { limitInputPixels: MAX_PIXELS, failOn: 'warning' })
    .flatten({ background: '#000' })
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error('unexpected channel count');
  return { data, width: info.width, height: info.height };
}

export function asSharp(frame: Frame): Sharp {
  return sharp(frame.data, {
    raw: { width: frame.width, height: frame.height, channels: 3 },
  });
}

/**
 * The whole frame plus overlapping squares down its length. A picture that fills only part of
 * the screen would shrink to nothing if the classifier saw just the whole frame.
 */
export function squareCrops(frame: Frame): Box[] {
  const side = Math.min(frame.width, frame.height);
  const long = Math.max(frame.width, frame.height);
  const crops: Box[] = [{ x: 0, y: 0, width: frame.width, height: frame.height }];
  if (long < side * 1.2) return crops;
  const steps = Math.ceil((long - side) / (side / 2));
  for (let i = 0; i <= steps; i++) {
    const at = Math.round(((long - side) * i) / steps);
    crops.push(
      frame.height >= frame.width
        ? { x: 0, y: at, width: side, height: side }
        : { x: at, y: 0, width: side, height: side },
    );
  }
  return crops;
}

export function clampBox(b: Box, frame: Frame): Box {
  const x = Math.max(0, Math.floor(b.x));
  const y = Math.max(0, Math.floor(b.y));
  return {
    x,
    y,
    width: Math.min(frame.width, Math.ceil(b.x + b.width)) - x,
    height: Math.min(frame.height, Math.ceil(b.y + b.height)) - y,
  };
}

/** Resizes a crop to a model input and lays it out as planar floats. */
export async function toTensorData(
  frame: Frame,
  crop: Box,
  size: number,
  fit: 'fill' | 'contain',
  normalise: (value: number, channel: number) => number,
): Promise<Float32Array> {
  const { data } = await asSharp(frame)
    .extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height })
    .resize(size, size, { fit, position: 'left top', background: '#000', kernel: 'cubic' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const plane = size * size;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) out[c * plane + i] = normalise(data[i * 3 + c]! / 255, c);
  }
  return out;
}

export function fillBoxes(frame: Frame, boxes: Box[], rgb: [number, number, number]): void {
  for (const b of boxes) {
    const { x, y, width, height } = clampBox(b, frame);
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) {
        const o = (row * frame.width + col) * 3;
        frame.data[o] = rgb[0];
        frame.data[o + 1] = rgb[1];
        frame.data[o + 2] = rgb[2];
      }
    }
  }
}
