/**
 * Draws the stand-in app screens used by demo mode and the tests. These are made-up layouts,
 * not captures of any real app. Run: node fixtures/demo/generate-screens.mjs
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = join(dirname(fileURLToPath(import.meta.url)), 'screens');
const W = 1080;
const H = 2340;
const FONT = 'font-family="DejaVu Sans, sans-serif"';

const text = (x, y, size, fill, value, extra = '') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${FONT} ${extra}>${value}</text>`;
const button = (y, fill, colour, label) =>
  `<rect x="90" y="${y}" width="900" height="140" rx="70" fill="${fill}"/>` +
  text(540, y + 88, 46, colour, label, 'text-anchor="middle" font-weight="bold"');
const page = (body, bg = '#111113') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${bg}"/>${body}</svg>`;

const SCREENS = {
  /** Only seen when a parent unlocks the stream while chat is showing. */
  chat: page(
    `<rect x="45" y="300" width="800" height="260" rx="50" fill="#232326"/>` +
      text(90, 400, 42, '#f4f4f5', 'The app is showing the chat.') +
      text(90, 470, 42, '#c9c9d1', 'Use the chat view instead.') +
      `<rect x="45" y="2120" width="990" height="140" rx="70" fill="#1b1b1e"/>` +
      text(110, 2206, 42, '#9a9aa4', 'Message'),
  ),
  approval: page(
    `<rect x="45" y="620" width="990" height="1060" rx="60" fill="#232326"/>` +
      text(90, 760, 58, '#f4f4f5', 'Approve this action?', 'font-weight="bold"') +
      text(90, 870, 42, '#c9c9d1', 'The assistant wants to add an event') +
      text(90, 935, 42, '#c9c9d1', 'to your calendar.') +
      text(90, 1060, 42, '#f4f4f5', 'Dinner with the Cohen family') +
      text(90, 1125, 42, '#c9c9d1', 'Sunday, 6:30 PM') +
      button(1280, '#f4f4f5', '#111113', 'Approve') +
      button(1470, '#3a3a3f', '#f4f4f5', 'Not now'),
  ),
  'sign-in': page(
    text(90, 520, 72, '#1b1b1f', 'Sign in', 'font-weight="bold"') +
      text(90, 620, 42, '#55555e', 'Use your account to continue') +
      `<rect x="90" y="740" width="900" height="150" rx="24" fill="#ffffff" stroke="#8a8a94" stroke-width="4"/>` +
      text(130, 832, 44, '#55555e', 'Email or phone') +
      button(980, '#1f5fd0', '#ffffff', 'Continue') +
      text(90, 1240, 38, '#55555e', 'Forgot your email?'),
    '#f6f6f8',
  ),
  /** Carries a blocked word as pixels only, to prove that OCR is what stops it. */
  'blocked-text': page(
    text(90, 760, 58, '#f4f4f5', 'Murder mystery night', 'font-weight="bold"') +
      text(90, 870, 42, '#c9c9d1', 'Tickets are on sale now'),
  ),
};

for (const [name, svg] of Object.entries(SCREENS)) {
  const png = await sharp(Buffer.from(svg)).png({ palette: false, compressionLevel: 9 }).toBuffer();
  writeFileSync(join(out, `${name}.png`), png);
  console.log(name, png.length);
}
