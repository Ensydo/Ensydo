import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawnUntilAway, trackNear, whenNear } from './near.js';

class El {
  dataset: Record<string, string> = {};
}

let listener: ((e: Event) => void) | undefined;
let frames: (() => void)[] = [];
let stop: () => void;

/** The next frame's callbacks */
const frame = () => {
  const now = frames;
  frames = [];
  for (const f of now) f();
};
const state = (el: El, skipped: boolean) => listener!({ target: el, skipped } as unknown as Event);

beforeEach(() => {
  frames = [];
  vi.stubGlobal('HTMLElement', El);
  vi.stubGlobal('document', {
    addEventListener: (_: string, f: (e: Event) => void) => (listener = f),
    removeEventListener: () => (listener = undefined),
  });
  const handles = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => {
    const n = ++id;
    const run = () => handles.get(n)?.();
    handles.set(n, () => {
      handles.delete(n);
      f();
    });
    frames.push(run);
    return n;
  });
  vi.stubGlobal('cancelAnimationFrame', (n: number) => handles.delete(n));
  stop = trackNear();
});

afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe('trackNear', () => {
  it('marks what the browser draws', () => {
    const el = new El();
    state(el, false);
    expect(el.dataset.near).toBe('');
  });

  it('keeps it through a frame skipped as content-visibility goes back to auto (noUI98ZI)', () => {
    const el = new El();
    state(el, false);
    // `drawn` gives the row back to `auto`: skipped as one frame is drawn, not the next.
    state(el, true);
    expect(el.dataset.near).toBe('');
    frame();
    expect(el.dataset.near).toBe('');
    state(el, false);
    frame();
    frame();
    expect(el.dataset.near).toBe('');
  });

  it('takes it away from what stays skipped', () => {
    const el = new El();
    state(el, false);
    state(el, true);
    frame();
    expect(el.dataset.near).toBe('');
    frame();
    expect(el.dataset.near).toBeUndefined();
  });
});

describe('whenNear', () => {
  it('runs at once for what is drawn, else once it is (0oEBKe3X)', () => {
    const drawn = new El();
    state(drawn, false);
    const ran: string[] = [];
    whenNear(drawn as unknown as HTMLElement, () => ran.push('drawn'));
    expect(ran).toEqual(['drawn']);

    const ahead = new El();
    whenNear(ahead as unknown as HTMLElement, () => ran.push('ahead'));
    state(ahead, true);
    expect(ran).toEqual(['drawn']);
    state(ahead, false);
    expect(ran).toEqual(['drawn', 'ahead']);
    // Once: later states don't run it again.
    state(ahead, true);
    state(ahead, false);
    expect(ran).toEqual(['drawn', 'ahead']);
  });

  it('runs nothing that was dropped', () => {
    const el = new El();
    const ran: string[] = [];
    const drop = whenNear(el as unknown as HTMLElement, () => ran.push('a'));
    whenNear(el as unknown as HTMLElement, () => ran.push('b'));
    drop();
    state(el, false);
    expect(ran).toEqual(['b']);
  });
});

describe('drawnUntilAway', () => {
  it('draws it in full while in sight, and gives it back to auto once out of sight (w7KCMvKf)', () => {
    let seen: ((entries: { target: unknown; isIntersecting: boolean }[]) => void) | undefined;
    const watched = new Set<unknown>();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(fn: typeof seen) {
          seen = fn;
        }
        observe(el: unknown) {
          watched.add(el);
        }
        unobserve(el: unknown) {
          watched.delete(el);
        }
      },
    );
    const props = new Map<string, string>();
    const el = Object.assign(new El(), {
      style: {
        set contentVisibility(v: string) {
          props.set('content-visibility', v);
        },
        removeProperty: (p: string) => props.delete(p),
      },
    });
    const ran: string[] = [];
    whenNear(el as unknown as HTMLElement, () => ran.push('measured'));
    drawnUntilAway(el as unknown as HTMLElement);
    expect(props.get('content-visibility')).toBe('visible');
    // Drawn: what waits for that runs, and the rows stepping back count it in.
    expect(el.dataset.near).toBe('');
    expect(ran).toEqual(['measured']);
    // In sight: stays drawn in full (back to auto there, Chromium skipped it for a frame).
    seen!([{ target: el, isIntersecting: true }]);
    expect(props.get('content-visibility')).toBe('visible');
    expect(watched.has(el)).toBe(true);
    // Out of sight: the browser may skip it again.
    seen!([{ target: el, isIntersecting: false }]);
    expect(props.has('content-visibility')).toBe(false);
    expect(watched.has(el)).toBe(false);
  });
});
