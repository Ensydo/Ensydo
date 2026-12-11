import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ diagnostics: false }));
vi.mock('$app/env', () => ({ version: 'test' }));
vi.mock('./native/platform', () => ({ isDesktop: false, isExtension: false, isNative: false }));
vi.mock('./report', () => ({
  apiUrl: (path: string) => `http://app.test${path}`,
  wanted: () => state.diagnostics,
}));

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

let local: ReturnType<typeof memory>;
let session: ReturnType<typeof memory>;
const fetched: { url: string; init: RequestInit }[] = [];

beforeEach(() => {
  local = memory();
  session = memory();
  fetched.length = 0;
  state.diagnostics = false;
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('location', { pathname: '/l/AbCdEfGh' });
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      fetched.push({ url, init });
      return Promise.resolve(new Response(null, { status: 204 }));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const { askedReports, flushAskedReports } = await import('./asked-report.svelte');
const { offerReport, withdrawReport } = await import('./asked-report-hook');

afterEach(() => askedReports.dismiss());

describe('asking', () => {
  it('an error offered through the hook becomes the pending question', () => {
    offerReport('crash', 'list', new TypeError('x is undefined'));
    expect(askedReports.pending).toMatchObject({
      source: 'crash',
      where: 'list',
      screen: '/l/:id',
    });
  });

  it('never with diagnostics on, or after Don’t ask again', () => {
    state.diagnostics = true;
    offerReport('crash', 'list', new Error('a'));
    expect(askedReports.pending).toBeNull();
    state.diagnostics = false;
    local.setItem('ensydo:ask-reports', 'false');
    offerReport('crash', 'list', new Error('a'));
    expect(askedReports.pending).toBeNull();
  });

  it('the same kind asks once a session, whatever the answer', () => {
    // Thrown from the same line: the same kind, whatever the message.
    const bug = (value: string) => new Error(value);
    offerReport('crash', 'list', bug('a'));
    askedReports.dismiss();
    offerReport('crash', 'list', bug('b'));
    expect(askedReports.pending).toBeNull();
    // Thrown elsewhere: another kind, asked.
    offerReport('crash', 'list', new Error('c'));
    expect(askedReports.pending).not.toBeNull();
  });

  it('while the sheet asks, a later error waits; without it, a newer one takes its place', () => {
    offerReport('banner', 'save');
    askedReports.open();
    offerReport('crash', 'list', new Error('a'));
    expect(askedReports.pending?.source).toBe('banner');
    askedReports.dismiss();
    offerReport('banner', 'read');
    offerReport('crash', 'card', new Error('b'));
    expect(askedReports.pending?.where).toBe('card');
  });

  it("closing the toast leaves a banner's question, and the other way round", () => {
    offerReport('banner', 'save');
    askedReports.dismiss('toast');
    expect(askedReports.pending?.where).toBe('save');
    askedReports.dismiss('banner');
    expect(askedReports.pending).toBeNull();
    offerReport('crash', 'list', new Error('a'));
    askedReports.dismiss('banner');
    expect(askedReports.pending?.where).toBe('list');
  });

  it('a banner the app takes away takes its question with it', () => {
    offerReport('banner', 'attach:Kontoauszug.pdf');
    withdrawReport('read');
    expect(askedReports.pending).not.toBeNull();
    withdrawReport('attach:Kontoauszug.pdf');
    expect(askedReports.pending).toBeNull();
  });
});

describe('Always send crash reports (pYYOGHqD)', () => {
  it('sends the report at once, without the question, once per kind', async () => {
    local.setItem('ensydo:always-reports', 'true');
    // The same error twice (a kind is its message and where it was thrown).
    const err = new Error('a');
    offerReport('crash', 'list', err);
    expect(askedReports.pending).toBeNull();
    await flushAskedReports();
    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.url).toBe('http://app.test/api/problem-reports');
    expect(fetched[0]!.init.credentials).toBe('omit');
    offerReport('crash', 'list', err);
    await flushAskedReports();
    expect(fetched).toHaveLength(1);
  });

  it('asks as before while it is off', async () => {
    offerReport('crash', 'list', new Error('a'));
    expect(askedReports.pending).not.toBeNull();
    await flushAskedReports();
    expect(fetched).toHaveLength(0);
  });
});

describe('sending', () => {
  it('Send posts that one report, without a session or cookie, and forgets it', async () => {
    offerReport('crash', 'list', new Error('a'));
    expect(askedReports.send()).toBe(true);
    await flushAskedReports();
    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.url).toBe('http://app.test/api/problem-reports');
    expect(fetched[0]!.init.credentials).toBe('omit');
    expect(fetched[0]!.init.headers).toEqual({ 'content-type': 'application/json' });
    const body = JSON.parse(fetched[0]!.init.body as string) as { reports: { where: string }[] };
    expect(body.reports.map((r) => r.where)).toEqual(['list']);
    expect(local.getItem('ensydo:asked-report-queue')).toBeNull();
    // Nothing pending: a second Send sends nothing.
    expect(askedReports.send()).toBe(false);
  });

  it('Not now sends nothing', async () => {
    offerReport('crash', 'list', new Error('a'));
    askedReports.dismiss();
    await flushAskedReports();
    expect(fetched).toEqual([]);
  });
});
