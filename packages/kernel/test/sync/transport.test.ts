import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchTransport, HttpError, UPLOAD_PAUSE, UPLOAD_RETRIES } from '@ensydo/kernel';
import type { FetchLike, UploadLike } from '../../src/types/sync/transport';

describe('fetchTransport file uploads', () => {
  const data = new Uint8Array([1, 2, 3]);
  const fetched: string[] = [];
  const fetchFn: FetchLike = async (url) => {
    fetched.push(url);
    return {
      ok: true,
      status: 200,
      json: async () => null,
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };

  it('goes through `upload` and reports progress, ending at 1', async () => {
    const uploaded: string[] = [];
    const upload: UploadLike = async (url, init, onProgress) => {
      uploaded.push(`${init.method} ${url}`);
      expect(init.body).toEqual(data);
      onProgress(0.5);
      return { ok: true, status: 200 };
    };
    const seen: number[] = [];
    await fetchTransport('/api', fetchFn, upload).files!.put('s', 'f', 'i', data, (p) =>
      seen.push(p),
    );
    expect(uploaded).toEqual(['PUT /api/spaces/s/files/f?item=i']);
    expect(seen).toEqual([0.5, 1]);
  });

  it('uses fetch without a progress listener or without `upload`', async () => {
    fetched.length = 0;
    const upload: UploadLike = async () => {
      throw new Error('not used');
    };
    await fetchTransport('/api', fetchFn, upload).files!.put('s', 'f', 'i', data);
    await fetchTransport('/api', fetchFn).files!.put('s', 'f', 'i', data, () => {});
    expect(fetched).toEqual(['/api/spaces/s/files/f?item=i', '/api/spaces/s/files/f?item=i']);
  });

  it('throws an HttpError when the server refuses', async () => {
    const upload: UploadLike = async () => ({ ok: false, status: 413 });
    const put = fetchTransport('/api', fetchFn, upload).files!.put('s', 'f', 'i', data, () => {});
    await expect(put).rejects.toEqual(new HttpError(413));
  });
});

describe('fetchTransport upload retries (jDxp17T8)', () => {
  const data = new Uint8Array([1, 2, 3]);
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Each attempt's outcome in turn: a status, or an error thrown (a dropped connection). */
  type Outcome = number | Error;
  const outcome = (outcomes: Outcome[], calls: { n: number }) => {
    const next = outcomes[Math.min(calls.n++, outcomes.length - 1)]!;
    if (next instanceof Error) throw next;
    return next;
  };
  const viaUpload = (outcomes: Outcome[]) => {
    const calls = { n: 0 };
    const upload: UploadLike = async (_url, _init, onProgress) => {
      onProgress(0.5);
      const status = outcome(outcomes, calls);
      return { ok: status < 300, status };
    };
    return { calls, transport: fetchTransport('/api', async () => ({}) as never, upload) };
  };
  const viaFetch = (outcomes: Outcome[]) => {
    const calls = { n: 0 };
    const fetchFn: FetchLike = async () => {
      const status = outcome(outcomes, calls);
      return {
        ok: status < 300,
        status,
        json: async () => null,
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    };
    return { calls, transport: fetchTransport('/api', fetchFn) };
  };

  /** Runs the upload to its end with fake timers; resolves to its error, or undefined. */
  const settle = async (put: Promise<void>) => {
    const result = put.then(
      () => undefined,
      (err: unknown) => err,
    );
    await vi.runAllTimersAsync();
    return result;
  };

  for (const [name, setUp, progress] of [
    ['with progress', viaUpload, true],
    ['over plain fetch', viaFetch, false],
  ] as const) {
    describe(name, () => {
      const put = (outcomes: Outcome[], seen?: number[]) => {
        vi.useFakeTimers();
        const { calls, transport } = setUp(outcomes);
        const onProgress = progress ? (p: number) => seen?.push(p) : undefined;
        return { calls, done: settle(transport.files!.put('s', 'f', 'i', data, onProgress)) };
      };

      it('tries again after a dropped connection', async () => {
        const { calls, done } = put([new TypeError('Failed to fetch'), 204]);
        expect(await done).toBeUndefined();
        expect(calls.n).toBe(2);
      });

      it('tries again after a 502', async () => {
        const { calls, done } = put([502, 204]);
        expect(await done).toBeUndefined();
        expect(calls.n).toBe(2);
      });

      it('gives up after its retries, with the last error', async () => {
        const { calls, done } = put([502]);
        expect(await done).toEqual(new HttpError(502));
        expect(calls.n).toBe(UPLOAD_RETRIES.length + 1);
      });

      it('counts a 409 on a retry as stored: the lost answer was a success', async () => {
        const { calls, done } = put([502, 409]);
        expect(await done).toBeUndefined();
        expect(calls.n).toBe(2);
      });

      it("keeps a 409 on the first try: that file isn't this upload's", async () => {
        const { calls, done } = put([409, 204]);
        expect(await done).toEqual(new HttpError(409));
        expect(calls.n).toBe(1);
      });

      for (const status of [413, 403, 402, 400, 404])
        it(`never tries a refusal (${status}) again`, async () => {
          const { calls, done } = put([status, 204]);
          expect(await done).toEqual(new HttpError(status));
          expect(calls.n).toBe(1);
        });
    });
  }

  it('waits longer before each retry, under half a minute in all', async () => {
    vi.useFakeTimers();
    const { calls, transport } = viaUpload([502]);
    const done = transport.files!.put('s', 'f', 'i', data, () => {}).catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.n).toBe(1);
    for (const [i, delay] of UPLOAD_RETRIES.entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(calls.n, `before retry ${i + 1}`).toBe(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls.n, `retry ${i + 1}`).toBe(i + 2);
      if (i) expect(delay).toBeGreaterThan(UPLOAD_RETRIES[i - 1]!);
    }
    expect(UPLOAD_RETRIES.reduce((a, b) => a + b)).toBeLessThan(30_000);
    await done;
  });

  it('starts the progress over while it waits, ending at 1', async () => {
    const seen: number[] = [];
    vi.useFakeTimers();
    const { transport } = viaUpload([new TypeError('network'), 204]);
    const done = transport.files!.put('s', 'f', 'i', data, (p) => seen.push(p));
    await vi.advanceTimersByTimeAsync(0);
    // Waiting for the retry: not stuck at the failed try's half.
    expect(seen).toEqual([0.5, 0]);
    await vi.runAllTimersAsync();
    await done;
    expect(seen).toEqual([0.5, 0, 0.5, 1]);
  });

  it("doesn't wait while the device is offline: the caller says so at once", async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { onLine: false });
    const { calls, transport } = viaUpload([new TypeError('Failed to fetch'), 204]);
    const err = transport.files!.put('s', 'f', 'i', data, () => {}).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    expect(await err).toBeInstanceOf(TypeError);
    expect(calls.n).toBe(1);

    // Online again: the next upload tries again as usual.
    vi.stubGlobal('navigator', { onLine: true });
    calls.n = 0;
    expect(await settle(transport.files!.put('s', 'f', 'i', data, () => {}))).toBeUndefined();
    expect(calls.n).toBe(2);
  });

  it('after one upload spent its retries, the next ones get one try each for a while', async () => {
    vi.useFakeTimers();
    const { calls, transport } = viaUpload([502]);
    const put = () => settle(transport.files!.put('s', 'f', 'i', data, () => {}));
    await put();
    expect(calls.n).toBe(UPLOAD_RETRIES.length + 1);
    // A loop over many files during an outage: one try each, not 20 s each.
    for (let i = 0; i < 3; i++) {
      calls.n = 0;
      const started = Date.now();
      expect(await put()).toEqual(new HttpError(502));
      expect(calls.n).toBe(1);
      expect(Date.now()).toBe(started);
    }
    // After the pause, retries again.
    vi.advanceTimersByTime(UPLOAD_PAUSE);
    calls.n = 0;
    await put();
    expect(calls.n).toBe(UPLOAD_RETRIES.length + 1);
  });

  it('a success ends the pause at once', async () => {
    vi.useFakeTimers();
    const outcomes: Outcome[] = [502, 502, 502, 502, 204, 502, 204];
    const { calls, transport } = viaUpload(outcomes);
    const put = () => settle(transport.files!.put('s', 'f', 'i', data, () => {}));
    expect(await put()).toEqual(new HttpError(502));
    expect(await put()).toBeUndefined(); // one try, it went through
    expect(await put()).toBeUndefined(); // 502, then retried as usual
    expect(calls.n).toBe(outcomes.length);
  });
});

describe('fetchTransport sync errors', () => {
  const answer =
    (status: number, body: unknown): FetchLike =>
    async () => ({
      ok: false,
      status,
      json: async () => {
        if (body === undefined) throw new SyntaxError('not JSON');
        return body;
      },
      arrayBuffer: async () => new ArrayBuffer(0),
    });

  it("carries the server's error code, for the app to say which limit was hit", async () => {
    const push = fetchTransport('/api', answer(413, { error: 'storage_full' })).push({
      records: [],
    });
    await expect(push).rejects.toMatchObject({ status: 413, code: 'storage_full' });
    const pull = fetchTransport('/api', answer(502, undefined)).pull({});
    await expect(pull).rejects.toMatchObject({ status: 502, code: undefined });
  });
});
