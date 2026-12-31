import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSWERS_MAX_MS, ANSWERS_MS, answers, apiUpload, appPlatform } from './platform';

describe('appPlatform', () => {
  it('names the desktop app apart from the web app (CZp8PIh8)', () => {
    const off = { desktop: false, extension: false };
    expect(appPlatform({ ...off, desktop: true })).toBe('desktop');
    expect(appPlatform({ ...off, extension: true })).toBe('extension');
    expect(appPlatform(off)).toBe('web');
    expect(appPlatform()).toBe('web');
  });
});

describe('answers', () => {
  const page = 'https://app.example.test/l/abc';
  beforeEach(() => vi.stubGlobal('location', { href: page }));
  afterEach(() => vi.unstubAllGlobals());

  it('waits for the server to answer before a reload: refused and 502 wait, a 200 goes (rNnIhgCz)', async () => {
    const replies = [0, 502, 200];
    const asked: string[] = [];
    const slept: number[] = [];
    await answers(
      (url) => {
        asked.push(url);
        const status = replies.shift()!;
        return status ? Promise.resolve({ status }) : Promise.reject(new TypeError('refused'));
      },
      async (ms) => slept.push(ms),
    );
    expect(asked).toEqual([page, page, page]);
    expect(slept).toEqual([ANSWERS_MS[0], ANSWERS_MS[1]]);
  });

  it('goes at once on any answer below 500, a 404 or 401 too', async () => {
    let asked = 0;
    const slept: number[] = [];
    await answers(
      () => (asked++, Promise.resolve({ status: 404 })),
      async (ms) => slept.push(ms),
    );
    expect([asked, slept]).toEqual([1, []]);
  });

  it("takes a sign-in proxy's redirect and a 501 as answers (rNnIhgCz)", async () => {
    for (const reply of [{ status: 0, type: 'opaqueredirect' }, { status: 501 }]) {
      const slept: number[] = [];
      await answers(
        () => Promise.resolve(reply),
        async (ms) => slept.push(ms),
      );
      expect(slept).toEqual([]);
    }
  });

  it('reloads anyway once a server away for good has had ANSWERS_MAX_MS', async () => {
    const slept: number[] = [];
    await answers(
      () => Promise.resolve({ status: 503 }),
      async (ms) => slept.push(ms),
    );
    const total = slept.reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(ANSWERS_MAX_MS);
    expect(total - slept.at(-1)!).toBeLessThan(ANSWERS_MAX_MS);
  });
});

describe('apiUpload', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the bytes as a Blob, which the browser reads off the page, under its own headers (ErCyAbIj)', async () => {
    const sent: unknown[] = [];
    const headers: [string, string][] = [];
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        status = 200;
        upload = {};
        onload = () => {};
        open() {}
        setRequestHeader(k: string, v: string) {
          headers.push([k, v]);
        }
        send(body: unknown) {
          sent.push(body);
          this.onload();
        }
      },
    );
    const body = new Uint8Array([1, 2, 3]);
    const init = { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body };
    expect(await apiUpload('/api/x', init, () => {})).toMatchObject({ ok: true, status: 200 });
    expect(headers).toContainEqual(['Content-Type', 'application/octet-stream']);
    const [blob] = sent as [Blob];
    expect(blob).toBeInstanceOf(Blob);
    // A type of its own would go out as a second Content-Type.
    expect(blob.type).toBe('');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(body);
  });

  /** Every request fails as without a connection, but for `through` */
  function requests(through: (body: unknown) => boolean) {
    const sent: unknown[] = [];
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        status = 200;
        upload = {};
        onload = () => {};
        onerror = () => {};
        open() {}
        setRequestHeader() {}
        send(body: unknown) {
          sent.push(body);
          if (through(body)) this.onload();
          else this.onerror();
        }
      },
    );
    return sent;
  }
  const put = (body: Uint8Array<ArrayBuffer>) =>
    apiUpload('/api/x', { method: 'PUT', headers: {}, body }, () => {});

  it("sends the bytes themselves when a full disk couldn't take the Blob, once (ErCyAbIj)", async () => {
    vi.stubGlobal(
      'Blob',
      class {
        slice = () => this;
        arrayBuffer = () => Promise.reject(new DOMException('gone', 'NotReadableError'));
      },
    );
    const body = new Uint8Array([1, 2, 3]);
    const sent = requests((b) => b === body);
    expect(await put(body)).toMatchObject({ ok: true });
    expect(sent).toHaveLength(2);
    const failing = requests(() => false);
    await expect(put(body)).rejects.toThrow('network error');
    expect(failing).toHaveLength(2);
  });

  it('fails like fetch without a connection, after one try', async () => {
    const sent = requests(() => false);
    await expect(put(new Uint8Array([1]))).rejects.toThrow(TypeError);
    expect(sent).toHaveLength(1);
  });
});
