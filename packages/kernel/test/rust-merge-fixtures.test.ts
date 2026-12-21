import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '@ensydo/kernel';
import { utf8 } from '@ensydo/kernel';
import {
  keepMovedOn,
  maxT,
  mergeBase,
  mergePayloads,
  mergeText,
  normalize,
  setFields,
} from '@ensydo/kernel';
import type { FieldPayload, Payload } from '../src/types/schema';

/**
 * The Rust kernel's merge fixtures (crates/ensydo-kernel, `tests/merge.rs`): random payloads from
 * a seeded generator run through merge.ts, which the Rust port must match byte for byte
 * (`JSON.stringify` of every result, key order included).
 * After changing merge.ts or canonical.ts: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-merge`.
 */
const file = `${cwd()}/../../crates/ensydo-kernel/fixtures/merge.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

/** mulberry32: the same cases on every run. */
function prng(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
  const chance = (p: number) => next() < p;
  return { int, pick, chance };
}
type R = ReturnType<typeof prng>;

const TIMES = [
  '0lzk2a8w0000-000-dev1',
  '0lzk2a8w0001-000-dev2',
  '0lzk2a8x0000-000-dev1',
  '0lzk2a8x0000-000-dev2',
  '0lzk2a9z0000-002-dev3',
];
const STRINGS = ['', 'a', 'b', 'Ab', 'é', '￿', '😀', 'x\ny', '"q"\\', '\u0001\t', ' '];
const NUMBERS = [
  0,
  1,
  -1,
  2,
  7,
  1.5,
  0.1 + 0.2,
  1e21,
  1e-7,
  123456789,
  2 ** 53,
  -3.25e-9,
  5e-324,
  // Ties in the last digit: JS rounds them to even.
  1125899906842624.25,
  140737488355328.125,
];
const KEYS = [
  'a',
  'b',
  'B',
  'é',
  'aa',
  '￿',
  '😀',
  'z',
  'day',
  '__proto__x',
  '9',
  '10',
  '01',
  '4294967295',
];
const LINES = ['one', 'two', 'three', 'four', 'five', 'six', ''];

function value(r: R, depth = 0): unknown {
  const k = r.int(depth > 1 ? 4 : 6);
  if (k === 0) return r.pick(STRINGS);
  if (k === 1) return r.pick(NUMBERS);
  if (k === 2) return r.chance(0.5);
  if (k === 3) return null;
  if (k === 4) return Array.from({ length: r.int(3) }, () => value(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = r.int(4); i > 0; i--) o[r.pick(KEYS)] = value(r, depth + 1);
  return o;
}

function text(r: R): string {
  return Array.from({ length: 1 + r.int(5) }, () => r.pick(LINES)).join('\n');
}

/** A text edited from `base`: lines changed, added, removed. */
function edit(r: R, base: string): string {
  const lines = base.split('\n');
  for (let i = r.int(3); i >= 0; i--) {
    const at = r.int(lines.length + 1);
    const k = r.int(3);
    if (k === 0) lines.splice(at, 0, r.pick(LINES));
    else if (k === 1) lines.splice(at, 1);
    else lines[Math.min(at, lines.length - 1)] = r.pick(LINES) + r.int(9);
  }
  return lines.join('\n');
}

/** Values and times in a loosely stamped form, as old and new clients write them. */
function stamped(r: R, fields: Record<string, unknown>) {
  const t = r.pick(TIMES);
  const ts: Record<string, string> = {};
  for (const name of Object.keys(fields)) if (r.chance(0.4)) ts[name] = r.pick(TIMES);
  return r.chance(0.5) || !Object.keys(ts).length ? { t, fields } : { t, ts, fields };
}

function entries(r: R) {
  const out: Record<string, unknown> = {};
  for (let i = r.int(4); i > 0; i--) {
    const fields: Record<string, unknown> = {};
    if (r.chance(0.8)) fields.text = r.pick(STRINGS);
    if (r.chance(0.6)) fields.done = r.chance(0.5);
    out[r.chance(0.3) ? `${r.int(12)}` : `e${r.int(4)}`] = stamped(r, fields);
  }
  return out;
}

const pickSome = (r: R, fields: Record<string, () => unknown>) => {
  const out: Record<string, unknown> = {};
  for (const [name, make] of Object.entries(fields)) if (r.chance(0.6)) out[name] = make();
  return out;
};

/** A payload of `type`; `body` is the text the item's body starts from. */
function payload(r: R, type: string, body: string): Payload {
  const make: Record<string, () => Record<string, unknown>> = {
    item: () =>
      pickSome(r, {
        title: () => r.pick(STRINGS),
        body: () => (r.chance(0.7) ? edit(r, body) : body),
        start: () => r.pick(['2024-01-01', '2024-02-03', null]),
        due: () => r.pick(['2024-01-01', '2024-03-04']),
        checklist: () => entries(r),
        occurrence: () => r.int(3),
        repeat: () => ({ interval: 1, unit: 'month', day: r.int(3) + 1 }),
        tags: () => value(r),
        [r.pick(KEYS)]: () => value(r),
      }),
    contact: () =>
      pickSome(r, {
        email: () => r.pick(STRINGS),
        publicKey: () => r.pick(['pk1', 'pk2']),
        verified: () => r.chance(0.5),
        profile: () => r.pick(['s1', 's2', '']),
        profileApart: () => r.pick(['s1', 's2']),
      }),
    member: () =>
      pickSome(r, {
        user: () => 'u',
        keyVersion: () => r.pick([1, 2, 3, 2.5]),
        removed: () => r.chance(0.5),
      }),
    seen: () => pickSome(r, { space: () => 's', seq: () => r.pick([1, 5, 9, 'x']) }),
    habitLog: () => pickSome(r, { habit: () => 'h', days: () => entries(r) }),
    list: () => pickSome(r, { name: () => r.pick(STRINGS), description: () => edit(r, body) }),
    template: () =>
      pickSome(r, {
        name: () => r.pick(STRINGS),
        content: () => ({
          tasks: Array.from({ length: r.int(3) }, () => ({
            id: 'x',
            fields: r.chance(0.5) ? { title: 'a', due: '2024-01-01' } : { start: '2024-01-02' },
          })),
          other: value(r),
        }),
      }),
  };
  if (type === 'key' || type === 'log') {
    const extra =
      type === 'log' ? { entries: Array.from({ length: r.int(3) }, () => value(r)) } : {};
    return { type, schema: 1, t: r.pick(TIMES), ...extra, data: value(r) } as unknown as Payload;
  }
  const fields = make[type]!();
  const s = stamped(r, fields);
  // Top-level properties in the orders clients have written them.
  return (r.chance(0.5)
    ? { type, schema: r.pick([1, 2]), ...s }
    : { ...s, type, extra: value(r) }) as unknown as Payload;
}

const TYPES = ['item', 'item', 'item', 'contact', 'member', 'seen', 'habitLog', 'list', 'template'];

function attempt<T>(f: () => T): T | { error: string } {
  try {
    return f();
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function cases() {
  const r = prng(42);
  const merge = [];
  const normalized = [];
  const set = [];
  const moved = [];
  for (let i = 0; i < 150; i++) {
    const type = r.chance(0.05) ? r.pick(['key', 'log']) : r.pick(TYPES);
    const body = text(r);
    const a = payload(r, type, body);
    const b = r.chance(0.03) ? payload(r, 'member', body) : payload(r, type, body);
    const base = r.chance(0.7) ? payload(r, type, body) : undefined;
    const out = attempt(() => mergePayloads(a, b, base));
    merge.push({ a, b, ...(base ? { base } : {}), out });
    normalized.push({ p: a, out: attempt(() => normalize(a)) });
    if (type !== 'key' && type !== 'log') {
      normalized.push({ p: a, maxT: maxT(a), mergeBase: mergeBase(a) });
      const changes: [string, unknown?][] = [];
      for (let n = r.int(4); n > 0; n--) {
        const name = r.pick(['title', 'body', 'checklist', 'tags', 'start', 'email', 'seq', 'a']);
        changes.push(r.chance(0.2) ? [name] : [name, value(r)]);
      }
      let count = 0;
      const next = (previous: string) => `${previous}|${count++}`;
      const p = attempt(() => normalize(a)) as FieldPayload;
      // As an object (the last of a name wins), and as the list Rust takes.
      const object = Object.fromEntries(changes.map(([k, v]) => [k, v]));
      const list = Object.entries(object).map(([k, v]) => (v === undefined ? [k] : [k, v]));
      if (!('error' in p)) set.push({ p, changes: list, out: setFields(p, object, next) });
    }
    if (type === 'item' && !('error' in out)) {
      let count = 0;
      const clock = () => (previous: string) => `${previous}|c${count++}`;
      moved.push({ merged: out, a, b, out: keepMovedOn(out, a, b, clock) });
    }
  }
  const text3 = [];
  for (let i = 0; i < 150; i++) {
    const base = text(r);
    const older = r.chance(0.9) ? edit(r, base) : base;
    const newer = r.chance(0.9) ? edit(r, base) : base;
    text3.push({ older, base, newer, out: mergeText(older, base, newer) });
  }
  const canonical = [];
  for (let i = 0; i < 100; i++) {
    const v = value(r);
    canonical.push({ v, json: JSON.stringify(v), canonical: canonicalJson(v) });
  }
  return {
    merge,
    normalize: normalized,
    setFields: set,
    keepMovedOn: moved,
    mergeText: text3,
    canonical,
  };
}

describe('the Rust kernel’s merge fixtures', () => {
  it('merge.fixture.json holds what merge.ts computes', () => {
    const now = JSON.parse(JSON.stringify(cases()));
    if (update) writeFileSync(file, utf8(`${JSON.stringify(now, null, 2)}\n`));
    expect(JSON.parse(new TextDecoder().decode(readFileSync(file)))).toEqual(now);
  });
});
