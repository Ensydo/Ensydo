import { describe, expect, it } from 'vitest';
import { LinkIndex, linkCode, shortId } from '@ensydo/kernel';
import { parsePath, pathFor, settingsPath } from './routes';

describe('routes', () => {
  const inbox = '00000000-0000-4000-8000-0000000000aa';
  const list = '6d025c95-96c4-4679-847a-13b7daf514cb';
  const t1 = '948e89d0-aee6-49b8-81aa-401967918d78';
  const t2 = '1f0c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b';
  const filter = '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d';
  const old = '2b3c4d5e-6f70-4182-93a4-b5c6d7e8f901';
  const links = new LinkIndex(
    [
      { id: t1, listId: list, formerIds: [old] },
      { id: t2, listId: inbox },
    ],
    [{ id: inbox }, { id: list }],
    [{ id: filter }],
  );
  const l = linkCode(list);
  const t = linkCode(t1);
  const t2c = linkCode(t2);
  const f = linkCode(filter);

  it('makes paths for views and tasks, with 8-character codes, and reads them back', () => {
    expect(l).toHaveLength(8);
    const cases: [string, string | null, string, string][] = [
      [inbox, null, '/', ''],
      ['', null, '/', ''],
      [inbox, t2, `/t/${t2c}`, inbox],
      [list, null, `/l/${l}`, list],
      // In its own list, a task's path is its link.
      [list, t1, `/t/${t}`, list],
      ['today', null, '/today', 'today'],
      ['upcoming', t1, `/upcoming/t/${t}`, 'upcoming'],
      // Habits is called Routines in the UI, and so is its path (PV4g7VLE).
      ['habits', null, '/routines', 'habits'],
      ['tag:Work stuff', null, '/tag/Work%20stuff', 'tag:Work stuff'],
      [`filter:${filter}`, null, `/f/${f}`, `filter:${filter}`],
      [`filter:${filter}`, t1, `/f/${f}/t/${t}`, `filter:${filter}`],
      ['tag:a/b', t1, `/tag/a%2Fb/t/${t}`, 'tag:a/b'],
    ];
    for (const [view, task, path, back] of cases) {
      expect(pathFor(view, task, inbox, links)).toBe(path);
      expect(parsePath(path, links)).toEqual({ view: back, task });
    }
  });

  it('opens a task of a deleted list over the Inbox, and its path there leads back (wSQVjkhz)', () => {
    const deleted = (id: string) => id === list;
    expect(pathFor(inbox, t1, inbox, links)).toBe(`/t/${t}`);
    expect(parsePath(`/t/${t}`, links, deleted)).toEqual({ view: '', task: t1 });
    expect(parsePath(`/today/t/${t}`, links, deleted)).toEqual({ view: 'today', task: t1 });
    // The list itself still isn't there to open, nor a task this device doesn't have.
    expect(parsePath(`/l/${l}`, links, deleted)).toEqual({ view: list, task: null });
    expect(parsePath('/t/AAAAAAAA', links, deleted)).toEqual({
      view: null,
      task: null,
      unknown: true,
    });
  });

  it('opens a moved task from a link to what it was, and reads full IDs', () => {
    expect(parsePath(`/t/${linkCode(old)}`, links)).toEqual({ view: list, task: t1 });
    expect(parsePath(`/t/${shortId(t1)}`, links)).toEqual({ view: list, task: t1 });
    expect(parsePath(`/l/${shortId(list)}`, links)).toEqual({ view: list, task: null });
  });

  it('a task not known (yet): the view of the path, then its own list once it is', () => {
    const fresh = '3c4d5e6f-7081-4293-a4b5-c6d7e8f90a1b';
    expect(pathFor(list, fresh, inbox, links)).toBe(`/l/${l}/t/${linkCode(fresh)}`);
  });

  it("doesn't take paths that aren't views, and tells which have codes it doesn't know", () => {
    expect(parsePath('/nope', links)).toEqual({ view: null, task: null });
    expect(parsePath(`/l/${l}/b`, links)).toEqual({ view: null, task: null });
    expect(parsePath('/owl', links)).toEqual({ view: null, task: null });
    expect(parsePath('/tomorrow', links)).toEqual({ view: null, task: null });
    // The old path of Routines: not forwarded.
    expect(parsePath('/habits', links)).toEqual({ view: null, task: null });
    expect(parsePath('/search', links)).toEqual({ view: null, task: null });
    expect(parsePath(`/list/${list}/task/${t1}`, links)).toEqual({ view: null, task: null });
    const unknown = { view: null, task: null, unknown: true };
    expect(parsePath(`/l/${list}`, links)).toEqual(unknown);
    expect(parsePath('/t/AAAAAAAA', links)).toEqual(unknown);
    expect(parsePath('/today/t/AAAAAAAA', links)).toEqual(unknown);
    expect(parsePath('/l/AAAAAAAA', links)).toEqual(unknown);
    expect(parsePath('/f/AAAAAAAA', links)).toEqual(unknown);
  });

  it('reads and writes Settings: a section, or none (a phone list)', () => {
    expect(settingsPath('appearance')).toBe('/settings/appearance');
    expect(settingsPath('')).toBe('/settings');
    expect(parsePath('/settings/appearance', links)).toEqual({
      view: null,
      task: null,
      settings: 'appearance',
    });
    expect(parsePath('/settings', links)).toEqual({ view: null, task: null, settings: '' });
    expect(parsePath('/settings/a/b', links)).toEqual({ view: null, task: null });
  });
});
