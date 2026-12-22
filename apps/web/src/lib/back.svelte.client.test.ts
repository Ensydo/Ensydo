import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Svelte's client build (vitest project `client`): what Back closes, in which order, for each kind
// of layer (`closeOnBack`, `backEntry`, `screenEntry`, `closeOnOutside`), and Android's Back button
// in the web-based app (native/back-button.ts). Over a browser history in miniature.

import { onBackButton } from './native/back-button';
import { backEntry, closeLayers, closeOnBack, closeOnOutside, screenEntry } from './back.svelte.js';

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
    h.index = Math.max(0, h.index + n);
    h.page.state = h.entries[h.index]!;
    h.events.dispatchEvent(new Event('popstate'));
  }, 20);

let phone = true;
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
const minimize = vi.fn();
/** Android's Back button, as @capacitor/app tells it */
async function back() {
  onBackButton(h.index > 0, minimize);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  phone = true;
  h.entries.splice(0, Infinity, {});
  h.index = 0;
  h.page.state = {};
  minimize.mockClear();
  vi.stubGlobal('document', { documentElement: { dataset: {} } });
  vi.stubGlobal('matchMedia', () => ({ matches: phone }));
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

describe("Android's Back button", () => {
  it('closes the open layers one by one, the newest first, then goes back a page, then leaves the app', async () => {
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
    expect(minimize).not.toHaveBeenCalled();
    await back();
    expect(minimize).toHaveBeenCalledOnce();
  });

  it('closes a layer without an entry (a tablet) at the start instead of leaving the app', async () => {
    phone = false;
    const open = $state({ lower: true, upper: false });
    mount(() => {
      closeOnBack(
        () => open.lower,
        () => (open.lower = false),
      );
      closeOnBack(
        () => open.upper,
        () => (open.upper = false),
      );
    });
    open.upper = true;
    await settle();
    expect(h.index).toBe(0);
    await back();
    expect(open).toEqual({ lower: true, upper: false });
    await back();
    expect(open.lower).toBe(false);
    expect(minimize).not.toHaveBeenCalled();
    await back();
    expect(minimize).toHaveBeenCalledOnce();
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

    busy = true;
    await back();
    expect([login.on, h.index]).toEqual(['two-step', 1]);
    busy = false;
    await back();
    expect([login.on, h.index]).toEqual(['form', 1]);
    await back();
    expect([login.on, h.index]).toEqual([null, 0]);
    expect(seen).toEqual(['two-step', 'form']);
    expect(minimize).not.toHaveBeenCalled();
  });
});
