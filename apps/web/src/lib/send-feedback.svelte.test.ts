import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Send feedback's outbox and replies (ouzTWmji): what goes where, and when the app asks at all.
vi.mock('$app/env', () => ({ version: 'abc1234' }));
const app = vi.hoisted(() => ({
  local: false,
  me: { id: 'u1', email: 'sam@example.com' } as { id: string; email: string } | null,
}));
vi.mock('./app.svelte', () => ({ app }));
vi.mock('./i18n', () => ({ getLocale: () => 'de' }));
vi.mock('./components/app/settings/version.svelte', () => ({
  appVersion: { served: '0.650.0' },
}));
const platform = vi.hoisted(() => ({
  bundled: false,
  server: 'https://app.ensydo.com',
  token: 'tok' as string | null,
}));
vi.mock('./native/platform', () => ({
  get DEFAULT_SERVER() {
    return 'https://app.ensydo.com';
  },
  get isBundled() {
    return platform.bundled;
  },
  get isNative() {
    return platform.bundled;
  },
  isDesktop: false,
  isExtension: false,
  serverUrl: () => platform.server,
  token: () => platform.token,
}));
vi.mock('./report', () => ({ recentErrors: () => ['TypeError: x · board-drop · 2026-11-17'] }));
const review = vi.hoisted(() => ({ waiting: (): boolean => false }));
vi.mock('./review-prompt', () => ({
  setFeedbackWaiting: (fn: () => boolean) => void (review.waiting = fn),
}));

type Call = { url: string; body: Record<string, unknown>; init: RequestInit };
let calls: Call[];
/** What the server answers, by path */
let answer: (path: string, body: Record<string, unknown>) => Response | 'offline';
let ownTakesFeedback: boolean;
let storage: Map<string, string>;
let now: number;

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

beforeEach(() => {
  calls = [];
  storage = new Map();
  ownTakesFeedback = true;
  now = Date.parse('2026-11-17T10:00:00Z');
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  app.local = false;
  app.me = { id: 'u1', email: 'sam@example.com' };
  platform.bundled = false;
  platform.server = 'https://app.ensydo.com';
  answer = () => new Response(null, { status: 204 });
  vi.stubGlobal('__APP_TAG__', '');
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/142.0',
    language: 'de-DE',
  });
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('location', { origin: 'https://app.ensydo.com' });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url === '/api/instance')
        return Response.json({ feedback: ownTakesFeedback, operator: {} });
      const body = JSON.parse((init.body as string | undefined) ?? '{}') as Record<string, unknown>;
      calls.push({ url, body, init });
      const res = answer(new URL(url, 'http://page.test').pathname, body);
      if (res === 'offline') throw new TypeError('Failed to fetch');
      return res;
    }),
  );
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const load = async () => (await import('./send-feedback.svelte')).sendFeedback;

describe('sending', () => {
  it('offline it waits in the outbox, and goes once online, with the key and the device info', async () => {
    const fb = await load();
    answer = () => 'offline';
    expect(
      await fb.send({ text: 'The board puts tasks back', withDevice: true, error: 'Upload: 502' }),
    ).toBe('waiting');
    expect(fb.threads[0]).toMatchObject({ status: 'waiting' });
    expect(fb.waiting).toBe(true);

    // A new start of the app (the outbox is kept), now online.
    vi.resetModules();
    const again = await load();
    expect(again.threads[0]!.status).toBe('waiting');
    answer = () => new Response(null, { status: 201 });
    await again.flush();
    const sent = calls.at(-1)!;
    // The web on a server that takes feedback: its own, with the cookie.
    expect(sent.url).toBe('/api/feedback');
    expect(sent.init.credentials).toBe('same-origin');
    expect(sent.body).toMatchObject({
      text: 'The board puts tasks back',
      error: 'Upload: 502',
      locale: 'de',
      mode: 'synced',
      device: {
        version: '0.650.0',
        language: 'de (de-DE)',
        errors: ['TypeError: x · board-drop · 2026-11-17'],
      },
    });
    expect(sent.body.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(again.threads[0]!.status).toBe('sent');
    expect(again.waiting).toBe(false);
  });

  it('sends no device info when it’s turned off, and the same key every time', async () => {
    const fb = await load();
    await fb.send({ text: 'One', withDevice: false });
    await fb.send({ text: 'Two', withDevice: true });
    expect(calls[0]!.body.device).toBeUndefined();
    expect(calls[1]!.body.device).toBeDefined();
    expect(calls[0]!.body.key).toBe(calls[1]!.body.key);
  });

  it('coming online while a try still hangs sends it right after that try', async () => {
    const fb = await load();
    let release!: () => void;
    answer = () => 'offline';
    const fetch = vi.mocked(
      globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>,
    );
    const real = fetch.getMockImplementation()!;
    fetch.mockImplementationOnce(
      () => new Promise((_, reject) => (release = () => reject(new TypeError('timeout')))),
    );
    const sending = fb.send({ text: 'Hi', withDevice: false });
    await vi.waitFor(() => expect(release).toBeDefined());
    answer = () => new Response(null, { status: 201 });
    fetch.mockImplementation(real);
    const online = fb.flush();
    release();
    expect(await sending).toBe('sent');
    await online;
    expect(fb.waiting).toBe(false);
    expect(fb.threads[0]!.status).toBe('sent');
  });

  it('a server that’s down keeps it; one that refuses it for good shows it as not sent, never as sent', async () => {
    const fb = await load();
    answer = () => new Response(null, { status: 503 });
    expect(await fb.send({ text: 'Hi', withDevice: false })).toBe('waiting');
    answer = () => new Response(null, { status: 400 });
    await fb.flush();
    expect(fb.waiting).toBe(false);
    // Kept on the device with its text, as not sent, and no longer asked about
    expect(fb.threads[0]).toMatchObject({ status: 'failed' });
    expect(fb.threads[0]!.messages[0]).toMatchObject({ text: 'Hi', failed: true });
    answer = (path) =>
      path === '/api/feedback/replies' ? Response.json({ threads: [] }) : new Response(null);
    await fb.refresh(0);
    expect(calls.filter((c) => c.url.endsWith('/replies'))).toEqual([]);
    expect(fb.threads[0]).toMatchObject({ status: 'failed' });
    // Refused right away (the sheet is still open): the sheet keeps the text and says so
    answer = () => new Response(null, { status: 400 });
    expect(await fb.send({ text: 'Again', withDevice: false, email: 'x@y.z' })).toBe('failed');
    expect(fb.threads.map((t) => t.messages[0]!.text)).toEqual(['Hi']);
  });

  it('takes as reply address only what the server takes', async () => {
    const { isFeedbackEmail } = await import('@ensydo/core/protocol');
    expect(isFeedbackEmail('sam@example.com')).toBe(true);
    expect(isFeedbackEmail(' Sam@Example.com ')).toBe(true);
    expect(isFeedbackEmail('sam@example')).toBe(false);
    expect(isFeedbackEmail('a@b.c')).toBe(false);
  });

  it('a logout while a try is out leaves the next person’s outbox alone', async () => {
    const fb = await load();
    let release!: (r: Response) => void;
    answer = () => 'offline';
    const fetch = vi.mocked(
      globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>,
    );
    const real = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (url, init) =>
      url === '/api/instance' ? real(url, init) : new Promise((r) => (release = r)),
    );
    const first = fb.send({ text: 'Mine', withDevice: false });
    await vi.waitFor(() => expect(release).toBeDefined());
    fb.forget();
    fetch.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    const second = fb.send({ text: 'Next person’s', withDevice: false });
    release(new Response(null, { status: 201 }));
    await first;
    expect(await second).toBe('waiting');
    expect(fb.waiting).toBe(true);
    expect(fb.threads.map((t) => [t.messages[0]!.text, t.status])).toEqual([
      ['Next person’s', 'waiting'],
    ]);
  });

  it('another tab’s outbox and threads aren’t overwritten by this one', async () => {
    const listeners: ((e: { key: string }) => void)[] = [];
    vi.stubGlobal('addEventListener', (type: string, fn: (e: { key: string }) => void) => {
      if (type === 'storage') listeners.push(fn);
    });
    const a = await load();
    a.start();
    answer = () => 'offline';
    await a.send({ text: 'From A', withDevice: false });
    // Tab B (its own copy of the module) queues one too, offline
    vi.resetModules();
    const b = await load();
    await b.send({ text: 'From B', withDevice: false });
    for (const key of ['ensydo:feedback-threads', 'ensydo:feedback-outbox'])
      for (const l of listeners) l({ key });
    // A writes again: B's stays
    await a.send({ text: 'A again', withDevice: false });
    const stored = JSON.parse(storage.get('ensydo:feedback-outbox')!) as { text: string }[];
    expect(stored.map((o) => o.text)).toEqual(['From A', 'From B', 'A again']);
    expect(a.threads.map((t) => t.messages[0]!.text)).toEqual(['A again', 'From B', 'From A']);
  });

  it('goes to app.ensydo.com, without cookies, when the page’s own server doesn’t take feedback', async () => {
    ownTakesFeedback = false;
    const fb = await load();
    await fb.send({ text: 'Hi', withDevice: false });
    expect(calls[0]!.url).toBe('https://app.ensydo.com/api/feedback');
    expect(calls[0]!.init.credentials).toBe('omit');
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBeNull();
  });

  it('the web waits while its own server can’t be asked, instead of sending elsewhere', async () => {
    type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
    const fetch = vi.mocked(globalThis.fetch as unknown as Fetch);
    const real = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (url, init) => {
      if (url === '/api/instance') throw new TypeError('Failed to fetch');
      return real(url, init);
    });
    const fb = await load();
    expect(await fb.send({ text: 'Hi', withDevice: false })).toBe('waiting');
    expect(calls).toEqual([]);
    fetch.mockImplementation(real);
    await fb.flush();
    expect(calls.map((c) => c.url)).toEqual(['/api/feedback']);
  });

  it('the apps: to their default server, with their token only when signed in there', async () => {
    platform.bundled = true;
    const fb = await load();
    await fb.send({ text: 'Hi', withDevice: false });
    expect(calls[0]!.url).toBe('https://app.ensydo.com/api/feedback');
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer tok');

    vi.resetModules();
    platform.server = 'https://ensydo.example.org';
    const other = await load();
    await other.send({ text: 'Hi', withDevice: false });
    expect(calls[1]!.url).toBe('https://app.ensydo.com/api/feedback');
    expect(new Headers(calls[1]!.init.headers).get('authorization')).toBeNull();

    // Local mode: no account at all.
    vi.resetModules();
    platform.server = 'https://app.ensydo.com';
    app.local = true;
    app.me = null;
    const local = await load();
    await local.send({ text: 'Hi', withDevice: false });
    expect(calls[2]!.body.mode).toBe('local');
    expect(new Headers(calls[2]!.init.headers).get('authorization')).toBeNull();
  });
});

describe('replies', () => {
  const thread = (id: string, replyAt?: string) => ({
    id,
    status: replyAt ? 'replied' : 'sent',
    fixedIn: null,
    createdAt: '2026-11-01T10:00:00Z',
    messages: [
      {
        id,
        team: false,
        text: 'Hi',
        at: '2026-11-01T10:00:00Z',
        screenshot: false,
        error: false,
      },
      ...(replyAt
        ? [
            {
              id: `${id}-r`,
              team: true,
              text: 'Thanks',
              at: replyAt,
              screenshot: false,
              error: false,
            },
          ]
        : []),
    ],
  });
  const asks = () => calls.filter((c) => c.url.endsWith('/api/feedback/replies')).length;

  it('holds the store review prompt back while a thread waits for our answer (BSEQ5pHl)', async () => {
    const fb = await load();
    expect(review.waiting()).toBe(false);
    answer = () => 'offline';
    await fb.send({ text: 'Hi', withDevice: false });
    // Still in the outbox: it waits for us too
    expect(review.waiting()).toBe(true);
    const id = fb.threads[0]!.id;
    answer = (path) =>
      path === '/api/feedback/replies'
        ? Response.json({ threads: [thread(id, '2026-11-17T09:00:00Z')] })
        : new Response(null, { status: 201 });
    await fb.flush();
    expect(review.waiting()).toBe(true);
    await fb.refresh();
    expect(fb.threads[0]!.status).toBe('replied');
    expect(review.waiting()).toBe(false);
  });

  it('a thread sent while a refresh is out stays, and its replies are asked for', async () => {
    const fb = await load();
    await fb.send({ text: 'First', withDevice: false });
    const first = fb.threads[0]!.id;
    // The server's answer is a snapshot from before the second send went
    let reply!: (r: Response) => void;
    answer = () => new Response(null, { status: 201 });
    const fetch = vi.mocked(
      globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>,
    );
    const real = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (url, init) =>
      String(url).endsWith('/api/feedback/replies')
        ? new Promise((r) => (reply = r))
        : real(url, init),
    );
    now += 1000;
    const refreshing = fb.refresh(0);
    await vi.waitFor(() => expect(reply).toBeDefined());
    now += 1000;
    expect(await fb.send({ text: 'Second', withDevice: false })).toBe('sent');
    reply(Response.json({ threads: [thread(first)] }));
    await refreshing;
    // (The server's copy of the first says "Hi")
    expect(fb.threads.map((t) => t.messages[0]!.text)).toEqual(['Second', 'Hi']);
  });

  it('never asks before anything was sent', async () => {
    const fb = await load();
    await fb.refresh();
    fb.start();
    await fb.flush();
    expect(calls).toEqual([]);
  });

  it('asks at most every 6 hours, while a thread is open; a reply shows as unread until opened', async () => {
    const fb = await load();
    await fb.send({ text: 'Hi', withDevice: false });
    const id = fb.threads[0]!.id;
    answer = (path) =>
      path === '/api/feedback/replies'
        ? Response.json({ threads: [thread(id, '2026-11-17T09:00:00Z')] })
        : new Response(null, { status: 201 });
    await fb.refresh();
    expect(asks()).toBe(1);
    expect(fb.unread).toBe(1);
    expect(fb.threads[0]!.status).toBe('replied');
    now += 5 * HOUR;
    await fb.refresh();
    expect(asks()).toBe(1);
    now += 2 * HOUR;
    await fb.refresh();
    expect(asks()).toBe(2);
    // Settings › Help open: once a minute.
    now += 2 * 60_000;
    await fb.refresh(60_000);
    expect(asks()).toBe(3);

    fb.markSeen(id);
    expect(fb.unread).toBe(0);
    // Seen stays seen after a new start.
    vi.resetModules();
    expect((await load()).unread).toBe(0);
  });

  it('stops asking 30 days after the last reply', async () => {
    const fb = await load();
    await fb.send({ text: 'Hi', withDevice: false });
    const id = fb.threads[0]!.id;
    answer = (path) =>
      path === '/api/feedback/replies'
        ? Response.json({ threads: [thread(id, '2026-11-17T09:00:00Z')] })
        : new Response(null, { status: 201 });
    await fb.refresh();
    now += 31 * DAY;
    await fb.refresh();
    await fb.refresh(0);
    expect(asks()).toBe(1);
  });

  it('an answer still in the outbox stays in its thread when replies come in', async () => {
    const fb = await load();
    await fb.send({ text: 'Hi', withDevice: false });
    const id = fb.threads[0]!.id;
    answer = () => 'offline';
    await fb.answer(id, 'Still broken');
    answer = (path) =>
      path === '/api/feedback/replies'
        ? Response.json({ threads: [thread(id, '2026-11-17T09:00:00Z')] })
        : 'offline';
    await fb.refresh(0);
    expect(fb.threads[0]!.messages.map((m) => [m.text, !!m.waiting])).toEqual([
      ['Hi', false],
      ['Thanks', false],
      ['Still broken', true],
    ]);
  });

  it('a logout forgets the key, the threads and what waits', async () => {
    const fb = await load();
    answer = () => 'offline';
    await fb.send({ text: 'Hi', withDevice: false });
    fb.forget();
    expect(fb.threads).toEqual([]);
    expect(fb.waiting).toBe(false);
    expect([...storage.keys()].filter((k) => k.startsWith('ensydo:feedback'))).toEqual([]);
  });
});

describe('what the sheet shows', () => {
  it('masks the account’s email', async () => {
    const { maskEmail } = await import('./send-feedback.svelte');
    expect(maskEmail('christoph@example.org')).toBe('c•••@example.org');
  });

  it('the platform and the phone from an Android WebView', async () => {
    vi.stubGlobal('navigator', {
      userAgent:
        'Mozilla/5.0 (Linux; Android 16; Pixel 8 Build/BP2A; wv) AppleWebKit/537.36 Chrome/142.0',
      language: 'en-GB',
    });
    platform.bundled = true;
    const { deviceInfo } = await import('./send-feedback.svelte');
    expect(deviceInfo()).toMatchObject({ platform: 'Android 16 (Android app)', device: 'Pixel 8' });
  });
});
