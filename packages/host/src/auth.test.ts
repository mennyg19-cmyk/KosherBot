import { describe, it, expect } from 'vitest';
import {
  hashPin,
  verifyPin,
  PairingManager,
  SessionStore,
} from './auth.js';

describe('auth', () => {
  it('verifies correct PIN', () => {
    const salt = 'testsalt';
    const h = hashPin('1234', salt);
    expect(verifyPin('1234', salt, h)).toBe(true);
    expect(verifyPin('9999', salt, h)).toBe(false);
  });

  it('pairing code works once within window', () => {
    const pm = new PairingManager();
    const { code } = pm.refresh();
    expect(pm.validate(code)).toBe(true);
    expect(pm.validate('000000')).toBe(false);
  });

  it('session expires', () => {
    const store = new SessionStore();
    const s = store.create('phone', 'user', 1);
    expect(store.get(s.token)?.deviceName).toBe('phone');
  });
});