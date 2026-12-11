import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { headerAway } from './header-away.js';
import { MOTION } from './motion.svelte.js';

/**
 * A page like the phone's: the header (60 px) above <main> and the list in it that scrolls. Its
 * content starts at `listTop + padding - scrollTop` on the screen; main's (and the list's) top is
 * 60 while the header is in the layout, 0 once it's out of it (away, or still sliding back in),
 * plus main's `translate`. `frame()` runs the next animation frame.
 */
function page(scrollTop: number, scrollMax = 1000) {
  const HEADER = 60;
  /**
   * Its animations (the motion runtime's: a slide is a transform and a fade), `finish` ends those
   * running, `at(ms)` sets how far in they are
   */
  type Fake = {
    keyframes: Keyframe[];
    currentTime: number | null;
    playState: string;
    finished: Promise<unknown>;
    done: () => void;
    cancel(): void;
    id: string;
  };
  const slides: Fake[] = [];
  const styles: Record<string, string> = {};
  const top = {
    dataset: {} as Record<string, string>,
    parentElement: null as unknown,
    offsetHeight: HEADER,
    isConnected: true,
    style: Object.assign(styles, {
      paddingTop: '',
      setProperty(p: string, v: string) {
        styles[p] = v;
      },
      removeProperty(p: string) {
        delete styles[p];
      },
    }),
    animate(keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      let done!: () => void;
      let fail!: (e: unknown) => void;
      const finished = new Promise((res, rej) => ((done = () => res(a)), (fail = rej)));
      finished.catch(() => {});
      const a: Fake = {
        keyframes,
        currentTime: 0,
        playState: 'running',
        finished,
        done: () => ((a.playState = 'finished'), done()),
        cancel: () => ((a.playState = 'idle'), (a.currentTime = null), fail(new Error('cancel'))),
        id: options.id ?? '',
      };
      slides.push(a);
      return a;
    },
  };
  /** Ends what slides now, and lets what waits for it run */
  const finish = async () => {
    for (const a of slides) if (a.playState === 'running') a.done();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const at = (ms: number) => {
    for (const a of slides) if (a.playState === 'running') a.currentTime = ms;
  };
  let scroll = scrollTop;
  const main = {
    style: {
      translate: '',
      removeProperty(p: string) {
        if (p === 'translate') this.translate = '';
      },
    },
    getBoundingClientRect: () => ({
      top:
        ('away' in top.dataset || 'back' in top.dataset ? 0 : HEADER) +
        (parseFloat(main.style.translate.split(' ')[1] ?? '') || 0),
    }),
  };
  const list = {
    isConnected: true,
    style: {
      paddingTop: '',
      removeProperty(p: string) {
        if (p === 'padding-top') this.paddingTop = '';
      },
    },
    get scrollTop() {
      return scroll;
    },
    set scrollTop(v: number) {
      scroll = Math.max(0, Math.min(scrollMax, v));
    },
    getBoundingClientRect: () => main.getBoundingClientRect(),
  };
  top.parentElement = {
    querySelector: (s: string) => (s.endsWith('> main') ? main : list),
  };
  /** The frame after the one being drawn (headerAway waits for one drawn with main held) */
  const frame = () => {
    for (let i = 0; i < 2; i++) for (const f of frames.splice(0)) f();
  };
  /** Where the list's content starts on the screen */
  const content = () =>
    list.getBoundingClientRect().top + (parseFloat(list.style.paddingTop) || 0) - list.scrollTop;
  return { top: top as unknown as HTMLElement, main, list, content, slides, finish, at, frame };
}

let frames: (() => void)[] = [];
beforeEach(() => {
  frames = [];
  let n = 0;
  const ids = new Map<number, () => void>();
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => {
    const id = ++n;
    const run = () => ids.get(id)?.();
    ids.set(id, f);
    frames.push(run);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => ids.delete(id));
  vi.stubGlobal('getComputedStyle', (el: { style: { paddingTop: string } }) => ({
    paddingTop: el.style.paddingTop || '0px',
    translate: '0px -30px',
    opacity: '0.5',
  }));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('headerAway', () => {
  it('takes the header out of the layout without moving the list', () => {
    const p = page(200);
    const before = p.content();
    const a = headerAway(p.top);
    a.set(true);
    expect(p.top.dataset.away).toBe('');
    // <main> is held where it was drawn for a frame (a layout move made up for by a transform
    // isn't a layout shift), then let go, the list's scroll making up for it (bH3dsoti).
    expect(p.main.getBoundingClientRect().top).toBe(60);
    expect(p.content()).toBe(before);
    p.frame();
    expect(p.main.style.translate).toBe('');
    expect(p.content()).toBe(before);
    expect(p.list.scrollTop).toBe(140);
    expect(p.list.style.paddingTop).toBe('');
  });

  it('makes up with padding where the list can’t scroll back far enough', () => {
    const p = page(20);
    const before = p.content();
    const a = headerAway(p.top);
    a.set(true);
    p.frame();
    expect(p.content()).toBe(before);
    expect(p.list.scrollTop).toBe(0);
    expect(p.list.style.paddingTop).toBe('40px');
  });

  it('takes from the scroll only what the list had as the header went (C0ZA2bwR)', () => {
    // The card opening scrolls the list 15 px while <main> is held, a scroll the card undoes as it
    // closes: it must stay a scroll, the header's 60 px all padding (the list was at its top).
    const p = page(0);
    const a = headerAway(p.top);
    a.set(true);
    p.list.scrollTop = 15;
    const before = p.content();
    p.frame();
    expect(p.content()).toBe(before);
    expect(p.list.scrollTop).toBe(15);
    expect(p.list.style.paddingTop).toBe('60px');
  });

  it('slides back in over the list first, then takes its place, the list staying put', async () => {
    const p = page(20);
    const a = headerAway(p.top);
    a.set(true);
    p.frame();
    const open = p.content();
    a.set(false);
    expect(p.top.dataset.back).toBe('');
    expect(p.top.dataset.away).toBeUndefined();
    expect(p.content()).toBe(open);
    await p.finish();
    expect(p.top.dataset.back).toBeUndefined();
    expect(p.main.getBoundingClientRect().top).toBe(0);
    expect(p.content()).toBe(open);
    p.frame();
    expect(p.main.style.translate).toBe('');
    expect(p.list.style.paddingTop).toBe('');
    expect(p.content()).toBe(open);
    expect(p.list.scrollTop).toBe(20);
  });

  it('turns around when a card opens again while it slides back', async () => {
    const p = page(200);
    const a = headerAway(p.top);
    a.set(true);
    // (Halfway away, then on its way back in from there.)
    p.at(MOTION.morph / 2);
    a.set(false);
    p.at(MOTION.morph / 4);
    a.set(true);
    p.frame();
    // From where it was drawn, not from an end: halfway up, half seen.
    const moves = p.slides.filter((x) => x.playState === 'running');
    const ty = (k: Keyframe) =>
      Number(/translate\(0px, (-?[\d.]+)px\)/.exec(String(k.transform))?.[1]);
    const slide = moves.find((x) => 'transform' in x.keyframes[0]!)!;
    const fade = moves.find((x) => 'opacity' in x.keyframes[0]!)!;
    expect(ty(slide.keyframes[0]!)).toBeLessThan(0);
    expect(ty(slide.keyframes[0]!)).toBeGreaterThan(-60);
    expect(Number(fade.keyframes[0]!.opacity)).toBeGreaterThan(0);
    expect(Number(fade.keyframes[0]!.opacity)).toBeLessThan(1);
    await p.finish();
    expect(p.top.dataset.away).toBe('');
    expect(p.top.dataset.back).toBeUndefined();
    expect(p.list.scrollTop).toBe(140);
  });

  it('leaves nothing behind when it goes', () => {
    const p = page(10);
    const a = headerAway(p.top);
    a.set(true);
    a.destroy();
    p.frame();
    expect(p.main.style.translate).toBe('');
    expect(p.top.dataset.away).toBeUndefined();
    expect(p.list.style.paddingTop).toBe('');
  });

  it('lets go of <main> at once when it changes again within the frame', async () => {
    const p = page(200);
    const a = headerAway(p.top);
    a.set(true);
    a.set(false);
    await p.finish();
    expect(p.list.scrollTop).toBe(140);
    expect(p.main.getBoundingClientRect().top).toBe(0);
    p.frame();
    expect(p.main.style.translate).toBe('');
    expect(p.list.scrollTop).toBe(200);
  });
});
