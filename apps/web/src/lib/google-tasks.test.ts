import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { NotGoogleTasksError, parseGoogleTasks, readGoogleTasks } from './google-tasks';

/** Shaped like Takeout's Tasks.json (2026): lists with their tasks, subtasks by `parent`. */
const takeout = {
  kind: 'tasks#taskLists',
  items: [
    {
      kind: 'tasks#taskList',
      id: 'MDE0NjQ5NTk5',
      title: 'My Tasks',
      updated: '2026-10-30T08:12:44.120Z',
      items: [
        {
          kind: 'tasks#task',
          id: 'b2',
          title: 'Book flights',
          updated: '2026-10-29T10:00:00.000Z',
          selfLink: 'https://www.googleapis.com/tasks/v1/lists/MDE0NjQ5NTk5/tasks/b2',
          position: '00000000000000000001',
          status: 'needsAction',
          due: '2026-11-14T00:00:00.000Z',
          links: [
            {
              type: 'email',
              description: 'Your trip [Lisbon]',
              link: 'https://mail.google.com/mail/#all/18f0c',
            },
          ],
        },
        {
          kind: 'tasks#task',
          id: 'a1',
          title: 'Renew passport',
          notes: 'Photos first\nBring the old one',
          updated: '2026-10-28T09:00:00.000Z',
          position: '00000000000000000000',
          status: 'needsAction',
        },
        {
          kind: 'tasks#task',
          id: 'a1-2',
          title: 'Fill in the form',
          parent: 'a1',
          position: '00000000000000000001',
          status: 'completed',
          completed: '2026-10-29T18:30:00.000Z',
          updated: '2026-10-29T18:30:00.000Z',
        },
        {
          kind: 'tasks#task',
          id: 'a1-1',
          title: 'Get photos',
          parent: 'a1',
          position: '00000000000000000000',
          status: 'needsAction',
        },
        {
          kind: 'tasks#task',
          id: 'gone',
          title: 'Deleted one',
          position: '00000000000000000002',
          status: 'needsAction',
          deleted: true,
        },
        {
          kind: 'tasks#task',
          id: 'cleared',
          title: 'Cleared when done',
          position: '00000000000000000003',
          status: 'completed',
          completed: '2026-09-01T07:00:00.000Z',
          hidden: true,
        },
        { kind: 'tasks#task', id: 'empty', title: '', position: '00000000000000000004' },
      ],
    },
    { kind: 'tasks#taskList', id: 'X2', title: 'Shopping', updated: '2026-10-01T00:00:00Z' },
  ],
};

describe('Google Tasks import', () => {
  it('reads lists, subtasks, notes, links, dates and completion in order', () => {
    const [mine, shopping] = parseGoogleTasks(JSON.stringify(takeout));
    expect(mine!.name).toBe('My Tasks');
    expect(mine!.folder).toBeNull();
    expect(shopping).toMatchObject({ name: 'Shopping', tasks: [] });
    // Deleted, cleared and empty tasks are left out; parents and siblings by position.
    const titles = [...mine!.tasks].sort((a, b) => a.order - b.order).map((t) => t.title);
    expect(titles).toEqual(['Renew passport', 'Get photos', 'Book flights', 'Fill in the form']);
    const by = Object.fromEntries(mine!.tasks.map((t) => [t.key, t]));
    expect(by['a1']).toMatchObject({
      parentKey: null,
      body: 'Photos first\nBring the old one',
      completedAt: null,
      start: null,
    });
    expect(by['a1-1']!.order).toBeLessThan(by['a1-2']!.order);
    expect(by['a1-2']).toMatchObject({
      parentKey: 'a1',
      completedAt: '2026-10-29T18:30:00.000Z',
    });
    expect(by['b2']).toMatchObject({
      start: { date: '2026-11-14', time: null },
      body: '[Your trip \\[Lisbon\\]](https://mail.google.com/mail/#all/18f0c)',
      kind: 'task',
      priority: 0,
    });
  });

  it('uses the notes when a task has no title, and positions longer than a double', () => {
    const [list] = parseGoogleTasks(
      JSON.stringify({
        kind: 'tasks#taskLists',
        items: [
          {
            title: '',
            items: [
              { id: 'z', title: 'Last', position: '09223372036854775807' },
              { id: 'y', title: 'First', position: '09223372036854775806' },
              { id: 'n', notes: 'Call Ann\nabout Sunday', position: '09223372036854775808' },
            ],
          },
        ],
      }),
    );
    expect(list!.name).toBe('Google Tasks');
    expect([...list!.tasks].sort((a, b) => a.order - b.order).map((t) => t.title)).toEqual([
      'First',
      'Last',
      'Call Ann',
    ]);
    expect(list!.tasks.find((t) => t.key === 'n')!.body).toBe('about Sunday');
  });

  it('keeps a long first line that names a task whole in its notes', () => {
    const line = `${'word '.repeat(40)}the end`;
    const task = (notes: string) =>
      parseGoogleTasks(
        JSON.stringify({ kind: 'tasks#taskLists', items: [{ title: 'L', items: [{ notes }] }] }),
      )[0]!.tasks[0]!;
    expect(task(`${line}\nmore`)).toMatchObject({
      title: 'word '.repeat(40),
      body: `${line}\nmore`,
    });
    expect(task('Buy milk\nmore')).toMatchObject({ title: 'Buy milk', body: 'more' });
  });

  it('refuses what is not a Tasks export', () => {
    expect(() => parseGoogleTasks('a,b\n1,2')).toThrow(NotGoogleTasksError);
    expect(() => parseGoogleTasks('{"kind":"calendar#events","items":[]}')).toThrow(
      NotGoogleTasksError,
    );
  });

  // Found by import.property.test.ts (u6vvre0Z): a TypeError instead of what could be read.
  it('reads what it can of a broken export', () => {
    const lists = parseGoogleTasks(
      JSON.stringify({
        kind: 'tasks#taskLists',
        items: [
          null,
          { title: 7, items: [null, 3, { id: 'a', title: 'Milk', notes: 5, links: [null] }] },
        ],
      }),
    );
    expect(lists).toHaveLength(1);
    expect(lists[0]!.name).toBe('Google Tasks');
    expect(lists[0]!.tasks.map((t) => [t.title, t.body])).toEqual([['Milk', '']]);
  });

  it('reads the Takeout zip, skipping its other JSON files', async () => {
    const zip = zipSync({
      'Takeout/archive_browser.html': strToU8('<html></html>'),
      'Takeout/Keep/note.json': strToU8('{"title":"not tasks"}'),
      'Takeout/Tasks/Tasks.json': strToU8(JSON.stringify(takeout)),
    });
    const lists = await readGoogleTasks(new Blob([zip as BlobPart]));
    expect(lists.map((l) => l.name)).toEqual(['My Tasks', 'Shopping']);
    expect(lists[0]!.tasks).toHaveLength(4);
    // The JSON on its own reads too.
    expect(await readGoogleTasks(new Blob([JSON.stringify(takeout)]))).toHaveLength(2);
  });

  it('refuses a zip without Tasks in it, and a broken zip', async () => {
    const other = zipSync({ 'Takeout/Keep/note.json': strToU8('{}') });
    await expect(readGoogleTasks(new Blob([other as BlobPart]))).rejects.toThrow(
      NotGoogleTasksError,
    );
    const broken = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    await expect(readGoogleTasks(new Blob([broken]))).rejects.toThrow(NotGoogleTasksError);
  });
});
