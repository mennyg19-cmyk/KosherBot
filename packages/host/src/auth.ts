import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const TOKEN_BYTES = 32;

export function hashPin(pin: string, salt: string): string {
  return createHash('sha256').update(`${salt}:${pin}`).digest('hex');
}

export function verifyPin(pin: string, salt: string, expectedHash: string): boolean {
  const got = hashPin(pin, salt);
  try {
    return timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(expectedHash, 'hex'));
  } catch {
    return false;
  }
}

export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

export function generatePairingCode(): string {
  const n = randomBytes(3).readUIntBE(0, 3) % 1_000_000;
  return n.toString().padStart(6, '0');
}

export interface SessionRecord {
  token: string;
  deviceName: string;
  role: 'user' | 'admin';
  createdAt: number;
  expiresAt: number;
}

export class SessionStore {
  private sessions = new Map<string, SessionRecord>();

  create(deviceName: string, role: 'user' | 'admin', ttlMs: number): SessionRecord {
    const token = generateToken();
    const now = Date.now();
    const rec: SessionRecord = {
      token,
      deviceName,
      role,
      createdAt: now,
      expiresAt: now + ttlMs,
    };
    this.sessions.set(token, rec);
    return rec;
  }

  get(token: string | undefined): SessionRecord | null {
    if (!token) return null;
    const s = this.sessions.get(token);
    if (!s) return null;
    if (Date.now() > s.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    return s;
  }

  elevateToAdmin(token: string): boolean {
    const s = this.get(token);
    if (!s) return false;
    s.role = 'admin';
    return true;
  }

  revoke(token: string): void {
    this.sessions.delete(token);
  }

  count(): number {
    this.prune();
    return this.sessions.size;
  }

  prune(): void {
    const now = Date.now();
    for (const [k, v] of this.sessions) {
      if (v.expiresAt < now) this.sessions.delete(k);
    }
  }
}

export class PairingManager {
  code: string | null = null;
  expiresAt = 0;

  refresh(): { code: string; expiresAt: number } {
    this.code = generatePairingCode();
    this.expiresAt = Date.now() + 10 * 60 * 1000;
    return { code: this.code, expiresAt: this.expiresAt };
  }

  validate(code: string): boolean {
    if (!this.code || Date.now() > this.expiresAt) return false;
    const a = Buffer.from(code.trim());
    const b = Buffer.from(this.code);
    if (a.length !== b.length) return false;
    try {
      return timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }
}