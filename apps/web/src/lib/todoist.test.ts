import { createList, generateKey, MemoryStorage, SyncEngine, type Transport } from '@ensydo/kernel';
import { describe, expect, it } from 'vitest';
import { project } from './tasks';
import {
  dueOf,
  parseTodoist,
  readTodoist,
  repeatOf,
  TodoistAuthError,
  type TodoistData,
} from './todoist';
import { importTodoist, todoistConflicts } from './todoist-import';

/** Shaped like a real api/v1 sync answer (trimmed to what matters, plus fields we ignore) */
const SYNC: TodoistData = {
  user: { tz_info: { timezone: 'Europe/Berlin' } },
  projects: [
    {
      id: '6Jf8VQXxpwv56VQ7',
      name: 'Inbox',
      parent_id: null,
      child_order: 0,
      inbox_project: true,
      view_style: 'list',
      is_deleted: false,
      is_archived: false,
    },
    {
      id: '6Jf8VQXxpwv56VQ8',
      name: 'Work',
      description: 'Day job',
      parent_id: null,
      child_order: 1,
      view_style: 'board',
      is_deleted: false,
      is_archived: false,
    },
    {
      id: '6Jf8VQXxpwv56VQ9',
      name: 'Meetings',
      parent_id: '6Jf8VQXxpwv56VQ8',
      child_order: 1,
      view_style: 'list',
    },
    {
      id: '6Jf8VQXxpwv56VR1',
      name: 'Groceries',
      parent_id: null,
      child_order: 2,
      view_style: 'list',
    },
    { id: 'archived', name: 'Old', parent_id: null, child_order: 3, is_archived: true },
    { id: 'orphan', name: 'Orphan', parent_id: 'archived', child_order: 0 },
  ],
  sections: [
    {
      id: 's-doing',
      name: 'Doing',
      project_id: '6Jf8VQXxpwv56VQ8',
      section_order: 2,
      is_deleted: false,
      is_archived: false,
    },
    { id: 's-ensydo', name: 'To do', project_id: '6Jf8VQXxpwv56VQ8', section_order: 1 },
    {
      id: 's-gone',
      name: 'Gone',
      project_id: '6Jf8VQXxpwv56VQ8',
      section_order: 3,
      is_deleted: true,
    },
  ],
  items: [
    {
      id: 'i-milk',
      project_id: '6Jf8VQXxpwv56VR1',
      section_id: null,
      parent_id: null,
      content: 'Buy [milk](https://example.org)',
      description: 'Oat, 2 l',
      priority: 4,
      due: { date: '2026-11-05', timezone: null, string: 'Nov 5', lang: 'en', is_recurring: false },
      deadline: { date: '2026-11-07' },
      labels: ['Food', 'Shopping'],
      child_order: 1,
      checked: false,
      is_deleted: false,
      completed_at: null,
    },
    {
      id: 'i-report',
      project_id: '6Jf8VQXxpwv56VQ8',
      section_id: 's-doing',
      parent_id: null,
      content: 'Weekly report',
      priority: 2,
      due: {
        date: '2026-11-06T16:00:00',
        timezone: null,
        string: 'every friday at 16:00',
        lang: 'en',
        is_recurring: true,
      },
      labels: [],
      child_order: 1,
    },
    {
      id: 'i-draft',
      project_id: '6Jf8VQXxpwv56VQ8',
      section_id: 's-doing',
      parent_id: 'i-report',
      content: 'Draft',
      priority: 1,
      due: null,
      child_order: 1,
    },
    {
      id: 'i-plan',
      project_id: '6Jf8VQXxpwv56VQ8',
      section_id: 's-ensydo',
      parent_id: null,
      content: 'Plan Q1',
      priority: 3,
      due: {
        date: '2026-11-10T13:00:00.000000Z',
        timezone: 'America/New_York',
        string: 'Nov 10 at 8am',
        lang: 'en',
        is_recurring: false,
      },
      child_order: 1,
    },
    {
      id: 'i-water',
      project_id: '6Jf8VQXxpwv56VQ0',
      section_id: null,
      parent_id: null,
      content: 'Not in a project we know',
      priority: 1,
      due: null,
      child_order: 1,
    },
    {
      id: 'i-call',
      project_id: '6Jf8VQXxpwv56VQ7',
      section_id: null,
      parent_id: null,
      content: 'Call mom',
      priority: 1,
      due: {
        date: '2026-11-03',
        string: 'every! 2 weeks',
        lang: 'en',
        is_recurring: true,
      },
      child_order: 2,
    },
    {
      id: 'i-odd',
      project_id: '6Jf8VQXxpwv56VQ7',
      section_id: null,
      parent_id: null,
      content: 'Pay rent',
      priority: 1,
      due: { date: '2026-12-01', string: 'every 1st workday', lang: 'en', is_recurring: true },
      child_order: 1,
    },
    {
      id: 'i-deleted',
      project_id: '6Jf8VQXxpwv56VQ7',
      section_id: null,
      parent_id: null,
      content: 'Deleted',
      priority: 1,
      due: null,
      child_order: 3,
      is_deleted: true,
    },
    {
      id: 'i-orphan',
      project_id: 'orphan',
      section_id: null,
      parent_id: null,
      content: 'Still here',
      priority: 1,
      due: null,
      child_order: 1,
    },
  ],
  notes: [
    {
      id: 'n2',
      item_id: 'i-report',
      content: 'Sent to Anna',
      posted_at: '2026-10-31T09:00:00.000000Z',
      file_attachment: {
        file_name: 'report.pdf',
        file_url: 'https://files.todoist.com/abc/report.pdf',
      },
    },
    {
      id: 'n1',
      item_id: 'i-report',
      content: 'Use the new template',
      posted_at: '2026-10-24T09:00:00.000000Z',
    },
    {
      id: 'n3',
      item_id: 'i-report',
      content: 'gone',
      posted_at: '2026-10-25T09:00:00Z',
      is_deleted: true,
    },
  ],
  reminders: [
    { id: 'r1', item_id: 'i-report', type: 'relative', minute_offset: 30 },
    {
      id: 'r2',
      item_id: 'i-report',
      type: 'absolute',
      due: { date: '2026-11-06T08:00:00', is_recurring: false },
    },
    { id: 'r3', item_id: 'i-report', type: 'location', minute_offset: null },
    { id: 'r4', item_id: 'i-milk', type: 'absolute', due: { date: '2026-11-05T07:00:00Z' } },
  ],
  completed: [
    {
      id: 'i-old',
      project_id: '6Jf8VQXxpwv56VR1',
      section_id: null,
      parent_id: null,
      content: 'Bread',
      priority: 1,
      due: null,
      child_order: 0,
      checked: true,
      completed_at: '2026-10-20T10:30:00.000000Z',
    },
    // Also among the open ones: counted once.
    {
      id: 'i-milk',
      project_id: '6Jf8VQXxpwv56VR1',
      section_id: null,
      parent_id: null,
      content: 'Buy milk (old)',
      priority: 1,
      due: null,
      child_order: 1,
      completed_at: '2026-10-01T10:00:00Z',
    },
  ],
};

const now = new Date('2026-11-02T12:00:00Z');

describe('dueOf', () => {
  it('reads all-day, floating and fixed dates', () => {
    expect(dueOf({ date: '2026-11-05' })).toEqual({ date: '2026-11-05', time: null });
    expect(dueOf({ date: '2026-11-05T15:30:00' })).toEqual({ date: '2026-11-05', time: '15:30' });
    expect(dueOf({ date: '2026-11-05T15:30:00.000000' })).toEqual({
      date: '2026-11-05',
      time: '15:30',
    });
    expect(dueOf({ date: '2026-11-05T23:30:00.000000Z' }, 'Europe/Berlin')).toEqual({
      date: '2026-11-06',
      time: '00:30',
    });
    expect(dueOf({ date: 'soon' })).toBeNull();
    expect(dueOf(null)).toBeNull();
  });
});

describe('repeatOf', () => {
  const due = (string: string, lang = 'en') => ({
    date: '2026-11-02',
    string,
    lang,
    is_recurring: true,
  });
  it('reads the repeats quick add knows, in English and German', () => {
    expect(repeatOf(due('every day'), now)).toEqual({ freq: 'daily', interval: 1 });
    expect(repeatOf(due('every monday, wednesday at 9am'), now)).toEqual({
      freq: 'weekly',
      interval: 1,
      days: [1, 3],
    });
    expect(repeatOf(due('every other week'), now)).toEqual({ freq: 'weekly', interval: 2 });
    expect(repeatOf(due('every 3 months'), now)).toEqual({ freq: 'monthly', interval: 3 });
    expect(repeatOf(due('every weekday'), now)).toMatchObject({ days: [1, 2, 3, 4, 5] });
    expect(repeatOf(due('jeden Tag', 'de'), now)).toEqual({ freq: 'daily', interval: 1 });
    expect(repeatOf(due('alle 2 Wochen', 'de'), now)).toEqual({ freq: 'weekly', interval: 2 });
  });
  it('counts "every!" and "after" from the completion', () => {
    expect(repeatOf(due('every! 3 days'), now)).toEqual({
      freq: 'daily',
      interval: 3,
      from: 'done',
    });
    expect(repeatOf(due('after 2 weeks'), now)).toEqual({
      freq: 'weekly',
      interval: 2,
      from: 'done',
    });
  });
  it('is null for one-off dates and what it can not read', () => {
    expect(
      repeatOf({ date: '2026-11-02', string: 'every day', is_recurring: false }, now),
    ).toBeNull();
    expect(repeatOf(due('every 2nd tuesday'), now)).toBeNull();
  });
});

describe('parseTodoist', () => {
  const lists = parseTodoist(SYNC, now);
  const byName = (n: string) => lists.find((l) => l.name === n)!;
  const taskOf = (key: string) => lists.flatMap((l) => l.tasks).find((t) => t.key === key)!;

  it('makes a list per project, nested, without archived or deleted ones', () => {
    expect(lists.map((l) => [l.name, l.parentKey && byKey(l.parentKey)])).toEqual([
      ['Inbox', null],
      ['Work', null],
      ['Meetings', 'Work'],
      ['Groceries', null],
      ['Orphan', null],
    ]);
    function byKey(k: string) {
      return lists.find((l) => l.key === k)!.name;
    }
    expect(byName('Inbox').inbox).toBe(true);
    expect(byName('Work')).toMatchObject({ board: true, description: 'Day job' });
    expect(byName('Work').sections).toEqual(['To do', 'Doing']);
  });

  it('keeps Todoist order: no section first, then by section, parents before subtasks', () => {
    expect(byName('Work').tasks.map((t) => t.key)).toEqual(['i-plan', 'i-report', 'i-draft']);
    expect(byName('Inbox').tasks.map((t) => t.key)).toEqual(['i-odd', 'i-call']);
    expect(taskOf('i-draft')).toMatchObject({ parentKey: 'i-report', section: 'Doing' });
    expect(byName('Orphan').tasks.map((t) => t.title)).toEqual(['Still here']);
  });

  it('maps titles, descriptions, labels, priorities, dates, deadlines and reminders', () => {
    expect(taskOf('i-milk')).toMatchObject({
      title: 'Buy [milk](https://example.org)',
      body: 'Oat, 2 l',
      priority: 3,
      tags: ['Food', 'Shopping'],
      start: { date: '2026-11-05', time: null },
      deadline: { date: '2026-11-07', time: null },
      completedAt: null,
      // 07:00 UTC is 08:00 in Berlin, eight hours after the day starts.
      reminders: [8 * 60],
    });
    expect(taskOf('i-report')).toMatchObject({
      priority: 1,
      start: { date: '2026-11-06', time: '16:00' },
      repeat: { freq: 'weekly', interval: 1, days: [5] },
      reminders: [-30, -8 * 60],
    });
    expect(taskOf('i-plan')).toMatchObject({
      priority: 2,
      // In the user's zone (Berlin), not the task's.
      start: { date: '2026-11-10', time: '14:00' },
    });
    expect(taskOf('i-call').repeat).toEqual({ freq: 'weekly', interval: 2, from: 'done' });
  });

  it('keeps a repeat it can not do in the description', () => {
    expect(taskOf('i-odd')).toMatchObject({ repeat: null, body: 'Todoist: every 1st workday' });
  });

  it('takes completed tasks, once each, and leaves out deleted ones and unknown projects', () => {
    expect(taskOf('i-old')).toMatchObject({ completedAt: '2026-10-20T10:30:00.000Z' });
    expect(byName('Groceries').tasks.map((t) => t.title)).toEqual([
      'Bread',
      'Buy [milk](https://example.org)',
    ]);
    expect(taskOf('i-deleted')).toBeUndefined();
    expect(taskOf('i-water')).toBeUndefined();
  });

  it('takes comments oldest first, a file as a link', () => {
    expect(byName('Work').comments).toEqual([
      { taskKey: 'i-report', body: 'Use the new template', postedAt: '2026-10-24T09:00:00.000Z' },
      {
        taskKey: 'i-report',
        body: 'Sent to Anna\n\n[report.pdf](https://files.todoist.com/abc/report.pdf)',
        postedAt: '2026-10-31T09:00:00.000Z',
      },
    ]);
  });

  it('numbers sections with the same name', () => {
    const [l] = parseTodoist({
      projects: [{ id: 'p', name: 'P', parent_id: null, child_order: 0 }],
      sections: [
        { id: 'a', name: 'Later', project_id: 'p', section_order: 1 },
        { id: 'b', name: 'later', project_id: 'p', section_order: 2 },
      ],
    });
    expect(l!.sections).toEqual(['Later', 'later (2)']);
  });
});

describe('readTodoist', () => {
  type Call = { url: string; init?: RequestInit };
  const fake = (answer: (url: string) => Response) => {
    const calls: Call[] = [];
    const get = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return answer(url);
    }) as typeof fetch;
    return { calls, get };
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('syncs everything, then pages through a year of completed tasks', async () => {
    let page = 0;
    const { calls, get } = fake((url) => {
      if (url.endsWith('/sync')) return json({ projects: [], items: [] });
      page++;
      return json(
        page === 1
          ? { items: [{ id: 'a' }], next_cursor: 'c1' }
          : { items: [{ id: `x${page}` }], next_cursor: null },
      );
    });
    const data = await readTodoist(' tok ', now, get);
    expect(calls[0]!.url).toBe('https://api.todoist.com/api/v1/sync');
    expect(calls[0]!.init?.method).toBe('POST');
    expect(String(calls[0]!.init?.body)).toBe('sync_token=*&resource_types=%5B%22all%22%5D');
    expect(
      calls.every(
        (c) => (c.init?.headers as Record<string, string>).Authorization === 'Bearer tok',
      ),
    ).toBe(true);
    // Four windows of three months; the first has two pages.
    expect(calls).toHaveLength(1 + 5);
    expect(calls[2]!.url).toContain('cursor=c1');
    const first = new URL(calls[1]!.url).searchParams;
    expect(first.get('until')).toBe(now.toISOString());
    expect(first.get('since')).toBe('2026-08-02T12:00:00.000Z');
    expect(new URL(calls[5]!.url).searchParams.get('since')).toBe('2025-11-02T12:00:00.000Z');
    expect(data.completed!.map((i) => i.id)).toEqual(['a', 'x2', 'x3', 'x4', 'x5']);
  });

  it('refuses a token Todoist refuses', async () => {
    const { get } = fake(() => json({ error: 'Unauthorized' }, 401));
    await expect(readTodoist('bad', now, get)).rejects.toBeInstanceOf(TodoistAuthError);
  });

  it('goes on without completed tasks when the plan has no archive', async () => {
    const { calls, get } = fake((url) =>
      url.endsWith('/sync') ? json({ items: [{ id: 'i' }] }) : json({ error: 'Forbidden' }, 403),
    );
    const data = await readTodoist('tok', now, get);
    expect(calls).toHaveLength(2);
    expect(data).toMatchObject({ items: [{ id: 'i' }], completed: [] });
  });

  it('fails on other errors', async () => {
    const { get } = fake(() => json({}, 503));
    await expect(readTodoist('tok', now, get)).rejects.toThrow('503');
  });
});

describe('importTodoist', () => {
  const offline: Transport = {
    pull: async () => {
      throw new Error('offline');
    },
    push: async () => {
      throw new Error('offline');
    },
  };
  const userId = '00000000-0000-4000-8000-000000000001';

  it('creates nested lists, fills the Inbox, merges a chosen clash and adds comments', async () => {
    const e = await SyncEngine.create({
      storage: new MemoryStorage(),
      transport: offline,
      userId,
      masterKey: await generateKey(),
    });
    await createList(e, { name: 'Inbox', order: 'a0', inbox: true });
    await createList(e, { name: 'groceries', order: 'a1' });
    const lists = parseTodoist(SYNC, now);
    const before = project(await e.storage.all());
    expect(todoistConflicts(lists, before).map((c) => c.name)).toEqual(['Groceries']);

    const result = await importTodoist(e, lists, before, new Set(['groceries']), userId);
    expect(result).toEqual({ lists: 3, tasks: 8 });
    const view = project(await e.storage.all());
    expect(view.lists.map((l) => l.name)).toEqual([
      'Inbox',
      'groceries',
      'Work',
      'Meetings',
      'Orphan',
    ]);
    const work = view.lists.find((l) => l.name === 'Work')!;
    expect(work).toMatchObject({ layout: 'board', description: 'Day job' });
    expect(view.lists.find((l) => l.name === 'Meetings')!.parent).toBe(work.id);
    expect(view.inbox!.open.map((t) => t.title)).toEqual(['Pay rent', 'Call mom']);
    expect(view.lists.find((l) => l.name === 'groceries')!.done.map((t) => t.title)).toEqual([
      'Bread',
    ]);
    const report = work.open.find((t) => t.title === 'Weekly report')!;
    expect(report.reminders).toEqual([-30, -480]);
    expect(report.comments.map((c) => [c.body.split('\n')[0], c.author])).toEqual([
      ['Use the new template', userId],
      ['Sent to Anna', userId],
    ]);
    expect(work.open.find((t) => t.title === 'Draft')!.parent).toBe(report.id);
  });
});
