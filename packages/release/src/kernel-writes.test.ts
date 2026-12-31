import { describe, expect, it } from 'vitest';
import { FEATURES, KERNEL_WRITES } from '../../../features/manifest.ts';
import {
  callsIn,
  check,
  coreEventExists,
  engineFunctions,
  main,
  type KernelWrite,
} from './kernel-writes.ts';

const root = new URL('../../../', import.meta.url).pathname;
const features = new Set(['tasks.checklist']);
const always = () => true;

describe('kernel writes (DR-2)', () => {
  it('finds the functions that take the engine, in both declaration forms', () => {
    const found = engineFunctions([
      'export declare function createItem(engine: SyncEngine, fields: Obj): Promise<string>;',
      'export declare const updateChecklist: (\n  engine: SyncEngine,\n  id: string,\n) => Promise<void>;',
      'export declare function shiftDate(date: string, days: number): string;',
    ]);
    expect([...found].sort()).toEqual(['createItem', 'updateChecklist']);
  });

  it("reads value imports from any entry point and the engine's record writes", () => {
    const text = `
      import { createItem, type Obj, orderBetween as ob } from '@ensydo/kernel';
      import type { SyncEngine } from '@ensydo/kernel';
      import { parseHlc } from '@ensydo/kernel/protocol';
      export { trashTree } from "@ensydo/kernel";
      import {
        // createList,
        markSeen, /* why */
      } from '@ensydo/kernel';
      await engine.writeMany(records);
      await data.engine().restoreBackup(a, b);
      navigator.clipboard.write(x);`;
    expect(callsIn(text).sort()).toEqual([
      'SyncEngine.restoreBackup',
      'SyncEngine.writeMany',
      'createItem',
      'markSeen',
      'orderBetween',
      'parseHlc',
      'trashTree',
    ]);
  });

  it('refuses a write with no entry, and leaves reads alone', () => {
    const calls = new Map([
      ['createItem', ['a.ts']],
      ['listContent', ['b.ts']],
      ['shiftDate', ['c.ts']],
    ]);
    const writers = new Set(['createItem', 'listContent']);
    const errors = check(calls, writers, {}, always, features, 0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^createItem \(a\.ts\) writes and isn't in KERNEL_WRITES/);
  });

  it('accepts each kind of entry and checks it', () => {
    const calls = new Map([
      ['a', ['x.ts']],
      ['b', ['x.ts']],
      ['c', ['x.ts']],
      ['d', ['x.ts']],
    ]);
    const writers = new Set(['a', 'b', 'c', 'd']);
    const entries: Record<string, KernelWrite> = {
      a: { core: ['checklist::Edit'] },
      b: { webOnly: 'the browser only' },
      c: { bookkeeping: 'a read mark' },
      d: { pending: 'gohxtBNy', feature: 'tasks.checklist' },
    };
    expect(check(calls, writers, entries, always, features, 1)).toEqual([]);
    const bad: Record<string, KernelWrite> = {
      a: { core: ['checklist::Nope'] },
      b: { webOnly: ' ' },
      c: { bookkeeping: 'ok' },
      d: { pending: 'short', feature: 'tasks.nope' },
      e: { bookkeeping: 'nobody calls it' },
    };
    expect(check(calls, writers, bad, (e) => e !== 'checklist::Nope', features, 1)).toEqual([
      'a: the core has no Event checklist::Nope (`<feature>::<Variant>`)',
      'b: say why',
      "d: `pending` is a task's 8-character id",
      'd: no feature tasks.nope',
      'e: no app calls it any more; drop its entry',
    ]);
  });

  it('holds the pending entries to the pin both ways', () => {
    const calls = new Map([['a', ['x.ts']]]);
    const entries: Record<string, KernelWrite> = {
      a: { pending: 'gohxtBNy', feature: 'tasks.checklist' },
    };
    expect(check(calls, new Set(['a']), entries, always, features, 0)[0]).toMatch(
      /1 pending kernel writes, the pin is 0/,
    );
    expect(check(calls, new Set(['a']), entries, always, features, 2)[0]).toMatch(
      /lower PENDING_PIN .* to 1/,
    );
  });

  it("finds the core's Event variants", () => {
    expect(coreEventExists(root, 'checklist::Tick')).toBe(true);
    expect(coreEventExists(root, 'checklist::Nope')).toBe(false);
    expect(coreEventExists(root, 'nope::Tick')).toBe(false);
    expect(coreEventExists(root, 'screens::TryCalendar')).toBe(true);
    expect(coreEventExists(root, 'screens::Nope')).toBe(false);
    // In that file, but another enum's.
    expect(coreEventExists(root, 'screens::Bar')).toBe(false);
    expect(coreEventExists(root, '../x::Tick')).toBe(false);
  });

  it('passes on the repo as it is', async () => {
    expect(Object.keys(KERNEL_WRITES).length).toBeGreaterThan(0);
    expect(FEATURES.length).toBeGreaterThan(0);
    expect(await main(root)).toBe(0);
  });
});
