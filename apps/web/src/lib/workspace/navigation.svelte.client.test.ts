import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Svelte's client build (vitest project `client`): when the URL is written over a router whose
// navigations land only when the test says so. As SvelteKit's: a newer one drops the one before.

type Going = { type: 'goto' | 'link'; path: string; done: () => void };
const router = $state({
  url: new URL('https://app.test/'),
  going: null as Going | null,
});
const gotos: string[] = [];

function go(type: Going['type'], path: string) {
  router.going?.done();
  return new Promise<void>((done) => (router.going = { type, path, done }));
}
/** The navigation on its way lands */
async function land() {
  const { going } = router;
  if (going) {
    router.url = new URL(going.path, router.url);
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
    state: {},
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
  goto: (path: string) => {
    gotos.push(path);
    return go('goto', path);
  },
}));
vi.mock('#lib/app.svelte.js', () => ({ app: { syncedOnce: true, sync: 'synced' } }));
vi.mock('#lib/feedback.svelte.js', () => ({ feedback: { warn: () => {} } }));
vi.mock('#lib/motion.svelte.js', () => ({ historyNudge: () => {} }));
vi.mock('./actions.svelte.js', () => ({ revealTask: () => {}, rowToMiddle: () => {} }));

const { Navigation } = await import('./navigation.svelte.js');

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
  const ws = {
    data: {
      loaded: true,
      coldAll: true,
      get view() {
        return view;
      },
    },
    sel: { selectedId: null },
    shell: { phone: false, floatCard: false, expandedId: null },
  };
  const nav = new Navigation(ws as never);
  stop = $effect.root(() => nav.init());
  return {
    nav,
    /** The data is read again (an edit stored, a sync) */
    read: () => (view = { ...view, links: index() }),
  };
}

beforeEach(() => {
  router.url = new URL('https://app.test/');
  router.going = null;
  gotos.length = 0;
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
