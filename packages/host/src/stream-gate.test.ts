import type { ScreenKind } from '@kosher-bot/shared';
import { describe, expect, it } from 'vitest';
import { StreamGate } from './stream-gate.js';

const setup = () => {
  const c = { at: 0 };
  const gate = new StreamGate({ idleMs: 90_000, adminMaxMs: 900_000, now: () => c.at });
  return { c, gate };
};

describe('StreamGate', () => {
  it('starts locked', () => {
    expect(setup().gate.isOpen).toBe(false);
  });

  it.each<ScreenKind>(['sign_in', 'approval', 'vault', 'permission', 'unknown'])(
    'opens for %s and relocks when chat returns',
    (screen) => {
      const { gate } = setup();
      gate.observe(screen);
      expect(gate.reason).toBe('app_screen');
      gate.observe('chat');
      expect(gate.isOpen).toBe(false);
    },
  );

  it.each<ScreenKind>(['chat', 'foreign', 'unavailable'])('stays locked on %s', (screen) => {
    const { gate } = setup();
    gate.observe(screen);
    expect(gate.isOpen).toBe(false);
    gate.observe('approval');
    gate.observe(screen);
    expect(gate.isOpen).toBe(false);
  });

  it('relocks when idle and does not reopen for the same screen by itself', () => {
    const { c, gate } = setup();
    gate.observe('sign_in');
    c.at = 89_999;
    gate.observe('sign_in');
    expect(gate.isOpen).toBe(true);
    c.at = 90_000;
    expect(gate.isOpen).toBe(false);
    gate.observe('sign_in');
    expect(gate.isOpen).toBe(false);
    expect(gate.canResume).toBe(true);
    expect(gate.resume()).toBe(true);
    expect(gate.isOpen).toBe(true);
  });

  it('stays open while in use', () => {
    const { c, gate } = setup();
    gate.observe('sign_in');
    c.at = 80_000;
    gate.touch();
    c.at = 160_000;
    expect(gate.isOpen).toBe(true);
  });

  it('opens again for a different screen after an idle lock', () => {
    const { c, gate } = setup();
    gate.observe('sign_in');
    c.at = 90_000;
    gate.observe('sign_in');
    gate.observe('approval');
    expect(gate.isOpen).toBe(true);
  });

  it('cannot be resumed from chat or another app', () => {
    const { gate } = setup();
    gate.observe('chat');
    expect(gate.resume()).toBe(false);
    gate.observe('foreign');
    expect(gate.resume()).toBe(false);
    expect(gate.isOpen).toBe(false);
  });

  describe('opened by a parent', () => {
    it('is visible only on the phone where the PIN was entered', () => {
      const { gate } = setup();
      gate.observe('chat');
      gate.openForAdmin('parent');
      expect(gate.canView('parent')).toBe(true);
      expect(gate.canView('child')).toBe(false);
    });

    it('stays open over chat, then relocks once another screen has come and gone', () => {
      const { gate } = setup();
      gate.observe('chat');
      gate.openForAdmin('p');
      gate.observe('chat');
      expect(gate.isOpen).toBe(true);
      gate.observe('foreign');
      expect(gate.isOpen).toBe(true);
      gate.observe('chat');
      expect(gate.isOpen).toBe(false);
    });

    it('relocks when idle, after 15 minutes of use, and when the parent leaves', () => {
      const { c, gate } = setup();
      gate.observe('chat');
      gate.openForAdmin('p');
      c.at = 90_000;
      expect(gate.isOpen).toBe(false);

      gate.openForAdmin('p');
      const from = c.at;
      while (c.at - from < 900_000) {
        expect(gate.isOpen).toBe(true);
        gate.touch();
        c.at += 60_000;
      }
      expect(gate.isOpen).toBe(false);

      gate.openForAdmin('p');
      gate.releaseAdmin('someone-else');
      expect(gate.isOpen).toBe(true);
      gate.releaseAdmin('p');
      expect(gate.isOpen).toBe(false);
    });
  });

  it('changes epoch on every open and close', () => {
    const { gate } = setup();
    const seen = [gate.epoch];
    gate.observe('approval');
    seen.push(gate.epoch);
    gate.observe('chat');
    seen.push(gate.epoch);
    expect(new Set(seen).size).toBe(3);
  });
});
