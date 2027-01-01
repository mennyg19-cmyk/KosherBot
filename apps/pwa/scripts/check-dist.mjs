/** Checks the built app for things the host's security policy forbids or that would leak data. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '../dist');
assert(existsSync(dist), 'Build the app first: npm run build');

const html = readFileSync(join(dist, 'index.html'), 'utf8');
assert(!/<script(?![^>]*\bsrc=)/i.test(html), 'inline script');
assert(!/<style|\sstyle=|\son\w+=/i.test(html), 'inline style or handler');
assert(!/(src|href)="(https?:)?\/\//i.test(html), 'something is loaded from another site');

const files = readdirSync(dist, { recursive: true })
  .map(String)
  .filter((f) => statSync(join(dist, f)).isFile());
assert(!files.some((f) => /(^|\/)(sw|service-?worker|workbox)[^/]*\.js$/i.test(f)), 'service worker');

const code = files
  .filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(join(dist, f), 'utf8'))
  .join('\n');
assert(!code.includes('serviceWorker'), 'registers a service worker');
assert(!/\bcaches\.open|indexedDB|sessionStorage/.test(code), 'stores data in the browser');
assert(!/[?&]token=/.test(code), 'puts the token in an address');
assert(!/\beval\(|new Function\(/.test(code), 'evaluates strings as code');
assert(!/dangerouslySetInnerHTML:/.test(code.replace(/dangerouslySetInnerHTML:(null|!0|void 0)/g, '')), 'raw HTML');

console.log(`PWA build looks clean (${files.length} files).`);
