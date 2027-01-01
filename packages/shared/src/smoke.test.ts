import { describe, it, expect } from 'vitest';
import { PROTOCOL_VERSION } from './protocol.js';

describe('shared', () => {
  it('pins protocol version', () => {
    expect(PROTOCOL_VERSION).toBe(2);
  });
});