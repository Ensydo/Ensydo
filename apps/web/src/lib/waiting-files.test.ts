import 'fake-indexeddb/auto';
import {
  addAttachment,
  createComment,
  createItem,
  createList,
  decryptFile,
  generateKey,
  HttpError,
  MemoryStorage,
  moveItem,
  purgeItems,
  SyncEngine,
  type FileTransport,
  type Transport,
} from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsOf } from './attachments';
import { SealedStore } from './sealed-store';
import { EnsydoDb } from './storage';
import type { Adopt } from './waiting';

const app = vi.hoisted(() => ({
  db: null as unknown,
  engine: null as unknown,
  me: null as unknown,
  changed: () => {},
}));
const said = vi.hoisted(() => [] as string[]);
const undos = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('./app.svelte', () => ({ app }));
vi.mock('./feedback.svelte', () => ({
  feedback: {
    note: (text: string) => void said.push(text),
    warn: ({ message }: { message: string }) => void said.push(message),
    undoable: (text: string, undo: () => Promise<void>) => {
      said.push(text);
      undos.push(undo);
    },
  },
}));
/** The files shown from their own bytes, which are kept in memory */
const shown = vi.hoisted(() => [] as string[]);
vi.mock('./uploads.svelte', () => ({
  startUpload: (_: string, name: string, file?: File) => {
    if (file) shown.push(name);
    return { progress() {}, done() {} };
  },
}));
const errors = vi.hoisted(() => [] as unknown[]);
vi.mock('./report', () => ({ reportError: (_: string, err: unknown) => void errors.push(err) }));

type Edit = (name: string, json: Promise<unknown>, readOnly: boolean, keep?: Keep) => unknown;
type Keep = (json: string) => unknown;
const editor = vi.hoisted(() => ({ edit: (() => undefined) as Edit }));
vi.mock('./drawing/editor.svelte', () => ({
  edit: (...a: Parameters<Edit>) => Promise.resolve(editor.edit(...a)),
}));
// (Excalidraw's own is in e2e/drawings.spec.ts.)
vi.mock('./drawing/island', () => ({ merge: (...json: string[]) => json.join('+') }));

const { attachFiles, attachImported, replacePicture, sendWaitingFiles } =
  await import('./waiting-files');
const { openDrawing, sendWaitingDrawings } = await import('./drawing/drawings');
const { countWaiting, ownerNow, refused } = await import('./waiting');

const nothing: Transport = {
  pull: () => Promise.reject(new TypeError('Failed to fetch')),
  push: () => Promise.reject(new TypeError('Failed to fetch')),
};

let engine: SyncEngine;
let db: EnsydoDb;
let list: string;
let task: string;
/** What `put` answers: up, or an error */
let answer: () => void;
let puts: string[];
/** The files on the server, encrypted, by their ID */
const stored = new Map<string, Uint8Array>();
let n = 0;

const online = () => dispatchEvent(new Event('online'));
const never: Adopt = () => Promise.reject(new Error('not asked for'));
const owner = () => ({ id: task, taskId: task, listId: list });
const file = (name: string, text = name) => new File([text], name, { type: 'text/plain' });
/** The names of a record's files */
async function filesOf(id: string) {
  const p = (await engine.storage.get(id))?.payload;
  if (p?.type !== 'item' && p?.type !== 'comment') return null;
  return Object.values(p.fields.attachments ?? {})
    .sort((a, b) => (a.fields.addedAt < b.fields.addedAt ? -1 : 1))
    .map((a) => a.fields.name);
}
/** A page opened again: what it sent stopped, the database is as it was */
function restart() {
  const was = app.engine as SyncEngine;
  app.engine = null;
  online();
  app.engine = Object.create(was) as SyncEngine;
  refused.clear();
}

beforeEach(async () => {
  vi.stubGlobal('navigator', {});
  const events = new EventTarget();
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
  vi.stubGlobal('removeEventListener', events.removeEventListener.bind(events));
  vi.stubGlobal('dispatchEvent', events.dispatchEvent.bind(events));
  said.length = errors.length = undos.length = 0;
  editor.edit = () => '{"elements":[]}';
  refused.clear();
  puts = [];
  answer = () => {};
  const files: FileTransport = {
    put: async (_space, id, _item, data) => {
      answer();
      puts.push(id);
      stored.set(id, data);
    },
    get: async (_space, id) => {
      const data = stored.get(id);
      if (!data) throw new HttpError(404, 'not found');
      return data;
    },
    delete: async () => {},
    copy: async () => {},
    missing: async () => [],
  };
  engine = await SyncEngine.create({
    storage: new MemoryStorage(),
    transport: { ...nothing, files },
    userId: '00000000-0000-4000-8000-000000000001',
    masterKey: await generateKey(),
  });
  list = await createList(engine, { name: 'Trip', order: 'a0' });
  task = await createItem(engine, list, { title: 'Pack', order: 'a0' });
  db = new EnsydoDb(`waiting-${n++}`);
  app.db = db;
  app.engine = engine;
});
afterEach(async () => {
  app.engine = app.me = null;
  online();
  await db.delete();
  vi.unstubAllGlobals();
});

const offline = () => {
  throw new TypeError('Failed to fetch');
};
/** Picks files with the server away, and waits until the first was tried */
async function pickOffline(...names: string[]) {
  answer = offline;
  const sent = attachFiles(
    owner(),
    names.map((name) => file(name)),
  );
  await vi.waitFor(() => expect(said).toHaveLength(1));
  return sent;
}

describe("a new task's files", () => {
  it('go up in the order they were picked, and nothing stays behind', async () => {
    await attachFiles(owner(), [file('b.txt'), file('a.txt')]);
    expect(await filesOf(task)).toEqual(['b.txt', 'a.txt']);
    expect(await countWaiting(db)).toBe(0);
    expect(said).toEqual([]);
  });

  it('wait on the device offline, are counted, and go up once online', async () => {
    void pickOffline('scan.txt', 'ticket.txt');
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(said[0]).toContain('scan.txt');
    expect(await countWaiting(db)).toBe(2);
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await filesOf(task)).toEqual(['scan.txt', 'ticket.txt']));
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
  });

  it("don't wait for one that keeps failing", async () => {
    // A proxy cuts off the first, whatever its try: no answer of the server's.
    const key = `file:${task}`;
    let big = true;
    answer = () => {
      if (big) {
        big = false;
        throw new TypeError('Failed to fetch');
      }
    };
    void attachFiles(owner(), [file('video.mp4'), file('ticket.txt')]);
    await vi.waitFor(async () => expect(await filesOf(task)).toEqual(['ticket.txt']));
    const left = await db.drafts.toCollection().primaryKeys();
    expect(left.filter((k) => String(k).startsWith(key))).toHaveLength(1);
    online();
    await vi.waitFor(async () => expect(await filesOf(task)).toEqual(['video.mp4', 'ticket.txt']));
  });

  it('go up after a restart, once', async () => {
    void pickOffline('scan.txt', 'ticket.txt');
    await vi.waitFor(() => expect(said).toHaveLength(1));
    restart();
    answer = () => {};
    // (The page that's gone lets go of them.)
    await vi.waitFor(async () => {
      await sendWaitingFiles(never);
      expect(await filesOf(task)).toEqual(['scan.txt', 'ticket.txt']);
    });
    await sendWaitingFiles(never);
    expect(puts).toHaveLength(2);
    expect(await countWaiting(db)).toBe(0);
    expect(errors).toEqual([]);
  });

  it('are not attached twice when the app closed before forgetting one', async () => {
    void pickOffline('scan.txt');
    await vi.waitFor(() => expect(said).toHaveLength(1));
    const [row] = await db.drafts.toArray();
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
    await db.drafts.put(row!);
    await sendWaitingFiles(never);
    expect(await filesOf(task)).toEqual(['scan.txt']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('follow the task to another list', async () => {
    void pickOffline('scan.txt');
    await vi.waitFor(() => expect(said).toHaveLength(1));
    const other = await createList(engine, { name: 'Work', order: 'a1' });
    const now = await moveItem(engine, task, other);
    expect(now).not.toBe(task);
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await filesOf(now)).toEqual(['scan.txt']));
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
  });

  it('go on a new task when theirs is gone, but only once a sync says so', async () => {
    void pickOffline('scan.txt');
    await vi.waitFor(() => expect(said).toHaveLength(1));
    await purgeItems(engine, [task]);
    answer = () => {};
    online();
    const made: string[] = [];
    // Not known yet whether it was only moved: kept.
    await vi.waitFor(async () => {
      expect(await countWaiting(db)).toBe(1);
      expect(puts).toEqual([]);
    });
    const adopt: Adopt = async (title) => {
      const id = await createItem(engine, list, { title, order: 'a1' });
      made.push(id);
      return { id, taskId: id, listId: list };
    };
    await vi.waitFor(async () => {
      await sendWaitingFiles(adopt);
      expect(made).toHaveLength(1);
    });
    expect(await filesOf(made[0]!)).toEqual(['scan.txt']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('stay when the server refuses them, tried again at the next start', async () => {
    answer = () => {
      throw new HttpError(403, 'not allowed');
    };
    await attachFiles(owner(), [file('scan.txt')]);
    expect(said).toHaveLength(1);
    expect(await countWaiting(db)).toBe(1);
    await sendWaitingFiles(never);
    expect(said).toHaveLength(1);
    restart();
    answer = () => {};
    await sendWaitingFiles(never);
    expect(await filesOf(task)).toEqual(['scan.txt']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('go up from memory when the device has no room for them', async () => {
    const put = vi.spyOn(db.drafts, 'put').mockRejectedValue(new Error('QuotaExceededError'));
    await attachFiles(owner(), [file('scan.txt')]);
    expect(await filesOf(task)).toEqual(['scan.txt']);
    put.mockRestore();
  });
});

describe("an import's files (qBqE1nsP)", () => {
  const at = (i: number) => `2020-09-13T12:26:40.00${i}Z`;
  const from = (i: number, open: () => Promise<File | null>) => ({
    owner: owner(),
    addedAt: at(i),
    open,
  });

  it('are opened one at a time, kept, and go up behind that; what fails is counted', async () => {
    let open = 0;
    const one = (name: string) => async () => {
      expect(++open).toBe(1);
      await Promise.resolve();
      open--;
      return file(name);
    };
    const told: number[] = [];
    const failed = await attachImported(
      [
        from(0, one('a')),
        from(1, () => Promise.resolve(null)),
        from(2, () => Promise.reject(new Error('gone'))),
        from(3, one('b')),
      ],
      (done) => told.push(done),
    );
    expect(failed).toBe(2);
    expect(told).toEqual([1, 2, 3, 4]);
    await vi.waitFor(async () => expect(await filesOf(task)).toEqual(['a', 'b']));
    await vi.waitFor(async () => expect(await db.drafts.count()).toBe(0));
    expect(errors).toEqual([]);
  });

  it('are kept in memory only when they are few (qBqE1nsP)', async () => {
    const some = (count: number, name: string) =>
      Array.from({ length: count }, (_, i) =>
        from(i, () => Promise.resolve(file(`${name}${i}`))),
      ).map((f, i) => ({ ...f, addedAt: `${name}${at(i)}` }));
    shown.length = 0;
    await attachImported(some(2, 'few'), () => {});
    await vi.waitFor(async () => expect(await filesOf(task)).toHaveLength(2));
    expect(shown.sort()).toEqual(['few0', 'few1']);
    await attachImported(some(21, 'many'), () => {});
    await vi.waitFor(async () => expect(await filesOf(task)).toHaveLength(23));
    expect(shown).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it('are not kept in the account that was logged into while one was opened', async () => {
    const opened = async () => {
      app.engine = Object.create(engine) as SyncEngine;
      await Promise.resolve();
      return file('a');
    };
    const all = [from(0, opened), from(1, () => Promise.resolve(file('b')))];
    expect(await attachImported(all, () => {})).toBe(2);
    expect(await db.drafts.count()).toBe(0);
    expect(puts).toEqual([]);
  });

  it('wait offline, and are not attached twice when they are imported again', async () => {
    answer = () => {
      throw new TypeError('Failed to fetch');
    };
    const files = [from(0, () => Promise.resolve(file('a')))];
    expect(await attachImported(files, () => {})).toBe(0);
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(await attachImported(files, () => {})).toBe(0);
    expect(await db.drafts.count()).toBe(1);
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await filesOf(task)).toEqual(['a']));
    // Imported again from a preview made before it was up
    await vi.waitFor(async () => expect(await db.drafts.count()).toBe(0));
    expect(await attachImported(files, () => {})).toBe(0);
    await vi.waitFor(async () => expect(await db.drafts.count()).toBe(0));
    expect(await filesOf(task)).toEqual(['a']);
  });
});

describe('a drawing that waits', () => {
  /** Drawn with the server away */
  async function drawOffline() {
    answer = offline;
    void openDrawing(owner(), null);
    await vi.waitFor(() => expect(said).toHaveLength(1));
    expect(await countWaiting(db)).toBe(1);
    answer = () => {};
  }

  it('follows its task to another list', async () => {
    await drawOffline();
    const now = await moveItem(
      engine,
      task,
      await createList(engine, { name: 'Work', order: 'a1' }),
    );
    restart();
    await vi.waitFor(async () => {
      await sendWaitingDrawings(never);
      expect(await filesOf(now)).toHaveLength(1);
    });
    expect(await countWaiting(db)).toBe(0);
  });

  it('is attached, with no Undo that takes it away, when a sync sends it first', async () => {
    const put = engine.files.put.bind(engine.files);
    let go!: () => void;
    const held = new Promise<void>((resolve) => (go = resolve));
    const uploading = vi.fn();
    vi.spyOn(engine.files, 'put').mockImplementation(async (...a) => {
      uploading();
      await held;
      return put(...a);
    });
    // Just saved and kept, the editor's own row about to go: a sync comes in before it's sent.
    const drop = db.drafts.delete.bind(db.drafts);
    let sync: Promise<void> | undefined;
    vi.spyOn(db.drafts, 'delete').mockImplementation((key) =>
      drop(key).then(async () => {
        sync ??= sendWaitingDrawings(never);
        await vi.waitFor(() => expect(uploading).toHaveBeenCalled());
      }),
    );
    await openDrawing(owner(), null);
    expect(said).toEqual([]);
    go();
    await sync;
    expect(await filesOf(task)).toHaveLength(1);
    expect(said).toEqual(['Drawing attached']);
    expect(undos).toEqual([]);
  });

  it('goes up once when a sync sent it before its own save came to it', async () => {
    const drop = db.drafts.delete.bind(db.drafts);
    let sync: ReturnType<typeof drop> | undefined;
    vi.spyOn(db.drafts, 'delete').mockImplementation((key) => {
      const first = !sync;
      sync ??= drop(key).then(() => sendWaitingDrawings(never));
      return first ? sync : drop(key);
    });
    await openDrawing(owner(), null);
    expect(puts).toHaveLength(1);
    expect(said).toEqual(['Drawing attached']);
    expect(undos).toEqual([]);
    expect(await filesOf(task)).toHaveLength(1);
    expect(await countWaiting(db)).toBe(0);
  });

  it('is attached after a restart too, and an edit of it saved, with Undo', async () => {
    await drawOffline();
    restart();
    said.length = 0;
    await sendWaitingDrawings(never);
    expect(said).toEqual(['Drawing attached']);
    expect(undos).toEqual([]);
    const p = (await engine.storage.get(task))?.payload;
    const [first] = attachmentsOf(p?.type === 'item' ? p.fields.attachments : undefined);
    editor.edit = async (_n, json) => (await json, 'square');
    await openDrawing(owner(), first!);
    expect(said).toEqual(['Drawing attached', 'Drawing saved']);
    expect(undos).toHaveLength(1);
  });

  it("isn't sent anymore once another account is open", async () => {
    await drawOffline();
    const other = new EnsydoDb(`waiting-${n++}`);
    app.engine = Object.create(engine) as SyncEngine;
    app.db = other;
    online();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(puts).toEqual([]);
    expect(await countWaiting(db)).toBe(1);
    await other.delete();
  });

  it('goes on a new task when its own is gone, and only once', async () => {
    await drawOffline();
    await purgeItems(engine, [task]);
    restart();
    const made: string[] = [];
    const adopt: Adopt = async (title) => {
      const id = await createItem(engine, list, { title, order: 'a1' });
      made.push(id);
      return { id, taskId: id, listId: list };
    };
    // The new task is there, but the server goes away before the drawing is up.
    answer = offline;
    await vi.waitFor(() => {
      void sendWaitingDrawings(adopt);
      expect(made).toHaveLength(1);
    });
    answer = () => {};
    restart();
    await vi.waitFor(async () => {
      await sendWaitingDrawings(adopt);
      expect(await filesOf(made[0]!)).toHaveLength(1);
    });
    expect(made).toHaveLength(1);
    expect(await countWaiting(db)).toBe(0);
  });

  it('goes on one new task when two tabs find its own gone', async () => {
    const queues = new Map<string, Promise<unknown>>();
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, ...args: unknown[]) => {
          const run = args.at(-1) as () => Promise<unknown>;
          // (The writes' own, which hold up only a logout.)
          if ((args[0] as LockOptions).mode === 'shared') return run();
          const mine = (queues.get(name) ?? Promise.resolve()).then(run);
          queues.set(name, mine);
          return mine;
        },
      },
    });
    await drawOffline();
    await purgeItems(engine, [task]);
    restart();
    // (The page before has stopped sending.)
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await countWaiting(db)).toBe(1);
    vi.resetModules();
    const other = await import('./drawing/drawings');
    let made = 0;
    const adopt: Adopt = async (title) => {
      // (Both tabs have looked by the time one has made it.)
      await new Promise((resolve) => setTimeout(resolve, 50));
      const id = await createItem(engine, list, { title, order: `a${++made}` });
      return { id, taskId: id, listId: list };
    };
    await Promise.all([sendWaitingDrawings(adopt), other.sendWaitingDrawings(adopt)]);
    expect(made).toBe(1);
    expect(await countWaiting(db)).toBe(0);
  });

  it('stays when the server refuses it, tried again at the next start', async () => {
    answer = () => {
      throw new HttpError(403, 'not allowed');
    };
    await openDrawing(owner(), null);
    expect(await countWaiting(db)).toBe(1);
    const told = said.length;
    await sendWaitingDrawings(never);
    expect(said).toHaveLength(told);
    restart();
    answer = () => {};
    await sendWaitingDrawings(never);
    expect(await filesOf(task)).toHaveLength(1);
    expect(await countWaiting(db)).toBe(0);
  });
});

describe('a drawing whose page goes away with the editor open (bYlq1O45)', () => {
  const held = new Set<string>();
  beforeEach(() => {
    held.clear();
    const request = async (name: string, ...rest: unknown[]) => {
      const run = rest.at(-1) as (lock: object | null) => unknown;
      if (held.has(name)) return run(null);
      held.add(name);
      try {
        return await run({});
      } finally {
        held.delete(name);
      }
    };
    vi.stubGlobal('navigator', { locks: { request } });
  });
  /** The drawings on the task, as they're on the server */
  async function drawn() {
    const p = (await engine.storage.get(task))?.payload;
    const files = p?.type === 'item' ? Object.entries(p.fields.attachments ?? {}) : [];
    return Promise.all(
      files
        .filter(([, a]) => !a.fields.deletedAt)
        .map(async ([id, a]) =>
          new TextDecoder().decode(await decryptFile(stored.get(id)!, a.fields.key)),
        ),
    );
  }
  /** Draws `scenes` and never closes the editor */
  async function leaveOpen(...scenes: string[]) {
    let keep: Keep | undefined;
    editor.edit = (_n, _j, _r, k) => ((keep = k), new Promise(() => {}));
    void openDrawing(owner(), null);
    await vi.waitFor(() => expect(keep).toBeDefined());
    for (const json of scenes) await keep!(json);
  }
  /** The page is gone, its locks with it, and opened again */
  function newPage() {
    held.clear();
    restart();
  }

  it('is saved as it was last kept, once, and not while it is open', async () => {
    await leaveOpen('one', 'one two');
    expect(await countWaiting(db)).toBe(1);
    // (Another tab's sync does the same.)
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual([]);
    newPage();
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual(['one two']);
    expect(await countWaiting(db)).toBe(0);
    await sendWaitingDrawings(never);
    expect(puts).toHaveLength(1);
  });

  it("isn't taken while it's open in a browser without locks", async () => {
    vi.stubGlobal('navigator', {});
    await leaveOpen('mine');
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual([]);
    expect(await countWaiting(db)).toBe(1);
  });

  it('goes together with a version that waits already', async () => {
    answer = offline;
    vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-12-30T10:00:00.000Z');
    await leaveOpen('left');
    editor.edit = () => 'closed';
    void openDrawing(owner(), null);
    await vi.waitFor(() => expect(said).toHaveLength(1));
    vi.restoreAllMocks();
    answer = () => {};
    newPage();
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual(['left+closed']);
    expect(await countWaiting(db)).toBe(0);
  });

  async function tile() {
    const p = (await engine.storage.get(task))?.payload;
    return attachmentsOf(p?.type === 'item' ? p.fields.attachments : undefined)[0]!;
  }
  /** Its one drawing opened again: `keep`, and `close` as the editor does */
  async function reopen() {
    let keep: Keep | undefined;
    let close!: (json: string) => void;
    editor.edit = async (_n, json, _r, k) => {
      await json;
      keep = k;
      return new Promise((resolve) => (close = resolve));
    };
    const done = openDrawing(owner(), await tile());
    await vi.waitFor(() => expect(keep).toBeDefined());
    return { keep: keep!, close: (json: string) => (close(json), done) };
  }
  /** A drawing that's up, changed with the server away: that waits here. */
  async function waits(json: string) {
    editor.edit = () => 'circle';
    await openDrawing(owner(), null);
    said.length = 0;
    answer = offline;
    editor.edit = async (_n, was) => (await was, json);
    void openDrawing(owner(), await tile());
    await vi.waitFor(() => expect(said).toHaveLength(1));
  }

  it('takes the place of the waiting version it started from: what was erased stays so', async () => {
    await waits('circle box');
    await (await reopen()).keep('dot');
    answer = () => {};
    newPage();
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual(['dot']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('takes its place too when that one went up meanwhile', async () => {
    await waits('circle box');
    const open = await reopen();
    await open.keep('dot b');
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await drawn()).toEqual(['circle box']));
    await open.close('dot');
    expect(await drawn()).toEqual(['dot']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('takes its place also when the page goes after that', async () => {
    await waits('circle box');
    const open = await reopen();
    await open.keep('dot');
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await drawn()).toEqual(['circle box']));
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(1));
    newPage();
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual(['dot']);
  });

  it('stays kept when closing it finds no room, until it is up', async () => {
    let half!: () => void;
    editor.edit = async (_n, _j, _r, keep) => {
      await keep!('half');
      await new Promise<void>((resolve) => (half = resolve));
      return 'whole';
    };
    answer = offline;
    void openDrawing(owner(), null);
    await vi.waitFor(() => expect(half).toBeDefined());
    const put = vi.spyOn(SealedStore.prototype, 'put');
    put.mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    half();
    await vi.waitFor(() => expect(said).toHaveLength(1));
    put.mockRestore();
    expect(await countWaiting(db)).toBe(1);
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await drawn()).toEqual(['whole']));
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
  });

  /** Closes the drawing with no room left on the device. */
  async function closeFull(open: Awaited<ReturnType<typeof reopen>>, json: string) {
    const put = vi.spyOn(SealedStore.prototype, 'put');
    put.mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
    await open.close(json);
    put.mockRestore();
  }

  it('goes up without room on the device, not the older version that waits', async () => {
    await waits('circle box');
    newPage();
    const open = await reopen();
    answer = () => {};
    await closeFull(open, 'dot');
    expect(await drawn()).toEqual(['dot']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('stays kept without room, when the server refuses it too', async () => {
    editor.edit = () => 'circle';
    await openDrawing(owner(), null);
    const open = await reopen();
    await open.keep('dot');
    answer = () => {
      throw new HttpError(413, 'too_large');
    };
    await closeFull(open, 'dot and line');
    expect(await countWaiting(db)).toBe(1);
    answer = () => {};
    newPage();
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual(['dot']);
  });

  it('is not taken again when the page went right after it was saved', async () => {
    editor.edit = () => 'circle';
    await openDrawing(owner(), null);
    const open = await reopen();
    await open.keep('dot and line');
    // Its own row is still there.
    const drop = vi.spyOn(SealedStore.prototype, 'delete').mockRejectedValue(new Error('gone'));
    said.length = 0;
    answer = offline;
    void open.close('dot');
    await vi.waitFor(() => expect(said).toHaveLength(1));
    drop.mockRestore();
    expect(await countWaiting(db)).toBe(2);
    answer = () => {};
    newPage();
    await sendWaitingDrawings(never);
    expect(await drawn()).toEqual(['dot']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('stays on the device when it is too big to go up, and opens again', async () => {
    editor.edit = () => 'circle';
    await openDrawing(owner(), null);
    await (await reopen()).keep('dot and a very big picture');
    app.me = { files: { maxFileBytes: 10 } };
    newPage();
    said.length = 0;
    await sendWaitingDrawings(never);
    await sendWaitingDrawings(never);
    expect(said).toHaveLength(1);
    expect(await countWaiting(db)).toBe(1);
    expect(await drawn()).toEqual(['circle']);
    // Opened, it's all there, and small enough once something was erased.
    let was: unknown;
    editor.edit = async (_n, json) => ((was = await json), 'dot');
    await openDrawing(owner(), await tile());
    expect(was).toBe('dot and a very big picture');
    expect(await drawn()).toEqual(['dot']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('is kept only until the editor closes', async () => {
    editor.edit = async (_n, _j, _r, keep) => {
      await keep!('half');
      expect(await countWaiting(db)).toBe(1);
      return 'whole';
    };
    await openDrawing(owner(), null);
    expect(await drawn()).toEqual(['whole']);
    expect(await countWaiting(db)).toBe(0);
  });
});

describe('ownerNow', () => {
  it("is the task, for a comment's file, once it moved", async () => {
    const comment = await createComment(engine, task, { body: 'hi', author: 'me' });
    const at = { id: comment, taskId: task, listId: list };
    expect(await ownerNow(engine, at)).toEqual(at);
    const work = await createList(engine, { name: 'Work', order: 'a1' });
    const once = await moveItem(engine, task, work);
    const home = await createList(engine, { name: 'Home', order: 'a2' });
    const twice = await moveItem(engine, once, home);
    expect(await ownerNow(engine, at)).toEqual({ id: twice, taskId: twice, listId: home });
    await purgeItems(engine, [twice]);
    expect(await ownerNow(engine, at)).toBeNull();
  });
});

describe('a new task for a file whose own is gone', () => {
  const kinds = [
    { what: 'a file', wait: () => void attachFiles(owner(), [file('a')]), send: sendWaitingFiles },
    { what: 'a drawing', wait: () => void openDrawing(owner(), null), send: sendWaitingDrawings },
  ];
  let made: string[];
  const adopt: Adopt = async (title) => {
    const id = await createItem(engine, list, { title, order: 'a1' });
    made.push(id);
    return { id, taskId: id, listId: list };
  };
  /** It waits, its task is gone, and the page was opened again. */
  async function orphan(wait: () => void) {
    made = [];
    answer = offline;
    wait();
    await vi.waitFor(() => expect(said).toHaveLength(1));
    await purgeItems(engine, [task]);
    restart();
    // (The page before has stopped sending.)
    await new Promise((resolve) => setTimeout(resolve, 50));
    answer = () => {};
  }
  const full = () => vi.spyOn(db.drafts, 'put').mockRejectedValue(new Error('QuotaExceededError'));

  it.each(kinds)('is one for $what, and has it, with no room to note it', async (k) => {
    await orphan(k.wait);
    full();
    await k.send(adopt);
    await k.send(adopt);
    expect(made).toHaveLength(1);
    expect(await filesOf(made[0]!)).toHaveLength(1);
    expect(await countWaiting(db)).toBe(0);
  });

  it.each(kinds)('is one for $what while it still waits, with no room to note it', async (k) => {
    await orphan(k.wait);
    full();
    answer = () => {
      throw new HttpError(403, 'not allowed');
    };
    await k.send(adopt);
    refused.clear();
    await k.send(adopt);
    expect(made).toHaveLength(1);
    expect(await countWaiting(db)).toBe(1);
    refused.clear();
    answer = () => {};
    await k.send(adopt);
    expect(made).toHaveLength(1);
    expect(await filesOf(made[0]!)).toHaveLength(1);
    expect(await countWaiting(db)).toBe(0);
  });

  it.each(kinds)("doesn't put $what into the account opened meanwhile", async (k) => {
    await orphan(k.wait);
    const mine = app.engine;
    const other = new EnsydoDb(`waiting-${n++}`);
    await k.send(async (title) => {
      const at = await adopt(title);
      app.engine = Object.create(engine) as SyncEngine;
      app.db = other;
      return at;
    });
    expect(await countWaiting(other)).toBe(0);
    expect(await countWaiting(db)).toBe(1);
    expect(puts).toEqual([]);
    app.engine = mine;
    app.db = db;
    await k.send(adopt);
    expect(made).toHaveLength(1);
    expect(await filesOf(made[0]!)).toHaveLength(1);
    await other.delete();
  });
});

describe('an edited picture', () => {
  const png = (text: string) => new File([text], 'tap.png', { type: 'image/png' });
  /** What the pictures of a record show, by their place (not the removed ones) */
  async function shown(id = task) {
    const p = (await engine.storage.get(id))?.payload;
    if (p?.type !== 'item' && p?.type !== 'comment') return null;
    return Promise.all(
      attachmentsOf(p.fields.attachments).map(async (a) =>
        new TextDecoder().decode(await decryptFile(stored.get(a.id)!, a.key)),
      ),
    );
  }
  async function original() {
    await attachFiles(owner(), [png('plain')]);
    const p = (await engine.storage.get(task))!.payload!;
    if (p.type !== 'item') throw new Error('no task');
    return attachmentsOf(p.fields.attachments)[0]!;
  }
  const replace = (a: Awaited<ReturnType<typeof original>>, text: string) =>
    replacePicture(app.engine as SyncEngine, owner(), a, png(text));

  /** Saves an edit with the server away, and waits until it was tried */
  async function replaceOffline(a: Awaited<ReturnType<typeof original>>, text: string) {
    answer = offline;
    const before = said.length;
    await replace(a, text);
    await vi.waitFor(() => expect(said.length).toBeGreaterThan(before));
  }

  it('takes the original’s place, and Undo swaps them back', async () => {
    await replace(await original(), 'marked');
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
    expect(await shown()).toEqual(['marked']);
    await undos[0]!();
    expect(await shown()).toEqual(['plain']);
  });

  it('waits offline, also over a restart, and then takes the original’s place', async () => {
    const a = await original();
    answer = offline;
    await replace(a, 'marked');
    // Kept as soon as its editor is closed.
    expect(await countWaiting(db)).toBe(1);
    await vi.waitFor(() => expect(said.at(-1)).toContain('tap.png'));
    expect(await shown()).toEqual(['plain']);
    restart();
    answer = () => {};
    await sendWaitingFiles(never);
    expect(await shown()).toEqual(['marked']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('isn’t attached twice when the page went away just after it was up', async () => {
    const a = await original();
    await replaceOffline(a, 'marked');
    const [row] = await db.drafts.toArray();
    answer = () => {};
    online();
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
    await db.drafts.put(row!);
    restart();
    await sendWaitingFiles(never);
    expect(await shown()).toEqual(['marked']);
    expect(await countWaiting(db)).toBe(0);
  });

  it('stays beside another edit of the same picture, whichever was first', async () => {
    const a = await original();
    await replaceOffline(a, 'mine a');
    await replaceOffline(a, 'mine b');
    expect(await countWaiting(db)).toBe(2);
    answer = () => {};
    // Another device's, as long and by the same name, came first.
    await addAttachment(engine, task, {
      name: 'tap.png',
      type: 'image/png',
      data: new TextEncoder().encode('theirs'),
      addedAt: a.addedAt,
      replaces: [a.id],
    });
    online();
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
    expect((await shown())!.sort()).toEqual(['mine a', 'mine b', 'theirs']);
  });

  it("isn't kept in the account opened just as it was saved", async () => {
    const a = await original();
    const mine = app.engine;
    const other = new EnsydoDb(`waiting-${n++}`);
    // Another account is open by the time the task was read.
    const saved = replace(a, 'marked');
    app.engine = Object.create(engine) as SyncEngine;
    app.db = other;
    await saved;
    expect(await countWaiting(other)).toBe(0);
    app.engine = mine;
    app.db = db;
    expect(await countWaiting(db)).toBe(0);
    expect(await shown()).toEqual(['plain']);
    await other.delete();
  });

  it('waits where a tab on an older version leaves it alone', async () => {
    await replaceOffline(await original(), 'marked');
    const [row] = await db.drafts.toArray();
    expect(row!.key).not.toMatch(/^file:/);
  });

  it('on a comment, follows it as its task moves, and Undo swaps them back there', async () => {
    const comment = await createComment(engine, task, { body: 'Look', author: 'me' });
    await addAttachment(engine, comment, {
      name: 'tap.png',
      type: 'image/png',
      data: new TextEncoder().encode('plain'),
      addedAt: '2026-01-01T00:00:00.000Z',
    });
    const p = (await engine.storage.get(comment))!.payload!;
    if (p.type !== 'comment') throw new Error('no comment');
    const [a] = attachmentsOf(p.fields.attachments);
    answer = offline;
    await replacePicture(app.engine as SyncEngine, { ...owner(), id: comment }, a!, png('marked'));
    await vi.waitFor(() => expect(said).toHaveLength(1));
    answer = () => {};
    const other = await createList(engine, { name: 'Home', order: 'a1' });
    const moved = await moveItem(engine, task, other);
    online();
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
    const there = (await engine.storage.all()).find(
      (r) => r.payload?.type === 'comment' && r.payload.fields.item === moved,
    )!;
    expect(await shown(there.id)).toEqual(['marked']);
    expect(await shown(moved)).toEqual([]);
    await undos[0]!();
    expect(await shown(there.id)).toEqual(['plain']);
  });

  it('follows its task into another list', async () => {
    const a = await original();
    await replaceOffline(a, 'marked');
    answer = () => {};
    const other = await createList(engine, { name: 'Home', order: 'a1' });
    const moved = await moveItem(engine, task, other);
    online();
    await vi.waitFor(async () => expect(await countWaiting(db)).toBe(0));
    expect(await shown(moved)).toEqual(['marked']);
  });
});
