import { describe, expect, it } from 'vitest';
import { START_MARKS, VERSION_KEY, startSpan, startVersion } from './telemetry-start';

const mark = (name: string, startTime: number, detail?: unknown) =>
  ({ name, startTime, detail, entryType: 'mark', duration: 0 }) as unknown as PerformanceMark;

const nav = {
  name: 'https://app.ensydo.com/l/abcdefgh',
  type: 'reload',
  responseEnd: 40,
  transferSize: 0,
  workerStart: 0,
} as unknown as PerformanceNavigationTiming;

/** A start's marks, every step of START_MARKS but `me` (an offline-first start) */
const marks = START_MARKS.filter((n) => n !== 'ensydo:me' && n !== 'ensydo:painted').map((n, i) =>
  mark(n, 100 + i * 50, n === 'ensydo:loaded' ? { records: 2500 } : undefined),
);
const painted = mark('ensydo:painted', 900, { rows: 42 });
const all = [...marks, painted];

const visible = { nav, hidden: false, shown: undefined, newVersion: false, sw: true };

describe('startSpan', () => {
  it("adds the Android app's Keystore calls before painted (NyeOW4tD)", () => {
    const vault = [
      {
        name: 'ensydo:vault',
        entryType: 'measure',
        startTime: 300,
        duration: 200,
        detail: { op: 'open', wait: 150, ms: 40, warm: 60 },
      },
    ] as unknown as PerformanceEntry[];
    const span = startSpan(all, painted, { ...visible, vault })!;
    expect(span.attributes).toMatchObject({
      'ensydo.start.vault.calls': 1,
      'ensydo.start.vault.wait_ms': 150,
      'ensydo.start.vault.op_ms': 40,
      'ensydo.start.vault.first_warm_ms': 60,
    });
    expect(span.events.filter((e) => e.name.startsWith('vault'))).toEqual([
      { name: 'vault open', at: 300 },
      { name: 'vault open done', at: 500 },
    ]);
    expect(
      startSpan(all, painted, visible)!.attributes['ensydo.start.vault.calls'],
    ).toBeUndefined();
  });

  it('names the events after the marks without their prefix, in order, the html first', () => {
    const span = startSpan(all, painted, visible)!;
    expect(span.events.map((e) => e.name)).toEqual([
      'html',
      'js',
      'boot',
      'token',
      'db',
      'device',
      'unlocked',
      'key-read',
      'key-vault',
      'key-sodium',
      'key-copy',
      'key-loaded',
      'kept',
      'keyring',
      'engine',
      'ready',
      'loaded',
      'painted',
    ]);
    expect(span.events[0]).toEqual({ name: 'html', at: 40 });
    expect(span.end).toBe(900);
  });

  it('says what kind of start it was, content free', () => {
    const { attributes } = startSpan(all, painted, { ...visible, newVersion: true })!;
    expect(attributes).toMatchObject({
      'ensydo.start.records': 2500,
      'ensydo.start.rows': 42,
      'ensydo.start.device': true,
      'ensydo.start.cached_shell': true,
      'ensydo.start.sw_route': 'cache',
      'ensydo.start.path': 'list',
      'ensydo.start.hidden': false,
      'ensydo.start.new_version': true,
      'ensydo.start.nav': 'reload',
    });
    // Nothing but numbers, booleans and short kinds.
    for (const v of Object.values(attributes))
      expect(['number', 'boolean', 'string', 'undefined']).toContain(typeof v);
  });

  it('sends a foreground start for the histogram', () => {
    expect(startSpan(all, painted, visible)!.foreground).toBe(true);
  });

  it('sends a start that opened in the background, with when it was shown, not for the histogram', () => {
    const span = startSpan(all, painted, { ...visible, hidden: true, shown: 870 })!;
    expect(span.foreground).toBe(false);
    expect(span.attributes['ensydo.start.hidden']).toBe(true);
    const names = span.events.map((e) => e.name);
    expect(span.events.find((e) => e.name === 'shown')).toEqual({ name: 'shown', at: 870 });
    // In time order: after loaded (850), before painted (900).
    expect(names.indexOf('shown')).toBe(names.indexOf('painted') - 1);
  });

  it('sends one still in the background when painted, without a shown event', () => {
    const span = startSpan(all, painted, { ...visible, hidden: true, shown: undefined })!;
    expect(span.attributes['ensydo.start.hidden']).toBe(true);
    expect(span.events.some((e) => e.name === 'shown')).toBe(false);
    // Shown only after it was painted: not part of this start.
    const later = startSpan(all, painted, { ...visible, hidden: true, shown: 5000 })!;
    expect(later.events.some((e) => e.name === 'shown')).toBe(false);
  });

  it('sends nothing for a start that asked something on the way (no unlocked)', () => {
    const asked = all.filter((m) => m.name !== 'ensydo:unlocked');
    expect(startSpan(asked, painted, visible)).toBeNull();
  });

  it('leaves out what it can’t know without a navigation entry or storage', () => {
    const { attributes, events } = startSpan(all, painted, {
      ...visible,
      nav: undefined,
      newVersion: null,
    })!;
    expect(attributes['ensydo.start.nav']).toBeUndefined();
    expect(attributes['ensydo.start.path']).toBeUndefined();
    expect(attributes['ensydo.start.new_version']).toBeUndefined();
    expect(events[0]!.name).toBe('js');
  });
});

describe('startVersion', () => {
  const store = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      m,
    };
  };

  it('is the first start of a build once per build', () => {
    const s = store();
    expect(startVersion('1', s)).toBe(true);
    expect(s.m.get(VERSION_KEY)).toBe('1');
    expect(startVersion('1', s)).toBe(false);
    expect(startVersion('2', s)).toBe(true);
    expect(startVersion('2', s)).toBe(false);
  });

  it('is unknown when storage is blocked', () => {
    const blocked = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {},
    };
    expect(startVersion('1', blocked)).toBeNull();
  });
});
