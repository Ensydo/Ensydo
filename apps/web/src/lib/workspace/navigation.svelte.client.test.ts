import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Svelte's client build (vitest project `client`): when the URL is written over a router whose
// navigations land only when the test says so. As SvelteKit's: a newer one drops the one before.

type Entry = { url: URL; state: App.PageState };
type Going = { type: 'goto' | 'link'; path: string; state: App.PageState; done: () => void };
const router = $state({
  url: new URL('https://app.test/'),
  state: {} as App.PageState,
  going: null as Going | null,
});
const gotos: string[] = [];
/** The entries under the one shown, for `history.back()` */
const under: Entry[] = [];

function go(type: Going['type'], path: string, state: App.PageState = {}) {
  router.going?.done();
  return new Promise<void>((done) => (router.going = { type, path, state, done }));
}
/** The navigation on its way lands */
async function land() {
  const { going } = router;
  if (going) {
    router.url = new URL(going.path, router.url);
    router.state = going.state;
    flushSync();
    router.going = null;
    going.done();
  }
  await settle();
}
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    flushSync();
    await Promise.resolve();
  }
};

vi.mock('$app/state', () => ({
  page: {
    get url() {
      return router.url;
    },
    get state() {
      return router.state;
    },
  },
  navigating: {
    get type() {
      return router.going?.type ?? null;
    },
    get to() {
      return router.going;
    },
  },
}));
vi.mock('$app/paths', () => ({
  resolve: (_: string, { path }: { path: string }) => `/${path}`,
}));
vi.mock('$app/navigation', () => ({
  beforeNavigate: () => {},
  onNavigate: () => {},
  goto: (path: string, options: { replace: boolean; state: App.PageState }) => {
    gotos.push(path);
    if (!options.replace) under.push({ url: router.url, state: router.state });
    return go('goto', path, options.state);
  },
  pushState: (_: string, state: App.PageState) => {
    under.push({ url: router.url, state: router.state });
    router.state = state;
  },
}));
vi.mock('#lib/app.svelte.js', () => ({ app: { syncedOnce: true, sync: 'synced' } }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { warn: () => {} } }));
vi.mock('#lib/motion.svelte.js', () => ({ historyNudge: () => {} }));
vi.mock('./actions.svelte.js', () => ({ revealTask: () => {}, rowToMiddle: () => {} }));

const { Navigation } = await import('./navigation.svelte.js');
const { backEntry } = await import('../back.svelte.js');

const code = (id: string) => id;
/** An index of codes as the view has it: a new one with each read of the data */
const index = () => ({
  listCode: code,
  taskCode: code,
  filterCode: code,
  list: code,
  task: code,
  filter: code,
  listOf: () => undefined,
});
const lists = ['inbox', 'errands', 'work'].map((id) => ({ id, kind: 'list' }));

let stop = () => {};
function start() {
  let view = $state.raw({
    inbox: lists[0],
    lists,
    archivedLists: [],
    filters: [],
    listLayouts: {},
    links: index(),
  });
  const sel = $state({ selectedId: null as string | null });
  const ws = {
    data: {
      loaded: true,
      coldAll: true,
      get view() {
        return view;
      },
    },
    sel,
    shell: { phone: false, floatCard: false, expandedId: null },
  };
  const nav = new Navigation(ws as never);
  stop = $effect.root(() => nav.init());
  return {
    nav,
    sel,
    shell: ws.shell,
    /** The data is read again (an edit stored, a sync) */
    read: () => (view = { ...view, links: index() }),
  };
}

beforeEach(() => {
  router.url = new URL('https://app.test/');
  router.state = {};
  router.going = null;
  gotos.length = 0;
  under.length = 0;
  const events = new EventTarget();
  vi.stubGlobal('document', Object.assign(new EventTarget(), { documentElement: { dataset: {} } }));
  vi.stubGlobal('window', events);
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
  vi.stubGlobal('removeEventListener', events.removeEventListener.bind(events));
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

it.each([
  ['clicked', () => void go('link', '/anytime')],
  ['in a description', (nav: InstanceType<typeof Navigation>) => nav.goToLink('/anytime')],
])(
  'a link (%s) followed while a new view is on its way into the URL wins, though the data is read again (AGvzrtMO)',
  async (_, follow) => {
    const { nav, read } = start();
    await settle();
    nav.show('errands');
    await settle();
    expect(gotos).toEqual(['/l/errands']);
    follow(nav);
    await settle();
    const before = gotos.length;
    read();
    await settle();
    expect(gotos).toHaveLength(before);
    await land();
    expect(router.url.pathname).toBe('/anytime');
    expect(nav.chosen).toBe('anytime');
    await land();
    expect(router.url.pathname).toBe('/anytime');
  },
);

it('a view chosen in the app after the link was clicked wins over the link (AGvzrtMO)', async () => {
  const { nav } = start();
  await settle();
  void go('link', '/anytime');
  await settle();
  nav.show('work');
  await settle();
  await land();
  expect(router.url.pathname).toBe('/l/work');
  expect(nav.chosen).toBe('work');
});

it('a view chosen after a link in a description was followed wins too (AGvzrtMO)', async () => {
  const { nav } = start();
  await settle();
  nav.goToLink('/anytime');
  await settle();
  nav.show('work');
  await settle();
  await land();
  expect(router.url.pathname).toBe('/l/work');
  expect(nav.chosen).toBe('work');
});

it('a link that never lands leaves the URL to what is open (AGvzrtMO)', async () => {
  const { nav } = start();
  await settle();
  nav.show('errands');
  await settle();
  void go('link', '/anytime');
  await settle();
  router.going = null;
  await settle();
  await land();
  expect(router.url.pathname).toBe('/l/errands');
  expect(nav.chosen).toBe('errands');
});

it.each([
  ['clicked', () => void go('link', '/anytime')],
  ['in a description', (nav: InstanceType<typeof Navigation>) => nav.goToLink('/anytime')],
])(
  'a second link (%s) followed before the first has ended wins over the view chosen between them (AGvzrtMO)',
  async (_, follow) => {
    const { nav, read } = start();
    await settle();
    nav.goToLink('/l/errands');
    flushSync();
    nav.show('work');
    follow(nav);
    read();
    await settle();
    await land();
    await land();
    expect(router.url.pathname).toBe('/anytime');
    expect(nav.chosen).toBe('anytime');
  },
);

describe("a phone's task with a sheet open on it, each an entry of its own (AGvzrtMO)", () => {
  let backs = 0;
  /** The entries gone back from, for `history.go(1)` */
  const over: Entry[] = [];
  const back = (n = 1) => {
    if (n > 0) backs++;
    setTimeout(() => {
      const [from, to, k] = n > 0 ? [under, over, n] : [over, under, -n];
      for (let i = 0; i < k && from.length; i++) {
        to.push({ url: router.url, state: router.state });
        Object.assign(router, from.pop());
      }
      window.dispatchEvent(new Event('popstate'));
    });
  };
  const below = () => under.map(({ url }) => url.pathname);
  const shows = (path: string) =>
    vi.waitFor(() => {
      flushSync();
      expect(router.url.pathname).toBe(path);
      expect(router.state.layers).toBeUndefined();
    });

  async function sheetOnTask(close: (outside: boolean) => unknown = () => {}) {
    backs = 0;
    over.length = 0;
    vi.stubGlobal('history', { back: () => back(), go: (n: number) => back(-n) });
    vi.stubGlobal('location', {
      get pathname() {
        return router.url.pathname;
      },
    });
    const app = start();
    app.shell.phone = true;
    await settle();
    app.nav.show('errands');
    await settle();
    await land();
    app.sel.selectedId = 'plants';
    await settle();
    await land();
    expect(router.url.pathname).toBe('/l/errands/t/plants');
    const leave = backEntry(close);
    await settle();
    expect(router.state).toMatchObject({ sheet: true, layers: [expect.any(Number)] });
    expect(below()).toEqual(['/', '/l/errands', '/l/errands/t/plants']);
    return { ...app, leave };
  }

  it('closed right after the sheet, it leaves both, though the data is read again meanwhile', async () => {
    const { leave, sel, read } = await sheetOnTask();
    leave();
    sel.selectedId = null;
    flushSync();
    read();
    await settle();
    // The sheet's Back only comes a task later: until then the task's, too.
    expect(backs).toBe(0);
    await shows('/l/errands');
    expect(backs).toBe(2);
    expect(below()).toEqual(['/']);
  });

  it.each([1, 2])(
    "closed after a Forward onto %i closed sheets' entries, it leaves them and its own (r9nipAjU)",
    async (sheets) => {
      const { leave, sel } = await sheetOnTask();
      const leaves = [leave];
      for (let i = 1; i < sheets; i++) {
        leaves.push(backEntry(() => {}));
        await settle();
      }
      for (const one of leaves.reverse()) one();
      await shows('/l/errands/t/plants');
      back(-sheets);
      await vi.waitFor(() => expect(router.state.layers).toHaveLength(sheets));
      await settle();
      sel.selectedId = null;
      await settle();
      await shows('/l/errands');
      expect(router.state.sheet).toBeUndefined();
      expect(below()).toEqual(['/']);
    },
  );

  it('another task opened right after takes its place, and Back comes to the list', async () => {
    const { leave, sel } = await sheetOnTask();
    leave();
    sel.selectedId = null;
    flushSync();
    sel.selectedId = 'cactus';
    await settle();
    await vi.waitFor(() => expect(backs).toBe(1));
    await vi.waitFor(async () => {
      await land();
      expect(router.url.pathname).toBe('/l/errands/t/cactus');
    });
    expect(below()).toEqual(['/', '/l/errands']);
    expect(router.state).toEqual({ sheet: true });
  });

  it('opened by a link, it leaves no entry of its own under the list', async () => {
    const { leave, sel } = await sheetOnTask();
    router.state = { ...router.state, linked: 1 };
    under.at(-1)!.state = { sheet: true, linked: 1 };
    leave();
    sel.selectedId = null;
    await settle();
    await vi.waitFor(async () => {
      await land();
      expect(router.url.pathname).toBe('/l/errands');
    });
    expect(below()).toEqual(['/', '/l/errands']);
  });

  it('closed under a sheet that stays open, it is left once Back closes the sheet', async () => {
    const { sel } = await sheetOnTask();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    sel.selectedId = null;
    flushSync();
    await new Promise((resolve) => setTimeout(resolve, 60));
    flushSync();
    expect(backs).toBe(0);
    expect(router.url.pathname).toBe('/l/errands/t/plants');
    // (Waiting costs nothing: it doesn't look again and again.)
    expect(timers.mock.calls.length).toBeLessThan(5);
    timers.mockRestore();
    back();
    await shows('/l/errands');
    expect(backs).toBe(2);
    expect(below()).toEqual(['/']);
  });

  it('closed under a search that stays open after a Back, it waits until that is closed', async () => {
    const outside: boolean[] = [];
    const { leave, sel } = await sheetOnTask((other) => {
      outside.push(other);
      return other ? undefined : 'stay';
    });
    sel.selectedId = null;
    await settle();
    back();
    const wait = async () => {
      for (let i = 0; i < 20; i++) {
        flushSync();
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
    };
    await wait();
    // Forward on its own entry again, and not closed by a Back meant for the task.
    expect(outside).toEqual([false]);
    expect(router.state.layers).toHaveLength(1);
    expect(backs).toBe(1);
    leave();
    await shows('/l/errands');
    expect(backs).toBe(3);
    expect(below()).toEqual(['/']);
  });
});
