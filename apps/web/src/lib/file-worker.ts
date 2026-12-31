import { decryptFile, encryptFile, type SealedFile } from '@ensydo/kernel';
import type { FileRequest, FileResponse } from './files.worker';

/**
 * Attachments are encrypted and decrypted here, in a worker (ErCyAbIj): the kernel's own
 * `encryptFile` and `decryptFile`, off the page's thread. One file at a time (a phone's memory).
 * The worker starts with the first file that's worth it and ends once none came for a while, and
 * its memory, with files and their keys, goes with it. Where it can't start or crashes, the same
 * runs on this thread.
 */

/** Smaller ones take a few ms on a slow phone, less than starting a worker for them does. */
const SMALL = 256 * 1024;
/** How long its code and the kernel may take to load, before a file goes on without it */
const START_MS = 5000;
/**
 * How long one file may take there, far more than the biggest needs: one whose reading stalls (a
 * cloud file) then goes on on this thread.
 */
const WORK_MS = 20_000;
/** How long the others wait for one, then: more than START_MS and WORK_MS, so it's done there */
const TURN_MS = 30_000;
/** How long it stays without a file */
const IDLE_MS = 10_000;

/** What `openFile` throws for a file the kernel refuses, wherever that ran */
const REFUSED = 'The file could not be decrypted';

/** The account's data closed (`endFileWorker`) while the file was in work. */
class FilesClosedError extends Error {
  override name = 'FilesClosedError';
  constructor() {
    super('The account was closed');
  }
}

let worker: Worker | undefined;
/** It never got ready: files stay on this thread until the page starts over. */
let broken = false;
let idle: ReturnType<typeof setTimeout> | undefined;
/** The one waiting for the worker: `null` when it's gone, and the file goes on without it */
let waiting: ((res: FileResponse | null) => void) | undefined;
/** Counts the closed accounts: what was in work for an earlier one ends in a `FilesClosedError` */
let session = 0;

function end() {
  clearTimeout(idle);
  if (worker) {
    // Nothing it still says is heard.
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate();
    worker = undefined;
  }
  waiting?.(null);
}

/** What the worker says next; `null` if it breaks first, or says nothing for `ms`. */
function next(ms?: number): Promise<FileResponse | null> {
  return new Promise((resolve) => {
    const timer = ms === undefined ? undefined : setTimeout(end, ms);
    waiting = (res) => {
      clearTimeout(timer);
      waiting = undefined;
      resolve(res);
    };
  });
}

/** The worker, once it takes a file; `null` where there's none. */
async function started(): Promise<Worker | null> {
  if (worker) return worker;
  if (broken || typeof Worker === 'undefined') return null;
  try {
    worker = new Worker(new URL('./files.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<FileResponse>) => waiting?.(e.data);
  worker.onerror = (e) => {
    e.preventDefault?.();
    end();
  };
  worker.onmessageerror = end;
  const closed = session;
  const first = await next(START_MS);
  if (!first && closed === session) broken = true;
  return first ? (worker ?? null) : null;
}

/** One file at a time; one that stalls on this thread too lets the next go after TURN_MS. */
let last: Promise<void> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const mine = last.then(run);
  last = last.then(
    () =>
      new Promise((next) => {
        const late = setTimeout(next, TURN_MS);
        const done = () => {
          clearTimeout(late);
          next();
        };
        mine.then(done, done);
      }),
  );
  return mine;
}

/** `req`, answered by the worker, else by `here`; for the account open at `mine` (`session`). */
async function run<T>(
  mine: number,
  size: number,
  req: FileRequest,
  from: (res: FileResponse) => T | undefined,
  here: () => Promise<T>,
): Promise<T> {
  const open = <R>(value: R): R => {
    if (mine !== session) throw new FilesClosedError();
    return value;
  };
  open(null);
  if (size < SMALL) return open(await here());
  return inTurn(async () => {
    open(null);
    clearTimeout(idle);
    const w = open(await started());
    if (w) {
      // Copied, not handed over: this thread needs its own if the worker crashes.
      let res: FileResponse | null = null;
      try {
        w.postMessage(req);
        res = await next(WORK_MS);
      } catch {
        // (No memory for the copy.)
        end();
      }
      open(null);
      if (res && 'ok' in res) {
        // (Not refused but failed: out of memory, say. The next file gets a new one.)
        if (res.ok || res.refused) idle = setTimeout(end, IDLE_MS);
        else end();
        if (!res.ok && res.refused) throw new Error(REFUSED);
        const value = from(res);
        if (value !== undefined) return value;
      }
    }
    return open(await here());
  });
}

/** Encrypts a file with a new key, for `addAttachment` and `createComment` (`sealed`). */
export async function sealFile(file: Blob): Promise<SealedFile> {
  const mine = session;
  // One that can't be read yet (a picker's cloud file still on its way) holds up only itself.
  if (file.size >= SMALL) await file.slice(-1).arrayBuffer();
  return run(
    mine,
    file.size,
    { op: 'seal', file },
    (res) => ('key' in res ? { key: res.key, data: res.data, size: res.size } : undefined),
    async () => {
      const plain = new Uint8Array(await file.arrayBuffer());
      return { ...(await encryptFile(plain)), size: plain.length };
    },
  );
}

/**
 * An attachment's contents, decrypted, as `type`. Throws if it was changed or the key is wrong.
 * `load` brings the encrypted file: one that comes only after the account closed isn't opened.
 */
export async function openFile(
  load: () => Promise<Uint8Array>,
  key: string,
  type: string,
): Promise<Blob> {
  const mine = session;
  const data = await load();
  const plain = await run(
    mine,
    data.length,
    { op: 'open', data, key },
    (res) => ('plain' in res ? res.plain : undefined),
    () => decryptFile(data, key),
  );
  return new Blob([plain as Uint8Array<ArrayBuffer>], { type: type || 'application/octet-stream' });
}

/** The account's data closes: nothing of its files stays, and what's still in work is dropped. */
export function endFileWorker() {
  session++;
  end();
}
