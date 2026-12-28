import { readFileSync, writeFileSync } from 'node:fs';
import { cwd, env } from 'node:process';
import {
  formatHlc,
  nudgeSettingOf,
  PAYLOAD_SCHEMA,
  project,
  streakSettingOf,
  type LocalRecord,
} from '@ensydo/kernel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCENT } from './appearance';
import { SyncedSettings } from './app/synced-settings.svelte';
import { NUDGE_TIMES, STREAK_TIMES } from './components/app/settings/choices';
import { TIMED_REMINDERS } from './dates';
import { SWIPE_ACTIONS, swipeFits, type SwipeAction } from './swipe';
import { allTags } from './tasks';

vi.mock('./report', () => ({ reportError: vi.fn() }));

/**
 * Vectors for the Rust core's Settings screen (`crates/ensydo-core/src/screens/settings.rs`,
 * `tests/screens_settings.rs`): the preferences as the web's real `SyncedSettings.load` resolves
 * a settings record (no device copies), the accent and formats as `workspace/data.svelte.ts`
 * reads them, and the Tags page's rows from the real `allTags` and `tagColor`.
 *
 * After changing any of them: `UPDATE_RUST_FIXTURES=1 pnpm vitest run rust-settings` in
 * `apps/web`, then `pnpm format` (this test compares the file as `JSON.stringify` writes it).
 */
const file = `${cwd()}/../../crates/ensydo-core/fixtures/settings.fixture.json`;
const update = !!env.UPDATE_RUST_FIXTURES;
const ME = 'u1';

let seq = 0;
const T0 = Date.parse('2026-12-01T00:00:00Z');
const record = (id: string, spaceId: string, payload: Record<string, unknown>) => ({
  id,
  spaceId,
  payload: {
    schema: PAYLOAD_SCHEMA,
    t: formatHlc({ wall: T0 + 60_000 * ++seq, counter: 0, device: 'dev1' }),
    ...payload,
  },
});
const task = (id: string, list: string, tags: string[], fields: Record<string, unknown> = {}) =>
  record(id, list, {
    type: 'item',
    fields: { kind: 'task', title: id, order: `a${seq}`, tags, ...fields },
  });

const RECORDS = [
  record(ME, ME, {
    type: 'list',
    fields: { name: '', inbox: true, order: 'a', deletedAt: null },
  }),
  record('l', 'l', { type: 'list', fields: { name: 'Home', order: 'a0', deletedAt: null } }),
  record('old', 'old', {
    type: 'list',
    fields: { name: 'Old', order: 'a1', deletedAt: null, archivedAt: '2026-12-01T00:00:00.000Z' },
  }),
  task('a', 'l', ['Work', 'home']),
  task('b', 'l', ['work', 'Zebra', 'äpfel']),
  task('c', 'l', ['errands'], { completedAt: '2026-12-10T00:00:00.000Z' }),
  task('d', ME, ['WORK', 'apple', 'work/meetings']),
  task('e', 'old', ['archived']),
  task('g', 'l', [
    'cafe',
    'Café',
    'work_x',
    'work2',
    'a-b',
    'ab',
    '2do',
    'x~y',
    'x@y',
    'x.y',
    'x$y',
  ]),
  task('f', ME, ['Home'], { deletedAt: '2026-12-10T00:00:00.000Z' }),
];

/** Settings records' fields: none, empty, every preference picked, a few */
const FIELDS: (Record<string, unknown> | null)[] = [
  null,
  {},
  {
    accent: null,
    tagColors: { work: 'teal', zebra: 'pink' },
    timeFormat: '24',
    dateFormat: 'dmy',
    weekStart: 'sun',
    showCounts: false,
    showProgress: true,
    swipeRight: 'select',
    swipeLeft: 'delete',
    notifyAssigned: false,
    notifyComments: false,
    notifyCompleted: false,
    notifyAll: true,
    notifyOwnDevices: false,
    linkTitles: true,
    defaultReminder: null,
    overdueNudge: 'weekdays',
    overdueNudgeTime: '08:30',
    streakReminder: 'off',
    streakReminderTime: '20:00',
    detailActions: ['due', 'tags', 'priority'],
    tips: false,
    tipsSeen: { swipe: '2026-12-01T00:00:00.000Z' },
    showcases: { p1: { filter: null } },
    started: { done: { add: '2026-12-01T00:00:00.000Z' }, skipped: {}, hidden: null },
    calendarHidden: ['deadlines', 'list:l'],
    planHours: Array.from({ length: 7 }, (_, i) => ({ from: `0${i}:00`, to: '20:00' })),
    habitsHidden: ['mine'],
    supportPrompts: false,
    askReports: false,
    alwaysReports: true,
    lightBackground: 'paper',
    darkBackground: 'night',
  },
  { accent: 'rose', defaultReminder: -30, tagColors: { apple: 'red' }, weekStart: 'mon' },
];

let store: Map<string, string>;
beforeAll(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterAll(() => vi.unstubAllGlobals());

const local = (r: (typeof RECORDS)[number]): LocalRecord =>
  ({
    ...r,
    keyId: `${r.spaceId}:1`,
    seq: 1,
    dirty: false,
    rev: 1,
    synced: null,
    pending: null,
  }) as unknown as LocalRecord;

/**
 * Settings › Notifications' pickers as NotificationsPage.svelte lists them, and which is picked:
 * off or an offset; off or days at a time (`nudgeSettingOf`); off or a time (`streakSettingOf`)
 */
function notify(prefs: {
  defaultReminder: number | null;
  overdueNudge: string;
  overdueNudgeTime: string;
  streakReminder: string;
  streakReminderTime: string;
}) {
  const nudge = nudgeSettingOf(prefs);
  const streak = streakSettingOf(prefs);
  return {
    reminders: [null, ...TIMED_REMINDERS],
    reminder: prefs.defaultReminder,
    nudges: [
      { days: 'off', time: null },
      ...(['daily', 'weekdays'] as const).flatMap((days) =>
        NUDGE_TIMES.map((time) => ({ days, time })),
      ),
    ],
    nudge: nudge.days === 'off' ? { days: 'off', time: null } : nudge,
    streaks: [null, ...STREAK_TIMES],
    streak: streak.on ? streak.time : null,
  };
}

describe('settings.fixture.json', () => {
  it('holds the Settings screen as the web works it out', () => {
    const view = project(RECORDS.map(local));
    const cases = FIELDS.map((fields) => {
      store.clear();
      const s = new SyncedSettings(
        () => null,
        () => {},
      );
      s.load(fields as never, true);
      // `workspace/data.svelte.ts`: the tag colours, the accent and the formats.
      s.values.tagColors = (fields?.tagColors as Record<string, string> | undefined) ?? {};
      const {
        accent: _,
        tagColors: __,
        ...prefs
      } = JSON.parse(JSON.stringify(s.values)) as typeof s.values;
      return {
        fields,
        prefs,
        held: Object.keys(prefs).filter((n) => fields?.[n] !== undefined),
        accent: fields && fields.accent !== undefined ? fields.accent : DEFAULT_ACCENT,
        timeFormat: fields?.timeFormat ?? 'auto',
        dateFormat: fields?.dateFormat ?? 'auto',
        weekStart: fields?.weekStart ?? 'auto',
        // Settings › Gestures' choices, and what each direction does on a row of each kind
        // (TaskRow.svelte `swiped`: `swipeFits`, else nothing).
        swipeOptions: SWIPE_ACTIONS.map((a) => a.value),
        swipes: Object.fromEntries(
          ['task', 'note'].map((kind) => {
            const on = (a: SwipeAction) => (swipeFits(a, kind) ? a : 'none');
            return [kind, { right: on(prefs.swipeRight), left: on(prefs.swipeLeft) }];
          }),
        ),
        notify: notify(prefs),
        tags: allTags(view).map(({ tag, open }) => ({
          tag,
          open,
          color: s.tagColor(tag),
          picked: s.tagColorPicked(tag) !== null,
        })),
      };
    });
    const now = JSON.parse(JSON.stringify({ me: ME, records: RECORDS, cases })) as unknown;
    if (update) writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    const text = readFileSync(file, 'utf8');
    expect(JSON.stringify(JSON.parse(text))).toBe(JSON.stringify(now));
  });
});
