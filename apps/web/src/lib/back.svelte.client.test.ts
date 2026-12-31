import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Svelte's client build (vitest project `client`): what Back closes, in which order, for each kind
// of layer (`closeOnBack`, `backEntry`, `screenEntry`, `closeOnOutside`). Over a browser history in
// miniature.

import {
  backEntry,
  closeLayers,
  closeOnBack,
  closeOnOutside,
  navigationBegins,
  onLayer,
  screenEntry,
} from './back.svelte.js';

const h = vi.hoisted(() => ({
  page: { state: {} as App.PageState },
  entries: [{}] as App.PageState[],
  index: 0,
  events: new EventTarget(),
}));
vi.mock('$app/state', () => ({ page: h.page, navigating: { to: null } }));
vi.mock('$app/navigation', () => ({
  pushState: (_url: string, state: App.PageState) => {
    h.entries.splice(h.index + 1, Infinity, state);
    h.index++;
    h.page.state = state;
  },
  goto: async () => {},
}));

const go = (n: number) =>
  setTimeout(() => {
    // (Nothing that far ahead: the browser does nothing.)
    if (h.index + n >= h.entries.length) return;
    h.index = Math.max(0, h.index + n);
    h.page.state = h.entries[h.index]!;
    h.events.dispatchEvent(new Event('popstate'));
  }, 20);

let stop: (() => void)[] = [];
/** Runs a component's script part, its effects too */
function mount(script: () => void) {
  stop.push($effect.root(script));
  flushSync();
}
const settle = async () => {
  flushSync();
  await vi.advanceTimersByTimeAsync(200);
  flushSync();
};
/** The browser's Back button (a phone's Back gesture) */
async function back() {
  go(-1);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  h.entries.splice(0, Infinity, {});
  h.index = 0;
  h.page.state = {};
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('history', { back: () => go(-1), go });
  vi.stubGlobal('addEventListener', h.events.addEventListener.bind(h.events));
  vi.stubGlobal('removeEventListener', h.events.removeEventListener.bind(h.events));
});
afterEach(async () => {
  for (const s of stop) s();
  stop = [];
  // (The closed ones' Back landed on the fake timers: a failed test leaves the next one nothing.)
  await vi.advanceTimersByTimeAsync(1100);
  void closeLayers(false);
  await vi.advanceTimersByTimeAsync(1100);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Back', () => {
  // Chrome's Back skips every entry of a page that added one without a tap or key (tC557qOX).
  it('a layer that stays comes back to its own entry, none is added', async () => {
    h.entries.push({});
    h.index = 1;
    let keyboard = true;
    const closed = vi.fn();
    backEntry((outside) => {
      if (keyboard && !outside) return 'stay';
      closed(outside);
    });
    await settle();
    const own = h.entries[2];

    await back();
    expect(closed).not.toHaveBeenCalled();
    expect(h.index).toBe(2);
    expect(h.entries).toHaveLength(3);
    expect(h.entries[2]).toBe(own);
    expect(onLayer()).toBe(true);

    keyboard = false;
    await back();
    expect(closed).toHaveBeenCalledExactlyOnceWith(false);
    expect(h.index).toBe(1);
    expect(onLayer()).toBe(false);
  });

  it('a layer that stays is closed when another Back came meanwhile, on its page', async () => {
    h.entries.push({}, {});
    h.index = 2;
    const closed = vi.fn();
    backEntry((outside) => {
      if (!outside) return 'stay';
      closed(outside);
    });
    await settle();
    expect(h.index).toBe(3);

    go(-1);
    // (Lands before the way forward again does)
    await vi.advanceTimersByTimeAsync(10);
    go(-1);
    await settle();
    expect(closed).toHaveBeenCalledExactlyOnceWith(true);
    expect(h.index).toBe(2);
    expect(onLayer()).toBe(false);
  });

  it('a dialog that stays keeps its entry: Back goes a step back in it, then closes it', async () => {
    h.entries.push({});
    h.index = 1;
    const dialog = $state({ open: true, step: 2 });
    mount(() =>
      closeOnBack(
        () => dialog.open,
        (outside) => {
          if (!outside && dialog.step > 1) {
            dialog.step--;
            return 'stay';
          }
          dialog.open = false;
        },
      ),
    );
    await settle();
    expect(h.index).toBe(2);

    await back();
    expect(dialog).toEqual({ open: true, step: 1 });
    expect(h.index).toBe(2);
    expect(h.entries).toHaveLength(3);

    await back();
    expect(dialog.open).toBe(false);
    expect(h.index).toBe(1);
    expect(onLayer()).toBe(false);
  });

  it('closed from outside, a dialog in its steps closes too', async () => {
    const dialog = $state({ open: true });
    mount(() =>
      closeOnBack(
        () => dialog.open,
        (outside) => {
          if (!outside) return 'stay';
          dialog.open = false;
        },
      ),
    );
    await settle();
    void closeLayers(false);
    await settle();
    expect(dialog.open).toBe(false);
    expect(onLayer()).toBe(false);
  });

  it('a dialog that never closes keeps an entry, after quick Backs and what closes every layer', async () => {
    h.entries.push({}, {}, {});
    h.index = 3;
    const settings = $state({ open: true });
    mount(() => {
      closeOnBack(
        () => settings.open,
        () => (settings.open = false),
      );
    });
    await settle();
    mount(() =>
      closeOnBack(
        () => true,
        () => 'stay',
      ),
    );
    await settle();
    expect(h.index).toBe(5);

    // The second before the first has come back to its entry
    go(-1);
    await vi.advanceTimersByTimeAsync(30);
    go(-1);
    await settle();
    await settle();
    expect(onLayer()).toBe(true);
    expect(h.index).toBeGreaterThan(3);

    // A notification: what's under it closes, it stays and Back still doesn't leave the page.
    void closeLayers();
    await settle();
    await settle();
    expect(settings.open).toBe(false);
    expect([onLayer(), h.index]).toEqual([true, 4]);
    await back();
    await settle();
    expect([onLayer(), h.index]).toEqual([true, 4]);
  });

  it('closes the open layers one by one, the newest first, then goes back a page', async () => {
    // The page before, then the one shown
    h.entries.push({});
    h.index = 1;
    const open = $state({ card: true, sheet: false, viewer: true });
    mount(() => {
      closeOnBack(
        () => open.card,
        () => (open.card = false),
      );
      closeOnBack(
        () => open.sheet,
        () => (open.sheet = false),
      );
    });
    await settle();
    open.sheet = true;
    await settle();
    backEntry(() => (open.viewer = false));
    await settle();
    expect(h.index).toBe(4);

    await back();
    expect(open).toEqual({ card: true, sheet: true, viewer: false });
    await back();
    expect(open).toEqual({ card: true, sheet: false, viewer: false });
    await back();
    expect(open.card).toBe(false);
    expect(h.index).toBe(1);
    await back();
    expect(h.index).toBe(0);
  });

  it('goes back to the page before with only a menu open: a menu has no part in Back', async () => {
    h.entries.push({});
    h.index = 1;
    const close = vi.fn();
    mount(() => closeOnOutside(() => true, close));
    await back();
    expect(close).not.toHaveBeenCalled();
    expect(h.index).toBe(0);
    // (Something opened from outside closes it.)
    await closeLayers();
    expect(close).toHaveBeenCalledOnce();
  });

  it('leaves what opened since the navigation began, as its URL lands (wfgdxuBA)', async () => {
    const [before, menuBefore, after, menuAfter] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const layer = (close: () => void) =>
      mount(() =>
        closeOnBack(
          () => true,
          close,
          () => false,
        ),
      );
    const menu = (close: () => void) => mount(() => closeOnOutside(() => true, close));
    layer(before);
    menu(menuBefore);
    navigationBegins();
    layer(after);
    menu(menuAfter);

    await closeLayers(false, false);
    expect(before).toHaveBeenCalledOnce();
    expect(menuBefore).toHaveBeenCalledOnce();
    expect(after).not.toHaveBeenCalled();
    expect(menuAfter).not.toHaveBeenCalled();

    // The next one closes them, and so does something opened from outside.
    navigationBegins();
    await closeLayers(false, false);
    expect(after).toHaveBeenCalledOnce();
    expect(menuAfter).toHaveBeenCalledOnce();
    const last = vi.fn();
    layer(last);
    await closeLayers();
    expect(last).toHaveBeenCalledOnce();
  });

  it('goes back a screen that has an entry of its own (`screenEntry`), and stays while it is busy', async () => {
    const login = $state<{ on: 'form' | 'two-step' | null }>({ on: 'form' });
    let busy = false;
    const seen: string[] = [];
    mount(() =>
      screenEntry(
        () => login.on,
        (on) => {
          if (busy) return false;
          seen.push(on);
          login.on = on === 'two-step' ? 'form' : null;
        },
      ),
    );
    await settle();
    login.on = 'two-step';
    await settle();
    expect(h.index).toBe(1);

    // Its own entry again, not a new one (tC557qOX).
    const own = h.entries[1];
    busy = true;
    await back();
    expect([login.on, h.index]).toEqual(['two-step', 1]);
    expect(h.entries[1]).toBe(own);
    busy = false;
    await back();
    expect([login.on, h.index]).toEqual(['form', 1]);
    await back();
    expect([login.on, h.index]).toEqual([null, 0]);
    expect(seen).toEqual(['two-step', 'form']);
  });

  it('a busy screen comes back to its own entry after two quick Backs too (tC557qOX)', async () => {
    h.entries.push({}, {});
    h.index = 2;
    const back = vi.fn(() => false);
    mount(() => screenEntry(() => 'form', back));
    await settle();
    const own = h.entries[3];

    go(-1);
    // (Lands before the way forward again does)
    await vi.advanceTimersByTimeAsync(10);
    go(-1);
    await settle();
    await settle();
    expect(h.index).toBe(3);
    expect(h.entries).toHaveLength(4);
    expect(h.entries[3]).toBe(own);
    expect(back).toHaveBeenCalledOnce();
  });

  it('a step that changes while a busy one goes forward to its entry again takes its place (tC557qOX)', async () => {
    const login = $state<{ on: 'form' | 'two-step' | null }>({ on: 'form' });
    let busy = true;
    mount(() =>
      screenEntry(
        () => login.on,
        (on) => {
          if (busy) return false;
          login.on = on === 'two-step' ? 'form' : null;
        },
      ),
    );
    await settle();
    expect(h.index).toBe(1);

    go(-1);
    // Back has landed, the way forward again hasn't: the server's answer comes now.
    await vi.advanceTimersByTimeAsync(30);
    expect(h.index).toBe(0);
    busy = false;
    login.on = 'two-step';
    await settle();
    expect([login.on, h.index]).toEqual(['two-step', 1]);
    expect(h.page.state.layers).toHaveLength(1);

    // Every Back does something.
    await back();
    expect([login.on, h.index]).toEqual(['form', 1]);
    await back();
    expect([login.on, h.index]).toEqual([null, 0]);
  });

  it('counts an entry as a layer’s only while that is open or closing, not on Forward to it later (wfgdxuBA)', async () => {
    let leave = backEntry(() => {});
    await settle();
    expect([h.index, onLayer()]).toEqual([1, true]);
    leave();
    // Closed, its entry not left yet
    expect(onLayer()).toBe(true);
    await settle();
    expect([h.index, onLayer()]).toEqual([0, false]);

    leave = backEntry(() => {});
    await settle();
    await back();
    go(1);
    await settle();
    expect(h.page.state.layers).toHaveLength(1);
    expect([h.index, onLayer()]).toEqual([1, false]);
    leave();
  });
});
