import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskedReport } from './asked-report';
import {
  flushReports,
  MAX_AGE_MS,
  MAX_ASKS,
  MAX_QUEUED,
  mayAsk,
  maySendUnasked,
  noteAsked,
  queuedReports,
  queueReport,
  QUEUE_KEY,
} from './asked-report-queue';

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const NOW = Date.UTC(2026, 10, 20, 8);
const report = (kind: string, at = NOW): AskedReport => ({
  kind,
  source: 'crash',
  where: 'x',
  message: 'Error: x',
  stack: [],
  version: '1',
  platform: 'web',
  screen: '/today',
  at,
  uptime: 1,
});

const off = { diagnostics: false, askReports: true };

describe('when to ask', () => {
  let session: ReturnType<typeof memory>;
  beforeEach(() => (session = memory()));

  it('never with diagnostics on: the error went out already', () => {
    expect(mayAsk('a', { diagnostics: true, askReports: true }, session)).toBe(false);
  });

  it("never after Don't ask again", () => {
    expect(mayAsk('a', { diagnostics: false, askReports: false }, session)).toBe(false);
  });

  it('once per kind and session', () => {
    expect(mayAsk('a', off, session)).toBe(true);
    noteAsked('a', session);
    expect(mayAsk('a', off, session)).toBe(false);
    expect(mayAsk('b', off, session)).toBe(true);
    // A new session (another tab, the app started again) asks again.
    expect(mayAsk('a', off, memory())).toBe(true);
  });

  it('at most a few prompts a session, whatever the kinds: never a loop', () => {
    for (let i = 0; i < MAX_ASKS; i++) {
      expect(mayAsk(`k${i}`, off, session)).toBe(true);
      noteAsked(`k${i}`, session);
    }
    expect(mayAsk('another', off, session)).toBe(false);
  });

  it('without storage it still decides (and asks)', () => {
    expect(mayAsk('a', off, undefined)).toBe(true);
    expect(() => noteAsked('a', undefined)).not.toThrow();
  });
});

describe('Always send crash reports (pYYOGHqD)', () => {
  let session: ReturnType<typeof memory>;
  beforeEach(() => (session = memory()));
  const always = { diagnostics: false, askReports: true, always: true };

  it('sends without asking, even after Don’t ask again', () => {
    expect(maySendUnasked('a', always, session)).toBe(true);
    expect(mayAsk('a', always, session)).toBe(false);
    expect(maySendUnasked('a', { ...always, askReports: false }, session)).toBe(true);
  });

  it('not when switched off (the default), nor with diagnostics on', () => {
    expect(maySendUnasked('a', off, session)).toBe(false);
    expect(maySendUnasked('a', { ...always, diagnostics: true }, session)).toBe(false);
  });

  it('with the limits of asking: once per kind, a few a session', () => {
    noteAsked('a', session);
    expect(maySendUnasked('a', always, session)).toBe(false);
    for (let i = 0; i < MAX_ASKS; i++) noteAsked(`k${i}`, session);
    expect(maySendUnasked('another', always, session)).toBe(false);
  });
});

describe('the queue', () => {
  let store: ReturnType<typeof memory>;
  beforeEach(() => (store = memory()));

  const ok = () => Promise.resolve(new Response(null, { status: 204 }));

  it('sends what was said yes to, then forgets it', async () => {
    queueReport(report('a'), store);
    const send = vi.fn(ok);
    await flushReports(send, store, NOW);
    expect(send).toHaveBeenCalledWith([report('a')]);
    expect(queuedReports(store)).toEqual([]);
  });

  it('offline: kept and sent on the next try', async () => {
    queueReport(report('a'), store);
    await flushReports(() => Promise.reject(new TypeError('Failed to fetch')), store, NOW);
    expect(queuedReports(store)).toEqual([report('a')]);
    const send = vi.fn(ok);
    await flushReports(send, store, NOW + 60_000);
    expect(send).toHaveBeenCalledWith([report('a')]);
    expect(queuedReports(store)).toEqual([]);
  });

  it('a server that is away (5xx, 429) keeps them; one that refuses (4xx) drops them', async () => {
    queueReport(report('a'), store);
    for (const status of [502, 429]) {
      await flushReports(() => Promise.resolve(new Response(null, { status })), store, NOW);
      expect(queuedReports(store)).toHaveLength(1);
    }
    await flushReports(() => Promise.resolve(new Response(null, { status: 400 })), store, NOW);
    expect(queuedReports(store)).toEqual([]);
  });

  it('dropped after a day unsent', async () => {
    queueReport(report('old', NOW - MAX_AGE_MS), store);
    queueReport(report('new', NOW - 1000), store);
    const send = vi.fn(ok);
    await flushReports(send, store, NOW);
    expect(send).toHaveBeenCalledWith([report('new', NOW - 1000)]);
  });

  it('nothing to send: no request', async () => {
    const send = vi.fn(ok);
    await flushReports(send, store, NOW);
    expect(send).not.toHaveBeenCalled();
  });

  it('a yes while a send is out stays for the next one', async () => {
    queueReport(report('a'), store);
    await flushReports(
      () => {
        queueReport(report('b', NOW + 1), store);
        return ok();
      },
      store,
      NOW,
    );
    expect(queuedReports(store).map((r) => r.kind)).toEqual(['b']);
  });

  it('keeps only the last few', () => {
    for (let i = 0; i < MAX_QUEUED + 3; i++) queueReport(report(`k${i}`), store);
    expect(queuedReports(store)).toHaveLength(MAX_QUEUED);
    expect(queuedReports(store).at(-1)!.kind).toBe(`k${MAX_QUEUED + 2}`);
  });

  it('unreadable storage reads as empty', () => {
    store.map.set(QUEUE_KEY, '{not json');
    expect(queuedReports(store)).toEqual([]);
  });
});
