import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../native/platform', () => ({ isBundled: false }));
vi.mock('../native/events', () => ({ readSSE: () => ({ close: () => {} }) }));
const { SyncTriggers } = await import('./sync-triggers.svelte');

/** The page around the triggers: its visibility, the network, the service worker, the stream */
function page() {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const win = new EventTarget();
  const worker = new EventTarget();
  const streams: (EventTarget & {
    url: string;
    closed: boolean;
    readyState: number;
    close(): void;
  })[] = [];
  class FakeEventSource extends EventTarget {
    static readonly CLOSED = 2;
    closed = false;
    readyState = 1;
    constructor(readonly url: string) {
      super();
      streams.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { serviceWorker: worker });
  vi.stubGlobal('EventSource', FakeEventSource);
  const message = (data: unknown) =>
    worker.dispatchEvent(Object.assign(new Event('message'), { data }));
  const hide = (hidden: boolean) => {
    doc.visibilityState = hidden ? 'hidden' : 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  return { doc, win, worker, streams, message, hide };
}

function setUp(held = false) {
  const t = { syncs: 0, focused: [] as string[], flushes: 0, views: [] as string[] };
  const triggers = new SyncTriggers(
    async () => {
      t.syncs++;
      return true;
    },
    async (id) => void t.focused.push(id),
    async () => {
      t.flushes++;
      return held;
    },
    (view) => void t.views.push(view),
  );
  return { t, triggers };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SyncTriggers', () => {
  it('syncs once shortly after a burst of local changes', async () => {
    const { t, triggers } = setUp();
    triggers.changed();
    await vi.advanceTimersByTimeAsync(500);
    triggers.changed();
    await vi.advanceTimersByTimeAsync(500);
    expect(t.syncs).toBe(0);
    await vi.advanceTimersByTimeAsync(300);
    expect(t.syncs).toBe(1);
  });

  it('syncs when the server says another device pushed', async () => {
    const p = page();
    const { t, triggers } = setUp();
    triggers.start();
    await settle();
    const before = t.syncs;
    expect(p.streams[0]!.url).toBe('/api/sync/events');
    p.streams[0]!.dispatchEvent(new Event('sync'));
    await settle();
    expect(t.syncs).toBe(before + 1);
    triggers.stop();
    expect(p.streams[0]!.closed).toBe(true);
  });

  it('has no stream in local mode', async () => {
    const p = page();
    const { triggers } = setUp();
    triggers.start({ live: false });
    expect(p.streams).toEqual([]);
    triggers.stop();
  });

  it('does what the service worker asks: sync, or open a task', async () => {
    const p = page();
    const { t, triggers } = setUp();
    triggers.start({ live: false });
    await settle();
    const before = t.syncs;
    p.message({ type: 'sync' });
    await settle();
    expect(t.syncs).toBe(before + 1);
    p.message({ type: 'focus', taskId: 'task-1' });
    p.message({ type: 'focus' });
    p.message(null);
    expect(t.focused).toEqual(['task-1']);
    // The overdue nudge tapped: Today (DmxScquF).
    p.message({ type: 'focus', view: 'today' });
    expect(t.views).toEqual(['today']);
    expect(t.focused).toEqual(['task-1']);
    triggers.stop();
    p.message({ type: 'focus', taskId: 'task-2' });
    expect(t.focused).toEqual(['task-1']);
  });

  it('going away sends the history along, and syncs if some was held', async () => {
    const p = page();
    const quiet = setUp(false);
    quiet.triggers.start({ live: false });
    await settle();
    let before = quiet.t.syncs;
    p.hide(true);
    await settle();
    expect(quiet.t.flushes).toBe(1);
    expect(quiet.t.syncs).toBe(before);
    quiet.triggers.stop();

    const held = setUp(true);
    held.triggers.start({ live: false });
    await settle();
    before = held.t.syncs;
    p.hide(true);
    await settle();
    expect(held.t.syncs).toBe(before + 1);
    // Back in view: catches up.
    p.hide(false);
    await settle();
    expect(held.t.syncs).toBe(before + 2);
    held.triggers.stop();
  });

  it('catches up when back online', async () => {
    const p = page();
    const { t, triggers } = setUp();
    triggers.start({ live: false });
    await settle();
    const before = t.syncs;
    p.win.dispatchEvent(new Event('online'));
    await settle();
    expect(t.syncs).toBe(before + 1);
    triggers.stop();
  });

  it('opens a new stream when EventSource gave up on one (a 502 during a deploy, 770coNuj)', async () => {
    const p = page();
    const { t, triggers } = setUp();
    triggers.start();
    await settle();
    // A dropped connection: EventSource reconnects by itself, no new one.
    p.streams[0]!.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.streams).toHaveLength(1);
    // Refused (closed for good): a new one after a moment, and again, waiting longer each time.
    p.streams[0]!.readyState = 2;
    p.streams[0]!.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(999);
    expect(p.streams).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(p.streams).toHaveLength(2);
    expect(p.streams[0]!.closed).toBe(true);
    p.streams[1]!.readyState = 2;
    p.streams[1]!.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(p.streams).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(p.streams).toHaveLength(3);
    // It's up: syncs to catch up, and the next refusal starts from the short pause again.
    const before = t.syncs;
    p.streams[2]!.dispatchEvent(new Event('ready'));
    await settle();
    expect(t.syncs).toBe(before + 1);
    p.streams[2]!.readyState = 2;
    p.streams[2]!.dispatchEvent(new Event('error'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(p.streams).toHaveLength(4);
    // Stopped: nothing opens any more.
    p.streams[3]!.readyState = 2;
    p.streams[3]!.dispatchEvent(new Event('error'));
    triggers.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(p.streams).toHaveLength(4);
  });
});
