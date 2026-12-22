import {
  generateKey,
  META_REMINDERS_UPLOADED,
  type LocalRecord,
  type SyncEngine,
} from '@ensydo/kernel';
import { beforeEach, expect, it, vi } from 'vitest';

const put = vi.fn(async (_: unknown[], _events?: unknown) => {});
vi.mock('./api', () => ({ putReminders: put }));
vi.mock('./format.svelte', () => ({ weekStartsOn: () => 1 }));

const { uploadReminders } = await import('./reminders');

const soon = (days: number) => ({
  date: new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10),
  time: '09:00',
});
const task = (fields: object) =>
  ({
    id: 'a',
    spaceId: 'list',
    payload: {
      type: 'item',
      schema: 4,
      t: '00000000100aa',
      fields: {
        kind: 'task',
        title: 'Pill',
        order: 'a0',
        start: soon(3),
        reminders: [0],
        ...fields,
      },
    },
  }) as unknown as LocalRecord;

const meta = new Map<string, string>();
let engine: SyncEngine;
beforeEach(async () => {
  const key = await generateKey();
  engine = {
    storage: {
      getMeta: async (k: string) => meta.get(k),
      setMeta: async (k: string, v: string) => void meta.set(k, v),
    },
    reminderKey: async () => key,
    oldReminderKey: async () => null,
    spaces: async () => [],
  } as unknown as SyncEngine;
});

it('uploads when a time changed or the server lost them, not for a new description', async () => {
  await uploadReminders(engine, [task({})]);
  expect(put).toHaveBeenCalledTimes(1);
  expect(put.mock.calls[0]![0].length).toBeGreaterThan(0);

  await uploadReminders(engine, [task({ body: 'With water' })]);
  expect(put).toHaveBeenCalledTimes(1);

  await uploadReminders(engine, [task({ start: soon(4) })]);
  expect(put).toHaveBeenCalledTimes(2);

  // A restored server has the dump's schedule: the engine clears the mark, the tasks are the same.
  meta.set(META_REMINDERS_UPLOADED, '');
  await uploadReminders(engine, [task({ start: soon(4) })]);
  expect(put).toHaveBeenCalledTimes(3);
});
