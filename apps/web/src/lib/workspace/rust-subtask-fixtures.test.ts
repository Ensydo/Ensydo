import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The same stand-ins as actions-add.svelte.test.ts: the real ones reach SvelteKit's runtime.
vi.mock('#lib/undo.js', () => ({ undoable: () => {}, deferred: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {}, warn: () => {} } }));
/** The user's automatic reminder, as each case sets it */
const synced = vi.hoisted(() => ({
  defaultReminder: { current: 0 as number | null },
  linkTitles: { current: false },
}));
vi.mock('#lib/app.svelte.js', () => ({
  app: { tagColors: {}, setTagColors: () => {}, me: null, synced },
}));
vi.mock('#lib/tips.svelte.js', () => ({ tips: {} }));
vi.mock('#lib/report.js', () => ({
  reportError: vi.fn(),
  reportProblem: vi.fn(),
  reportDev: vi.fn(),
}));
vi.mock('#lib/guide.svelte.js', () => ({ guide: { send: () => {} } }));
vi.mock('#lib/chrome-motion.svelte.js', () => ({ chromeChanging: () => {} }));
vi.mock('#lib/nav.svelte.js', async (original) => ({
  ...(await original<typeof import('#lib/nav.svelte.js')>()),
  rememberTask: () => {},
}));
/** What each new task was created with: its list and `createItem`'s values */
const created = vi.hoisted(() => [] as { listId: string; values: Record<string, unknown> }[]);
vi.mock('@ensydo/kernel', async (original) => ({
  ...(await original<typeof import('@ensydo/kernel')>()),
  createItem: (_engine: unknown, listId: string, values: Record<string, unknown>) => {
    created.push({ listId, values });
    return Promise.resolve(`new${created.length}`);
  },
}));
vi.stubGlobal('matchMedia', () => ({ matches: false }));
vi.stubGlobal('document', {
  documentElement: { dataset: {}, style: { getPropertyValue: () => '' } },
  querySelector: () => null,
  querySelectorAll: () => [],
  visibilityState: 'visible',
});
vi.stubGlobal('requestAnimationFrame', () => 0);

import {
  coldCutoff,
  isCold,
  isLater,
  itemPayload,
  PAYLOAD_SCHEMA,
  project,
  type LocalRecord,
  type View,
  utf8,
} from '@ensydo/kernel';
import { TaskActions } from './actions.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/**
 * Vectors for the Rust core's "Add a subtask" (crates/ensydo-core `features/add.rs`
 * `Event::Subtask`, `tests/add.rs`, nYfbIAnv): what typed into a task card's subtask field becomes.
 * Runs the web's real `TaskActions.addSubtask` (the silent parse, the order after the open
 * subtasks, the parent's section, the automatic reminder); `createItem` is caught and its values
 * made into the payload with core's `itemPayload`. Between adds the view reads what was made, as
 * the web's view shows it at once (PendingChanges).
 * After changing either: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-subtask` in `apps/web`,
 * then `pnpm format`.
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/subtask.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ME = id(1);
const T = '00000000100aadev1';
/** Sunday, 11 October 2026, 10:00 in Berlin */
const BERLIN_10AM = 1_791_705_600_000;
const DAY = 24 * 3600 * 1000;

const INBOX = id(10);
const WORK = id(11);
const SEC_A = id(20);
/** In Work's section: open subtasks, and a done one ordered after them */
const PARENT = id(100);
/** In the Inbox, no section, no subtasks */
const LONE = id(110);
/** Done (lately): a subtask may still go under it */
const DONE = id(120);

interface Case {
  name: string;
  parent: string;
  /** settings' `defaultReminder`; undefined: no settings record */
  defaultReminder?: number | null;
  /** What's typed, one Enter after another */
  adds: string[];
  /** Suggested steps kept: each is the title word for word */
  asWritten?: true;
}

const record = (rid: string, spaceId: string, payload: Record<string, unknown>): LocalRecord => ({
  id: rid,
  spaceId,
  keyId: `${spaceId}:1`,
  payload: { schema: PAYLOAD_SCHEMA, t: T, ...payload } as LocalRecord['payload'],
  seq: 1,
  dirty: false,
  rev: 1,
  synced: null,
  pending: null,
});
const list = (lid: string, fields: Record<string, unknown>) =>
  record(lid, lid, { type: 'list', fields: { deletedAt: null, ...fields } });
const task = (tid: string, lid: string, fields: Record<string, unknown>) =>
  record(tid, lid, { type: 'item', fields: { title: tid.slice(-3), ...fields } });

function records(now: number): LocalRecord[] {
  const ago = (days: number) => new Date(now - days * DAY).toISOString();
  return [
    list(INBOX, { name: 'Inbox', order: 'a0', inbox: true }),
    list(WORK, { name: 'Work', order: 'a1' }),
    record(SEC_A, WORK, { type: 'section', fields: { name: 'Doing', order: 'a0' } }),
    task(PARENT, WORK, { order: 'a0', section: SEC_A }),
    task(id(101), WORK, { order: 'a1', section: SEC_A, parent: PARENT }),
    task(id(102), WORK, { order: 'a3', section: SEC_A, parent: PARENT }),
    // Done, with a later order: not the end of the open ones.
    task(id(103), WORK, { order: 'a8', section: SEC_A, parent: PARENT, completedAt: ago(1) }),
    // Another task's subtask: not this one's.
    task(id(104), WORK, { order: 'a9', section: SEC_A, parent: id(105) }),
    task(id(105), WORK, { order: 'a2', section: SEC_A }),
    task(LONE, INBOX, { order: 'a0' }),
    task(DONE, INBOX, { order: 'a1', completedAt: ago(1) }),
  ];
}

const CASES: Case[] = [
  { name: 'after-the-open-ones', parent: PARENT, adds: ['Book the train'] },
  { name: 'several-in-a-row', parent: PARENT, adds: ['One', 'Two', 'Three'] },
  { name: 'no-section', parent: LONE, adds: ['First', 'Second'] },
  { name: 'done-parent', parent: DONE, adds: ['Still to do'] },
  {
    name: 'marks',
    parent: LONE,
    adds: ['Call Anna tomorrow 3pm #trip !high {fri}', 'Water plants every monday'],
    defaultReminder: -15,
  },
  {
    name: 'as-written',
    parent: PARENT,
    adds: ['Call Anna tomorrow 3pm #trip !high {fri}', '  Water plants every monday ', ' '],
    asWritten: true,
    defaultReminder: -15,
  },
  { name: 'nothing-typed', parent: LONE, adds: ['   ', 'After nothing'] },
];

const view = (all: LocalRecord[], now: number): View => {
  const cutoff = coldCutoff(now);
  return project(
    all.filter((r) => !isLater(r) && !isCold(r, cutoff)),
    { inboxName: () => 'Inbox', me: () => ME },
  );
};

/** Runs a case through the web's code: what each add made, or null where nothing was added */
async function run(c: Case, now: number) {
  const was = env.TZ;
  env.TZ = 'Europe/Berlin';
  try {
    vi.setSystemTime(new Date(now));
    synced.defaultReminder.current = c.defaultReminder === undefined ? 0 : c.defaultReminder;
    const all = records(now);
    const ws = {
      data: {
        view: view(all, now),
        engine: () => ({ personalSpace: ME, storage: { get: () => Promise.resolve(undefined) } }),
        edit: <R>(fn: () => Promise<R>) => fn(),
      },
    };
    const actions = new TaskActions(ws as unknown as Workspace);
    const out: unknown[] = [];
    for (const text of c.adds) {
      created.length = 0;
      const parent = ws.data.view.tasks.get(c.parent);
      if (!parent) throw new Error(`no parent ${c.parent}`);
      await actions.addSubtask(parent, text, { asWritten: c.asWritten });
      const made = created[0];
      if (!made) {
        out.push(null);
        continue;
      }
      const fields = itemPayload(ME, made.values as never, T).fields;
      out.push({ listId: made.listId, order: made.values.order, fields });
      // The view reads what was made before the next Enter.
      all.push(task(`new${out.length}`, made.listId, fields as Record<string, unknown>));
      ws.data.view = view(all, now);
    }
    return out;
  } finally {
    if (was === undefined) delete env.TZ;
    else env.TZ = was;
  }
}

describe('the Rust core’s subtask fixtures', () => {
  beforeEach(() =>
    vi.useFakeTimers({
      toFake: [
        'Date',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
      ],
    }),
  );
  afterEach(() => vi.useRealTimers());

  it('subtask.fixture.json holds what addSubtask makes', async () => {
    const now = BERLIN_10AM;
    const cases = [];
    for (const c of CASES) {
      cases.push({
        name: c.name,
        parent: c.parent,
        defaultReminder: c.defaultReminder === undefined ? 'unset' : c.defaultReminder,
        adds: c.adds,
        ...(c.asWritten ? { asWritten: true } : {}),
        made: await run(c, now),
      });
    }
    const out = JSON.parse(
      JSON.stringify({
        me: ME,
        zone: 'Europe/Berlin',
        language: { language: 'en', dayFirst: true },
        now,
        records: records(now),
        cases,
      }),
    );
    if (update) writeFileSync(file, utf8(`${JSON.stringify(out, null, 2)}\n`));
    // As strings: the key order counts (tests/add.rs compares it).
    const text = new TextDecoder().decode(readFileSync(file));
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(out));
  });
});
