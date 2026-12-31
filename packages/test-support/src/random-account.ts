import {
  addAttachment,
  attachmentRefs,
  changeChecklist,
  completeItem,
  createArea,
  createCalendar,
  createComment,
  createFilter,
  createHabit,
  createHabitCategory,
  createItem,
  createList,
  createSection,
  createTemplate,
  deleteComment,
  deleteItem,
  deleteRemovedFiles,
  duplicateItem,
  editComment,
  ensurePersonalArea,
  HttpError,
  markRead,
  markReminderSeen,
  moveHabit,
  moveTree,
  purgeExpired,
  purgeItems,
  purgeList,
  setAttachmentDeleted,
  setCheckin,
  setFollow,
  setListLayout,
  setNotifyLevel,
  setPlacement,
  trashTree,
  updateHabit,
  updateItem,
  updateList,
  updateSection,
  updateSettings,
} from '@ensydo/kernel';
import type { FileTransport, LocalRecord, SyncEngine } from '@ensydo/kernel';
import { setHost } from '@ensydo/kernel/host';

/**
 * Accounts made up at random, through the calls the apps make, for tests of what has to come
 * through whole: a backup restored, a database opened by a newer version (zrVb0iBW). One seed
 * gives one account, down to its IDs and keys.
 */

/** mulberry32, as the sync simulation's */
export function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick<T>(xs: readonly T[]): T | undefined {
      return xs.length ? xs[Math.floor(next() * xs.length)] : undefined;
    },
    chance: (p: number) => next() < p,
  };
}
export type Random = ReturnType<typeof random>;

/** The kernel's clock and random bytes from a seed, until `end` puts the real ones back. */
export function seededHost(rand: Random, start = Date.UTC(2026, 10, 4, 9)) {
  const clock = { now: start };
  const end = setHost({
    now: () => clock.now,
    timeZone: () => 'Europe/Berlin',
    randomBytes: (n) => Uint8Array.from({ length: n }, () => rand.int(256)),
  });
  return { clock, end };
}

/** A server's files in memory. `role`: the user's in a list, as the server checks it. */
export function memoryFiles(
  role: (space: string) => string | null | undefined = () => 'owner',
  files = new Map<string, { item: string; data: Uint8Array }>(),
) {
  const at = (space: string, id: string) => `${space}/${id}`;
  const writes = (space: string) => ['owner', 'editor'].includes(role(space) ?? '');
  const transport: FileTransport = {
    put: async (space, id, item, data) => {
      if (!writes(space)) throw new HttpError(403);
      if (files.has(at(space, id))) throw new HttpError(409);
      files.set(at(space, id), { item, data: data.slice() });
    },
    get: async (space, id) => {
      const f = role(space) && files.get(at(space, id));
      if (!f) throw new HttpError(404);
      return f.data.slice();
    },
    delete: async (space, id) => void files.delete(at(space, id)),
    copy: async (from, to) => {
      const f = files.get(at(from.space, from.id));
      if (!f) throw new HttpError(404);
      if (!writes(to.space)) throw new HttpError(403);
      files.set(at(to.space, to.id ?? from.id), { item: to.item, data: f.data });
    },
    missing: async (refs) => refs.filter((f) => writes(f.space) && !files.has(at(f.space, f.id))),
  };
  return { files, transport };
}

/** What's in an attachment of this name: told by the name, so any copy can be checked. */
export function bytesOf(name: string): Uint8Array {
  const rand = random([...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7));
  // Some around a chunk's end, one empty now and then.
  const size = rand.pick([0, 1, 500, 65_535, 65_536, 65_537, 3000])!;
  return Uint8Array.from({ length: size }, () => rand.int(256));
}

const DAY = 86_400_000;
const TAGS = ['home', 'work/urgent', 'errand', 'Größe', '日本'];
const DATES = ['2026-11-05', '2026-12-24', '2027-02-28'];

type Fields = Record<string, unknown>;
const fieldsOf = (r: LocalRecord) => (r.payload as { fields?: Fields } | null)?.fields ?? {};

/** One user's device that does things at random */
export class RandomUser {
  private tokens = 0;
  private online = false;
  /** What it did, for a failure's report */
  readonly trace: string[] = [];
  /**
   * The tasks it made by duplicating others, and the done ones that repeating tasks left behind:
   * theirs is there a second time
   */
  readonly duplicates = new Set<string>();

  constructor(
    readonly engine: SyncEngine,
    readonly rand: Random,
    readonly clock: { now: number },
    /** Sets this user's texts apart from another's */
    readonly name = 'u',
    /** The spaces this user may write (a list viewed only: false) */
    readonly mayWrite: (space: string) => boolean = () => true,
    /** Without one it never syncs, and has no files (nowhere to keep them here) */
    readonly server = true,
    /** The lists this user may delete for good: the apps offer it to a list's owner only */
    readonly owns: (space: string) => boolean = mayWrite,
  ) {}

  token = (kind: string) => `${kind}-${this.name}${++this.tokens}`;
  private iso = () => new Date(this.clock.now).toISOString();

  /** The Inbox and a "Personal" area as every account has them, then `steps` random things */
  async start(steps: number) {
    await createList(this.engine, { name: 'Inbox', order: 'a0', inbox: true });
    await ensurePersonalArea(this.engine, 'Personal');
    await createList(this.engine, { name: this.token('list'), order: 'a1' });
    await this.play(steps);
  }

  async play(steps: number) {
    for (let i = 0; i < steps; i++) {
      this.clock.now += 1 + this.rand.int(600_000);
      await this.step().catch((err: unknown) => {
        throw new Error(`${this.name}: ${this.trace.slice(-5).join('; ')}`, { cause: err });
      });
    }
  }

  private async duplicate(id: string) {
    const items = async () =>
      (await this.engine.storage.all()).filter((r) => r.payload?.type === 'item');
    const had = new Set((await items()).map((r) => r.id));
    await duplicateItem(this.engine, id);
    for (const r of await items()) if (!had.has(r.id)) this.duplicates.add(r.id);
  }

  private async see() {
    const all = (await this.engine.storage.all()).filter((r) => r.payload);
    const writable = all.filter(
      (r) => r.spaceId === this.engine.personalSpace || this.mayWrite(r.spaceId),
    );
    const of = (type: string, live = true) =>
      writable
        .filter((r) => r.payload!.type === type && !(live && fieldsOf(r).deletedAt))
        .sort((a, b) => (a.id < b.id ? -1 : 1));
    const lists = of('list').filter((r) => fieldsOf(r).kind !== 'area');
    const open = new Set(lists.map((r) => r.id));
    const items = of('item').filter((r) => open.has(r.spaceId));
    return { all, of, lists, items };
  }

  private async step() {
    const { engine, rand } = this;
    // The server takes a file only into a list it knows, and the apps sync first. Not always: a
    // backup has what waits here too.
    this.online = rand.chance(0.6) && this.server;
    if (this.online) await engine.sync();
    const { of, lists, items } = await this.see();
    const list = rand.pick(lists);
    const task = rand.pick(items);
    const habit = rand.pick(of('habit'));
    if (!list) {
      await createList(engine, { name: this.token('list'), order: 'a2' });
      return;
    }
    // What sends or copies a file
    const files = this.online ? 1 : 0;
    const copies = this.online || !this.server ? 1 : 0;
    const actions: [number, string, () => Promise<unknown>][] = [
      [20, 'task', () => this.task(list.id)],
      [14, 'edit', async () => task && this.edit(task)],
      [
        8,
        'subtask',
        async () => {
          if (!task) return;
          await this.task(task.spaceId, task.id);
        },
      ],
      [
        8,
        'comment',
        async () => {
          if (!task) return;
          const some = files && rand.chance(0.25) ? [this.file()] : undefined;
          await createComment(engine, task.id, {
            body: this.token('comment'),
            author: engine.personalSpace,
            createdAt: this.iso(),
            ...(some ? { files: some } : {}),
          });
        },
      ],
      [
        3,
        'change comment',
        async () => {
          const c = rand.pick(
            of('comment').filter((c) => items.some((i) => i.id === fieldsOf(c).item)),
          );
          if (!c) return;
          if (rand.chance(0.6)) await editComment(engine, c.id, this.token('comment'), this.iso());
          else await deleteComment(engine, c.id, this.iso());
        },
      ],
      [
        7 * files,
        'attach',
        async () => task && addAttachment(engine, task.id, this.file(), this.clock.now),
      ],
      [
        2,
        'remove file',
        async () => {
          const ref = rand.pick(attachmentRefs(items));
          if (ref) await setAttachmentDeleted(engine, ref.item, ref.id, this.iso(), this.clock.now);
        },
      ],
      [6, 'line', async () => task && this.line(task)],
      [
        4,
        'complete',
        async () => {
          const done = task && (await completeItem(engine, task.id, new Date(this.clock.now)));
          if (done) this.duplicates.add(done);
        },
      ],
      [
        4 * copies,
        'move',
        async () => {
          const to = rand.pick(lists);
          if (task && to && to.id !== task.spaceId) await moveTree(engine, task.id, to.id);
        },
      ],
      [2 * copies, 'duplicate', async () => task && this.duplicate(task.id)],
      [
        4,
        'trash',
        async () => task && (rand.chance(0.5) ? trashTree : deleteItem)(engine, task.id),
      ],
      [
        2,
        'untrash',
        async () => {
          const gone = rand.pick(of('item', false).filter((r) => fieldsOf(r).deletedAt));
          if (gone) await updateItem(engine, gone.id, { deletedAt: null });
        },
      ],
      [
        2,
        'purge',
        async () => {
          const gone = rand.pick(of('item', false).filter((r) => fieldsOf(r).deletedAt));
          if (gone) await purgeItems(engine, [gone.id]);
        },
      ],
      [3, 'list', async () => this.list(await this.area())],
      [2, 'change list', () => this.changeList(list)],
      [
        1,
        'purge list',
        async () => {
          const gone = rand.pick(
            of('list', false).filter((r) => fieldsOf(r).deletedAt && this.owns(r.spaceId)),
          );
          if (gone) await purgeList(engine, gone.id);
        },
      ],
      [
        2,
        'section',
        async () => {
          const s = rand.pick(of('section'));
          if (s && rand.chance(0.4))
            await updateSection(engine, s.id, { name: this.token('section') });
          else await createSection(engine, list.id, { name: this.token('section'), order: 'a0' });
        },
      ],
      [4, 'habit', () => this.habit(rand.chance(0.4) ? list.id : null)],
      [
        8,
        'check in',
        async () => {
          if (!habit) return;
          const date = `2026-11-${String(1 + rand.int(28)).padStart(2, '0')}`;
          const change = rand.chance(0.2) ? { skipped: true } : { count: 1 + rand.int(4) };
          await setCheckin(engine, habit.id, date, change);
        },
      ],
      [
        2 * copies,
        'change habit',
        async () => {
          if (!habit) return;
          if (rand.chance(0.6))
            await updateHabit(engine, habit.id, {
              description: this.token('about'),
              reminders: ['08:00'],
            });
          else if (rand.chance(0.5)) await updateHabit(engine, habit.id, { deletedAt: this.iso() });
          else await this.moveRoutine(habit, rand.chance(0.5) ? list : null);
        },
      ],
      [2, 'personal', () => this.personal(list, task)],
      [
        1,
        'a month later',
        async () => {
          await purgeExpired(engine, this.clock.now);
          this.clock.now += 31 * DAY;
          await purgeExpired(engine, this.clock.now);
          await deleteRemovedFiles(engine, this.clock.now);
        },
      ],
    ];
    let at = rand.int(actions.reduce((n, [w]) => n + w, 0));
    const [, what, act] = actions.find(([w]) => (at -= w) < 0)!;
    this.trace.push(`${what} ${task?.id.slice(0, 8) ?? ''} ${list.id.slice(0, 8)}`);
    await act();
  }

  /**
   * An archived list and the Inbox take no routine (the apps don't offer them): the move is
   * refused then, and the routine stays as it was.
   */
  private async moveRoutine(habit: LocalRecord, list: LocalRecord | null) {
    const move = moveHabit(this.engine, habit.id, list?.id ?? null);
    const f = list && list.id !== habit.spaceId ? fieldsOf(list) : {};
    if (!f.archivedAt && !f.inbox) return void (await move);
    const said = await move.then(
      () => '',
      (err: unknown) => String(err),
    );
    // (Of several Inboxes only one is the user's.)
    if (!said && f.inbox && !f.archivedAt) return;
    if (!said.includes(`No list ${list!.id}`))
      throw new Error(`A routine moved to a list that takes none: ${said || 'not refused'}`);
    const now = await this.engine.storage.get(habit.id);
    if (now?.spaceId !== habit.spaceId || fieldsOf(now).deletedAt)
      throw new Error('A refused move changed the routine');
  }

  private file() {
    const name = `${this.token('file')}.bin`;
    return { name, type: 'application/octet-stream', data: bytesOf(name), addedAt: this.iso() };
  }

  private async task(listId: string, parent?: string) {
    const { rand, engine } = this;
    const maybe = <F extends object>(p: number, fields: F) => (rand.chance(p) ? fields : {});
    const section = rand.pick(
      (await engine.storage.bySpace(listId)).filter((r) => r.payload?.type === 'section'),
    );
    await createItem(engine, listId, {
      title: this.token('title'),
      order: `a${rand.int(9)}`,
      ...(parent ? { parent } : {}),
      ...maybe(0.15, { kind: 'note' }),
      ...maybe(0.4, { body: `${this.token('text')}\n${this.token('text')}` }),
      ...maybe(0.3, { start: { date: rand.pick(DATES)!, time: null }, reminders: [0, -30] }),
      ...maybe(0.1, {
        start: { date: DATES[0], time: '09:30' },
        repeat: { freq: 'weekly', interval: 1 },
      }),
      ...maybe(0.1, { deadline: { date: rand.pick(DATES)!, time: null } }),
      ...maybe(0.3, { priority: 1 + rand.int(3) }),
      ...maybe(0.3, { tags: [rand.pick(TAGS)!] }),
      ...maybe(0.1, { someday: true }),
      ...maybe(0.2, { assignee: engine.personalSpace }),
      ...(section && rand.chance(0.4) ? { section: section.id } : {}),
    });
  }

  private async edit(r: LocalRecord) {
    const { rand } = this;
    const f = fieldsOf(r);
    const lines = f.body ? (f.body as string).split('\n') : [];
    const tags = (f.tags as string[] | undefined) ?? [];
    const changes = rand.pick<Parameters<typeof updateItem>[2]>([
      { title: this.token('title') },
      { body: lines.toSpliced(rand.int(lines.length + 1), 0, this.token('text')).join('\n') },
      { body: lines.toSpliced(0, 0, this.token('text')).join('\n') },
      { body: lines.toSpliced(rand.int(lines.length + 1), 1).join('\n') },
      { tags: [...new Set([...tags, rand.pick(TAGS)!])] },
      { tags: tags.slice(1) },
      { priority: rand.int(4) },
      { start: null, reminders: [] },
      { start: { date: rand.pick(DATES)!, time: '18:00' } },
      { pinnedAt: f.pinnedAt ? null : this.iso() },
      { kind: f.kind === 'note' ? 'task' : 'note' },
    ])!;
    await updateItem(this.engine, r.id, changes);
  }

  private async line(r: LocalRecord) {
    const line = this.rand.pick(Object.keys((fieldsOf(r).checklist as object | undefined) ?? {}));
    const change =
      !line || this.rand.chance(0.5)
        ? ({ op: 'add', text: this.token('line') } as const)
        : this.rand.pick([
            { op: 'tick', line, done: this.rand.chance(0.7) },
            { op: 'edit', line, text: this.token('line') },
            { op: 'delete', line },
          ] as const)!;
    await changeChecklist(this.engine, r.id, change, this.clock.now);
  }

  private async area() {
    const { of } = await this.see();
    const area = this.rand.pick(of('list').filter((r) => fieldsOf(r).kind === 'area'));
    if (area && this.rand.chance(0.7)) return area.id;
    return this.rand.chance(0.5)
      ? createArea(this.engine, { name: this.token('area'), order: 'a0' })
      : null;
  }

  private async list(area: string | null) {
    const id = await createList(this.engine, {
      name: this.token('list'),
      order: `a${this.rand.int(9)}`,
    });
    if (area) await updateList(this.engine, id, { parent: area });
  }

  private async changeList(r: LocalRecord) {
    const changes = this.rand.pick<Parameters<typeof updateList>[2]>([
      { name: this.token('list') },
      { description: this.token('about') },
      { archivedAt: fieldsOf(r).archivedAt ? null : this.iso() },
      ...(fieldsOf(r).inbox ? [] : [{ deletedAt: this.iso() }]),
    ])!;
    await updateList(this.engine, r.id, changes);
  }

  private async habit(listId: string | null) {
    const { rand } = this;
    await createHabit(
      this.engine,
      {
        name: this.token('habit'),
        startDate: '2026-11-01',
        order: `a${rand.int(9)}`,
        ...(rand.chance(0.3) ? { kind: 'avoid' as const } : {}),
        ...(rand.chance(0.3) ? { reminders: ['07:15'] } : {}),
        ...(listId && rand.chance(0.5) ? { mode: rand.pick(['together', 'each'] as const)! } : {}),
      },
      listId,
    );
  }

  /** What's the user's alone: settings, filters, calendars, marks on lists and tasks */
  private async personal(list: LocalRecord, task: LocalRecord | undefined) {
    const { engine, rand } = this;
    const n = rand.int(9);
    const order = `a${n}`;
    const areas = (await this.see()).of('list').filter((r) => fieldsOf(r).kind === 'area');
    const acts: (() => Promise<unknown>)[] = [
      () => updateSettings(engine, { defaultReminder: rand.int(60) }),
      () =>
        createFilter(engine, {
          name: this.token('filter'),
          order,
          rules: { lists: [list.id], tags: [TAGS[0]!] },
        }),
      () => createHabitCategory(engine, { name: this.token('category'), order }),
      () =>
        createCalendar(engine, {
          name: this.token('calendar'),
          color: 'blue',
          order,
          source: { kind: 'ics', url: 'https://calendar.example/x.ics' },
        }),
      () =>
        createTemplate(engine, {
          name: this.token('template'),
          order,
          content: { base: '2026-11-04', sections: [], tasks: [] },
        }),
      () => setListLayout(engine, list.id, 'board'),
      () => setNotifyLevel(engine, list.id, 'all'),
      // (Which area comes from `n`: another draw would make every seed another account.)
      () => setPlacement(engine, list.id, n % 3 ? (areas[n % areas.length]?.id ?? null) : null),
      async () => task && setFollow(engine, task.id, true),
      async () => task && markRead(engine, task.id, this.iso()),
      async () => task && markReminderSeen(engine, task.id, this.clock.now),
    ];
    await rand.pick(acts)!();
  }
}
