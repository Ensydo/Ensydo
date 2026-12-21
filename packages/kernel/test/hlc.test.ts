import { describe, expect, it } from 'vitest';
import { compareHlc, Hlc, isHlc, parseHlc } from '@ensydo/kernel';

function fakeClock(start: number) {
  let now = start;
  return { now: () => now, set: (t: number) => (now = t) };
}

describe('HLC', () => {
  it('is monotonic when the wall clock stands still or goes back', () => {
    const c = fakeClock(1000);
    const hlc = new Hlc('aa', c.now);
    const a = hlc.now();
    const b = hlc.now();
    c.set(500);
    const d = hlc.now();
    expect(compareHlc(a, b)).toBe(-1);
    expect(compareHlc(b, d)).toBe(-1);
    expect(parseHlc(d)).toEqual({ wall: 1000, counter: 2, device: 'aa' });
  });

  it('orders by wall time across devices, then counter, then device', () => {
    expect(compareHlc(new Hlc('zz', () => 1000).now(), new Hlc('aa', () => 1001).now())).toBe(-1);
    const x = new Hlc('aa', () => 1000).now();
    const y = new Hlc('bb', () => 1000).now();
    expect(compareHlc(x, y)).toBe(-1);
  });

  it('a device with a slow clock still writes after what it received', () => {
    const fast = new Hlc('fast', () => 5000);
    const slow = new Hlc('slow', () => 1000);
    const remote = fast.now();
    slow.receive(remote);
    const local = slow.now();
    expect(compareHlc(remote, local)).toBe(-1);
    expect(parseHlc(local)).toMatchObject({ wall: 5000, counter: 1 });
  });

  it('string order matches numeric order across digit boundaries', () => {
    const a = new Hlc('aa', () => 999).now();
    const b = new Hlc('aa', () => 1000).now();
    expect(compareHlc(a, b)).toBe(-1);
  });

  it('ignores remote timestamps far in the future', () => {
    const hlc = new Hlc('aa', () => 1000);
    hlc.receive(new Hlc('bb', () => 1000 + 2 * 24 * 3600 * 1000).now());
    expect(parseHlc(hlc.now()).wall).toBe(1000);
  });

  it('carries the counter into the wall time when it overflows', () => {
    const hlc = new Hlc('aa', () => 1000);
    let last = hlc.now();
    for (let i = 0; i < 70000; i++) {
      const next = hlc.now();
      expect(next > last).toBe(true);
      last = next;
    }
  });

  it('after() stamps an edit after a value from a clock far in the future, without moving the clock', () => {
    const hlc = new Hlc('aa', () => 1000);
    const future = new Hlc('bb', () => 1000 + 30 * 24 * 3600 * 1000).now();
    hlc.receive(future); // ignored: too far ahead
    const t = hlc.after(future);
    expect(compareHlc(future, t)).toBe(-1);
    expect(parseHlc(t)).toMatchObject({ device: 'aa', counter: 1 });
    expect(parseHlc(hlc.now()).wall).toBe(1000);
  });

  it('after() is just now() for older values', () => {
    const hlc = new Hlc('aa', () => 5000);
    const old = new Hlc('bb', () => 1000).now();
    expect(parseHlc(hlc.after(old)).wall).toBe(5000);
  });

  it('after() stays at the end of the format instead of wrapping to a smaller value', () => {
    const hlc = new Hlc('aa', () => 1000);
    const end = 'zzzzzzzzzzzzbb';
    // Ties with the end are broken by device ID; nothing can be stamped later.
    expect(hlc.after(end)).toBe('zzzzzzzzzzzzaa');
    expect(compareHlc('zzzzzzzzzzzybb', hlc.after('zzzzzzzzzzzybb'))).toBe(-1);
  });

  it('isHlc() takes well-formed timestamps up to a year ahead', () => {
    const now = 1_800_000_000_000;
    const at = (wall: number) => new Hlc('aa', () => wall).now();
    expect(isHlc(at(now), now)).toBe(true);
    expect(isHlc(at(now + 300 * 864e5), now)).toBe(true);
    expect(isHlc(at(now + 400 * 864e5), now)).toBe(false);
    expect(isHlc('zzzzzzzzzzzzaa', now)).toBe(false);
    expect(isHlc('000000000000', now)).toBe(false); // no device
    expect(isHlc(`${at(now)}${'a'.repeat(40)}`, now)).toBe(false);
    expect(isHlc('ABC0000000000aa', now)).toBe(false);
    expect(isHlc(42, now)).toBe(false);
  });
});
