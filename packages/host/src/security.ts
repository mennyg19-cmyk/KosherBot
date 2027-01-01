import type { FastifyInstance, FastifyRequest } from 'fastify';

/**
 * Checks that a request was meant for this host and came from its own page.
 *
 * The Host check defeats DNS rebinding, where another site's name is pointed at 127.0.0.1.
 * The Origin check stops other sites from pairing or opening a socket through a visitor's browser.
 */
export class OriginPolicy {
  constructor(
    private port: () => number,
    private publicOrigin: () => string | null,
  ) {}

  private allowed(): Set<string> {
    const local = [`http://127.0.0.1:${this.port()}`, `http://localhost:${this.port()}`];
    const own = this.publicOrigin();
    return new Set(own ? [...local, own] : local);
  }

  hostAllowed(req: FastifyRequest): boolean {
    const host = req.headers.host?.toLowerCase();
    return [...this.allowed()].some((o) => new URL(o).host === host);
  }

  originAllowed(req: FastifyRequest): boolean {
    const { origin, host } = req.headers;
    return (
      typeof origin === 'string' &&
      this.allowed().has(origin) &&
      new URL(origin).host === host?.toLowerCase()
    );
  }
}

/** Accepts only a bare https origin, such as https://kosher.example.com. */
export function parsePublicOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('That is not a web address.');
  }
  if (url.protocol !== 'https:') throw new Error('The address must start with https://');
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Give only the address, with no path: https://name.example.com');
  }
  return url.origin;
}

export function addSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (req, reply, payload) => {
    const host = req.headers.host ?? '';
    // Older Safari does not count wss: as 'self', so this host is named. It was already vetted.
    const socket = /^[a-z0-9.:-]+$/i.test(host) ? ` wss://${host} ws://${host}` : '';
    reply.headers({
      'content-security-policy': [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data:",
        `connect-src 'self'${socket}`,
        "manifest-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; '),
      'strict-transport-security': 'max-age=31536000',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'x-robots-tag': 'noindex, nofollow',
    });
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    return payload;
  });
}
