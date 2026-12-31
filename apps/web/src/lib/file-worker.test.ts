import { decryptFile, encryptFile, FILE_CHUNK } from '@ensydo/kernel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileRequest, FileResponse } from './files.worker';

type Way =
  'works' | 'no copy' | 'unread' | 'hangs' | 'no start' | 'crashes' | 'out of memory' | 'silent';

/** The real worker's code behind a stand-in for the browser's Worker, one instance each */
class FakeWorker {
  static made: FakeWorker[] = [];
  static ways: Way[] = [];
  onmessage: ((e: { data: FileResponse }) => void) | null = null;
  onerror: ((e: object) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  ended = false;
  asked: FileRequest[] = [];
  way: Way;
  private scope: {
    onmessage?: (e: { data: FileRequest }) => Promise<void>;
    onmessageerror?: () => void;
  } = {};
  private loaded: Promise<unknown>;

  constructor() {
    FakeWorker.made.push(this);
    this.way = FakeWorker.ways.shift() ?? 'works';
    this.loaded = this.load();
  }
  private async load() {
    if (this.way === 'hangs') return;
    if (this.way === 'no start') return void setTimeout(() => this.onerror?.({}));
    vi.resetModules();
    vi.stubGlobal(
      'self',
      Object.assign(this.scope, { postMessage: (d: FileResponse) => this.say(d) }),
    );
    await import('./files.worker');
  }
  /** What the worker posts arrives later, and not once it was ended. */
  say(data: FileResponse) {
    setTimeout(() => !this.ended && this.onmessage?.({ data }));
  }
  postMessage(req: FileRequest) {
    if (this.way === 'no copy') throw new DOMException('out of memory', 'DataCloneError');
    this.asked.push(req);
    if (this.way === 'unread') return void this.loaded.then(() => this.scope.onmessageerror!());
    if (this.way === 'crashes') setTimeout(() => this.onerror?.({}));
    else if (this.way === 'out of memory') this.say({ ok: false, refused: false });
    else if (this.way !== 'silent')
      void this.loaded.then(() => this.scope.onmessage!({ data: req }));
  }
  terminate() {
    this.ended = true;
  }
}

const MB = 1024 * 1024;
const some = (n: number, seed = 1) => {
  const a = new Uint8Array(n);
  for (let i = 0; i < n; i++) a[i] = (i * 7 + seed) % 256;
  return a;
};
const blob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]);
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

let files: typeof import('./file-worker');
const openFile = (data: Uint8Array, key: string, type: string) =>
  files.openFile(() => Promise.resolve(data), key, type);

beforeEach(async () => {
  FakeWorker.made = [];
  FakeWorker.ways = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.resetModules();
  files = await import('./file-worker');
});
afterEach(() => {
  files.endFileWorker();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('attachments in a worker', () => {
  it('encrypts there what the kernel opens, and opens there what it encrypted', async () => {
    const plain = some(MB + 5);
    const sealed = await files.sealFile(blob(plain));
    expect(sealed.size).toBe(plain.length);
    expect(same(await decryptFile(sealed.data, sealed.key), plain)).toBe(true);

    const here = await encryptFile(plain);
    const opened = await openFile(here.data, here.key, 'image/png');
    expect(opened.type).toBe('image/png');
    expect(same(await bytesOf(opened), plain)).toBe(true);
    // One worker for both, which got the file and its key only.
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0]!.asked.map((r) => Object.keys(r).sort())).toEqual([
      ['file', 'op'],
      ['data', 'key', 'op'],
    ]);
  });

  it.each([0, 1, FILE_CHUNK, FILE_CHUNK + 1])(
    'starts none for a small file (%i bytes)',
    async (n) => {
      const plain = some(n);
      const sealed = await files.sealFile(blob(plain));
      const opened = await openFile(sealed.data, sealed.key, '');
      expect(same(await bytesOf(opened), plain)).toBe(true);
      expect(opened.type).toBe('application/octet-stream');
      expect(FakeWorker.made).toHaveLength(0);
    },
  );

  it('gives each of two files at the same moment its own key, one after the other', async () => {
    const [a, b] = [some(MB, 1), some(MB, 2)];
    const [x, y] = await Promise.all([files.sealFile(blob(a)), files.sealFile(blob(b))]);
    expect(x.key).not.toBe(y.key);
    expect(same(await decryptFile(x.data, x.key), a)).toBe(true);
    expect(same(await decryptFile(y.data, y.key), b)).toBe(true);
    expect(FakeWorker.made).toHaveLength(1);
  });

  it('refuses a changed file and a wrong key, without a second try on the page', async () => {
    const { key, data } = await encryptFile(some(MB));
    const other = await encryptFile(some(1));
    const changed = data.slice();
    changed[MB - 5]! ^= 1;
    for (const [d, k] of [
      [changed, key],
      [data, other.key],
      [data.slice(0, FILE_CHUNK * 5), key],
    ] as const)
      await expect(openFile(d, k, '')).rejects.toThrow('The file could not be decrypted');
    expect(FakeWorker.made.flatMap((w) => w.asked)).toHaveLength(3);
    // It's still good for the next file.
    expect(FakeWorker.made).toHaveLength(1);
    expect((await openFile(data, key, '')).size).toBe(MB);
  });

  it.each(['crashes', 'out of memory', 'no copy', 'unread'] as const)(
    'goes on on the page when the worker %s, and starts a new one for the next file',
    async (way) => {
      FakeWorker.ways = [way];
      const plain = some(MB);
      const sealed = await files.sealFile(blob(plain));
      expect(same(await decryptFile(sealed.data, sealed.key), plain)).toBe(true);
      expect(FakeWorker.made[0]!.ended).toBe(true);
      // The file is still there to open: it wasn't handed over.
      FakeWorker.ways = [way];
      expect((await openFile(sealed.data, sealed.key, '')).size).toBe(MB);
      expect(sealed.data).toHaveLength((await encryptFile(plain)).data.length);
      await files.sealFile(blob(plain));
      expect(FakeWorker.made).toHaveLength(3);
      expect(FakeWorker.made[2]!.ended).toBe(false);
    },
  );

  it('does without a worker that never gets ready or never loads', async () => {
    const plain = some(MB);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    FakeWorker.ways = ['hangs'];
    const sealing = files.sealFile(blob(plain));
    await vi.advanceTimersByTimeAsync(5000);
    const sealed = await sealing;
    vi.useRealTimers();
    expect(same(await decryptFile(sealed.data, sealed.key), plain)).toBe(true);
    expect(FakeWorker.made[0]!.ended).toBe(true);
    // Later files don't wait for it again.
    await files.sealFile(blob(plain));
    expect(FakeWorker.made).toHaveLength(1);

    vi.resetModules();
    files = await import('./file-worker');
    FakeWorker.ways = ['no start'];
    expect((await files.sealFile(blob(plain))).size).toBe(MB);
    await files.sealFile(blob(plain));
    expect(FakeWorker.made).toHaveLength(2);
  });

  it('ends the worker once no file came for a while', async () => {
    const { key, data } = await files.sealFile(blob(some(MB)));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const opening = openFile(data, key, '');
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWorker.made[0]!.asked).toHaveLength(2);
    });
    await vi.advanceTimersByTimeAsync(1);
    await opening;
    await vi.advanceTimersByTimeAsync(9000);
    expect(FakeWorker.made[0]!.ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWorker.made[0]!.ended).toBe(true);
  });

  it('drops what is in work or waits its turn when the account closes', async () => {
    FakeWorker.ways = ['silent'];
    const [one, two] = [files.sealFile(blob(some(MB))), files.sealFile(blob(some(MB)))];
    const ends = Promise.allSettled([one, two]);
    await vi.waitFor(() => expect(FakeWorker.made[0]?.asked).toHaveLength(1));
    files.endFileWorker();
    expect(FakeWorker.made[0]!.ended).toBe(true);
    for (const end of await ends)
      expect(end).toMatchObject({ status: 'rejected', reason: { name: 'FilesClosedError' } });
    expect(FakeWorker.made).toHaveLength(1);
    // The next account's files get a new one.
    expect((await files.sealFile(blob(some(MB)))).size).toBe(MB);
    expect(FakeWorker.made).toHaveLength(2);
  });

  it('drops a small file too when the account closes', async () => {
    const sealing = files.sealFile(blob(some(10)));
    files.endFileWorker();
    await expect(sealing).rejects.toThrow('The account was closed');
  });

  it("doesn't open a file that comes only after the account closed", async () => {
    const { key, data } = await encryptFile(some(MB));
    let come = (_: Uint8Array) => {};
    const opening = files.openFile(() => new Promise((resolve) => (come = resolve)), key, '');
    files.endFileWorker();
    come(data);
    await expect(opening).rejects.toThrow('The account was closed');
    expect(FakeWorker.made).toHaveLength(0);
  });

  it("doesn't let a file that never gets read hold up the others", async () => {
    const stuck = blob(some(MB));
    stuck.slice = () => Object.assign(new Blob(), { arrayBuffer: () => new Promise(() => {}) });
    void files.sealFile(stuck);
    expect((await files.sealFile(blob(some(MB)))).size).toBe(MB);
  });

  it('takes the biggest file there is (25 MB)', async () => {
    const plain = some(25 * MB);
    const sealed = await files.sealFile(blob(plain));
    expect(same(await bytesOf(await openFile(sealed.data, sealed.key, '')), plain)).toBe(true);
    expect(FakeWorker.made).toHaveLength(1);
  });

  it('goes on without a worker that never answers, and lets the next file go (its reading stalled)', async () => {
    const [plain, other] = [some(MB, 1), some(MB, 2)];
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    FakeWorker.ways = ['silent'];
    const stuck = blob(plain);
    // Its last byte came, the rest never does: here neither.
    stuck.arrayBuffer = () => new Promise(() => {});
    let done = false;
    void files.sealFile(stuck).then(() => (done = true));
    const next = files.sealFile(blob(other));
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeWorker.made[0]?.asked).toHaveLength(1);
    });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(FakeWorker.made[0]!.ended).toBe(true);
    expect(FakeWorker.made).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    const sealed = await next;
    expect(same(await decryptFile(sealed.data, sealed.key), other)).toBe(true);
    expect(FakeWorker.made).toHaveLength(2);
    expect(done).toBe(false);
  });

  it("says why a file can't be read, as before", async () => {
    const gone = blob(some(MB));
    gone.slice = () =>
      Object.assign(new Blob(), {
        arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError')),
      });
    await expect(files.sealFile(gone)).rejects.toThrow('gone');
  });
});
