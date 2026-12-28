import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A browser history in miniature: entries with SvelteKit's page.state, Back landing later. */
const h = vi.hoisted(() => {
  const page = { state: {} as App.PageState };
  const entries: App.PageState[] = [{}];
  let index = 0;
  const events = new EventTarget();
  const moves: number[] = [];
  const go = (n: number) => {
    moves.push(n);
    // Lands a moment later, as in a browser (later still on a busy phone).
    setTimeout(() => {
      index = Math.max(0, index + n);
      page.state = entries[index]!;
      events.dispatchEvent(new Event('popstate'));
    }, 20);
  };
  return {
    page,
    entries,
    events,
    moves,
    go,
    pushState: (_url: string, state: App.PageState) => {
      entries.splice(index + 1, Infinity, state);
      index++;
      page.state = state;
    },
    reset() {
      entries.splice(0, Infinity, {});
      index = 0;
      page.state = {};
      moves.length = 0;
    },
    get index() {
      return index;
    },
  };
});

vi.mock('$app/state', () => ({ page: h.page, navigating: { to: null } }));
vi.mock('$app/navigation', () => ({ pushState: h.pushState, goto: async () => {} }));

import { backEntry, closeLayers, closingUp, inPlace, landed } from './back.svelte.js';

/** Once a layer's entry is pushed (after the effects of the moment it opened in) */
const opened = () => Promise.resolve();
const settle = async () => {
  await vi.advanceTimersByTimeAsync(200);
  await landed();
};

beforeEach(() => {
  vi.useFakeTimers();
  h.reset();
  vi.stubGlobal('history', { back: () => h.go(-1), go: (n: number) => h.go(n) });
  vi.stubGlobal('addEventListener', h.events.addEventListener.bind(h.events));
  vi.stubGlobal('removeEventListener', h.events.removeEventListener.bind(h.events));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a layer closing as closeLayers runs (the drawer, a notification tapped)', () => {
  it('leaves its entry once when it closed in the same moment', async () => {
    h.pushState('', { layers: [] });
    const leave = backEntry(() => {});
    await opened();
    expect(h.index).toBe(2);
    // The drawer closes (Sidebar: a notification came in), then the notification closes the layers.
    leave();
    const done = closeLayers();
    await settle();
    await done;
    expect(h.moves).toEqual([-1]);
    expect(h.index).toBe(1);
  });

  it('leaves its entry once when its own Back is already on its way', async () => {
    h.pushState('', { layers: [] });
    const leave = backEntry(() => {});
    await opened();
    leave();
    // Its Back has started, not landed yet.
    await vi.advanceTimersByTimeAsync(1);
    expect(h.moves).toEqual([-1]);
    const done = closeLayers();
    await settle();
    await done;
    expect(h.moves).toEqual([-1]);
    expect(h.index).toBe(1);
  });

  it('still leaves every entry when nothing else is going back', async () => {
    h.pushState('', { layers: [] });
    backEntry(() => {});
    backEntry(() => {});
    await opened();
    expect(h.index).toBe(3);
    const done = closeLayers();
    await settle();
    await done;
    expect(h.moves).toEqual([-2]);
    expect(h.index).toBe(1);
  });
});

describe('data-backing (for tests: a page load meanwhile is cancelled by the Back)', () => {
  it('marks <html> from the close until the Back that leaves its entry has landed', async () => {
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal('document', { documentElement: root });
    h.pushState('', { layers: [] });
    const leave = backEntry(() => {});
    await opened();
    expect(root.dataset).not.toHaveProperty('backing');
    leave();
    // The Back comes a task later: already marked.
    expect(root.dataset.backing).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(h.moves).toEqual([-1]);
    expect(root.dataset.backing).toBe('');
    await settle();
    expect(root.dataset).not.toHaveProperty('backing');
  });

  it('lets go when the entry was already gone, with no Back', async () => {
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal('document', { documentElement: root });
    h.pushState('', { layers: [] });
    const leave = backEntry(() => {});
    await opened();
    h.pushState('', { layers: [] });
    leave();
    await settle();
    expect(h.moves).toEqual([]);
    expect(root.dataset).not.toHaveProperty('backing');
  });
});

describe("a sheet whose item opens another (a phone's ⋯ → View, ws38nyWK)", () => {
  for (const order of ['closed first', 'opened first'] as const)
    it(`leaves the menu's entry and puts the new one in its place (${order})`, async () => {
      const menu = backEntry(() => {});
      await opened();
      expect(h.index).toBe(1);
      // In one moment: the menu closes and the view's sheet opens.
      let view: () => void;
      if (order === 'closed first') {
        menu();
        view = backEntry(() => {});
      } else {
        view = backEntry(() => {});
        menu();
      }
      await settle();
      await vi.advanceTimersByTimeAsync(200);
      await landed();
      expect(h.moves).toEqual([-1]);
      expect(h.index).toBe(1);
      expect(h.page.state.layers).toHaveLength(1);
      // The view's sheet closes: nothing is left over.
      view();
      await settle();
      expect(h.index).toBe(0);
      expect(h.page.state.layers ?? []).toHaveLength(0);
    });
});

describe('a submenu sheet and its menu closing together as a pick opens something', () => {
  it('leaves both entries in one Back, before the new layer takes its own', async () => {
    const menu = backEntry(() => {});
    const sub = backEntry(() => {});
    await opened();
    expect(h.index).toBe(2);
    sub();
    menu();
    backEntry(() => {});
    await settle();
    await vi.advanceTimersByTimeAsync(200);
    await landed();
    expect(h.moves).toEqual([-2]);
    expect(h.index).toBe(1);
    expect(h.page.state.layers).toHaveLength(1);
  });
});

describe('a late entry (pushed once the layer’s first frame is drawn, yuIfXSys)', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => setTimeout(() => f(0), 16));
  });

  it('pushes after the frame, marking <html> with data-pushing until then', async () => {
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal('document', { documentElement: root });
    const closed = vi.fn();
    backEntry(closed, true);
    await opened();
    // Not in the moment it opened: SvelteKit's pushState would read the page's styles there.
    expect(h.index).toBe(0);
    expect(root.dataset.pushing).toBe('');
    await vi.advanceTimersByTimeAsync(20);
    expect(h.index).toBe(1);
    expect(h.page.state.layers).toHaveLength(1);
    expect(root.dataset).not.toHaveProperty('pushing');
    // Back closes it, as an entry pushed at once.
    history.back();
    await settle();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('closed in the app before its frame: pushes nothing, goes back nowhere', async () => {
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal('document', { documentElement: root });
    const leave = backEntry(() => {}, true);
    await opened();
    leave();
    await settle();
    expect(h.index).toBe(0);
    expect(h.moves).toEqual([]);
    expect(root.dataset).not.toHaveProperty('pushing');
  });
});

describe('something opened as Settings closes from one of its pages (the sync flow’s step 1)', () => {
  it('gets its entry once they have closed and their URL is written, marked until then (xDzlhfj8)', async () => {
    const root = { dataset: {} as Record<string, string> };
    vi.stubGlobal('document', { documentElement: root });
    const page = backEntry(() => {});
    await opened();
    const steps: string[] = [];
    const push = vi.spyOn(h.entries, 'splice').mockImplementation((...a) => {
      steps.push('entry');
      return Array.prototype.splice.apply(h.entries, a as never);
    });
    // One tap: the page's entry goes first, then Settings close and their URL is written.
    page();
    closingUp(
      landed().then(async () => {
        await new Promise((done) => setTimeout(done, 40));
        steps.push('closed');
        void inPlace('/').then(() => steps.push('url'));
      }),
    );
    const back = vi.fn();
    backEntry(back, false, false);
    await opened();
    expect(root.dataset.pushing).toBe('');
    await settle();
    await settle();
    expect(steps).toEqual(['closed', 'url', 'entry']);
    expect(root.dataset).not.toHaveProperty('pushing');
    push.mockRestore();
    // Its own Back closes it.
    history.back();
    await settle();
    expect(back).toHaveBeenCalledOnce();
  });
});
