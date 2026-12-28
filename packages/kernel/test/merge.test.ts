import { describe, expect, it } from 'vitest';
import { formatHlc } from '@ensydo/kernel';
import { PRUNED } from '@ensydo/kernel';
import {
  keepMovedOn,
  maxT,
  mergeBase,
  mergePayloads,
  mergeText,
  normalize,
  payloadsEqual,
  setFields,
  timeOf,
} from '@ensydo/kernel';
import { parsePayload, UnsupportedSchemaError } from '@ensydo/kernel';
import type {
  ContactPayload,
  ItemPayload,
  Payload,
  SeenPayload,
  Stamped,
} from '../src/types/schema';

// Small deterministic PRNG so failures are reproducible.
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const at = (wall: number, device = 'aa', counter = 0) => formatHlc({ wall, counter, device });

/** Values with a time each, in the stamped form (`t` the most common one). */
function stamped(timed: Record<string, [unknown, string]>): Stamped {
  const fields = Object.fromEntries(Object.entries(timed).map(([k, [v]]) => [k, v]));
  const ts = Object.fromEntries(Object.entries(timed).map(([k, [, t]]) => [k, t]));
  return { t: Object.values(ts)[0] ?? at(1), ts, fields };
}

const payload = <P extends Payload>(type: P['type'], timed: Record<string, [unknown, string]>) =>
  normalize({ type, schema: 4, ...stamped(timed) } as P);

function randomItem(r: () => number): ItemPayload {
  const t = () => at(1000 + Math.floor(r() * 3), ['aa', 'bb', 'cc'][Math.floor(r() * 3)]!, 0);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const maybe = (name: string, value: unknown): Record<string, [unknown, string]> =>
    r() < 0.7 ? { [name]: [value, t()] } : {};
  const lines = Object.fromEntries(
    ['l1', 'l2', 'l3']
      .filter(() => r() < 0.6)
      .map((id) => [
        id,
        stamped({
          ...maybe('text', pick(['milk', 'eggs'])),
          ...maybe('done', pick([null, '2026-10-12T00:00:00Z'])),
          order: [pick(['a0', 'a1']), t()],
          ...maybe('deletedAt', pick([null, '2026-10-13T00:00:00Z', PRUNED])),
        }),
      ]),
  );
  const p = payload<ItemPayload>('item', {
    ...maybe('kind', 'task'),
    title: [pick(['a', 'b', 'c']), t()],
    ...maybe('body', pick(['', 'x'])),
    ...maybe('completedAt', pick([null, '2026-10-11T00:00:00Z'])),
    order: [pick(['a0', 'a1']), t()],
    ...maybe('deletedAt', pick([null, '2026-10-12T00:00:00Z'])),
    ...maybe('start', { date: pick(['2026-10-11', '2026-10-12']), time: null }),
    ...maybe('deadline', pick([null, { date: '2026-10-13', time: null }])),
    ...maybe('occurrence', pick([1, 2])),
  });
  return normalize({ ...p, fields: { ...p.fields, checklist: lines } } as ItemPayload);
}

describe('merge', () => {
  const r = rng(42);
  const cases = Array.from({ length: 300 }, () => [randomItem(r), randomItem(r), randomItem(r)]);

  it('is commutative', () => {
    for (const [a, b] of cases)
      expect(payloadsEqual(mergePayloads(a!, b!), mergePayloads(b!, a!))).toBe(true);
  });

  it('is associative', () => {
    for (const [a, b, c] of cases) {
      const left = mergePayloads(mergePayloads(a!, b!), c!);
      const right = mergePayloads(a!, mergePayloads(b!, c!));
      expect(payloadsEqual(left, right)).toBe(true);
    }
  });

  it('is idempotent', () => {
    for (const [a, b] of cases) {
      expect(payloadsEqual(mergePayloads(a!, a!), a!)).toBe(true);
      const ab = mergePayloads(a!, b!);
      expect(payloadsEqual(mergePayloads(ab, b!), ab)).toBe(true);
    }
  });

  it('keeps the newer value per field', () => {
    const base = randomItem(rng(1));
    const a = setFields(base, { title: 'from a' }, () => at(9000, 'aa'));
    const b = setFields(base, { body: 'from b' }, () => at(9000, 'bb'));
    const m = mergePayloads(a, b);
    expect(m.fields.title).toBe('from a');
    expect(m.fields.body).toBe('from b');
  });

  it('a value never set loses to any value', () => {
    const a = payload<ItemPayload>('item', { title: ['x', at(5000)], order: ['a0', at(5000)] });
    const b = setFields(a, { priority: 2 }, () => at(1, 'bb'));
    expect(timeOf(a, 'priority')).toBe('');
    expect(mergePayloads(a, b).fields.priority).toBe(2);
  });

  it('merges checklist lines property by property', () => {
    const t0 = at(5000);
    const line = (text: string) =>
      stamped({ text: [text, t0], done: [null, t0], order: ['a0', t0], deletedAt: [null, t0] });
    const base = randomItem(rng(2));
    const both = {
      ...base,
      fields: { ...base.fields, checklist: { x: line('milk'), y: line('eggs') } },
    };
    const a = normalize(both as unknown as ItemPayload);
    const b = clone(a);
    // a checks "milk" and adds "bread"; b renames "milk" and deletes "eggs".
    const set = (s: Stamped, k: string, v: unknown, t: string) => {
      s.fields[k] = v;
      s.ts = { ...s.ts, [k]: t };
    };
    set(a.fields.checklist!.x!, 'done', '2026-10-13T10:00:00Z', at(6000, 'aa'));
    a.fields.checklist!.z = line('bread') as never;
    set(b.fields.checklist!.x!, 'text', 'oat milk', at(6000, 'bb'));
    set(b.fields.checklist!.y!, 'deletedAt', '2026-10-13T10:00:00Z', at(6000, 'bb'));
    const m = mergePayloads(normalize(a), normalize(b)).fields.checklist!;
    expect(m.x!.fields.text).toBe('oat milk');
    expect(m.x!.fields.done).toBe('2026-10-13T10:00:00Z');
    expect(m.y!.fields.deletedAt).toBe('2026-10-13T10:00:00Z');
    expect(m.z!.fields.text).toBe('bread');
    expect(maxT(mergePayloads(normalize(a), normalize(b)))).toBe(at(6000, 'bb'));
  });

  it('a device that returns after 45 days brings back no tombstoned line', () => {
    const day = 24 * 3600 * 1000;
    const line = (text: string, t: string) =>
      stamped({ text: [text, t], done: [null, t], order: ['a0', t], deletedAt: [null, t] });
    const base = randomItem(rng(3));
    const item = (checklist: Record<string, Stamped>) =>
      normalize({ ...base, fields: { ...base.fields, checklist } } as unknown as ItemPayload);
    // The tablet synced on day 0 and still has both lines; on day 1 "eggs" was deleted, and the
    // line became a tombstone on day 31 (repo.ts prune).
    const stale = item({ x: line('milk', at(0)), y: line('eggs', at(0)) });
    const tombstone = stamped({
      text: ['', at(31 * day)],
      done: [null, at(31 * day)],
      order: ['a0', at(31 * day)],
      deletedAt: [PRUNED, at(31 * day)],
    });
    const server = item({ x: line('milk', at(0)), y: tombstone });
    // On day 45 it edits its copy offline and merges.
    const back = item({ x: line('oat milk', at(45 * day, 'cc')), y: line('eggs', at(0)) });
    for (const ours of [stale, back]) {
      for (const m of [mergePayloads(ours, server), mergePayloads(server, ours)]) {
        expect(m.fields.checklist!.y).toEqual(server.fields.checklist!.y);
        expect(m.fields.checklist!.x!.fields.text).toBe(ours.fields.checklist!.x!.fields.text);
      }
    }
    expect(payloadsEqual(mergePayloads(stale, server), server)).toBe(true);
  });
});

describe('one timestamp per record', () => {
  it('keeps a single `t` for values written together, and `ts` only for later ones', () => {
    const p = payload<ItemPayload>('item', {
      title: ['Buy milk', at(1000)],
      order: ['a0', at(1000)],
      tags: [['home'], at(1000)],
    });
    expect(p).toEqual({
      type: 'item',
      schema: 4,
      t: at(1000),
      fields: { title: 'Buy milk', order: 'a0', tags: ['home'] },
    });
    const edited = setFields(p, { title: 'Buy oat milk' }, () => at(2000));
    expect(edited.t).toBe(at(1000));
    expect(edited.ts).toEqual({ title: at(2000) });
    // When most values are newer, `t` moves to them.
    const more = setFields(edited, { order: 'a1' }, () => at(2000));
    expect(more.t).toBe(at(2000));
    expect(more.ts).toEqual({ tags: at(1000) });
  });

  it('looks the same however it was made', () => {
    const a = payload<ItemPayload>('item', { title: ['x', at(2)], order: ['a0', at(1)] });
    const b = normalize({
      type: 'item',
      schema: 4,
      t: at(2),
      ts: { order: at(1), title: at(2) },
      fields: { order: 'a0', title: 'x' },
    } as ItemPayload);
    expect(payloadsEqual(a, b)).toBe(true);
  });
});

describe('parsePayload', () => {
  it('accepts a valid item', () => {
    const item = randomItem(rng(3));
    expect(parsePayload(item)).toEqual(item);
  });

  it('rejects invalid payloads', () => {
    expect(() => parsePayload({ type: 'item', schema: 4, t: at(1), fields: {} })).toThrow();
  });

  it('keeps record types and fields from newer clients', () => {
    expect(() => parsePayload({ type: 'board', schema: 4, t: at(1), fields: {} })).toThrow(
      UnsupportedSchemaError,
    );
    const item = randomItem(rng(4));
    const newer = setFields(item, { mood: 'happy' }, () => at(5000));
    const parsed = parsePayload(newer);
    expect(parsed).toEqual(newer);
    // Merged like any field, so an edit on an older client keeps it.
    const later = setFields(newer, { mood: 'sad' }, () => at(6000));
    expect(mergePayloads(parsed, parsePayload(later))).toEqual(later);
  });

  it('keeps keys a newer client added inside values, also through a merge', () => {
    const item = randomItem(rng(8));
    const newer = setFields(
      item,
      {
        start: { date: '2026-11-02', time: '09:00', tz: 'Europe/Berlin' },
        repeat: { freq: 'weekly', interval: 1, skipHolidays: true },
      },
      () => at(4000),
    ) as ItemPayload & { fields: { checklist: Record<string, Stamped> } };
    newer.fields.checklist = {
      l9: { t: at(4000), fields: { text: 'milk', order: 'a0', qty: 2 } },
    };
    const parsed = parsePayload(clone(newer)) as ItemPayload;
    expect(parsed).toEqual(newer);
    // An older client edits another field and pushes the whole record back: nothing is lost,
    // whichever order the copies meet in.
    const edited = parsePayload(
      setFields(parsed, { title: 'edited' }, () => at(5000)),
    ) as ItemPayload;
    for (const merged of [mergePayloads(newer, edited), mergePayloads(edited, newer)]) {
      expect(merged.fields.start).toEqual(newer.fields.start);
      expect(merged.fields.repeat).toEqual(newer.fields.repeat);
      expect(merged.fields.checklist).toEqual(newer.fields.checklist);
    }
  });

  it('keeps an unknown `__proto__` key as data', () => {
    const item = randomItem(rng(9));
    const raw = JSON.parse(
      JSON.stringify(
        setFields(item, { start: { date: '2026-11-02', time: null } }, () => at(4000)),
      ).replace('"time":null', '"time":null,"__proto__":{"polluted":true}'),
    ) as unknown;
    const parsed = parsePayload(raw) as ItemPayload;
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    expect(Object.hasOwn(parsed.fields.start!, '__proto__')).toBe(true);
  });

  it('keeps a repeat end next to the repeat through an edit of another field', () => {
    const item = randomItem(rng(5));
    const withEnd = setFields(
      item,
      {
        repeat: { freq: 'weekly', interval: 1 },
        repeatEnd: { left: 3, until: '2026-12-03', paused: true },
      },
      () => at(4000),
    );
    const parsed = parsePayload(withEnd);
    expect(parsed).toEqual(withEnd);
    // An edit of the title elsewhere (the repeat fields untouched, same timestamps): the end stays.
    const edited = parsePayload(setFields(withEnd, { title: 'edited' }, () => at(5000)));
    const merged = mergePayloads(parsed, edited) as ItemPayload;
    expect(merged.fields.repeatEnd).toEqual(withEnd.fields.repeatEnd);
  });

  it('parses lists without a description and merges it as text', () => {
    const old = payload('list', { name: ['Work', at(1)], order: ['a0', at(1)] });
    expect(parsePayload(old)).toEqual(old);
    const mk = (d: string, t: string) =>
      parsePayload(setFields(old as never, { description: d }, () => t));
    const base = mk('one\ntwo\nthree', at(2));
    const merged = mergePayloads(mk('ONE\ntwo\nthree', at(3)), mk('one\ntwo\nTHREE', at(4)), base);
    expect((merged as { fields: { description?: string } }).fields.description).toBe(
      'ONE\ntwo\nTHREE',
    );
  });

  it('rejects timestamps that are no HLC, too long or too far ahead', () => {
    const item = randomItem(rng(6));
    const withT = (t: string) => ({ ...item, t, ts: {} });
    expect(() => parsePayload(withT('not-an-hlc'))).toThrow();
    expect(() => parsePayload(withT(at(1000, 'a'.repeat(100))))).toThrow();
    expect(() => parsePayload(withT(at(Date.now() + 400 * 864e5)))).toThrow();
    expect(() => parsePayload({ ...item, ts: { title: 'zzzzzzzzzzzzzaa' } })).toThrow();
    const ahead = at(Date.now() + 30 * 864e5);
    expect(parsePayload(withT(ahead)).t).toBe(ahead);
  });

  it("takes the calendar's planning hours only as 7 days of from–to or none", () => {
    const week = [
      null,
      { from: '08:00', to: '17:30' },
      { from: '09:30', to: '24:00' },
      { from: '00:00', to: '12:00' },
      null,
      { from: '08:00', to: '21:00' },
      { from: '23:30', to: '24:00' },
    ];
    const settings = (planHours: unknown) => payload('settings', { planHours: [planHours, at(1)] });
    expect(parsePayload(settings(week))).toEqual(settings(week));
    const bad = (i: number, day: unknown) => week.map((d, j) => (j === i ? day : d));
    expect(() => parsePayload(settings(bad(1, { from: '25:00', to: '26:00' })))).toThrow();
    expect(() => parsePayload(settings(bad(1, { from: '08:00', to: '24:30' })))).toThrow();
    expect(() => parsePayload(settings(bad(1, { from: '8:00', to: '17:00' })))).toThrow();
    expect(() => parsePayload(settings(week.slice(0, 6)))).toThrow();
    expect(() => parsePayload(settings([...week, null]))).toThrow();
  });

  it('flags payloads of another schema version', () => {
    expect(() => parsePayload({ type: 'item', schema: 5 })).toThrow(UnsupportedSchemaError);
    expect(() => parsePayload({ type: 'item', schema: 1 })).toThrow(UnsupportedSchemaError);
  });

  describe('text (body) against the last synced version', () => {
    const withBody = (body: string, t: string) => setFields(randomItem(rng(3)), { body }, () => t);
    const base = withBody('# Shopping\nmilk\neggs\nbread', at(1000));
    const merge = (a: string, b: string) => {
      const m = mergePayloads(withBody(a, at(2000)), withBody(b, at(3000, 'bb')), base);
      return { v: m.fields.body, t: timeOf(m, 'body') };
    };

    it('merges edits to different lines', () => {
      expect(
        merge('# Shopping\noat milk\neggs\nbread', '# Shopping\nmilk\neggs\nbread\nbutter'),
      ).toEqual({
        v: '# Shopping\noat milk\neggs\nbread\nbutter',
        t: at(3000, 'bb'),
      });
    });

    it('keeps both versions of lines both changed, the older edit first', () => {
      expect(
        merge('# Shopping\nmilk (2)\neggs\nbread', '# Shopping\nsoy milk\neggs\nbread').v,
      ).toBe('# Shopping\nmilk (2)\nsoy milk\neggs\nbread');
    });

    it('takes the changed side when only one changed it, also when the other changed it back later', () => {
      expect(merge('# Shopping\nmilk\neggs\nbread', 'new').v).toBe('new');
      const m = mergePayloads(
        withBody('changed', at(3000, 'bb')),
        withBody(base.fields.body!, at(2000)),
        base,
      );
      expect(m.fields.body).toBe('changed');
      // Typed and taken out again there, without having seen the change here: it changed nothing.
      const back = mergePayloads(
        withBody('changed', at(2000)),
        withBody(base.fields.body!, at(3000, 'bb')),
        base,
      );
      expect({ v: back.fields.body, t: timeOf(back, 'body') }).toEqual({
        v: 'changed',
        t: at(3000, 'bb'),
      });
    });

    it('an older version brought back (a replayed record) does not undo a newer one', () => {
      // Here: the synced base, edited at 3000. Coming in: an older version, from 2000.
      const here = withBody('# Shopping\nmilk\neggs\nbread\nbutter', at(3000));
      const synced = mergeBase(here);
      const old = withBody('# Shopping\nmilk', at(2000));
      for (const m of [mergePayloads(here, old, synced), mergePayloads(old, here, synced)])
        expect({ v: m.fields.body, t: timeOf(m, 'body') }).toEqual({
          v: here.fields.body,
          t: at(3000),
        });
      // A newer one still comes in.
      const newer = withBody('# Shopping', at(4000));
      expect(mergePayloads(here, newer, synced).fields.body).toBe('# Shopping');
    });

    it('a base says when the record was trashed or restored, if not last of all', () => {
      const deleted = setFields(base, { deletedAt: 5 }, () => at(2000));
      expect(mergeBase(deleted)).not.toHaveProperty('ts.deletedAt');
      const edited = setFields(deleted, { title: 'Later' }, () => at(3000));
      expect(mergeBase(edited)).toMatchObject({ t: at(3000), ts: { deletedAt: at(2000) } });
    });

    it('is the same in either order', () => {
      const a = withBody('x\nmilk\neggs', at(2000));
      const b = withBody('# Shopping\nmilk\nham', at(3000, 'bb'));
      expect(mergePayloads(a, b, base)).toEqual(mergePayloads(b, a, base));
    });

    it('merges two first descriptions: a base without one had the default, empty text', () => {
      const created = randomItem(rng(7));
      delete created.fields.body;
      const synced = mergeBase(created);
      const a = setFields(created, { body: 'from A' }, () => at(2000));
      const b = setFields(created, { body: 'from B' }, () => at(3000, 'bb'));
      expect(mergePayloads(a, b, synced).fields.body).toBe('from A\nfrom B');
      expect(mergePayloads(b, a, synced).fields.body).toBe('from A\nfrom B');
      // Only one side wrote one: that one.
      expect(mergePayloads(a, created, synced).fields.body).toBe('from A');
      // Same for a list's description.
      const list = payload('list', { name: ['Work', at(1)], order: ['a0', at(1)] });
      const la = setFields(list as never, { description: 'one' }, () => at(2000));
      const lb = setFields(list as never, { description: 'two' }, () => at(3000, 'bb'));
      expect(
        (mergePayloads(la, lb, mergeBase(list)) as { fields: { description?: string } }).fields
          .description,
      ).toBe('one\ntwo');
    });

    it('merges text on its own (mergeText): each side’s lines, both of lines both changed', () => {
      const was = '# Shopping\nmilk\neggs';
      expect(mergeText('# Shopping\nmilk\neggs\nbread', was, 'Shopping\nmilk\neggs')).toBe(
        'Shopping\nmilk\neggs\nbread',
      );
      expect(mergeText('# Shopping\noat milk\neggs', was, '# Shopping\nsoy milk\neggs')).toBe(
        '# Shopping\noat milk\nsoy milk\neggs',
      );
      // One side unchanged (or both the same): the other.
      expect(mergeText(was, was, 'x')).toBe('x');
      expect(mergeText('x', was, was)).toBe('x');
      expect(mergeText('x', was, 'x')).toBe('x');
    });

    it('is last write wins without a base', () => {
      expect(
        mergePayloads(withBody('a', at(2000)), withBody('b', at(3000, 'bb'))).fields.body,
      ).toBe('b');
    });
  });
});

describe('a field named __proto__', () => {
  const raw = (title: string, t: string) =>
    JSON.parse(
      `{"type":"item","schema":4,"t":"${t}","fields":{"title":"${title}","order":"a0","__proto__":{"deletedAt":"${t}","completedAt":"${t}"}}}`,
    ) as unknown;
  const plain = (fields: object) => {
    expect(Object.getPrototypeOf(fields)).toBe(Object.prototype);
    expect(Object.hasOwn(fields, '__proto__')).toBe(true);
    expect((fields as { deletedAt?: unknown }).deletedAt).toBeUndefined();
  };

  it('stays data through parsing, normalizing, merging and setting', () => {
    const a = normalize(parsePayload(raw('a', at(1000)))) as ItemPayload;
    plain(a.fields);
    const b = normalize(parsePayload(raw('b', at(2000)))) as ItemPayload;
    plain(mergePayloads(a, b).fields);
    plain(setFields(a, { title: 'c' }, () => at(3000)).fields);
    // Only one side has it: the other doesn't read one from its prototype.
    const without = payload<ItemPayload>('item', { title: ['b', at(2000)], order: ['a0', at(1)] });
    for (const m of [mergePayloads(a, without, mergeBase(a)), mergePayloads(without, a)]) {
      plain(m.fields);
      expect(m).toEqual(mergePayloads(a, without));
    }
    expect(timeOf(without, '__proto__')).toBe('');
    expect(timeOf(without, 'constructor')).toBe('');
  });
});

describe('contacts', () => {
  const contact = (key: string, keyAt: string, verified: boolean | undefined, verifiedAt: string) =>
    payload<ContactPayload>('contact', {
      userId: ['u1', at(1)],
      publicKey: [key, keyAt],
      ...(verified === undefined ? {} : { verified: [verified, verifiedAt] }),
    });

  it('keeps `verified` only with the key it was set for', () => {
    // Verified K1 late; the newer key K2 comes from elsewhere, unverified (or never verified).
    const a = contact('K1', at(1000), true, at(5000));
    for (const b of [
      contact('K2', at(3000), false, at(2000)),
      contact('K2', at(3000), undefined, ''),
    ])
      for (const m of [mergePayloads(a, b), mergePayloads(b, a)]) {
        expect(m.fields.publicKey).toBe('K2');
        expect(m.fields.verified ?? false).toBe(false);
        expect(mergePayloads(a, b)).toEqual(mergePayloads(b, a));
      }
  });

  it('merges `verified` as usual when both have the same key', () => {
    const m = mergePayloads(
      contact('K1', at(1000), false, at(2000)),
      contact('K1', at(1000), true, at(3000)),
    );
    expect(m.fields.verified).toBe(true);
  });
});

describe('saved filters', () => {
  const filter = (name: string, rules: object, t: number) =>
    payload('filter', { name: [name, at(t)], order: ['a0', at(1)], rules: [rules, at(t)] });

  it('parses, keeps unknown rule keys, and merges field by field', () => {
    const a = parsePayload(filter('Work', { tags: ['work'], future: { x: 1 } }, 2));
    expect(a.type).toBe('filter');
    expect((a as { fields: { rules: object } }).fields.rules).toMatchObject({ future: { x: 1 } });
    const b = parsePayload(filter('Work!', { tags: ['job'] }, 3));
    const merged = mergePayloads(a, b) as { fields: { name: string; rules: object } };
    expect(merged.fields.name).toBe('Work!');
    expect(merged.fields.rules).toEqual({ tags: ['job'] });
  });

  it('rejects invalid rules', () => {
    expect(() => parsePayload(filter('x', { priorities: [7] }, 2))).toThrow();
  });
});

describe('a repeating task moving on (vtWFtUYK)', () => {
  const ahead = payload<ItemPayload>('item', {
    title: ['t', at(1)],
    order: ['a0', at(1)],
    start: [{ date: '2026-10-13', time: null }, at(3)],
    occurrence: [2, at(3)],
  });
  const stale = payload<ItemPayload>('item', {
    title: ['t', at(1)],
    order: ['a0', at(1)],
    start: [{ date: '2026-10-12', time: null }, at(9, 'bb')],
    deadline: [{ date: '2026-10-13', time: null }, at(9, 'bb')],
    occurrence: [1, at(9, 'bb')],
  });
  const clock = () => (previous: string) => (previous < at(20, 'cc') ? at(20, 'cc') : previous);

  it('sets the values of the version further on again, newer than the stale ones', () => {
    for (const [x, y] of [
      [ahead, stale],
      [stale, ahead],
    ]) {
      const m = keepMovedOn(mergePayloads(x!, y!), x!, y!, clock);
      expect(m.fields.start?.date).toBe('2026-10-13');
      expect(m.fields.occurrence).toBe(2);
      expect(timeOf(m, 'start')).toBe(at(20, 'cc'));
      // Not on the version further on: the stale one stays.
      expect(m.fields.deadline?.date).toBe('2026-10-13');
      // Merged again with the stale version (an old client's LWW merge), it stays.
      expect(payloadsEqual(mergePayloads(m, stale), m)).toBe(true);
      expect(payloadsEqual(keepMovedOn(mergePayloads(m, stale), m, stale, clock), m)).toBe(true);
    }
  });

  it('changes nothing with equal counts or when the version further on won', () => {
    const later = setFields(stale, { occurrence: 2 }, () => at(10, 'bb'));
    expect(keepMovedOn(mergePayloads(ahead, later), ahead, later, clock)).toEqual(
      mergePayloads(ahead, later),
    );
    const newer = setFields(ahead, { title: 'u' }, () => at(30));
    const m = mergePayloads(newer, ahead);
    expect(keepMovedOn(m, newer, ahead, clock)).toBe(m);
  });

  it("brings back the rule's day of month (Pv2zZn6H), but not other edits of the rule", () => {
    const monthly = { freq: 'monthly' as const, interval: 1 };
    const feb = setFields(ahead, { repeat: { ...monthly, day: 31 } }, () => at(3));
    const behind = setFields(stale, { repeat: monthly }, () => at(9, 'bb'));
    const m = keepMovedOn(mergePayloads(feb, behind), feb, behind, clock);
    expect(m.fields.repeat).toEqual({ ...monthly, day: 31 });
    const edited = setFields(stale, { repeat: { ...monthly, interval: 2 } }, () => at(9, 'bb'));
    const e = keepMovedOn(mergePayloads(feb, edited), feb, edited, clock);
    expect(e.fields.repeat).toEqual({ ...monthly, interval: 2 });
  });
});

describe('max merge (seen marks)', () => {
  it('keeps the larger number whichever was written last, in any order', () => {
    const far = payload<SeenPayload>('seen', { space: ['s', at(1)], seq: [20, at(1)] });
    const near = payload<SeenPayload>('seen', { space: ['s', at(1)], seq: [10, at(5, 'bb')] });
    for (const m of [mergePayloads(far, near), mergePayloads(near, far)])
      expect(m.fields.seq).toBe(20);
    expect(mergePayloads(far, far)).toEqual(far);
  });
});

describe('dropping `due` from stored records (vxkJfFSg)', () => {
  const d = (date: string) => ({ date, time: null });
  /** The records prod holds: written with both names, only `due` (before the rename), neither. */
  const shapes: [string, Record<string, [unknown, string]>, unknown][] = [
    [
      'both, one write',
      { title: ['a', at(5)], start: [d('2026-11-02'), at(5)], due: [d('2026-11-02'), at(5)] },
      d('2026-11-02'),
    ],
    [
      'both, due newer (old client)',
      { title: ['a', at(5)], start: [d('2026-11-02'), at(5)], due: [d('2026-11-09'), at(7)] },
      d('2026-11-09'),
    ],
    [
      'both, start newer',
      { title: ['a', at(5)], start: [d('2026-11-03'), at(8)], due: [d('2026-11-02'), at(6)] },
      d('2026-11-03'),
    ],
    ['both cleared', { title: ['a', at(5)], start: [null, at(6)], due: [null, at(6)] }, null],
    ['only due', { title: ['a', at(5)], due: [d('2026-10-20'), at(4)] }, d('2026-10-20')],
    ['neither', { title: ['a', at(5)] }, undefined],
  ];

  it.each(shapes)('%s: keeps the date, leaves `due` out, and is idempotent', (_, timed, start) => {
    const stored = { type: 'item', schema: 4, ...stamped(timed) } as ItemPayload;
    const once = normalize(clone(stored));
    expect(once.fields.start).toEqual(start);
    expect('due' in once.fields).toBe(false);
    expect(once.ts?.due).toBeUndefined();
    expect(once.fields.title).toBe('a');
    expect(normalize(clone(once))).toEqual(once);
    // Payloads are normalized when read (decrypt, storage), so a device still holding the stored
    // version merges to the same, in either order; and so does a raw merge once read back.
    expect(mergePayloads(once, normalize(clone(stored)))).toEqual(once);
    expect(mergePayloads(normalize(clone(stored)), once)).toEqual(once);
    expect(normalize(mergePayloads(stored, once))).toEqual(once);
  });
});
