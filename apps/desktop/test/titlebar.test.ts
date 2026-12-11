import { describe, expect, it, vi } from 'vitest';
import {
  DESK_COLORS,
  hasOverlay,
  overlayColors,
  TITLEBAR_HEIGHT,
  titleBarOptions,
} from '../src/titlebar';
import { pageColour, rgbToHex, watchPageColour } from '../src/titlebar-page';

describe('the title bar', () => {
  it('keeps the window buttons on Windows and Linux, over the page', () => {
    expect(hasOverlay('win32')).toBe(true);
    expect(hasOverlay('linux', 'wayland')).toBe(true);
    expect(hasOverlay('linux', 'x11')).toBe(true);
    expect(hasOverlay('darwin')).toBe(false);
    // Without a display (the tests in CI) Electron crashes drawing the buttons
    expect(hasOverlay('linux', 'headless')).toBe(false);
    expect(titleBarOptions(false, '#123456', false)).toEqual({});
    expect(titleBarOptions(true, undefined, false)).toEqual({
      titleBarStyle: 'hidden',
      titleBarOverlay: {
        color: DESK_COLORS.light,
        symbolColor: '#000000',
        height: TITLEBAR_HEIGHT,
      },
    });
  });

  it("starts in the band's colour from the last start, else the desk's at the system's theme", () => {
    expect(titleBarOptions(true, '#20304a', false).titleBarOverlay?.color).toBe('#20304a');
    expect(titleBarOptions(true, undefined, true).titleBarOverlay?.color).toBe(DESK_COLORS.dark);
    expect(titleBarOptions(true, 'red', true).titleBarOverlay?.color).toBe(DESK_COLORS.dark);
  });

  it('draws the symbols black or white, whichever reads on the band', () => {
    expect(overlayColors(DESK_COLORS.light).symbolColor).toBe('#000000');
    expect(overlayColors(DESK_COLORS.dark).symbolColor).toBe('#ffffff');
    expect(overlayColors('#fff').symbolColor).toBe('#000000');
    expect(overlayColors('#1e3a8a').symbolColor).toBe('#ffffff');
    // Mid grey: black has the higher contrast from about here
    expect(overlayColors('#777777').symbolColor).toBe('#000000');
    expect(overlayColors('#707070').symbolColor).toBe('#ffffff');
  });
});

describe("the page's colour under the buttons", () => {
  it('reads the canvas colour back as hex, opaque only', () => {
    expect(rgbToHex('rgb(242, 242, 241)')).toBe('#f2f2f1');
    expect(rgbToHex('rgba(27, 27, 30, 1)')).toBe('#1b1b1e');
    expect(rgbToHex('rgba(0, 0, 0, 0.5)')).toBeNull();
    expect(rgbToHex('oklab(0.95 0 0)')).toBeNull();
  });

  /** A page whose elements under the buttons have these backgrounds, innermost first */
  function page(backgrounds: string[]) {
    const els = backgrounds.map((bg) => ({ bg, parentElement: null as unknown }));
    els.forEach((el, i) => (el.parentElement = els[i + 1] ?? null));
    let fill = '';
    const ctx = {
      clearRect: () => undefined,
      fillRect: () => undefined,
      set fillStyle(v: string) {
        fill = v;
      },
      // The canvas turns any colour into sRGB bytes: here only rgb()/rgba() and `oklab-desk`.
      getImageData: () => {
        if (fill === 'oklab-desk') return { data: [242, 242, 241, 255] };
        const [r, g, b, a = 1] = fill.match(/[\d.]+/g)!.map(Number);
        return { data: [r, g, b, Math.round(a! * 255)] };
      },
    };
    const doc = {
      querySelector: (): null => null,
      elementFromPoint: vi.fn(() => els[0] ?? null),
      createElement: () => ({ getContext: () => ctx }),
    } as unknown as Document;
    const win = {
      innerWidth: 1200,
      getComputedStyle: (el: { bg: string }) => ({ backgroundColor: el.bg }),
    } as unknown as Window;
    return { doc, win };
  }

  it('takes the first opaque background from the element under the buttons up', () => {
    const { doc, win } = page(['rgba(0, 0, 0, 0)', 'oklab-desk', 'rgb(255, 255, 255)']);
    expect(pageColour(doc, win)).toBe('#f2f2f1');
    expect(doc.elementFromPoint).toHaveBeenCalledWith(1199, 1);
  });

  it("starts from the app's shell where there is one, whatever floats over it", () => {
    const { doc, win } = page(['rgba(0, 0, 0, 0.5)', 'rgb(255, 255, 255)']);
    const shell = { bg: 'oklab-desk', parentElement: null };
    Object.assign(doc, { querySelector: () => shell });
    expect(pageColour(doc, win)).toBe('#f2f2f1');
    expect(doc.elementFromPoint).not.toHaveBeenCalled();
  });

  it('looks through translucent layers (a dimming overlay), and gives up on none', () => {
    expect(pageColour(...pair(page(['rgba(0, 0, 0, 0.5)', 'rgb(27, 27, 30)'])))).toBe('#1b1b1e');
    expect(pageColour(...pair(page(['transparent'])))).toBeNull();
    expect(pageColour(...pair(page([])))).toBeNull();
  });

  const pair = ({ doc, win }: ReturnType<typeof page>) => [doc, win] as const;

  it('reports each change once, while the band shows, when the page is idle', () => {
    const listeners = new Map<string, () => void>();
    const overlay = {
      visible: true,
      addEventListener: (type: string, cb: () => void) => listeners.set(type, cb),
    };
    let observed: (() => void) | undefined;
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(cb: () => void) {
          observed = cb;
        }
        observe() {}
      },
    );
    let colour = 'rgb(242, 242, 241)';
    const idle: (() => void)[] = [];
    const { doc, win } = page([]);
    Object.assign(doc, {
      readyState: 'complete',
      visibilityState: 'visible',
      documentElement: {},
      head: {},
      body: {},
      addEventListener: () => undefined,
      elementFromPoint: () => ({ bg: colour, parentElement: null }),
    });
    Object.assign(win, {
      navigator: { windowControlsOverlay: overlay },
      requestIdleCallback: (cb: () => void) => idle.push(cb),
    });
    const report = vi.fn();
    watchPageColour(doc, win, report);
    // Queued once, however many changes come before the page is idle
    observed!();
    observed!();
    expect(idle).toHaveLength(1);
    idle.shift()!();
    expect(report).toHaveBeenCalledWith('#f2f2f1');
    // The same colour: not again
    observed!();
    idle.shift()!();
    expect(report).toHaveBeenCalledTimes(1);
    // Full screen hides the band: nothing then; back from it, the new colour
    colour = 'rgb(27, 27, 30)';
    overlay.visible = false;
    observed!();
    idle.shift()!();
    expect(report).toHaveBeenCalledTimes(1);
    overlay.visible = true;
    listeners.get('geometrychange')!();
    idle.shift()!();
    expect(report).toHaveBeenLastCalledWith('#1b1b1e');
    vi.unstubAllGlobals();
  });

  it('does nothing without the band (the quick-add window, a browser)', () => {
    const { doc, win } = page([]);
    Object.assign(win, { navigator: {} });
    const report = vi.fn();
    watchPageColour(doc, win, report);
    expect(report).not.toHaveBeenCalled();
  });
});
