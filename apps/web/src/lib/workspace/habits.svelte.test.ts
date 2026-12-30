import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { routineOf } from '@ensydo/kernel';
import type { Habit } from '#lib/tasks.js';
import type { HabitChanges } from '#lib/habits.js';
import { emailId, type SharePlan } from '#lib/routine-share.js';

// (The real ones need SvelteKit's router: here what waits for a sheet runs at once.)
vi.mock('#lib/back.svelte.js', () => ({ afterClose: async (fn: () => void) => fn() }));
vi.mock('#lib/undo.js', () => ({ undoable: () => {} }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { note: () => {} } }));
// The synced settings, as a plain value (the real ones need the app's storage).
const hidden = vi.hoisted(() => ({ current: [] as string[] }));
const calendarHidden = vi.hoisted(() => ({ current: [] as string[] }));
// Who's in each list (sharedWith leaves out the user and agents)
const members = vi.hoisted(
  () =>
    ({}) as Record<
      string,
      { id: string; email?: string; publicKey?: string; kemPublicKey?: string; agentOf?: string }[]
    >,
);
const app = vi.hoisted(() => ({
  synced: { habitsHidden: hidden, calendarHidden },
  local: false,
  personalSpace: 'me',
  // Lists' roles (ownsList: a list not in it is the user's own)
  spaces: [] as { id: string; role: string }[],
  membersOf: (id: string) => members[id] ?? [],
  syncNow: vi.fn(async () => {}),
  nameOf: (id: string) => id,
}));
// The server's word on someone's key now (by email), none: not found
const serverKeys = vi.hoisted(() => ({}) as Record<string, string>);
// An invitation by email (an address with no account): the server's answer, null: it can't
const invitePending = vi.hoisted(() =>
  vi.fn(async (..._: unknown[]): Promise<object | null> => ({ sent: true })),
);
vi.mock('#lib/api.js', () => ({
  invitePending,
  findUser: async (email: string) =>
    serverKeys[email]
      ? {
          id: email.split('@')[0],
          email,
          publicKey: serverKeys[email],
          kemPublicKey: `kem-${serverKeys[email]}`,
        }
      : null,
}));
vi.mock('#lib/app.svelte.js', () => ({ app }));
const inviteToList = vi.hoisted(() => vi.fn(async (..._: unknown[]) => {}));
const removeFromList = vi.hoisted(() => vi.fn(async (..._: unknown[]) => true));
vi.mock('#lib/nesting.js', () => ({ inviteToList, removeFromList }));
// Whose key this device knows (contacts): 'changed' for one that changed since
const keys = vi.hoisted(() => ({}) as Record<string, 'known' | 'new' | 'changed'>);
const checkKey = vi.hoisted(() =>
  vi.fn(async (_: unknown, u: { id: string }) => ({
    status: keys[u.id] ?? 'known',
    verified: false,
  })),
);
const trustContact = vi.hoisted(() => vi.fn(async (..._: unknown[]) => {}));
const noteInvited = vi.hoisted(() => vi.fn(async (..._: unknown[]) => {}));
// The Routines filters' settings, as plain values (runed's stored ones keep nothing in Node)
const prefs = vi.hoisted(() => ({
  habitsSolo: { current: [] as string[] },
  habitKindsHidden: { current: [] as string[] },
  habitsTodayOnly: { current: false },
  habitCategoriesFolded: { current: [] as string[] },
}));
vi.mock('#lib/prefs.svelte.js', async (real) => {
  const actual = await real<typeof import('#lib/prefs.svelte.js')>();
  return { prefs: { ...actual.prefs, ...prefs } };
});
const syncFlow = vi.hoisted(() => ({ needed: null as unknown }));
vi.mock('#lib/sync-flow.svelte.js', () => ({ syncFlow }));
const setHabitDay = vi.hoisted(() => vi.fn(async (..._: unknown[]) => {}));
const createList = vi.hoisted(() => vi.fn(async (..._: unknown[]) => 'list-new'));
const moveHabit = vi.hoisted(() => vi.fn(async (..._: unknown[]) => 'h1-moved'));
const updateHabit = vi.hoisted(() => vi.fn(async (..._: unknown[]) => {}));
const createHabit = vi.hoisted(() => vi.fn(async (..._: unknown[]) => 'h-new'));
const deleteList = vi.hoisted(() => vi.fn(async (..._: unknown[]) => {}));
vi.mock('@ensydo/kernel', async (core) => ({
  ...(await core()),
  createHabit,
  setHabitDay,
  createList,
  moveHabit,
  updateHabit,
  deleteList,
  checkKey,
  trustContact,
  noteInvited,
}));
import { withTaps } from '#lib/habit-taps.svelte.js';
import { HabitUi, sharingChanges } from './habits.svelte.js';
import type { Workspace } from './workspace.svelte.js';

/** The parts of the workspace HabitUi reads: a list shown, no task open, one habit */
function setUp(phone = false) {
  const habit = { id: 'h1', name: 'Water the plants' } as Habit;
  const ws = $state({
    sel: { selectedId: null as string | null },
    nav: {
      current: 'list-1',
      today: '2026-10-29',
      show: (v: string) => {
        ws.nav.current = v;
      },
    },
    shell: { phone },
    filter: { hiddenKinds: new Set<string>() },
    data: {
      view: {
        habits: [habit],
        archivedHabits: [] as Habit[],
        lists: [] as {
          id: string;
          forRoutine?: boolean;
          archivedAt?: string;
          inbox?: boolean;
          kind?: string;
        }[],
        habitCategories: [] as { id: string }[],
      },
    },
  });
  const ui = new HabitUi(ws as unknown as Workspace);
  // What init's effects do (they don't run in tests: Svelte's server build).
  const show = ws.nav.show;
  ws.nav.show = (v) => {
    show(v);
    ui.viewChanged();
  };
  return { ws, ui };
}

describe('HabitUi', () => {
  it('opens a habit where the user is, and a task opened takes its place', () => {
    const t = setUp();
    t.ws.sel.selectedId = 'task-1';
    t.ui.show('h1');
    expect(t.ws.sel.selectedId).toBeNull();
    expect(t.ui.open?.name).toBe('Water the plants');
    expect(t.ws.nav.current).toBe('list-1');
    t.ws.sel.selectedId = 'task-1';
    t.ui.taskOpened();
    expect(t.ui.openId).toBeNull();
  });

  it('closes on another view, but All habits takes it to the Habits page (desktop)', () => {
    const t = setUp();
    t.ui.show('h1');
    t.ws.nav.show('list-2');
    expect(t.ui.openId).toBeNull();
    t.ui.show('h1');
    t.ui.showAll(t.ui.open!);
    expect(t.ws.nav.current).toBe('habits');
    expect(t.ui.openId).toBe('h1');
    expect(t.ui.onPage).toBe(true);
    // Carried once: the next view closes it.
    t.ws.nav.show('list-1');
    expect(t.ui.openId).toBeNull();
  });

  it('closes with its view at once, before viewChanged runs', () => {
    // The frame between the view's change and init's effect: open there, the Habits page's
    // habit opened HabitLayer's sheet over the Tasks tool and closed it again (a dark flash).
    const t = setUp();
    t.ws.nav.show('habits');
    t.ui.show('h1');
    t.ws.nav.current = 'list-1';
    expect(t.ui.open).toBeNull();
    expect(t.ui.openId).toBeNull();
    // And it stays closed when the user comes back.
    t.ui.viewChanged();
    t.ws.nav.current = 'habits';
    expect(t.ui.open).toBeNull();
  });

  it('opens New habit set to a list or a category, and forgets them when closed', () => {
    const t = setUp();
    t.ws.data.view.lists = [{ id: 'list-1' }];
    // Routines hidden in the list's Types: a new one shows them again (EyelGWYA).
    t.ws.filter.hiddenKinds.add('habit');
    t.ui.create('list-1', 'cat-1');
    expect(t.ws.filter.hiddenKinds.has('habit')).toBe(false);
    expect([t.ui.creating, t.ui.newList, t.ui.newCategory]).toEqual([true, 'list-1', 'cat-1']);
    t.ui.editorClosed();
    expect([t.ui.creating, t.ui.newList, t.ui.newCategory]).toEqual([false, null, null]);
    t.ui.create();
    expect(t.ui.newList).toBeNull();
  });

  // An area holds lists alone; what's made in a list the user can only view never leaves the
  // device. The page's own +, H and the menus all come here with the list shown.
  it.each([
    ['an area', { kind: 'area' }, 'owner'],
    ['a list the user can only view', {}, 'viewer'],
    ['the Inbox', { inbox: true }, 'owner'],
    ['an archived list', { archivedAt: '2026-12-01T00:00:00Z' }, 'owner'],
  ])("New habit on the page of %s is the user's own", async (_, fields, role) => {
    const t = setUp();
    t.ws.data.view.lists = [{ id: 'shown', ...fields }, { id: 'theirs' }];
    app.spaces = [
      { id: 'shown', role },
      { id: 'theirs', role: 'editor' },
    ];
    onTestFinished(() => void (app.spaces = []));
    t.ws.filter.hiddenKinds.add('habit');
    t.ui.create('shown');
    expect([t.ui.creating, t.ui.newList]).toEqual([true, null]);
    // (It wouldn't show in this list: its Types stay as they are.)
    expect(t.ws.filter.hiddenKinds.has('habit')).toBe(true);
    // Held + on a phone, and + let go by a routine that's there already
    t.ui.editorClosed();
    Object.assign(t.ws.nav, { list: t.ws.data.view.lists[0] });
    t.ui.fromFab();
    await vi.waitFor(() => expect(t.ui.creating).toBe(true));
    expect(t.ui.newList).toBeNull();
    t.ws.data.view.habits = [{ id: 'h1', order: 'a0', listId: 'shown', category: null } as Habit];
    t.ui.createAt({ routine: 'h1', before: true });
    expect(t.ui.newList).toBeNull();
    // One they can edit takes it.
    t.ui.create('theirs');
    expect(t.ui.newList).toBe('theirs');
  });

  it("opens a routine that's in an area where it is", () => {
    const t = setUp();
    t.ws.data.view.lists = [{ id: 'area-1', kind: 'area' }];
    t.ws.data.view.habits[0]!.listId = 'area-1';
    t.ui.reveal('h1');
    expect(t.ws.nav.current).toBe('area-1');
  });

  it('phones: the sheet makes way for the editor and comes back after it', async () => {
    const t = setUp(true);
    t.ui.show('h1');
    t.ui.edit(t.ui.open!);
    await Promise.resolve();
    expect([t.ui.openId, t.ui.editing?.id]).toEqual([null, 'h1']);
    t.ui.editorClosed();
    await Promise.resolve();
    expect([t.ui.openId, t.ui.editing]).toEqual(['h1', null]);
  });

  it('phones: All habits closes the sheet and shows the cards', async () => {
    const t = setUp(true);
    t.ui.show('h1');
    t.ui.showAll(t.ui.open!);
    await Promise.resolve();
    expect([t.ws.nav.current, t.ui.openId]).toEqual(['habits', null]);
  });

  it('edits right away on desktop', () => {
    const t = setUp();
    t.ui.show('h1');
    t.ui.edit(t.ui.open!);
    expect(t.ui.editing?.id).toBe('h1');
    // The details stay beside it.
    expect(t.ui.openId).toBe('h1');
  });

  it("opening a habit on the Habits page shows its list's row again", () => {
    const t = setUp();
    const habit = t.ws.data.view.habits[0]!;
    habit.listId = 'list-1';
    hidden.current = ['list:list-1', 'mine'];
    t.ui.showAll(habit);
    expect(hidden.current).toEqual(['mine']);
  });
});

describe('HabitUi.checkin (RB30etuU)', () => {
  /** Edits asked for, each waiting until the test lets it end */
  function withEdits() {
    const t = setUp();
    const stored = t.ws.data.view.habits[0]!;
    const goal = { per: 'day', count: 3 } as const;
    stored.goal = goal;
    stored.data = { goal, startDate: '2026-10-01', checkins: {}, routine: routineOf({ goal }) };
    const edits: { write: () => Promise<unknown>; end: (v?: unknown) => void }[] = [];
    Object.assign(t.ws.data, {
      engine: () => 'engine',
      edit: (write: () => Promise<unknown>) =>
        new Promise((end) => void edits.push({ write, end })),
    });
    return { ...t, stored, edits };
  }
  const flush = () => new Promise((done) => setTimeout(done));

  it('shows a tap at once, until its edit is done; the write gets the habit as stored', async () => {
    const t = withEdits();
    t.ui.checkin('h1', '2026-10-29', { count: 1, skipped: false });
    t.ui.checkin('h1', '2026-10-29', { count: 2, skipped: false });
    expect(withTaps(t.stored).data.checkins['2026-10-29']?.count).toBe(2);
    await t.edits[0]!.write();
    expect(setHabitDay).toHaveBeenCalledWith('engine', t.stored, '2026-10-29', {
      count: 1,
      skipped: false,
    });
    // The first is back (read and shown): the second still shows until it's back too.
    t.edits[0]!.end();
    await flush();
    expect(withTaps(t.stored).data.checkins['2026-10-29']?.count).toBe(2);
    t.edits[1]!.end();
    await flush();
    expect(withTaps(t.stored)).toBe(t.stored);
  });

  it("goes back to what's stored when the edit was refused", async () => {
    const t = withEdits();
    t.ui.checkin('h1', '2026-10-29', { count: 1, skipped: false });
    // (A refused edit ends with nothing, having said why.)
    t.edits[0]!.end(undefined);
    await flush();
    expect(withTaps(t.stored)).toBe(t.stored);
  });
});

describe('HabitUi.shareWith: a list of its own (FuAHxeXh, KSGxtCti)', () => {
  /** Edits run at once; the read after them has the new list */
  function withList(phone = false) {
    const t = setUp(phone);
    const lists = t.ws.data.view.lists as {
      id: string;
      name: string;
      order: string;
      inbox?: boolean;
    }[];
    lists.push(
      { id: 'inbox', name: 'Inbox', order: 'a5', inbox: true },
      { id: 'l1', name: 'Home', order: 'a1' },
    );
    const sharing = { current: null as unknown };
    Object.assign(t.ws, {
      lists: {
        share: (l: unknown) => {
          sharing.current = l;
        },
      },
    });
    Object.assign(t.ws.data, {
      engine: () => 'engine',
      edit: async (write: () => Promise<unknown>) => {
        const result = await write();
        lists.push({ id: 'list-new', name: 'Water the plants', order: 'a2' });
        return result;
      },
    });
    return { ...t, sharing };
  }

  it("a list of its own: named after it, after the sidebar's last, moved in, nothing opens over it", async () => {
    const t = withList();
    calendarHidden.current = ['habit:h1'];
    await t.ui.shareWith(t.ws.data.view.habits[0]!, { kind: 'new', people: [] }, 'each');
    const [, values] = createList.mock.calls.at(-1)!;
    expect(values).toMatchObject({ name: 'Water the plants' });
    expect((values as { order: string }).order > 'a1').toBe(true);
    expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', 'list-new', 'each');
    expect(t.sharing.current).toBeFalsy();
    // Desktop: the moved routine's details stay open beside it.
    expect(t.ui.openId).toBe('h1-moved');
    // Hidden in the calendar, it stays hidden under its new ID (iCQ7C7WM)
    expect(calendarHidden.current).toEqual(['habit:h1-moved']);
  });

  it('Someone new… with no account: noted and invited by email into its new list', async () => {
    const t = withList();
    await t.ui.shareWith(
      t.ws.data.view.habits[0]!,
      { kind: 'new', people: [emailId('New@X.test')] },
      'together',
    );
    expect(noteInvited).toHaveBeenLastCalledWith('engine', 'list-new', 'new@x.test');
    expect(invitePending).toHaveBeenLastCalledWith('list-new', 'new@x.test');
    expect(t.sharing.current).toBeFalsy();
  });

  it("phones: an invitation by email the server can't send opens the list's Share once the sheet has gone", async () => {
    const t = withList(true);
    invitePending.mockResolvedValueOnce(null);
    t.ui.show('h1');
    t.ui.startMove(t.ui.open!);
    await t.ui.shareWith(
      t.ws.data.view.habits[0]!,
      { kind: 'new', people: [emailId('new@x.test')] },
      'together',
    );
    t.ui.moveClosed();
    await new Promise((done) => setTimeout(done));
    expect((t.sharing.current as { id: string }).id).toBe('list-new');
    expect(t.ui.openId).toBeNull();
  });

  describe('with people', () => {
    beforeEach(() => {
      members['l1'] = [
        { id: 'me' },
        { id: 'sam', email: 'sam@x', publicKey: 'pk-sam', kemPublicKey: 'kem-pk-sam' },
      ];
      members['l2'] = [
        { id: 'me' },
        { id: 'kim', email: 'kim@x', publicKey: 'pk-kim', kemPublicKey: 'kem-pk-kim' },
      ];
      inviteToList.mockClear();
      removeFromList.mockClear();
      trustContact.mockClear();
      moveHabit.mockClear();
    });
    afterEach(() => {
      for (const k of Object.keys(members)) delete members[k];
      for (const k of Object.keys(keys)) delete keys[k];
      for (const k of Object.keys(serverKeys)) delete serverKeys[k];
    });
    const listCalled = (call: unknown[] | undefined) => (call?.[1] as { id: string }).id;

    it('invites them into its new list with the key their lists know, Share stays closed', async () => {
      const t = withList();
      (t.ws.data.view.lists as { id: string }[]).push({ id: 'l2' } as never);
      await t.ui.shareWith(
        t.ws.data.view.habits[0]!,
        { kind: 'new', people: ['sam', 'kim'] },
        'together',
      );
      expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', 'list-new', 'together');
      expect(inviteToList.mock.calls.map((c) => [listCalled(c), c[2]])).toEqual([
        [
          'list-new',
          { id: 'sam', email: 'sam@x', publicKey: 'pk-sam', kemPublicKey: 'kem-pk-sam' },
        ],
        [
          'list-new',
          { id: 'kim', email: 'kim@x', publicKey: 'pk-kim', kemPublicKey: 'kem-pk-kim' },
        ],
      ]);
      expect(trustContact).not.toHaveBeenCalled();
      expect(t.sharing.current).toBeNull();
    });

    it('trusts a key seen for the first time, as Share does', async () => {
      const t = withList();
      keys['sam'] = 'new';
      await t.ui.shareWith(t.ws.data.view.habits[0]!, { kind: 'new', people: ['sam'] }, 'together');
      expect(trustContact).toHaveBeenCalledOnce();
      expect(inviteToList).toHaveBeenCalledOnce();
    });

    it("a key that changed isn't trusted here: the list's Share opens to add them", async () => {
      const t = withList();
      keys['sam'] = 'changed';
      await t.ui.shareWith(t.ws.data.view.habits[0]!, { kind: 'new', people: ['sam'] }, 'together');
      expect(inviteToList).not.toHaveBeenCalled();
      expect((t.sharing.current as { id: string }).id).toBe('list-new');
    });

    it("seals with the server's key now, checked against the one this device knows", async () => {
      const t = withList();
      serverKeys['sam@x'] = 'pk-sam-reset';
      keys['sam'] = 'changed';
      await t.ui.shareWith(t.ws.data.view.habits[0]!, { kind: 'new', people: ['sam'] }, 'together');
      expect(checkKey.mock.calls.at(-1)![1]).toMatchObject({ publicKey: 'pk-sam-reset' });
      expect(inviteToList).not.toHaveBeenCalled();
      expect((t.sharing.current as { id: string }).id).toBe('list-new');
    });

    it('offline: the list is made and moved into, its Share opens to invite them later', async () => {
      const t = withList();
      app.syncNow.mockRejectedValueOnce(new Error('offline'));
      await t.ui.shareWith(t.ws.data.view.habits[0]!, { kind: 'new', people: ['sam'] }, 'together');
      expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', 'list-new', 'together');
      expect(inviteToList).not.toHaveBeenCalled();
      expect((t.sharing.current as { id: string }).id).toBe('list-new');
    });

    it("its own list's people change: those taken off are removed, the others invited", async () => {
      const t = withList();
      (t.ws.data.view.lists as { id: string }[]).push({ id: 'l2' } as never);
      const plan: SharePlan = { kind: 'members', listId: 'l1', add: ['kim'], remove: ['sam'] };
      await t.ui.shareWith(t.ws.data.view.habits[0]!, plan, 'together');
      expect(removeFromList.mock.calls.map((c) => [listCalled(c), c[2]])).toEqual([['l1', 'sam']]);
      expect(
        inviteToList.mock.calls.map((c) => [listCalled(c), (c[2] as { id: string }).id]),
      ).toEqual([['l1', 'kim']]);
    });

    it('Add … to all of the list instead: it goes into that list, they join all of it', async () => {
      const t = withList();
      (t.ws.data.view.lists as { id: string }[]).push({
        id: 'l2',
        name: 'Gym',
        order: 'a3',
      } as never);
      createList.mockClear();
      await t.ui.shareWith(
        t.ws.data.view.habits[0]!,
        { kind: 'new', people: ['kim', 'sam'] },
        'each',
        {
          widen: { listId: 'l2', add: ['sam'] },
        },
      );
      expect(createList).not.toHaveBeenCalled();
      expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', 'l2', 'each');
      expect(
        inviteToList.mock.calls.map((c) => [listCalled(c), (c[2] as { id: string }).id]),
      ).toEqual([['l2', 'sam']]);
    });
  });

  it('without an account: Start syncing says what sharing needs, nothing is made', async () => {
    const t = withList();
    app.local = true;
    createList.mockClear();
    try {
      await t.ui.shareWith(t.ws.data.view.habits[0]!, { kind: 'new', people: ['sam'] }, 'together');
      expect(syncFlow.needed).toEqual({ kind: 'share', name: 'Water the plants' });
      expect(createList).not.toHaveBeenCalled();
      expect(t.sharing.current).toBeNull();
    } finally {
      app.local = false;
      syncFlow.needed = null;
    }
  });
});

describe('HabitUi.dropInto: dragged into another list on the Routines page (NATTSBKu)', () => {
  beforeEach(() => {
    members['solo'] = [{ id: 'me' }, { id: 'bot', agentOf: 'me' }];
    members['flat'] = [{ id: 'me' }, { id: 'bob' }];
    moveHabit.mockClear();
    updateHabit.mockClear();
  });
  afterEach(() => {
    for (const k of Object.keys(members)) delete members[k];
  });

  /** Edits run at once */
  function ready() {
    const t = setUp();
    Object.assign(t.ws.data, {
      engine: () => 'engine',
      edit: async (write: () => Promise<unknown>) => write(),
    });
    return t;
  }

  it('changes who sees it only when either side has someone else in it (agents left out)', () => {
    expect(sharingChanges(null, 'solo')).toBe(false);
    expect(sharingChanges('solo', null)).toBe(false);
    expect(sharingChanges(null, 'flat')).toBe(true);
    expect(sharingChanges('flat', null)).toBe(true);
    expect(sharingChanges('solo', 'flat')).toBe(true);
    expect(sharingChanges('flat', 'flat')).toBe(false);
  });

  it('shows the copy and the old one going as one change', async () => {
    const t = ready();
    const edit = vi.fn(async (write: () => Promise<unknown>) => write());
    Object.assign(t.ws.data, { edit });
    const h = { id: 'h1', name: 'Stretch', listId: null, mode: 'together' } as Habit;
    t.ui.dropInto(h, 'solo', { order: 'a3', category: null });
    await new Promise((done) => setTimeout(done));
    expect(edit).toHaveBeenCalledExactlyOnceWith(expect.any(Function), { oneChange: true });
  });

  it('nobody else sees it either way: moved at once to where it was dropped', async () => {
    const t = ready();
    const h = { id: 'h1', name: 'Stretch', listId: null, mode: 'together' } as Habit;
    // (It ends once the move is stored: the page shows it where it was dropped until then)
    await expect(t.ui.dropInto(h, 'solo', { order: 'a3', category: null })).resolves.toBe(
      'h1-moved',
    );
    expect(t.ui.moving).toBeNull();
    expect(t.ui.movingTo).toBeNull();
    expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', 'solo', 'together');
    // Its place there, and the user's own category, wherever it is (2026-12-04)
    expect(updateHabit).toHaveBeenLastCalledWith('engine', 'h1-moved', {
      order: 'a3',
      category: null,
    });
    // A drop doesn't open its details (desktop) when they weren't open
    expect(t.ui.openId).toBeNull();
  });

  it('a drop with its details open: they follow it to its new ID (desktop)', async () => {
    const t = ready();
    t.ui.show('h1');
    t.ui.dropInto(t.ui.open!, 'solo', { order: 'a3', category: null });
    await new Promise((done) => setTimeout(done));
    expect(t.ui.openId).toBe('h1-moved');
  });

  it('gone to another view before the move was done: its details open over nothing there (xDzlhfj8)', async () => {
    const t = ready();
    t.ws.nav.show('habits');
    let moved = (_: string) => {};
    moveHabit.mockImplementationOnce(() => new Promise<string>((done) => (moved = done)));
    t.ui.moveTo({ id: 'h1', name: 'Stretch', listId: null } as Habit, 'solo', 'together');
    t.ws.nav.show('calendar');
    moved('h1-moved');
    await new Promise((done) => setTimeout(done));
    expect(t.ui.openId).toBeNull();
    // Nor when the user comes back
    t.ws.nav.show('habits');
    expect(t.ui.openId).toBeNull();
  });

  it('out of a list into a category of the user’s own: the category comes along', async () => {
    const t = ready();
    const h = { id: 'h1', name: 'Stretch', listId: 'solo', mode: 'each' } as Habit;
    t.ui.dropInto(h, null, { order: 'b0', category: 'cat-1' });
    await new Promise((done) => setTimeout(done));
    expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', null, 'each');
    expect(updateHabit).toHaveBeenLastCalledWith('engine', 'h1-moved', {
      order: 'b0',
      category: 'cat-1',
    });
  });

  it('someone would see it (or stop seeing it): Move to a list asks first, with that list picked', async () => {
    const t = ready();
    const h = { id: 'h1', name: 'Stretch', listId: null, mode: 'together' } as Habit;
    expect(t.ui.dropInto(h, 'flat', { order: 'a3', category: null })).toBeNull();
    expect(moveHabit).not.toHaveBeenCalled();
    expect(t.ui.moving).toBe(h);
    expect(t.ui.movingTo).toEqual({ listId: 'flat', place: { order: 'a3', category: null } });
    // Closed without moving: nothing is left picked for the next Share.
    t.ui.moveClosed();
    expect(t.ui.movingTo).toBeNull();
    await new Promise((done) => setTimeout(done));
    expect(moveHabit).not.toHaveBeenCalled();
  });

  it('confirmed in the sheet: into the dropped-on list at the dropped place; another list picked, at its own', async () => {
    const t = ready();
    const h = { id: 'h1', name: 'Stretch', listId: null, mode: 'together' } as Habit;
    t.ui.dropInto(h, 'flat', { order: 'a3', category: null });
    t.ui.moveTo(h, 'flat', 'each');
    t.ui.moveClosed();
    await new Promise((done) => setTimeout(done));
    expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', 'flat', 'each');
    expect(updateHabit).toHaveBeenLastCalledWith('engine', 'h1-moved', {
      order: 'a3',
      category: null,
    });

    updateHabit.mockClear();
    t.ui.dropInto(h, 'flat', { order: 'a3', category: null });
    t.ui.moveTo(h, 'solo', 'together');
    t.ui.moveClosed();
    await new Promise((done) => setTimeout(done));
    expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', 'solo', 'together');
    expect(updateHabit).not.toHaveBeenCalled();
  });
});

describe('HabitUi: a routine moved again while its first move is being saved (1gWBt7gI)', () => {
  /** Edits wait, one after the other, until `write` lets the next one through */
  function held() {
    const t = setUp();
    const waiting: (() => Promise<void>)[] = [];
    Object.assign(t.ws.data, {
      engine: () => 'engine',
      edit: (write: () => Promise<unknown>) =>
        new Promise((done, fail) =>
          waiting.push(async () => {
            await write().then(done, fail);
            await new Promise((next) => setTimeout(next));
          }),
        ),
    });
    return { ...t, write: async () => waiting.shift()!(), waiting };
  }
  beforeEach(() => {
    members['solo'] = [{ id: 'me' }];
    members['flat'] = [{ id: 'me' }, { id: 'bob' }];
    for (const f of [moveHabit, updateHabit, deleteList, setHabitDay]) f.mockClear();
  });
  afterEach(() => {
    for (const k of Object.keys(members)) delete members[k];
    moveHabit.mockReset();
    moveHabit.mockImplementation(async () => 'h1-moved');
  });
  const h = { id: 'h1', name: 'Stretch', listId: null, mode: 'together' } as Habit;

  it('the second drop starts from where the first put it, not from where it’s still saved', async () => {
    const t = held();
    t.ui.moveTo(h, 'flat', 'together');
    expect(t.ui.asGoing(h).listId).toBe('flat');
    // Out of flat again: bob stops seeing it, so it asks (from the user's own it wouldn't)
    expect(t.ui.dropInto(h, 'solo', { order: 'a3', category: null })).toBeNull();
    expect(t.ui.moving).toBe(h);
    t.ui.moveClosed();
    await t.write();
    expect(t.ui.asGoing(h)).toBe(h);
  });

  it('a place waiting to be saved holds only until it is, also when that fails', async () => {
    const t = setUp();
    let fail = (_: Error) => {};
    const save = t.ui.going(
      'h1',
      { order: 'b', category: 'cat-1' },
      new Promise((_, no) => (fail = no)),
    );
    void t.ui.going('h1', { order: 'c' }, new Promise(() => {}));
    expect(t.ui.asGoing(h)).toMatchObject({ order: 'c', category: 'cat-1' });
    expect(t.ui.asGoing({ ...h, id: 'h2' })).not.toHaveProperty('category');
    fail(new Error('not saved'));
    await expect(save).rejects.toThrow('not saved');
    expect(t.ui.asGoing(h)).toMatchObject({ order: 'c' });
    expect(t.ui.asGoing(h)).not.toHaveProperty('category');
  });

  it('its details, open, follow both moves; a check-in on the card with its old ID counts', async () => {
    const t = held();
    moveHabit.mockResolvedValueOnce('h1-a').mockResolvedValueOnce('h1-b');
    t.ui.show('h1');
    t.ui.dropInto(h, 'solo', { order: 'a3', category: null });
    t.ui.dropInto(h, null, { order: 'a4', category: null });
    await t.write();
    t.ws.data.view.habits = [{ ...h, id: 'h1-a', listId: 'solo' }];
    expect(t.ui.openId).toBe('h1-a');
    expect(t.ui.open?.id).toBe('h1-a');
    expect(t.ui.now('h1')).toBe('h1-a');
    await t.write();
    // (The one it became isn't read back yet: its details stay on what they showed)
    t.ws.data.view.habits = [{ ...h, id: 'h1-b' }];
    expect(t.ui.openId).toBe('h1-b');
    expect(t.ui.open?.id).toBe('h1-b');
    expect(t.ui.now('h1')).toBe('h1-b');
    t.ui.checkin('h1', '2026-10-29', { count: 1, skipped: false });
    await t.write();
    expect(setHabitDay).toHaveBeenCalledWith(
      'engine',
      expect.objectContaining({ id: 'h1-b' }),
      '2026-10-29',
      { count: 1, skipped: false },
    );
  });

  it('back into the list Share made for it: that list isn’t trashed under it', async () => {
    const t = held();
    t.ws.data.view.lists = [{ id: 'floss', forRoutine: true }];
    const floss = { ...h, listId: 'floss' } as Habit;
    t.ws.data.view.habits = [floss];
    t.ui.moveTo(floss, null, 'together');
    t.ui.moveTo(floss, 'floss', 'together');
    await t.write();
    await t.write();
    expect(moveHabit).toHaveBeenCalledTimes(2);
    expect(deleteList).not.toHaveBeenCalled();
  });

  it('another routine dropped into that list just before: the list isn’t trashed with it', async () => {
    const t = held();
    t.ws.data.view.lists = [{ id: 'floss', forRoutine: true }];
    const floss = { ...h, listId: 'floss' } as Habit;
    const walk = { ...h, id: 'h2' } as Habit;
    t.ws.data.view.habits = [floss, walk];
    t.ui.moveTo(walk, 'floss', 'together');
    t.ui.moveTo(floss, null, 'together');
    // (The first is saved, and no longer on its way, when the second is written)
    await t.write();
    await t.write();
    expect(moveHabit).toHaveBeenCalledTimes(2);
    expect(deleteList).not.toHaveBeenCalled();
  });
});

describe('HabitUi: lists made for a routine (2026-12-04)', () => {
  function ready() {
    const t = setUp();
    Object.assign(t.ws.data, {
      engine: () => 'engine',
      edit: async (write: () => Promise<unknown>) => write(),
    });
    // floss: the user's, made for Floss; walk: kai's, made for his Walk and shared with the user
    t.ws.data.view.lists = [
      { id: 'floss', forRoutine: true },
      { id: 'walk', forRoutine: true },
      { id: 'flat' },
    ];
    app.spaces = [{ id: 'walk', role: 'editor' }];
    const floss = { id: 'h1', name: 'Floss', listId: 'floss', mode: 'each' } as Habit;
    t.ws.data.view.habits = [floss];
    return { ...t, floss };
  }
  afterEach(() => {
    app.spaces = [];
    deleteList.mockClear();
  });

  it('moved out of the list Share made for it, that list goes to the trash with it', async () => {
    const t = ready();
    t.ui.moveTo(t.floss, null, 'each');
    await new Promise((done) => setTimeout(done));
    expect(moveHabit).toHaveBeenLastCalledWith('engine', 'h1', null, 'each');
    expect(deleteList).toHaveBeenCalledWith('engine', 'floss');
  });

  it('stays while another routine is in it, and a real list always stays', async () => {
    const t = ready();
    t.ws.data.view.habits = [t.floss, { ...t.floss, id: 'h2' }];
    t.ui.moveTo(t.floss, 'flat', 'each');
    const inFlat = { ...t.floss, listId: 'flat' };
    t.ws.data.view.habits = [inFlat];
    t.ui.moveTo(inFlat, null, 'each');
    await new Promise((done) => setTimeout(done));
    expect(deleteList).not.toHaveBeenCalled();
  });

  it('someone else’s: left from the routine, never trashed', async () => {
    const t = ready();
    const walk = { ...t.floss, id: 'h3', listId: 'walk' };
    t.ws.data.view.habits = [walk];
    expect(t.ui.canLeave(walk)).toBe(true);
    expect(t.ui.canLeave(t.floss)).toBe(false);
    expect(t.ui.canLeave({ ...walk, listId: 'flat' })).toBe(false);
    t.ui.moveTo(walk, null, 'each');
    await new Promise((done) => setTimeout(done));
    expect(deleteList).not.toHaveBeenCalled();
  });
});

describe('HabitUi: the Routines filters', () => {
  /** Three routines, one of each kind: a Do of the user's own, an Avoid and a chore in a list */
  function withKinds() {
    const t = setUp();
    const goal = { per: 'day', count: 1 } as const;
    const make = (id: string, kind: 'build' | 'avoid' | 'chore', listId: string | null) => {
      const often =
        kind === 'chore'
          ? ({ type: 'every', n: 1, unit: 'week', from: 'done' } as const)
          : undefined;
      const routine = routineOf({ goal, kind, often });
      // A chore done yesterday: not due today
      const checkins = kind === 'chore' ? { '2026-10-28': { count: 1 } } : {};
      return {
        id,
        name: id,
        listId,
        routine,
        data: { goal, routine, startDate: '2026-10-01', checkins },
      } as unknown as Habit;
    };
    t.ws.data.view.habits = [
      make('do', 'build', null),
      make('avoid', 'avoid', 'list-1'),
      make('chore', 'chore', 'list-1'),
    ];
    const seen = () =>
      t.ws.data.view.habits
        .filter((h) => t.ui.shown(t.ui.keyOf(h)) && t.ui.passes(h, '2026-10-29'))
        .map((h) => h.id);
    return { ...t, seen };
  }
  beforeEach(() => {
    hidden.current = [];
  });
  afterEach(() => {
    hidden.current = [];
    prefs.habitsSolo.current = [];
    prefs.habitKindsHidden.current = [];
    prefs.habitsTodayOnly.current = false;
  });

  it('hides a kind, and Relevant today leaves out what isn’t due (Avoid always counts)', () => {
    const t = withKinds();
    expect(t.seen()).toEqual(['do', 'avoid', 'chore']);
    t.ui.toggleKind('avoid');
    expect(t.seen()).toEqual(['do', 'chore']);
    expect(t.ui.hiddenCount).toBe(1);
    t.ui.toggleKind('avoid');
    t.ui.todayOnly = true;
    expect(t.seen()).toEqual(['do', 'avoid']);
  });

  it('solos rows like a mixer: only the soloed show, several add up, the last one off ends it', () => {
    const t = withKinds();
    t.ui.toggleSolo('mine');
    expect(t.seen()).toEqual(['do']);
    t.ui.toggleSolo('list:list-1');
    expect(t.seen()).toEqual(['do', 'avoid', 'chore']);
    // Kinds solo apart from places
    t.ui.toggleSolo('kind:chore');
    expect(t.seen()).toEqual(['chore']);
    t.ui.toggleSolo('kind:chore');
    t.ui.toggleSolo('mine');
    t.ui.toggleSolo('list:list-1');
    expect(prefs.habitsSolo.current).toEqual([]);
    expect(t.seen()).toEqual(['do', 'avoid', 'chore']);
    // The stored switches weren't touched
    expect(hidden.current).toEqual([]);
  });

  it('a solo or hidden kind left from rows that are gone hides nothing', () => {
    const t = withKinds();
    prefs.habitsSolo.current = ['list:gone', 'kind:gone' as never];
    expect(t.seen()).toEqual(['do', 'avoid', 'chore']);
    // Only Avoid left, and Avoid hidden earlier: no switch shows for it, so it shows
    prefs.habitKindsHidden.current = ['avoid'];
    t.ws.data.view.habits = t.ws.data.view.habits.filter((h) => h.routine.kind === 'avoid');
    expect(t.seen()).toEqual(['avoid']);
    expect(t.ui.hiddenCount).toBe(0);
  });

  it('has rows per category and Shared with people, switched and soloed apart from the places (2026-12-04)', () => {
    const t = withKinds();
    // `do` filed in Teeth; the chore in a list kai made for it and shared with the user
    t.ws.data.view.habitCategories = [{ id: 'teeth' }];
    t.ws.data.view.lists = [{ id: 'kai-walk', forRoutine: true }];
    app.spaces = [{ id: 'kai-walk', role: 'editor' }];
    const [doIt, avoid, chore] = t.ws.data.view.habits as (Habit & { category: string | null })[];
    t.ws.data.view.habits = [
      { ...doIt!, category: 'teeth' },
      { ...avoid!, category: null },
      { ...chore!, listId: 'kai-walk', category: null },
    ];
    const seen = () => t.ws.data.view.habits.filter((h) => t.ui.placed(h)).map((h) => h.id);
    expect(t.ui.keys).toEqual(['mine', 'list:list-1', 'people']);
    expect(t.ui.catKeys).toEqual(['cat:teeth', 'cat:', 'cat:shared']);
    t.ui.toggle('cat:teeth');
    expect(seen()).toEqual(['avoid', 'chore']);
    expect(t.ui.hiddenCount).toBe(1);
    t.ui.only('cat:shared');
    expect(seen()).toEqual(['chore']);
    // The places' switches weren't touched
    expect(t.ui.keys.every(t.ui.shown)).toBe(true);
    t.ui.unhideAll();
    // A category's solo and a place's add up across the two
    t.ui.toggleSolo('cat:');
    expect(seen()).toEqual(['avoid']);
    t.ui.toggleSolo('people');
    expect(seen()).toEqual([]);
    t.ui.toggleSolo('list:list-1');
    expect(seen()).toEqual(['avoid']);
    app.spaces = [];
  });

  it('Hide all switches every place off, Show all everything back on and ends solos', () => {
    const t = withKinds();
    t.ui.hideAll();
    expect(t.seen()).toEqual([]);
    t.ui.toggleKind('build');
    t.ui.toggleSolo('kind:avoid');
    t.ui.unhideAll();
    expect(t.seen()).toEqual(['do', 'avoid', 'chore']);
    expect(prefs.habitsSolo.current).toEqual([]);
    expect(t.ui.hiddenCount).toBe(0);
  });
});

describe("a routine's edit", () => {
  const opened: HabitChanges = {
    name: 'Read',
    description: 'Before bed',
    icon: null,
    color: null,
    kind: 'build',
    often: { type: 'times', per: 'day', count: 1 },
    amount: null,
    who: null,
    reminders: [],
    category: null,
  };
  function ready() {
    const t = setUp();
    Object.assign(t.ws.data, {
      engine: () => 'engine',
      edit: async (write: () => Promise<unknown>) => write(),
    });
    updateHabit.mockClear();
    return t.ui;
  }

  // @feature:habits.create
  it('writes only what was changed since its editor opened', async () => {
    const ui = ready();
    ui.save('h1', { ...opened }, opened);
    ui.save('h1', { ...opened, description: 'Before bed, 20 pages' }, opened);
    await vi.waitFor(() => expect(updateHabit).toHaveBeenCalled());
    expect(updateHabit.mock.calls).toEqual([
      ['engine', 'h1', { description: 'Before bed, 20 pages' }, 'Before bed'],
    ]);
  });

  // @feature:habits.description
  it('a stored description of two lines goes along as it is, not as the field shows it', async () => {
    const ui = ready();
    const was = { ...opened, description: 'Before bed\nTen pages ' };
    ui.save('h1', { ...opened, description: 'Before bed Ten pages' }, was);
    ui.save('h1', { ...opened, description: 'Before bed Ten pages or so' }, was);
    await vi.waitFor(() => expect(updateHabit).toHaveBeenCalled());
    expect(updateHabit.mock.calls).toEqual([
      ['engine', 'h1', { description: 'Before bed Ten pages or so' }, was.description],
    ]);
  });

  // @feature:habits.description
  it('its description typed in the details goes with the text it was typed over', async () => {
    ready().describe('h1', 'Before bed, 20 pages', 'Before bed');
    await vi.waitFor(() => expect(updateHabit).toHaveBeenCalled());
    expect(updateHabit.mock.calls).toEqual([
      ['engine', 'h1', { description: 'Before bed, 20 pages' }, 'Before bed'],
    ]);
  });
});

describe("HabitUi.createAt: + let go among the Routines page's routines (YwdvASCZ)", () => {
  /** Morning's a, b, c; one without a category; one in a list; edits run at once */
  function ready() {
    const t = setUp(true);
    t.ws.data.view.lists = [{ id: 'l1' }];
    const h = (id: string, order: string, more: Partial<Habit> = {}) =>
      ({ id, name: id, order, listId: null, category: null, ...more }) as Habit;
    t.ws.data.view.habits = [
      h('own', 'a0'),
      h('a', 'a1', { category: 'morning' }),
      h('b', 'a2', { category: 'morning' }),
      h('c', 'a3', { category: 'morning' }),
      h('x', 'a4', { listId: 'l1' }),
      h('theirs', 'a5', { watching: true, category: 'morning' } as Partial<Habit>),
    ];
    Object.assign(t.ws.data, {
      engine: () => 'engine',
      edit: async (write: () => Promise<unknown>) => write(),
    });
    createHabit.mockClear();
    prefs.habitCategoriesFolded.current = [];
    return t;
  }
  /** Saved from the editor as it opened (its list and category), or as changed there */
  const saved = async (t: ReturnType<typeof ready>, c: Partial<HabitChanges> = {}) => {
    t.ui.save(null, {
      name: 'New',
      category: t.ui.newCategory,
      ...(t.ui.newList ? { listId: t.ui.newList } : {}),
      ...c,
    } as HabitChanges);
    await vi.waitFor(() => expect(createHabit).toHaveBeenCalled());
    const [, values, listId] = createHabit.mock.calls.at(-1)!;
    return { order: (values as { order: string }).order, listId };
  };

  it('goes right above the routine it was let go by, in its category', async () => {
    const t = ready();
    t.ui.createAt({ routine: 'b', before: true });
    expect([t.ui.creating, t.ui.newList, t.ui.newCategory]).toEqual([true, null, 'morning']);
    const { order } = await saved(t);
    expect(order > 'a1' && order < 'a2').toBe(true);
  });

  it("goes under a category's last one, someone else's it watches too", async () => {
    const t = ready();
    t.ui.createAt({ routine: 'theirs', before: false, category: 'morning' });
    expect([t.ui.newList, t.ui.newCategory]).toEqual([null, 'morning']);
    const { order } = await saved(t);
    expect(order > 'a5').toBe(true);
  });

  it("among a category's, by a list's routine: the user's own there, not in that list", async () => {
    const t = ready();
    t.ui.createAt({ routine: 'x', before: true, category: 'morning' });
    expect([t.ui.newList, t.ui.newCategory]).toEqual([null, 'morning']);
    const { order, listId } = await saved(t);
    expect(listId).toBeNull();
    expect(order > 'a3' && order < 'a4').toBe(true);
  });

  it("by one of a list that takes no new ones: the user's own at that place", async () => {
    const t = ready();
    t.ws.data.view.lists[0]!.archivedAt = '2026-12-01T00:00:00Z';
    t.ui.createAt({ routine: 'x', before: true });
    const { order, listId } = await saved(t);
    expect(listId).toBeNull();
    expect(order > 'a3' && order < 'a4').toBe(true);
  });

  it("a list's: into that list, before its routine", async () => {
    const t = ready();
    t.ui.createAt({ routine: 'x', before: true });
    expect([t.ui.newList, t.ui.newCategory]).toEqual(['l1', null]);
    const { order, listId } = await saved(t);
    expect(listId).toBe('l1');
    expect(order > 'a3' && order < 'a4').toBe(true);
  });

  it("into a list made view-only while the editor was open: the user's own", async () => {
    const t = ready();
    t.ui.create('l1');
    expect(t.ui.newList).toBe('l1');
    app.spaces = [{ id: 'l1', role: 'viewer' }];
    onTestFinished(() => void (app.spaces = []));
    expect((await saved(t)).listId).toBeNull();
  });

  it("on Today: the user's own at that place, whoever's it was let go by", async () => {
    const t = ready();
    t.ui.createAt({ routine: 'x', before: true, category: '' });
    expect([t.ui.newList, t.ui.newCategory]).toEqual([null, null]);
    const { order, listId } = await saved(t);
    expect(listId).toBeNull();
    expect(order > 'a3' && order < 'a4').toBe(true);
  });

  it('moved to another category in the editor: at the end, as any new one', async () => {
    const t = ready();
    t.ui.createAt({ routine: 'b', before: true });
    const { order } = await saved(t, { category: null });
    expect(order > 'a5').toBe(true);
  });

  it('into a folded category with none shown: it unfolds, the new one at its end', async () => {
    const t = ready();
    prefs.habitCategoriesFolded.current = ['morning', 'evening'];
    t.ui.createAt({ category: 'morning' });
    expect(prefs.habitCategoriesFolded.current).toEqual(['evening']);
    expect(t.ui.newCategory).toBe('morning');
    const { order } = await saved(t);
    expect(order > 'a3').toBe(true);
  });

  it('forgets the place when the editor closes without saving', async () => {
    const t = ready();
    t.ui.createAt({ routine: 'b', before: true });
    t.ui.editorClosed();
    t.ui.create(null, 'morning');
    const { order } = await saved(t);
    expect(order > 'a5').toBe(true);
  });
});
