import { describe, expect, it } from 'vitest';
import { guardColdPaths } from '@ensydo/kernel';
import { linkCode } from '@ensydo/kernel';
import { reminderTimeline, remindersSeen, scheduledReminders } from '@ensydo/kernel';
import type { LocalRecord } from '../src/types/sync/storage';
import { filterTasks } from '@ensydo/kernel';
import {
  allTags,
  anytimeTasks,
  doneTasks,
  inToday,
  noteTasks,
  tagKey,
  taggedTasks,
  todayDone,
  todayTasks,
  upcomingTasks,
} from '@ensydo/kernel';
import { project, ViewBuilder } from '@ensydo/kernel';
import type { Task, View } from '../src/types/view';

const t = '00000000100aa';
const f = <T>(v: T) => v;
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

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

/** A small pseudo-random generator, so a failure can be replayed */
function random(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = s;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
  const chance = (p: number) => next() < p;
  return { int, pick, chance };
}

const LISTS = [1, 2, 3, 4].map(uuid);
const TASKS = Array.from({ length: 30 }, (_, i) => uuid(100 + i));
const SECTIONS = Array.from({ length: 6 }, (_, i) => uuid(200 + i));
const COMMENTS = Array.from({ length: 10 }, (_, i) => uuid(300 + i));
const READS = Array.from({ length: 6 }, (_, i) => uuid(400 + i));
const PLACEMENTS = Array.from({ length: 4 }, (_, i) => uuid(500 + i));
const ORDERS = ['a0', 'a1', 'a2', 'a3', 'a4'];
const DATES = [null, '2026-10-10T08:00:00Z', '2026-10-11T08:00:00Z', '2026-10-12T08:00:00Z'];
// Tags in a few spellings ("Work" and "work" are one tag; "ä" composed or not)
const TAGS = ['work', 'Work', 'home', 'b\u00e4r', 'ba\u0308r', 'Home/garden'];
// Days around "today" in the tests of what's worked out from the view (11 Oct 2026)
const DAYS = ['2026-10-04', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12', '2026-10-15'];

/** The time of the newest day changed in a habit log (randomRecord) */
let dayClock = 0;

/** A random record for one of a fixed set of IDs (so later ones replace earlier ones) */
function randomRecord(r: ReturnType<typeof random>): LocalRecord {
  const kind = r.pick([
    'task',
    'task',
    'task',
    'task',
    'list',
    'section',
    'comment',
    'read',
    'placement',
    'filter',
    'habit',
    'habitCategory',
    'habitLog',
    'habitPrefs',
    'reminderSeen',
  ]);
  switch (kind) {
    case 'list': {
      const id = r.pick(LISTS);
      return rec(id, id, {
        type: 'list',
        schema: 4,
        t,
        fields: {
          name: f(`L${id.slice(-2)}`),
          inbox: f(r.chance(0.3)),
          order: f(r.pick(ORDERS)),
          deletedAt: f(r.chance(0.15) ? r.pick(DATES.slice(1)) : null),
          archivedAt: f(r.chance(0.15) ? r.pick(DATES.slice(1)) : null),
          parent: f(r.chance(0.3) ? r.pick(LISTS) : null),
          layout: f('list'),
        },
      });
    }
    case 'section': {
      const id = r.pick(SECTIONS);
      return rec(id, r.pick(LISTS), {
        type: 'section',
        schema: 4,
        t,
        fields: {
          name: f('S'),
          order: f(r.pick(ORDERS)),
          deletedAt: f(r.chance(0.2) ? DATES[1] : null),
        },
      });
    }
    case 'comment': {
      const id = r.pick(COMMENTS);
      return rec(id, r.pick(LISTS), {
        type: 'comment',
        schema: 4,
        t,
        fields: {
          item: f(r.pick(TASKS)),
          body: f('hi'),
          author: f('u'),
          createdAt: f(r.pick(DATES.slice(1))),
          editedAt: f(null),
          deletedAt: f(r.chance(0.2) ? DATES[1] : null),
        },
      });
    }
    case 'read': {
      const id = r.pick(READS);
      return rec(id, LISTS[0]!, {
        type: 'read',
        schema: 4,
        t,
        fields: { item: f(r.pick(TASKS)), at: f(r.pick(DATES.slice(1))) },
      });
    }
    case 'placement': {
      const id = r.pick(PLACEMENTS);
      return rec(id, LISTS[0]!, {
        type: 'placement',
        schema: 4,
        t,
        fields: { list: f(r.pick(LISTS)), parent: f(r.chance(0.7) ? r.pick(LISTS) : null) },
      });
    }
    case 'filter': {
      const id = uuid(600 + r.int(3));
      return rec(id, LISTS[0]!, {
        type: 'filter',
        schema: 4,
        t,
        fields: {
          name: f('F'),
          icon: f(null),
          order: f(r.pick(ORDERS)),
          rules: f({}),
          deletedAt: f(r.chance(0.2) ? DATES[1] : null),
        },
      });
    }
    case 'habit': {
      const id = uuid(700 + r.int(3));
      return rec(id, LISTS[0]!, {
        type: 'habit',
        schema: 4,
        t,
        fields: {
          name: f('H'),
          icon: f(null),
          color: f(null),
          goal: f({ count: 1 }),
          reminders: f(r.chance(0.5) ? ['09:00', '18:00'] : []),
          order: f(r.pick(ORDERS)),
          archivedAt: f(r.chance(0.3) ? r.pick(DATES.slice(1)) : null),
          deletedAt: f(r.chance(0.1) ? DATES[1] : null),
          startDate: f('2026-10-01'),
          checkins: f({}),
          category: f(r.chance(0.6) ? uuid(800 + r.int(3)) : null),
        },
      });
    }
    case 'habitCategory': {
      const id = uuid(800 + r.int(3));
      return rec(id, LISTS[0]!, {
        type: 'habitCategory',
        schema: 4,
        t,
        fields: {
          name: f('C'),
          order: f(r.pick(ORDERS)),
          deletedAt: f(r.chance(0.2) ? DATES[1] : null),
        },
      });
    }
    case 'habitLog': {
      // Two a habit, one each of two users (a log's ID comes from its habit, user and year).
      const [k, u] = [r.int(3), r.int(2)];
      return rec(uuid(1000 + 2 * k + u), LISTS[0]!, {
        type: 'habitLog',
        schema: 4,
        t,
        fields: {
          habit: uuid(700 + k),
          user: [LISTS[0]!, uuid(1099)][u]!,
          year: 2026,
          // (Each change of a day later than the ones before, as an edit's clock is: with the
          // same time, which of two logs wins depends on the order they're read in.)
          days: {
            [r.pick(DAYS)]: {
              t: (++dayClock).toString(36).padStart(13, '0'),
              fields: { count: r.int(3), skipped: r.chance(0.2) },
            },
          },
        },
      });
    }
    case 'habitPrefs': {
      // (One a habit, as each user has.)
      const k = r.int(3);
      return rec(uuid(1100 + k), LISTS[0]!, {
        type: 'habitPrefs',
        schema: 4,
        t,
        fields: {
          habit: uuid(700 + k),
          order: f(r.pick(ORDERS)),
          category: f(r.chance(0.5) ? uuid(800 + r.int(3)) : null),
        },
      });
    }
    case 'reminderSeen': {
      const id = uuid(900 + r.int(3));
      return rec(id, LISTS[0]!, {
        type: 'reminderSeen',
        schema: 4,
        t,
        fields: { item: f(r.pick(TASKS)), at: f(Date.parse(r.pick(DATES.slice(1))!)) },
      });
    }
    default: {
      const id = r.pick(TASKS);
      return rec(id, r.pick(LISTS), {
        type: 'item',
        schema: 4,
        t,
        fields: {
          kind: f(r.chance(0.9) ? 'task' : 'note'),
          title: f(`T${id.slice(-2)}`),
          body: f(''),
          completedAt: f(r.chance(0.3) ? r.pick(DATES.slice(1)) : null),
          deletedAt: f(r.chance(0.15) ? r.pick(DATES.slice(1)) : null),
          order: f(r.pick(ORDERS)),
          section: f(r.chance(0.4) ? r.pick(SECTIONS) : null),
          // Parents among a few tasks, so loops happen.
          parent: f(r.chance(0.5) ? r.pick(TASKS.slice(0, 8)) : null),
          tags: f(r.chance(0.5) ? [r.pick(TAGS), ...(r.chance(0.3) ? [r.pick(TAGS)] : [])] : []),
          start: f(
            r.chance(0.5) ? { date: r.pick(DAYS), time: r.chance(0.5) ? '09:00' : null } : null,
          ),
          deadline: f(r.chance(0.3) ? { date: r.pick(DAYS), time: null } : null),
          reminders: f(r.chance(0.5) ? [0, -60].slice(0, 1 + r.int(2)) : []),
          deadlineReminders: f(r.chance(0.3) ? [540] : []),
          snoozedUntil: f(r.chance(0.1) ? r.pick(DATES.slice(1)) : null),
          repeat: f(r.chance(0.2) ? { freq: 'daily', interval: 1 } : null),
          // Copied from another task now and then (its old links still find it).
          formerIds: f(r.chance(0.1) ? [r.pick(TASKS)] : []),
        },
      });
    }
  }
}

/** A view as plain data: tasks by ID, lists with task IDs, and that lists hold the shown tasks */
function plain(view: View) {
  const ids = (ts: { id: string }[]) => ts.map((x) => x.id);
  for (const l of [...view.lists, ...view.archivedLists, ...view.trashedLists])
    for (const x of [...l.open, ...l.done, ...l.trashed]) expect(view.tasks.get(x.id)).toBe(x);
  for (const kids of view.subtasks.values())
    for (const k of kids) expect(view.tasks.get(k.id)).toBe(k);
  const list = (l: View['lists'][number]) => ({
    ...l,
    open: ids(l.open),
    done: ids(l.done),
    trashed: ids(l.trashed),
  });
  return {
    tasks: Object.fromEntries([...view.tasks].sort(([a], [b]) => (a < b ? -1 : 1))),
    subtasks: Object.fromEntries(
      [...view.subtasks].map(([k, v]) => [k, ids(v)]).sort(([a], [b]) => (a! < b! ? -1 : 1)),
    ),
    inbox: view.inbox?.id ?? null,
    lists: view.lists.map(list),
    archivedLists: view.archivedLists.map(list),
    trashedLists: view.trashedLists.map(list),
    trashedTasks: ids(view.trashedTasks),
    habits: view.habits,
    archivedHabits: view.archivedHabits,
    habitCategories: view.habitCategories,
    filters: view.filters,
    calendars: view.calendars,
  };
}

/** The seeds the property tests replay */
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

describe('ViewBuilder', () => {
  it('shows a large account at once as it does record by record (zQK6zDIE)', () => {
    // More than cross at once, with records that have no content yet, one where a batch ends.
    const list = LISTS[0]!;
    const records = Array.from({ length: 450 }, (_, i) =>
      rec(
        uuid(1000 + i),
        list,
        i % 50 === 49
          ? null
          : {
              type: 'item',
              schema: 4,
              t,
              fields: {
                title: f(`Täsk "${i}" \u2028 🌱`),
                order: f(`a${i}`),
                body: f(i % 3 ? `Nötes "${i}"\n` : i % 2 ? '' : null),
              },
            },
      ),
    );
    const whole = new ViewBuilder().reset(records);
    const steps = new ViewBuilder();
    for (const r of records) steps.stage([r]);
    const single = steps.update([]);
    expect(whole.tasks.size).toBe(441);
    expect([...whole.tasks]).toEqual([...single.tasks]);
    expect(whole.lists).toEqual(single.lists);
    expect(whole.tasks.get(uuid(1200))?.title).toBe('Täsk "200" \u2028 🌱');
    expect([198, 200, 201].map((i) => whole.tasks.get(uuid(1000 + i))?.body)).toEqual([
      '',
      'Nötes "200"\n',
      '',
    ]);
  });

  it('hands back the same view for records it has as they are (jwrTKxzX)', () => {
    const r = random(7);
    const builder = new ViewBuilder();
    const records = [
      ...new Map(Array.from({ length: 30 }, () => randomRecord(r)).map((x) => [x.id, x])).values(),
    ];
    const view = builder.reset(records);
    expect(builder.update(records.slice(0, 5))).toBe(view);
    expect(builder.update([], ['not-there'])).toBe(view);
    expect(builder.reset(records)).toBe(view);
    // A new object for one of them is a change: worked out again.
    expect(builder.update([{ ...records[0]! }])).not.toBe(view);
  });

  it.each(SEEDS.slice(0, 10))(
    'takes records in by steps (stage), the view worked out once after, as at once (seed %i)',
    (seed) => {
      const r = random(seed);
      const builder = new ViewBuilder();
      const all = [
        ...new Map(
          Array.from({ length: 80 }, () => randomRecord(r)).map((x) => [x.id, x]),
        ).values(),
      ];
      const first = builder.reset(all.slice(0, 20));
      const rest = all.slice(20);
      for (let at = 0; at < rest.length; at += 7) builder.stage(rest.slice(at, at + 7));
      // Not worked out yet: the view is the one before.
      expect(builder.view).toBe(first);
      // What was staged makes the next update a new view, even with nothing more in it.
      const view = builder.update([]);
      expect(view).not.toBe(first);
      expect(plain(view)).toEqual(plain(project(all)));
      expect(builder.update([])).toBe(view);
      // Staging what it has as it is changes nothing.
      builder.stage(all.slice(0, 5));
      expect(builder.update([])).toBe(view);
    },
  );

  // One test per seed (RSeX3XHy), like the one below.
  it.each(SEEDS)(
    'kept up change by change, shows what a view built at once does (seed %i)',
    (seed) => {
      const r = random(seed);
      const builder = new ViewBuilder();
      const records = new Map<string, LocalRecord>();
      for (let step = 0; step < 150; step++) {
        const changed: LocalRecord[] = [];
        const removed: string[] = [];
        // Mostly one change (an edit), now and then a batch (a sync page).
        const n = r.chance(0.15) ? 1 + r.int(20) : 1;
        for (let i = 0; i < n; i++) {
          if (records.size && r.chance(0.12)) {
            const id = r.pick([...records.keys()]);
            records.delete(id);
            removed.push(id);
          } else {
            const x = randomRecord(r);
            records.set(x.id, x);
            changed.push(x);
          }
        }
        // As a read hands them over: what's there now, and what's gone.
        const view = builder.update(
          changed.filter((x) => records.get(x.id) === x),
          removed.filter((id) => !records.has(id)),
        );
        expect(plain(view), `seed ${seed}, step ${step}`).toEqual(plain(project(records.values())));
      }
    },
  );

  // As allTags and todayTasks were before they kept what they work out per list.
  const tagsFromScratch = (view: View) => {
    const tags = new Map<string, { tag: string; open: number }>();
    for (const l of view.lists)
      for (const x of [...l.open, ...l.done])
        for (const tag of x.tags) {
          const entry = tags.get(tag.normalize('NFC').toLowerCase()) ?? { tag, open: 0 };
          if (!x.completedAt) entry.open++;
          tags.set(tag.normalize('NFC').toLowerCase(), entry);
        }
    return [...tags.values()].sort((a, b) => a.tag.localeCompare(b.tag));
  };
  const ids = (ts: Task[]) => ts.map((x) => x.id);
  const today = '2026-10-11';
  const now = new Date(2026, 9, 11, 12, 0).getTime();
  const DAY = 86_400_000;

  // One test per seed, so each stays far under the timeout on a busy runner under coverage
  // (RSeX3XHy: the 20 seeds in one test took over 30 s there).
  it.each(SEEDS.slice(0, 20))(
    'what is worked out from it after each change is what it is from scratch (seed %i)',
    (seed) => {
      const r = random(seed);
      const builder = new ViewBuilder();
      const records = new Map<string, LocalRecord>();
      let reminderRecords = builder.view.reminderRecords;
      let firstLinks: View['links'] | undefined;
      for (let step = 0; step < 150; step++) {
        const changed: LocalRecord[] = [];
        const removed: string[] = [];
        const n = r.chance(0.15) ? 1 + r.int(20) : 1;
        for (let i = 0; i < n; i++) {
          if (records.size && r.chance(0.12)) {
            const id = r.pick([...records.keys()]);
            records.delete(id);
            removed.push(id);
          } else {
            const x = randomRecord(r);
            records.set(x.id, x);
            changed.push(x);
          }
        }
        const view = builder.update(
          changed.filter((x) => records.get(x.id) === x),
          removed.filter((id) => !records.has(id)),
        );
        const fresh = project(records.values());
        const all = [...records.values()];
        const at = `seed ${seed}, step ${step}`;
        expect(allTags(view), at).toEqual(tagsFromScratch(fresh));
        // (From copies of the fresh view's tasks, so nothing kept from before is used; the same
        // tasks as filtering them all.)
        const todays = todayTasks(view, today);
        const copied = {
          ...fresh,
          lists: fresh.lists.map((l) => ({ ...l, open: l.open.map((x) => ({ ...x })) })),
        };
        expect(todayTasks(view, today), at).toBe(todays);
        expect(todays, at).toEqual(todayTasks(copied, today));
        expect(ids(todays).sort(), at).toEqual(
          ids(fresh.lists.flatMap((l) => l.open).filter((x) => inToday(x, today))).sort(),
        );
        // The other views of tasks from every list (Picks, jwrTKxzX): the same array when asked
        // again, and the same tasks as worked out from copies.
        const views: [string, (v: View) => Task[]][] = [
          ['upcoming', (v) => upcomingTasks(v, today)],
          ['anytime', (v) => anytimeTasks(v, today)],
          ['notes', (v) => noteTasks(v)],
          ['tagged', (v) => taggedTasks(v, TAGS[0]!, today)],
          ['done', (v) => doneTasks(v, (x) => x.tags.length > 0, 'tagged')],
          ['today done', (v) => todayDone(v, today)],
          ['filter', (v) => filterTasks(v, { status: 'all', tags: [TAGS[1]!] }, { today })],
        ];
        const copiedAll = {
          ...fresh,
          lists: fresh.lists.map((l) => ({
            ...l,
            open: l.open.map((x) => ({ ...x })),
            done: l.done.map((x) => ({ ...x })),
          })),
        };
        for (const [name, of] of views) {
          const got = of(view);
          expect(of(view), `${at}, ${name}`).toBe(got);
          expect(ids(got), `${at}, ${name}`).toEqual(ids(of(copiedAll)));
        }
        const from = now - 7 * DAY;
        const to = now + 7 * DAY;
        expect(reminderTimeline(view.reminderRecords, from, to, now), at).toEqual(
          reminderTimeline(all, from, to, now),
        );
        expect(scheduledReminders(view.reminderRecords, now, 5), at).toEqual(
          scheduledReminders(all, now, 5),
        );
        expect(remindersSeen(view.reminderRecords), at).toEqual(remindersSeen(all));
        // Links: one index, kept up to date change by change (built once: hcelZL42), finds what
        // one built anew does.
        expect(view.links, at).toBe(builder.view.links);
        if (step) expect(view.links, at).toBe(firstLinks);
        firstLinks = view.links;
        for (const id of [...TASKS, ...LISTS, uuid(600)]) {
          expect(view.links.taskCode(id), at).toBe(fresh.links.taskCode(id));
          expect(view.links.task(view.links.taskCode(id)), at).toBe(
            fresh.links.task(fresh.links.taskCode(id)),
          );
          expect(view.links.task(id), at).toBe(fresh.links.task(id));
          expect(view.links.listCode(id), at).toBe(fresh.links.listCode(id));
          expect(view.links.list(view.links.listCode(id)), at).toBe(
            fresh.links.list(fresh.links.listCode(id)),
          );
          expect(view.links.filterCode(id), at).toBe(fresh.links.filterCode(id));
          expect(view.links.listOf(id), at).toBe(fresh.links.listOf(id));
        }
        // A new array only when a record reminders are worked out from came, went or changed.
        const touched = [...changed, ...removed.map((id) => ({ id }))].some(
          (x) =>
            reminderRecords.some((y) => y.id === x.id) ||
            view.reminderRecords.some((y) => y.id === x.id),
        );
        if (!touched) expect(view.reminderRecords, at).toBe(reminderRecords);
        reminderRecords = view.reminderRecords;
      }
    },
  );

  it('a tag is the same with its accents composed or not', () => {
    expect(tagKey('B\u00e4r')).toBe(tagKey('ba\u0308r'));
  });

  it('groups habits by category; a deleted or unknown category means none', () => {
    const category = (id: string, order: string, deletedAt: string | null = null) =>
      rec(id, LISTS[0]!, {
        type: 'habitCategory',
        schema: 4,
        t,
        fields: { name: f(`C${order}`), order: f(order), deletedAt: f(deletedAt) },
      });
    const habit = (id: string, category: string | null) => [
      rec(id, LISTS[0]!, {
        type: 'habit',
        schema: 4,
        t,
        fields: {
          name: f('H'),
          goal: f({ per: 'day', count: 1 }),
          order: f('a0'),
          startDate: f('2026-10-01'),
        },
      }),
      rec(`${id}-prefs`, LISTS[0]!, {
        type: 'habitPrefs',
        schema: 4,
        t,
        fields: { habit: id, category: f(category) },
      }),
    ];
    const [morning, evening, gone] = [uuid(800), uuid(801), uuid(802)];
    const builder = new ViewBuilder();
    const view = builder.reset([
      category(evening, 'a1'),
      category(morning, 'a0'),
      category(gone, 'a2', DATES[1]!),
      ...habit(uuid(700), morning),
      ...habit(uuid(701), gone),
      ...habit(uuid(702), uuid(899)),
      ...habit(uuid(703), null),
    ]);
    expect(view.habitCategories.map((c) => c.name)).toEqual(['Ca0', 'Ca1']);
    expect(view.habits.map((h) => h.category)).toEqual([morning, null, null, null]);
    // Restored: its habits are back in it.
    const after = builder.update([category(gone, 'a2')]);
    expect(after.habits.map((h) => h.category)).toEqual([morning, gone, null, null]);
  });

  it('keeps the objects of what a change did not touch', () => {
    const list = rec(LISTS[0]!, LISTS[0]!, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('A'), inbox: f(true), order: f('a0'), deletedAt: f(null) },
    });
    const other = rec(LISTS[1]!, LISTS[1]!, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('B'), inbox: f(false), order: f('a1'), deletedAt: f(null) },
    });
    const task = (id: string, listId: string, title: string) =>
      rec(id, listId, {
        type: 'item',
        schema: 4,
        t,
        fields: {
          kind: f('task'),
          title: f(title),
          body: f(''),
          completedAt: f(null),
          deletedAt: f(null),
          order: f('a0'),
        },
      });
    const builder = new ViewBuilder({ inboxName: () => 'Eingang' });
    const one = builder.reset([
      list,
      other,
      task(TASKS[0]!, LISTS[0]!, 'x'),
      task(TASKS[1]!, LISTS[1]!, 'y'),
    ]);
    expect(one.inbox?.name).toBe('Eingang');
    const two = builder.update([task(TASKS[0]!, LISTS[0]!, 'x2')]);
    expect(two).not.toBe(one);
    expect(two.lists[1]).toBe(one.lists[1]);
    expect(two.lists[0]).not.toBe(one.lists[0]);
    expect(two.lists[0]!.open[0]!.title).toBe('x2');
    expect(two.tasks.get(TASKS[1]!)).toBe(one.tasks.get(TASKS[1]!));
    expect(two.tasks).not.toBe(one.tasks);
    // (`forEach` hands its callback the view's own `tasks`, `thisArg` as `this`.)
    const seen: unknown[] = [];
    const self = {};
    two.tasks.forEach(function (this: unknown, v, k, m) {
      seen.push([k, v === two.tasks.get(k), m === two.tasks, this === self]);
    }, self);
    expect(seen).toEqual([...two.tasks.keys()].map((k) => [k, true, true, true]));
    expect(seen.length).toBe(two.tasks.size);
    expect(two.links.task(linkCode(TASKS[0]!))).toBe(TASKS[0]);
  });

  it('builds the link codes once: an update changes the index task by task', () => {
    const list = rec(LISTS[0]!, LISTS[0]!, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('A'), inbox: f(true), order: f('a0'), deletedAt: f(null) },
    });
    const other = rec(LISTS[1]!, LISTS[1]!, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('B'), inbox: f(false), order: f('a1'), deletedAt: f(null) },
    });
    const task = (id: string, listId: string, title: string) =>
      rec(id, listId, {
        type: 'item',
        schema: 4,
        t,
        fields: {
          kind: f('task'),
          title: f(title),
          body: f(''),
          completedAt: f(null),
          deletedAt: f(null),
          order: f('a0'),
        },
      });
    const told: string[] = [];
    guardColdPaths((name) => told.push(name));
    try {
      const builder = new ViewBuilder();
      const one = builder.reset([
        list,
        other,
        task(TASKS[0]!, LISTS[0]!, 'x'),
        task(TASKS[1]!, LISTS[1]!, 'y'),
      ]);
      // Read once, as the app does ahead of a tap (MainApp's `links.listOf('')`).
      expect(one.links.listOf(TASKS[0]!)).toBe(LISTS[0]);
      const two = builder.update([
        task(TASKS[0]!, LISTS[1]!, 'x'),
        task(TASKS[2]!, LISTS[0]!, 'z'),
      ]);
      expect(two.links.listOf(TASKS[0]!)).toBe(LISTS[1]);
      expect(two.links.task(linkCode(TASKS[2]!))).toBe(TASKS[2]);
      expect(two.links.listOf(TASKS[1]!)).toBe(LISTS[1]);
      expect(told.filter((n) => n === 'link codes')).toHaveLength(1);
    } finally {
      guardColdPaths(null);
    }
  });

  it("a habit's check-in keeps the other habits' objects, and the lists' (RB30etuU)", () => {
    const me = LISTS[0]!;
    const habit = (id: string, order: string) =>
      rec(id, me, {
        type: 'habit',
        schema: 4,
        t,
        fields: {
          name: f(`H${order}`),
          goal: f({ per: 'day', count: 1 }),
          order: f(order),
          startDate: f('2026-10-01'),
        },
      });
    const log = (habitId: string, count: number, time: string) =>
      rec(`${habitId}-log`, me, {
        type: 'habitLog',
        schema: 4,
        t,
        fields: {
          habit: habitId,
          user: me,
          year: 2026,
          days: { '2026-10-11': { t: time, fields: { count, skipped: false } } },
        },
      });
    const [a, b] = [uuid(700), uuid(701)];
    const list = rec(me, me, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('L'), icon: f(null), order: f('a0'), rules: f({}), deletedAt: f(null) },
    });
    const builder = new ViewBuilder();
    const before = builder.reset([list, habit(a, 'a0'), habit(b, 'a1')]);
    const after = builder.update([log(a, 1, '00000000200aa')]);
    expect(after.habits[0]!.data.checkins['2026-10-11']).toEqual({ count: 1, skipped: false });
    expect(after.habits[1]).toBe(before.habits[1]);
    expect(after.lists).toBe(before.lists);
    // Ticked off again: only that habit is new again.
    const again = builder.update([log(a, 0, '00000000300aa')]);
    expect(again.habits[0]).not.toBe(after.habits[0]);
    expect(again.habits[0]!.data.checkins['2026-10-11']).toBeUndefined();
    expect(again.habits[1]).toBe(before.habits[1]);
  });

  it('a note has a priority, and no date (2Iw335zO)', () => {
    const list = rec(LISTS[0]!, LISTS[0]!, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('A'), inbox: f(false), order: f('a0'), deletedAt: f(null) },
    });
    const note = rec(TASKS[0]!, LISTS[0]!, {
      type: 'item',
      schema: 4,
      t,
      fields: {
        kind: f('note'),
        title: f('An idea'),
        order: f('a0'),
        priority: f(3),
        start: f({ date: '2026-10-11', time: null }),
      },
    });
    const got = project([list, note]).tasks.get(TASKS[0]!)!;
    expect(got.kind).toBe('note');
    expect(got.priority).toBe(3);
    expect(got.start).toBeNull();
  });

  // An old or broken client may leave a task's order out or write another type. The order stays
  // total, the same on every engine and in the Rust kernel, whose sort panicked here (MrTKMV6A):
  // by order, then those without a string one, each by ID.
  it('sorts tasks without an order after the ordered ones, by ID', () => {
    const list = rec(LISTS[0]!, LISTS[0]!, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('A'), inbox: f(false), order: f('a0'), deletedAt: f(null) },
    });
    const orders: unknown[] = [undefined, null, 3, 'b0', true, 'a1', undefined, 'a1', 0, 'Z'];
    // (Enough tasks that a sort doesn't just insert: shuffled, so where each starts can't matter.)
    const n = 60;
    const { int } = random(7);
    const at = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = int(i + 1);
      [at[i], at[j]] = [at[j]!, at[i]!];
    }
    const tasks = at.map((i) => {
      const order = orders[i % orders.length];
      return rec(uuid(1000 + i), LISTS[0]!, {
        type: 'item',
        schema: 4,
        t,
        fields: {
          kind: f('task'),
          title: f(`Task ${i}`),
          ...(order === undefined ? {} : { order: f(order) }),
        },
      });
    });
    const open = project([list, ...tasks]).lists[0]!.open.map((x) => x.id);
    const key = (id: string) => {
      const order = orders[(parseInt(id.slice(-12), 16) - 1000) % orders.length];
      return typeof order === 'string' ? `0${order}` : '1';
    };
    const want = tasks
      .map((r) => r.id)
      .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a < b ? -1 : 1));
    expect(open).toEqual(want);
  });

  it('keeps `subtasks` the same object until some subtasks change (QvUVQ7Jy)', () => {
    const list = rec(LISTS[0]!, LISTS[0]!, {
      type: 'list',
      schema: 4,
      t,
      fields: { name: f('A'), inbox: f(false), order: f('a0'), deletedAt: f(null) },
    });
    const task = (id: string, title: string, parent: string | null = null, done = false) =>
      rec(id, LISTS[0]!, {
        type: 'item',
        schema: 4,
        t,
        fields: {
          kind: f('task'),
          title: f(title),
          body: f(''),
          completedAt: f(done ? DATES[1]! : null),
          deletedAt: f(null),
          order: f('a0'),
          parent: f(parent),
        },
      });
    const [top, kid, other] = [TASKS[0]!, TASKS[1]!, TASKS[2]!];
    const builder = new ViewBuilder();
    const one = builder.reset([list, task(top, 'p'), task(kid, 'k', top), task(other, 'o')]);
    expect(one.subtasks.get(top)?.map((k) => k.title)).toEqual(['k']);
    // A task without subtasks changed, or the parent itself: the same subtasks.
    const two = builder.update([task(other, 'o2', null, true)]);
    expect(two.subtasks).toBe(one.subtasks);
    const three = builder.update([task(top, 'p2')]);
    expect(three.subtasks).toBe(one.subtasks);
    // A subtask changed: new ones.
    const four = builder.update([task(kid, 'k2', top, true)]);
    expect(four.subtasks).not.toBe(three.subtasks);
    expect(four.subtasks.get(top)?.map((k) => k.title)).toEqual(['k2']);
    // Moved out from under it: none there any more.
    const five = builder.update([task(kid, 'k2', null, true)]);
    expect(five.subtasks).not.toBe(four.subtasks);
    expect(five.subtasks.get(top)).toBeUndefined();
  });

  it('keeps `trashedTasks` until the trash of some list changes (bszVigRP)', () => {
    const list = (id: string, order: string) =>
      rec(id, id, {
        type: 'list',
        schema: 4,
        t,
        fields: { name: f(id), inbox: f(false), order: f(order), deletedAt: f(null) },
      });
    const task = (id: string, listId: string, title: string, deleted: string | null = null) =>
      rec(id, listId, {
        type: 'item',
        schema: 4,
        t,
        fields: {
          kind: f('task'),
          title: f(title),
          body: f(''),
          completedAt: f(null),
          deletedAt: f(deleted),
          order: f('a0'),
        },
      });
    const [a, b] = [LISTS[0]!, LISTS[1]!];
    const builder = new ViewBuilder();
    const one = builder.reset([
      list(a, 'a0'),
      list(b, 'a1'),
      task(TASKS[0]!, a, 'open'),
      task(TASKS[1]!, b, 'gone', DATES[1]!),
    ]);
    expect(one.trashedTasks.map((x) => x.title)).toEqual(['gone']);
    // An open task edited, a list renamed: the same trash.
    const two = builder.update([task(TASKS[0]!, a, 'open 2')]);
    expect(two.trashedTasks).toBe(one.trashedTasks);
    const three = builder.update([{ ...list(b, 'a1'), payload: list(b, 'a2').payload }]);
    expect(three.trashedTasks).toBe(one.trashedTasks);
    // A task trashed, a trashed one edited, a list trashed: worked out again.
    const four = builder.update([task(TASKS[0]!, a, 'open 2', DATES[2]!)]);
    expect(four.trashedTasks.map((x) => x.title).sort()).toEqual(['gone', 'open 2']);
    const five = builder.update([task(TASKS[1]!, b, 'gone 2', DATES[1]!)]);
    expect(five.trashedTasks.map((x) => x.title).sort()).toEqual(['gone 2', 'open 2']);
    const six = builder.update([
      rec(b, b, {
        type: 'list',
        schema: 4,
        t,
        fields: { name: f(b), inbox: f(false), order: f('a1'), deletedAt: f(DATES[3]!) },
      }),
    ]);
    expect(six.trashedTasks.map((x) => x.title)).toEqual(['open 2']);
  });
});
