// The details closed while their notes become a checklist: with the real kernel, so that what is
// stored is looked at, not only what was asked for (AfgZ1ESQ).
import { createItem, createList, generateKey, MemoryStorage, SyncEngine } from '@ensydo/kernel';
import type { Transport } from '@ensydo/kernel';
import { flushSync } from 'svelte';
import { beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({
  changed: () => {},
  engine: null as unknown,
  spaces: [],
  settings: {},
}));
vi.mock('#lib/app.svelte.js', () => ({ app }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { clear: () => {}, warn: () => {} } }));
vi.mock('#lib/undo.js', () => ({ undoable: () => {} }));
vi.mock('#lib/report.js', () => ({
  reportError: (_: string, err: unknown) => {
    throw err;
  },
  reportProblem: () => {},
}));
vi.mock('#lib/motion.svelte.js', () => ({
  editStarted: () => () => {},
  markDataChange: () => {},
  viewShown: () => {},
}));
vi.mock('#lib/flip.js', () => ({ flipRows: (show: () => void) => show() }));
vi.stubGlobal('addEventListener', () => {});
vi.stubGlobal('removeEventListener', () => {});
vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run));
vi.stubGlobal('document', {
  documentElement: { dataset: {} },
  querySelector: () => null,
  querySelectorAll: () => [],
});
import { LocalData } from '#lib/workspace/data.svelte.js';
import { checklistMode } from './checklist.svelte.js';

const NOTES = 'shop\n- [ ] milk\n- [x] eggs';
let engine: SyncEngine;
let task: string;
beforeEach(async () => {
  app.engine = engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: {} as Transport,
    userId: '01890000-0000-7000-8000-000000000001',
    masterKey: await generateKey(),
  });
  const list = await createList(engine, { name: 'Home', order: 'a0' });
  task = await createItem(engine, list, { title: 'Party', body: NOTES, order: 'a0' });
});

/** Turns the notes into a checklist; `close` closes the details, as the page does: the task goes. */
async function toggle(closing: 'before' | 'after') {
  let data!: LocalData;
  // (Without its reads: only what it writes is looked at.)
  $effect.root(() => void (data = new LocalData()))();
  data.readNow = async () => {};
  let shown = $state<object | undefined>({ id: task, checklistMode: false, checklist: [] });
  const wrote = vi.fn();
  const explain = vi.fn();
  let written: Promise<unknown> | undefined;
  let stop = () => {};
  const close = () => {
    stop();
    shown = undefined;
  };
  const p = {
    get task() {
      return shown;
    },
    onchecklistmode(...args: Parameters<LocalData['setChecklistMode']>) {
      written = data.setChecklistMode(...args);
      if (closing === 'after') close();
    },
  };
  let c!: ReturnType<typeof checklistMode>;
  stop = $effect.root(() => {
    c = checklistMode(
      p as never,
      { root: null, explain } as never,
      { settle() {}, body: NOTES, wrote } as never,
    );
  });
  flushSync();
  const done = c.toggleChecklist();
  // (It waits for the new lines' IDs.)
  expect(written).toBeUndefined();
  if (closing === 'before') close();
  await done;
  expect(shown).toBeUndefined();
  expect(wrote).not.toHaveBeenCalled();
  expect(explain).not.toHaveBeenCalled();
  await written;
}

it.each(['before', 'after'] as const)(
  'stores the checklist when the details close %s its write went out',
  async (closing) => {
    await toggle(closing);
    const { fields } = (await engine.storage.get(task))!.payload as unknown as {
      fields: {
        body: string;
        checklistMode: boolean;
        checklist: Record<string, { fields: { text: string; done: string | null } }>;
      };
    };
    expect(fields.checklistMode).toBe(true);
    expect(fields.body).toBe('shop');
    const lines = Object.values(fields.checklist).map((l) => [l.fields.text, !!l.fields.done]);
    expect(lines.sort()).toEqual([
      ['eggs', true],
      ['milk', false],
    ]);
  },
);
