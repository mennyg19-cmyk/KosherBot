import type { Bounds, UiNode, UiSnapshot } from './profile.js';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decode(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, dec, name) => {
    const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : NaN;
    if (!Number.isNaN(code)) return code <= 0x10ffff ? String.fromCodePoint(code) : '';
    return ENTITIES[name] ?? whole;
  });
}

function parseBounds(value: string | undefined): Bounds | undefined {
  const m = value?.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
  if (!m) return undefined;
  const [x, y, right, bottom] = m.slice(1).map(Number) as [number, number, number, number];
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}

/** Reads `uiautomator dump` output. Throws on anything it does not fully understand. */
export function parseUiXml(xml: string): UiSnapshot {
  const from = xml.indexOf('<hierarchy');
  const to = xml.lastIndexOf('</hierarchy>');
  if (from < 0 || to < 0) throw new Error('not a UI dump');
  const body = xml.slice(xml.indexOf('>', from) + 1, to).trim();

  const root: UiNode[] = [];
  const stack: UiNode[][] = [root];
  const tag = /\s*(?:<node((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|(<\/node>))/y;
  while (tag.lastIndex < body.length) {
    const at = tag.lastIndex;
    const m = tag.exec(body);
    if (!m) throw new Error(`unexpected UI dump content at ${at}`);
    if (m[3]) {
      if (stack.length === 1) throw new Error('unbalanced UI dump');
      stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of m[1]!.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[a[1]!] = decode(a[2]!);
    const secret = attrs.password === 'true';
    const node: UiNode = {
      packageName: attrs.package || undefined,
      resourceId: attrs['resource-id'] || undefined,
      className: attrs.class || undefined,
      text: secret ? undefined : attrs.text || undefined,
      contentDescription: attrs['content-desc'] || undefined,
      bounds: parseBounds(attrs.bounds),
      enabled: attrs.enabled !== 'false',
      children: [],
    };
    stack.at(-1)!.push(node);
    if (!m[2]) stack.push(node.children!);
  }
  if (stack.length !== 1) throw new Error('unbalanced UI dump');
  return { nodes: root };
}
