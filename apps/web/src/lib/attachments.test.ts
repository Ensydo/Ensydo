import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EnsydoDb } from './storage';

vi.mock('./native/platform', () => ({ isNative: false, isBackground: false }));

const QUOTA = 1000;
/** Usage as the browser reports it: the sum of the stored files */
let db: EnsydoDb;
const usage = async () => (await db.files.toArray()).reduce((t, f) => t + f.data.length, 0);
const persist = vi.fn(async () => true);
vi.stubGlobal('navigator', {
  storage: {
    estimate: async () => ({ quota: QUOTA, usage: await usage() }),
    persisted: async () => false,
    persist,
  },
});

const {
  attachmentBlob,
  cache,
  cacheRoom,
  cachingUploads,
  fileErrorMessage,
  formatProgress,
  formatSize,
  isFileFailure,
  isImage,
  isPdf,
  isVideo,
  keepFilesBeforeDeletion,
  localFiles,
  makeRoom,
  persistStorage,
} = await import('./attachments');
const { encryptFile, HttpError } = await import('@ensydo/kernel');
type Attachment = import('@ensydo/kernel').Attachment;
type SyncEngine = import('@ensydo/kernel').SyncEngine;
type Transport = import('@ensydo/kernel').Transport;

const bytes = (n: number) => new Uint8Array(n);
let n = 0;

describe('the attachment cache', () => {
  afterEach(async () => {
    await db.delete();
  });
  const open = () => (db = new EnsydoDb(`attachments-test-${n++}`));

  it('keeps everything while there is room, with no cap of its own', async () => {
    open();
    for (let i = 0; i < 7; i++) await cache(db, `f${i}`, bytes(100));
    expect(await db.files.count()).toBe(7);
    // 80 % of the quota is the pressure line.
    expect(await cacheRoom(db)).toBe(100);
  });

  it('drops the least recently opened only under quota pressure, never kept ones', async () => {
    open();
    await db.files.put({ id: 'local', data: bytes(300), at: 0, keep: true });
    await db.files.put({ id: 'old', data: bytes(200), at: 1 });
    await db.files.put({ id: 'mid', data: bytes(200), at: 2 });
    await db.files.put({ id: 'new', data: bytes(100), at: 3 });
    // 800 used, the line is at 800: 150 more need 150 freed, so `old` goes.
    await cache(db, 'more', bytes(150));
    expect((await db.files.toCollection().primaryKeys()).sort()).toEqual([
      'local',
      'mid',
      'more',
      'new',
    ]);
  });

  it('a backup caches only into the room left (trim: false drops nothing)', async () => {
    open();
    await db.files.put({ id: 'a', data: bytes(800), at: 1 });
    expect(await cacheRoom(db)).toBe(0);
    await cache(db, 'b', bytes(10), false);
    // Written anyway when the caller decided it fits; nothing dropped for it.
    expect(await db.files.get('a')).toBeTruthy();
  });

  it('asks for persisted storage once', async () => {
    expect(await persistStorage()).toBe(true);
    await persistStorage();
    expect(persist).toHaveBeenCalledTimes(1);
  });
});

describe('what a file is', () => {
  const file = (type: string, name = 'x') => ({ type, name });

  it('tells pictures, PDFs and videos apart', () => {
    expect(isImage(file('image/png'))).toBe(true);
    expect(isImage(file('image/svg+xml'))).toBe(true);
    expect(isImage(file('image/tiff'))).toBe(false);
    expect(isPdf(file('application/pdf'))).toBe(true);
    expect(isPdf(file('', 'Scan.PDF'))).toBe(true);
    expect(isPdf(file('text/plain', 'a.pdf'))).toBe(false);
    expect(isVideo(file('video/mp4'))).toBe(true);
    expect(isVideo(file('audio/mpeg'))).toBe(false);
  });

  it('says how big it is', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(1536)).toBe('2 KB');
    expect(formatSize(1.5 * 1024 * 1024)).toBe('1.5 MB');
    expect(formatSize(42 * 1024 * 1024)).toBe('42 MB');
    expect(formatSize(3 * 1024 ** 3)).toBe('3.0 GB');
    expect(formatProgress(0.42)).toBe('42%');
  });
});

describe('failed uploads', () => {
  it('count as file failures when the server or the network failed', () => {
    expect(isFileFailure(new HttpError(500))).toBe(true);
    expect(isFileFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(isFileFailure(new TypeError('Load failed'))).toBe(true);
    expect(isFileFailure(new TypeError('x is undefined'))).toBe(false);
    expect(isFileFailure(new Error('fetch'))).toBe(false);
  });

  it('say why', () => {
    expect(fileErrorMessage(new HttpError(413))).toMatch(/too big/);
    expect(fileErrorMessage(new HttpError(403))).toBe("You can't add files to this list.");
    expect(fileErrorMessage(new HttpError(500))).toBe("The file couldn't be saved. Try again.");
    expect(fileErrorMessage(new TypeError('Failed to fetch'))).toMatch(/need a connection/);
  });
});

describe('files on this device', () => {
  afterEach(async () => {
    await db?.delete();
  });

  it('local mode keeps them as the only copy, never dropped for room', async () => {
    db = new EnsydoDb(`attachments-test-${n++}`);
    const files = localFiles(() => db);
    const progress: number[] = [];
    await files.put('list', 'f1', 'item', bytes(900), (f) => progress.push(f));
    expect(progress).toEqual([1]);
    expect((await files.get('list', 'f1')).length).toBe(900);
    await makeRoom(db, 500, true);
    expect(await db.files.get('f1')).toBeTruthy();
    await files.delete('list', 'f1');
    await expect(files.get('list', 'f1')).rejects.toThrow('HTTP 404');
    await expect(localFiles(() => null).get('l', 'x')).rejects.toThrow('No local data');
  });

  // A duplicate's file is its own copy, so removing it leaves the original's.
  it('local mode copies a file under a new ID, kept apart from the original', async () => {
    db = new EnsydoDb(`attachments-test-${n++}`);
    const files = localFiles(() => db);
    await files.put('list', 'f1', 'item', bytes(10));
    await files.copy({ space: 'list', id: 'f1' }, { space: 'list', item: 'dup', id: 'f2' });
    await files.delete('list', 'f2');
    expect((await files.get('list', 'f1')).length).toBe(10);
    await files.copy({ space: 'list', id: 'f1' }, { space: 'list', item: 'dup', id: 'f3' });
    await files.delete('list', 'f1');
    expect((await files.get('list', 'f3')).length).toBe(10);
    expect((await db.files.get('f3'))?.keep).toBe(true);
    // A move keeps the ID: nothing to copy.
    await files.copy({ space: 'list', id: 'f3' }, { space: 'other', item: 'moved' });
    expect(await db.files.count()).toBe(1);
    await expect(
      files.copy({ space: 'list', id: 'gone' }, { space: 'list', item: 'dup', id: 'f4' }),
    ).rejects.toThrow('HTTP 404');
  });

  it('keeps what it uploads in the cache too', async () => {
    db = new EnsydoDb(`attachments-test-${n++}`);
    const server = new Map<string, Uint8Array>();
    const transport = {
      files: {
        put: async (_s: string, id: string, _i: string, data: Uint8Array) =>
          void server.set(id, data),
      },
    } as unknown as Transport;
    const wrapped = cachingUploads(transport, () => db);
    await wrapped.files!.put('list', 'f1', 'item', bytes(10));
    expect(server.has('f1')).toBe(true);
    expect(await db.files.get('f1')).toBeTruthy();
    // Without file storage, as it was.
    const bare = { pull: async () => ({}) } as unknown as Transport;
    expect(cachingUploads(bare, () => db)).toBe(bare);
  });

  it('reads a file from the cache, else downloads and caches it, decrypted', async () => {
    db = new EnsydoDb(`attachments-test-${n++}`);
    const plain = new TextEncoder().encode('hello');
    const { data, key } = await encryptFile(plain);
    let downloads = 0;
    const engine = {
      files: {
        get: async () => {
          downloads++;
          return data;
        },
      },
    } as unknown as SyncEngine;
    const a = { id: `blob-${n}`, key, type: 'text/plain', name: 'a.txt' } as Attachment;
    const blob = await attachmentBlob(engine, db, 'list', a, false);
    expect(blob.type).toBe('text/plain');
    expect(await blob.text()).toBe('hello');
    expect(downloads).toBe(1);
    await expect.poll(async () => !!(await db.files.get(a.id))).toBe(true);
    // From the cache now, and kept in memory after.
    const again = await attachmentBlob(engine, db, 'list', { ...a, type: '' });
    expect(again.type).toBe('application/octet-stream');
    expect(await attachmentBlob(engine, db, 'list', a)).toBe(again);
    expect(downloads).toBe(1);
  });

  it("before a trial's server copy goes: fetches what this device lacks, keeps all of it", async () => {
    db = new EnsydoDb(`attachments-test-${n++}`);
    const task = (id: string, space: string, files: string[]) =>
      ({
        id,
        spaceId: space,
        payload: {
          type: 'item',
          fields: {
            attachments: Object.fromEntries(
              files.map((f) => [f, { fields: { key: 'k', name: f, type: '', size: 1 } }]),
            ),
          },
        },
      }) as unknown as import('@ensydo/kernel').LocalRecord;
    // Opened here once (cached, droppable), never opened, gone on the server, and another's list.
    await db.files.put({ id: 'opened', data: bytes(3), at: 0 });
    const asked: string[] = [];
    const engine = {
      files: {
        get: async (_space: string, id: string) => {
          asked.push(id);
          if (id === 'gone') throw new HttpError(404);
          if (id === 'broken') throw new HttpError(500);
          return bytes(5);
        },
      },
    } as unknown as SyncEngine;
    const records = [
      task('t1', 'mine', ['opened', 'unseen']),
      task('t2', 'mine', ['gone', 'broken', 'after']),
      task('t3', 'theirs', ['shared']),
    ];
    const res = await keepFilesBeforeDeletion(engine, db, records, (s) => s === 'mine');
    // One the server refuses doesn't stop the rest.
    expect(res).toEqual({ fetched: 2, kept: 1, failed: 2, full: false });
    expect(asked.sort()).toEqual(['after', 'broken', 'gone', 'unseen']);
    expect((await db.files.get('unseen'))?.keep).toBe(true);
    expect((await db.files.get('opened'))?.keep).toBe(true);
    expect(await db.files.get('shared')).toBeUndefined();
    // Kept ones are never dropped for room (makeRoom), so they're still here for the re-upload.
    await makeRoom(db, QUOTA, true);
    expect(await db.files.count()).toBe(3);
    // A second run fetches nothing again.
    asked.length = 0;
    expect(await keepFilesBeforeDeletion(engine, db, records, (s) => s === 'mine')).toEqual({
      fetched: 0,
      kept: 0,
      failed: 2,
      full: false,
    });
    expect(asked.sort()).toEqual(['broken', 'gone']);
  });

  it('before deletion: offline, it stops and tries again later', async () => {
    db = new EnsydoDb(`attachments-test-${n++}`);
    const engine = {
      files: { get: async () => Promise.reject(new TypeError('Failed to fetch')) },
    } as unknown as SyncEngine;
    const rec = {
      id: 't',
      spaceId: 'mine',
      payload: {
        type: 'item',
        fields: { attachments: { f: { fields: { key: 'k', name: 'f', type: '', size: 1 } } } },
      },
    } as unknown as import('@ensydo/kernel').LocalRecord;
    await expect(keepFilesBeforeDeletion(engine, db, [rec], () => true)).rejects.toThrow(TypeError);
  });

  it('before deletion: a full disk stops it, dropping only files that are not kept', async () => {
    db = new EnsydoDb(`attachments-test-${n++}`);
    await db.files.put({ id: 'old', data: bytes(100), at: 0 });
    const engine = {
      files: { get: async () => bytes(400) },
    } as unknown as SyncEngine;
    const rec = {
      id: 't',
      spaceId: 'mine',
      payload: {
        type: 'item',
        fields: {
          attachments: Object.fromEntries(
            ['a', 'b', 'c'].map((f) => [f, { fields: { key: 'k', name: f, type: '', size: 1 } }]),
          ),
        },
      },
    } as unknown as import('@ensydo/kernel').LocalRecord;
    // The pressure line is 800 bytes: two fit once 'old' is dropped, the third doesn't.
    const put = db.files.put.bind(db.files);
    const full = async (f: Parameters<typeof put>[0]) => {
      if ((await usage()) + f.data.length > QUOTA * 0.8)
        throw new DOMException('full', 'QuotaExceededError');
      return put(f);
    };
    vi.spyOn(db.files, 'put').mockImplementation(full as typeof put);
    const res = await keepFilesBeforeDeletion(engine, db, [rec], () => true);
    expect(res).toMatchObject({ fetched: 2, full: true });
    expect((await db.files.toArray()).map((f) => f.id).sort()).toEqual(['a', 'b']);
  });
});
