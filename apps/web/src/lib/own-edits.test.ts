import { formatHlc, project, type LocalRecord, type Payload, type Received } from '@ensydo/kernel';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Describe } from './history';
import {
  _resetOwn,
  changeText,
  deviceIcon,
  deviceName,
  drainOwn,
  ownCard,
  ownTelemetry,
  queueOwn,
} from './own-edits';

const ME = 'me';
const LIST = '00000000-0000-4000-8000-000000000001';
const TASK = '00000000-0000-4000-8000-000000000100';
const TASK2 = '00000000-0000-4000-8000-000000000101';
const PHONE = 'phone00001';
const HERE = 'laptop0001';
const NOW = Date.now();
const old = formatHlc({ wall: NOW - 3_600_000, counter: 0, device: HERE });
const now = formatHlc({ wall: NOW - 1000, counter: 0, device: PHONE });

function rec(id: string, spaceId: string, payload: unknown): LocalRecord {
  return {
    id,
    spaceId,
    keyId: `${spaceId}:1`,
    payload: payload as LocalRecord['payload'],
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  };
}

const device = (id: string, ua: string) =>
  rec(`dev-${id}`, ME, {
    type: 'device',
    schema: 4,
    t: old,
    fields: { device: id, ua },
  });
const list = rec(LIST, LIST, {
  type: 'list',
  schema: 4,
  t: old,
  fields: { name: 'Home', order: 'a0' },
});
const task = (id: string, fields: Record<string, unknown>, ts: Record<string, string> = {}) =>
  ({
    type: 'item',
    schema: 4,
    t: old,
    ...(Object.keys(ts).length ? { ts } : {}),
    fields: { title: id === TASK ? 'Call the plumber' : 'Buy stamps', order: 'a0', ...fields },
  }) as Payload;

const d: Describe = {
  me: ME,
  listName: (id) => (id === LIST ? 'Home' : null),
  personName: () => 'Ann',
  sectionName: () => null,
};

beforeEach(() => _resetOwn());

describe('own edits on the web', () => {
  it('drains edits of my other devices once the view has the task, and says them on a card', async () => {
    const before = task(TASK, { priority: 0 });
    const after = task(TASK, { priority: 3 }, { priority: now });
    const done = task(TASK2, { completedAt: new Date(NOW).toISOString() }, { completedAt: now });
    const got: Received[] = [
      { spaceId: LIST, id: TASK, before, after },
      { spaceId: LIST, id: TASK2, before: task(TASK2, {}), after: done },
    ];
    queueOwn(got);
    // Not in the view yet: waits.
    expect(await drainOwn(project([list]), HERE)).toEqual([]);
    const view = project([
      list,
      device(PHONE, 'Android app'),
      device(HERE, 'Firefox · Windows'),
      rec(TASK, LIST, after),
      rec(TASK2, LIST, done),
    ]);
    const edits = await drainOwn(view, HERE);
    expect(edits.map((e) => e.itemId)).toEqual([TASK, TASK2]);
    expect(await drainOwn(view, HERE)).toEqual([]); // drained

    const card = ownCard(edits, view, d);
    expect(card).toMatchObject({
      device: 'phone',
      title: 'Your phone · 2 tasks',
      lines: [
        { subject: '“Call the plumber”', detail: 'Priority changed: No priority → High' },
        { subject: '“Buy stamps”', detail: 'Completed' },
      ],
      to: { listId: LIST, taskId: TASK, others: [TASK2] },
    });
    expect(ownCard(edits.slice(0, 1), view, d)).toMatchObject({
      title: 'Your phone',
      to: { listId: LIST, taskId: TASK },
    });
    // Telemetry: counts, field names, kind, delay; no titles.
    const t = ownTelemetry(edits, view, NOW);
    expect(t).toEqual({
      tasks: 2,
      changes: 2,
      fields: 'completed,priority',
      device: 'app',
      delay_ms: 1000,
    });
    expect(JSON.stringify(t)).not.toMatch(/plumber|stamps/);
  });

  it('nothing without device records (no other devices known)', async () => {
    queueOwn([
      {
        spaceId: LIST,
        id: TASK,
        before: task(TASK, {}),
        after: task(TASK, { priority: 3 }, { priority: now }),
      },
    ]);
    expect(await drainOwn(project([list, rec(TASK, LIST, task(TASK, {}))]), HERE)).toEqual([]);
  });

  it('device names and icons by kind', () => {
    expect(deviceName('Android app')).toBe('Your phone');
    expect(deviceName('Firefox · Windows')).toBe('Firefox on Windows');
    expect(deviceName('CLI')).toBe('Command line');
    expect(deviceName(undefined)).toBe('Your other device');
    expect(deviceIcon('Android app')).toBe('phone');
    expect(deviceIcon('Chrome · Android')).toBe('phone');
    expect(deviceIcon('Firefox · Windows')).toBe('computer');
    expect(deviceIcon('CLI')).toBe('terminal');
    expect(deviceIcon(undefined)).toBe('computer');
  });

  it('change texts: dates bare, others with what changed', () => {
    expect(
      changeText(
        { kind: 'edited', field: 'start', old: null, new: { date: '2026-11-06' } },
        d,
        LIST,
      ),
    ).toMatch(/^none → /);
    expect(changeText({ kind: 'moved', to: LIST }, d, LIST)).toBe('Moved to Home');
    expect(changeText({ kind: 'comment' }, d, LIST)).toBe('Commented');
    expect(changeText({ kind: 'edited', field: 'body', old: 'a', new: 'b' }, d, LIST)).toBe(
      'Description edited',
    );
  });
});
