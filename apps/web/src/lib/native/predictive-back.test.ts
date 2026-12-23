import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  page: { state: {} as { layers?: number[]; sheet?: boolean }, url: new URL('http://x/') },
  layers: 0,
  listeners: new Map<string, (e: unknown) => void>(),
  use: vi.fn(async (o: { on: boolean }) => ({ on: o.on })),
  failListen: false,
}));
vi.mock('$app/state', () => ({ page: state.page, navigating: { to: null } }));
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    use: state.use,
    sync: vi.fn(async () => {}),
    snapshot: vi.fn(async () => ({ taken: true })),
    painted: vi.fn(async () => {}),
    forget: vi.fn(async () => {}),
    addListener: vi.fn(async (name: string, cb: (e: unknown) => void) => {
      if (state.failListen) throw new Error('no');
      state.listeners.set(name, cb);
      return { remove: async () => {} };
    }),
  }),
}));
const back = vi.hoisted(() => ({
  goBack: vi.fn(async () => {}),
  backAtStart: vi.fn(() => false),
}));
vi.mock('../back.svelte', () => ({
  ...back,
  landed: async () => {},
  openLayers: () => state.layers,
  watchLayers: () => {},
}));

const store = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
  removeItem: (k: string) => store.delete(k),
});
vi.stubGlobal('history', { state: { 'sveltekit:metadata': { historyIndex: 5 } } });
vi.stubGlobal('addEventListener', () => {});
vi.stubGlobal('document', { addEventListener: () => {}, body: {}, hidden: false });
vi.stubGlobal(
  'MutationObserver',
  class {
    observe() {}
  },
);
vi.stubGlobal('requestAnimationFrame', () => 0);
vi.stubGlobal('cancelAnimationFrame', () => {});

const { HANDLER_OFF, peekStyle, startPredictiveBack } = await import('./predictive-back.svelte');

const num = (s: { scale: string; translate: string }) => ({
  scale: Number(s.scale),
  shift: Number.parseFloat(s.translate),
});

describe('peekStyle', () => {
  it('is the layer as it is at the gesture’s start', () => {
    expect(num(peekStyle(0, 'left', 400))).toEqual({ scale: 1, shift: 0 });
  });

  it('shrinks and shifts more as the finger goes on, up to the end', () => {
    const steps = [0.1, 0.3, 0.6, 1].map((p) => num(peekStyle(p, 'left', 400)));
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]!.scale).toBeLessThan(steps[i - 1]!.scale);
      expect(steps[i]!.shift).toBeGreaterThan(steps[i - 1]!.shift);
    }
    // Never smaller than Material's 90 %, never past the end
    expect(num(peekStyle(1, 'left', 400)).scale).toBeCloseTo(0.9);
    expect(num(peekStyle(3, 'left', 400))).toEqual(num(peekStyle(1, 'left', 400)));
  });

  it('moves away from the edge the gesture started at', () => {
    expect(num(peekStyle(0.5, 'left', 400)).shift).toBeGreaterThan(0);
    expect(num(peekStyle(0.5, 'right', 400)).shift).toBeLessThan(0);
  });

  it('doesn’t shift a narrow layer the wrong way', () => {
    expect(num(peekStyle(1, 'left', 100)).shift).toBe(0);
  });
});

describe('startPredictiveBack', () => {
  const app = {
    toggleBackButtonHandler: vi.fn(async (_o: { enabled: boolean }) => {}),
    minimizeApp: vi.fn(async () => {}),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    store.clear();
    state.listeners.clear();
    state.failListen = false;
    state.layers = 0;
    state.page.state = {};
  });
  const invoke = (e: { canGoBack: boolean; list: boolean }) =>
    state.listeners.get('backInvoked')!(e);

  it('turns @capacitor/app’s handler off, and says so for a reload', async () => {
    expect(await startPredictiveBack(app)).toBe(true);
    expect(app.toggleBackButtonHandler).toHaveBeenCalledWith({ enabled: false });
    expect(store.get(HANDLER_OFF)).toBe('1');
  });

  it('keeps the old handler where the APK can’t (before Android 14)', async () => {
    state.use.mockResolvedValueOnce({ on: false });
    expect(await startPredictiveBack(app)).toBe(false);
    expect(app.toggleBackButtonHandler).not.toHaveBeenCalled();
  });

  it('puts the old handler back when setting up fails half way', async () => {
    state.failListen = true;
    expect(await startPredictiveBack(app)).toBe(false);
    expect(app.toggleBackButtonHandler).toHaveBeenLastCalledWith({ enabled: true });
    expect(state.use).toHaveBeenLastCalledWith({ on: false });
    expect(store.has(HANDLER_OFF)).toBe(false);
  });

  it('goes back when there is an entry to go back to', async () => {
    await startPredictiveBack(app);
    invoke({ canGoBack: true, list: false });
    expect(back.goBack).toHaveBeenCalledOnce();
    expect(app.minimizeApp).not.toHaveBeenCalled();
  });

  it('closes a layer without an entry of its own (a tablet’s dialog) instead of going back', async () => {
    await startPredictiveBack(app);
    state.layers = 1;
    back.backAtStart.mockReturnValueOnce(true);
    invoke({ canGoBack: true, list: false });
    expect(back.backAtStart).toHaveBeenCalledOnce();
    expect(back.goBack).not.toHaveBeenCalled();
  });

  it('leaves a phone’s layer to its history entry', async () => {
    await startPredictiveBack(app);
    state.layers = 1;
    state.page.state = { layers: [1] };
    invoke({ canGoBack: true, list: false });
    expect(back.goBack).toHaveBeenCalledOnce();
  });

  it('goes to the background with nothing to go back to or close', async () => {
    await startPredictiveBack(app);
    invoke({ canGoBack: false, list: false });
    expect(app.minimizeApp).toHaveBeenCalledOnce();
  });
});
