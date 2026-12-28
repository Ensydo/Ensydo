import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workspace } from '../workspace/workspace.svelte';
import { AskSession, type Exchange } from './ask.svelte';
import { sharedText } from './shared-text';

const members: Record<string, { id: string; email: string }[]> = {};
const spaces: { id: string; members: number }[] = [];
vi.mock('../app.svelte', () => ({
  app: {
    db: null,
    me: { id: 'me' },
    get spaces() {
      return spaces;
    },
    membersOf: (list: string) => members[list] ?? [],
    nameOf: (_: string, email: string) => email,
  },
}));

const addTask = vi.fn((t: { title: string }) => Promise.resolve(`id-${t.title}`));
const ws = {
  data: { view: { inbox: { id: 'inbox' }, lists: [{ id: 'inbox' }, { id: 'home' }] } },
  act: { addTask },
} as unknown as Workspace;

const suggested = (title: string, list: string | null) => ({ title, list, date: null, note: null });
const exchange = (picked: number[], sharedWith: Record<string, string[]> = {}): Exchange => ({
  question: 'q',
  answer: {
    text: '',
    tasks: [],
    make: [suggested('Paint', 'home'), suggested('Call', null), suggested('Sweep', 'home')],
    change: [],
  },
  error: null,
  busy: false,
  made: [],
  picked,
  sharedWith,
  nowShared: false,
  making: false,
  preview: null,
  picks: {},
  applying: false,
  applied: null,
});

beforeEach(() => {
  addTask.mockClear();
  spaces.length = 0;
  for (const k of Object.keys(members)) delete members[k];
});

describe('making the tasks an answer suggests (bVpLkmST)', () => {
  it('makes only the ticked ones, in the answer’s order', async () => {
    const ex = exchange([2, 1]);
    await new AskSession(ws).make(ex);
    expect(ex.made).toEqual(['id-Call', 'id-Sweep']);
  });

  it('makes nothing when a list was shared since its row was shown, then does once ticked again', async () => {
    const session = new AskSession(ws);
    const ex = exchange([0, 1]);
    members['home'] = [
      { id: 'me', email: 'me@example.com' },
      { id: 'kim', email: 'kim@example.com' },
    ];
    await session.make(ex);
    expect(addTask).not.toHaveBeenCalled();
    expect(ex).toMatchObject({ nowShared: true, picked: [1], made: [] });
    expect(session.seenBy(ex, ex.answer!.make[0]!)).toEqual(['kim@example.com']);

    ex.picked = [0, 1];
    await session.make(ex);
    expect(ex.nowShared).toBe(false);
    expect(ex.made).toEqual(['id-Paint', 'id-Call']);
  });

  it('counts a list as shared once the sync says so, its people not known yet', async () => {
    const session = new AskSession(ws);
    const ex = exchange([0]);
    spaces.push({ id: 'home', members: 2 });
    await session.make(ex);
    expect(addTask).not.toHaveBeenCalled();
    expect(ex).toMatchObject({ nowShared: true, picked: [] });
    expect(session.seenBy(ex, ex.answer!.make[0]!)).toEqual([]);
    expect(sharedText([])).toBe('Shared');
    expect(session.seenBy(ex, ex.answer!.make[1]!)).toBeNull();
  });

  it('goes ahead when the row already said the list is shared', async () => {
    members['home'] = [{ id: 'kim', email: 'kim@example.com' }];
    const ex = exchange([0], { home: ['kim@example.com'] });
    await new AskSession(ws).make(ex);
    expect(ex.made).toEqual(['id-Paint']);
  });
});
