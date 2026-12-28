import { describe, expect, it, vi } from 'vitest';
import { CLOSED_MS, diskFull, endWhenClosed, storageFull } from './storage-full';

describe('storageFull', () => {
  it('knows a full device, thrown bare or wrapped', () => {
    const quota = new DOMException('full', 'QuotaExceededError');
    expect(storageFull(quota)).toBe(true);
    expect(
      storageFull(Object.assign(new Error('abort'), { name: 'AbortError', inner: quota })),
    ).toBe(true);
    expect(storageFull(new Error('x', { cause: quota }))).toBe(true);
    // Chrome's, on a disk without room (zrVb0iBW).
    const disk = new DOMException(
      'Connection is closing because of: IO error: …/000003.log: FILE_ERROR_NO_SPACE (ChromeMethodBFE: 3::WritableFileAppend::8)',
      'UnknownError',
    );
    expect(storageFull(disk)).toBe(true);
    expect(
      storageFull(Object.assign(new Error('closed'), { name: 'DatabaseClosedError', inner: disk })),
    ).toBe(true);
    // A file that didn't fit.
    expect(storageFull(new DOMException('Failed to write blobs (IOError)', 'DataError'))).toBe(
      true,
    );
  });

  it("a database that doesn't open after a write that didn't fit", () => {
    const closed = Object.assign(new Error('closed'), {
      name: 'DatabaseClosedError',
      inner: new DOMException(
        'Internal error opening backing store for indexedDB.open.',
        'UnknownError',
      ),
    });
    expect(storageFull(closed)).toBe(false);
    diskFull(true);
    expect(storageFull(closed)).toBe(true);
    diskFull(false);
    expect(storageFull(closed)).toBe(false);
  });

  it('anything else is not', () => {
    expect(storageFull(new DOMException('closed', 'DatabaseClosedError'))).toBe(false);
    expect(storageFull(new DOMException('IO error: corrupted', 'UnknownError'))).toBe(false);
    expect(storageFull(new Error('x'))).toBe(false);
    expect(storageFull(undefined)).toBe(false);
    const loop: { name: string; inner?: unknown } = { name: 'AbortError' };
    loop.inner = loop;
    expect(storageFull(loop)).toBe(false);
  });
});

describe('endWhenClosed', () => {
  it('ends what gets no event any more when the browser closes the database (zrVb0iBW)', () => {
    vi.useFakeTimers();
    try {
      const db = new EventTarget() as IDBDatabase;
      const start = () => {
        const tx = Object.assign(new EventTarget(), { db, abort: vi.fn() });
        const ended = vi.fn();
        tx.addEventListener('abort', ended);
        endWhenClosed(tx as unknown as IDBTransaction);
        return { tx, ended };
      };
      const hung = start();
      const done = start();
      done.tx.dispatchEvent(new Event('complete'));
      db.dispatchEvent(new Event('close'));
      // Chrome's own answer comes first, where there is one.
      const answered = start();
      answered.tx.dispatchEvent(new Event('abort'));
      expect(hung.ended).not.toHaveBeenCalled();
      vi.advanceTimersByTime(CLOSED_MS);
      expect(hung.ended).toHaveBeenCalledOnce();
      expect(done.ended).not.toHaveBeenCalled();
      expect(answered.ended).toHaveBeenCalledOnce();
      // What it fails with is the full disk's.
      expect(storageFull(new DOMException('aborted', 'AbortError'))).toBe(true);
    } finally {
      diskFull(false);
      vi.useRealTimers();
    }
    expect(storageFull(new DOMException('aborted', 'AbortError'))).toBe(false);
  });
});
