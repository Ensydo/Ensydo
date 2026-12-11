import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The server's plans, and what the banners were handed */
const t = vi.hoisted(() => ({
  billing: {
    sells: true,
    offer: null as null | {
      trialDays?: number;
      prices: { id: string; amount: number; currency: string }[];
    },
    load: () => Promise.resolve(),
  },
  warned: [] as { key: string; action?: { run: () => void } }[],
  sink: false,
  spans: [] as { name: string; at: number; attributes: Record<string, unknown> }[],
}));
vi.mock('./telemetry-span', () => ({
  spanSinkOn: () => t.sink,
  traceSpan: (name: string, at: number, attributes: Record<string, unknown>) =>
    void (t.sink && t.spans.push({ name, at, attributes })),
}));
vi.mock('./billing.svelte', () => ({
  billing: t.billing,
  formatPrice: (p: { amount: number }) => `${p.amount}\u202f€`,
}));
vi.mock('./feedback.svelte', () => ({
  feedback: { warn: (w: (typeof t.warned)[number]) => void t.warned.push(w), clear: () => {} },
}));
vi.mock('./api', () => ({}));
vi.mock('./native/platform', () => ({ isDesktop: false, isExtension: false, isNative: false }));
const local = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => local.get(k) ?? null,
  setItem: (k: string, v: string) => void local.set(k, v),
  removeItem: (k: string) => void local.delete(k),
});
const session = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => session.get(k) ?? null,
  setItem: (k: string, v: string) => void session.set(k, v),
  removeItem: (k: string) => void session.delete(k),
});
/** The address bar */
const loc = { pathname: '/', search: '', hash: '' };
vi.stubGlobal('location', loc);
vi.stubGlobal('history', {
  state: null,
  replaceState: (_: unknown, __: string, url: string) => {
    const u = new URL(url, 'https://app.ensydo.com');
    Object.assign(loc, { pathname: u.pathname, search: u.search, hash: u.hash });
  },
});

const {
  actOnSyncLink,
  flushFunnel,
  funnel,
  FUNNEL_KEY,
  offerButton,
  offeredTrial,
  offerSyncAfterRestore,
  offerTrialOnce,
  syncFlow,
  syncOffered,
  takeSyncLink,
} = await import('./sync-flow.svelte');

const prices = [
  { id: 'month', amount: 4, currency: 'EUR' },
  { id: 'year', amount: 40, currency: 'EUR' },
];

beforeEach(() => {
  t.billing.sells = true;
  t.billing.offer = { trialDays: 14, prices };
  t.warned = [];
  syncFlow.start = false;
  session.clear();
  local.clear();
  t.sink = false;
  t.spans = [];
});

describe('syncOffered', () => {
  it('needs a server that sells plans', () => {
    expect(syncOffered()).toBe(true);
    t.billing.offer = null;
    expect(syncOffered()).toBe(false);
  });

  it('in the Play build only while the server gives a trial (nothing to pay in the app)', () => {
    t.billing.sells = false;
    expect(syncOffered()).toBe(true);
    t.billing.offer = { trialDays: 0, prices };
    expect(syncOffered()).toBe(false);
    t.billing.offer = { prices };
    expect(syncOffered()).toBe(false);
  });
});

describe('offerButton', () => {
  it('offers the free days with the price under it, the price alone without a trial', () => {
    const trial = offerButton('Start syncing');
    expect(trial.label).toMatch(/^Start syncing · 14 days free$/);
    expect(trial.then).toMatch(/4\u202f€/);
    t.billing.offer = { trialDays: 0, prices };
    const paid = offerButton('Start syncing');
    expect(paid.label).toMatch(/^Start syncing · 4\u202f€ \/ month$/);
    expect(paid.then).toBeNull();
  });

  it('names no price in the Play build', () => {
    t.billing.sells = false;
    const trial = offerButton('Start syncing');
    expect(trial.label).toMatch(/^Start syncing · 14 days free$/);
    expect(trial.then).toBeNull();
    t.billing.offer = { trialDays: 0, prices };
    expect(offerButton('Start syncing')).toEqual({ label: 'Start syncing', then: null });
  });

  it("names no price it doesn't know (local mode before a way in opened, no billing)", () => {
    t.billing.offer = undefined as never;
    expect(offerButton('Sync my devices')).toEqual({ label: 'Sync my devices', then: null });
    t.billing.offer = null;
    expect(offerButton('Sync my devices')).toEqual({ label: 'Sync my devices', then: null });
  });
});

describe('the website link (/?sync)', () => {
  /** The app: Get started makes the local profile */
  const start = () => {
    const app = {
      screen: 'start',
      local: false,
      getStarted: vi.fn(async () => {
        app.screen = 'ready';
        app.local = true;
      }),
    };
    return app;
  };

  it('is taken off the address, keeping the rest', () => {
    Object.assign(loc, { pathname: '/inbox', search: '?a=1&sync', hash: '#x' });
    expect(takeSyncLink()).toBe(true);
    expect(loc).toMatchObject({ pathname: '/inbox', search: '?a=1', hash: '#x' });
  });

  it('on the start screen makes the local profile, then opens step 1, once', async () => {
    Object.assign(loc, { search: '?sync' });
    takeSyncLink();
    const app = start();
    expect(await actOnSyncLink(app)).toBe(true);
    expect(app.getStarted).toHaveBeenCalledOnce();
    expect(syncFlow.start).toBe(true);
    expect(session.get('ensydo:sync-entry')).toBe('site');
    syncFlow.start = false;
    await actOnSyncLink(app);
    expect(app.getStarted).toHaveBeenCalledOnce();
    expect(syncFlow.start).toBe(false);
  });

  it('opens step 1 in local mode, nothing when signed in or where sync is not for sale', async () => {
    Object.assign(loc, { search: '?sync' });
    takeSyncLink();
    expect(await actOnSyncLink({ ...start(), screen: 'ready', local: false })).toBe(true);
    expect(syncFlow.start).toBe(false);

    Object.assign(loc, { search: '?sync' });
    takeSyncLink();
    t.billing.offer = null;
    const app = start();
    expect(await actOnSyncLink(app)).toBe(true);
    expect(app.getStarted).not.toHaveBeenCalled();

    Object.assign(loc, { search: '?sync' });
    takeSyncLink();
    t.billing.offer = { trialDays: 14, prices };
    // Still loading: tried again later.
    expect(await actOnSyncLink({ ...start(), screen: 'loading' })).toBe(false);
    expect(await actOnSyncLink({ ...start(), screen: 'ready', local: true })).toBe(true);
    expect(syncFlow.start).toBe(true);
  });
});

describe('the website link, raced', () => {
  it('does nothing more when Get started was tapped while the plans loaded', async () => {
    Object.assign(loc, { search: '?sync' });
    takeSyncLink();
    let answer!: () => void;
    t.billing.load = () => new Promise<void>((r) => (answer = r));
    const app = { screen: 'start', local: false, getStarted: vi.fn(async () => {}) };
    const acting = actOnSyncLink(app);
    // Get started by hand: local mode is there when the plans come.
    Object.assign(app, { screen: 'ready', local: true });
    answer();
    expect(await acting).toBe(true);
    expect(app.getStarted).not.toHaveBeenCalled();
    expect(syncFlow.start).toBe(true);
    t.billing.load = () => Promise.resolve();
  });

  it("opens no flow when the local profile couldn't be made", async () => {
    Object.assign(loc, { search: '?sync' });
    takeSyncLink();
    const app = {
      screen: 'start',
      local: false,
      getStarted: vi.fn(async () => void (app.screen = 'error')),
    };
    expect(await actOnSyncLink(app)).toBe(true);
    expect(syncFlow.start).toBe(false);
  });
});

describe('funnel (Z2BjxUrE)', () => {
  it('keeps local mode steps on the device and sends them once the account has diagnostics on', () => {
    funnel('shown', { entry: 'get-started', tasks: 3, days: 1 });
    funnel('shown', { entry: 'get-started', tasks: 4, days: 1 });
    funnel('start', { entry: 'get-started' });
    expect(t.spans).toEqual([]);
    expect(JSON.parse(local.get(FUNNEL_KEY)!)).toHaveLength(2);
    t.sink = true;
    flushFunnel();
    expect(t.spans.map((s) => s.attributes.step)).toEqual(['shown', 'start']);
    expect(t.spans[0]!.attributes).toEqual({
      step: 'shown',
      platform: 'web',
      entry: 'get-started',
      tasks: 3,
      days: 1,
    });
    expect(local.has(FUNNEL_KEY)).toBe(false);
  });

  it('drops them when the account has diagnostics off: nothing sent', () => {
    funnel('only-here', { tasks: 12, days: 0 });
    flushFunnel();
    expect(t.spans).toEqual([]);
    expect(local.has(FUNNEL_KEY)).toBe(false);
    // "Sync is on" is never kept: the account's setting decides at once.
    funnel('done', { entry: 'share', kind: 'computer' });
    expect(local.has(FUNNEL_KEY)).toBe(false);
  });
});

describe('offerSyncAfterRestore', () => {
  it('offers sync once where it is for sale, and its button opens step 1', async () => {
    await offerSyncAfterRestore();
    expect(t.warned).toHaveLength(1);
    t.warned[0]!.action!.run();
    expect(syncFlow.start).toBe(true);
    expect(session.get('ensydo:sync-entry')).toBe('restore');
    // A server that sells nothing: no offer.
    t.billing.offer = null;
    await offerSyncAfterRestore();
    expect(t.warned).toHaveLength(1);
  });
});

describe('offerTrialOnce (T0GEFYhj)', () => {
  const me = { id: 'ann', plan: null, trialOpen: true };
  beforeEach(() => {
    syncFlow.offer = null;
    syncFlow.done = null;
  });

  it('offers the trial once per account on this device, counted once it shows', () => {
    expect(offerTrialOnce(me, false)).toBe(true);
    expect(syncFlow.offer).toBe('offer');
    // Not shown yet (a reload first): offered again.
    syncFlow.offer = null;
    expect(offerTrialOnce(me, false)).toBe(true);
    offeredTrial('ann', 'offer');
    syncFlow.offer = null;
    expect(offerTrialOnce(me, false)).toBe(false);
    // Another account on this device: its own.
    expect(offerTrialOnce({ ...me, id: 'bob' }, false)).toBe(true);
  });

  it('waits for the move and the rest of the flow, and needs a trial to start', () => {
    expect(offerTrialOnce(me, true)).toBe(false);
    syncFlow.done = { until: null };
    expect(offerTrialOnce(me, false)).toBe(false);
    syncFlow.done = null;
    expect(offerTrialOnce({ ...me, trialOpen: false }, false)).toBe(false);
    t.billing.offer = { trialDays: 0, prices };
    expect(offerTrialOnce(me, false)).toBe(false);
    t.billing.offer = { trialDays: 14, prices };
    expect(offerTrialOnce(me, false)).toBe(true);
  });
});
