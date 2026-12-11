import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bezier, easeFrom, glideAt, glideToRest } from './composite.js';

describe('bezier', () => {
  it('is a CSS cubic-bezier', () => {
    const inOut = bezier(0.65, 0, 0.35, 1);
    expect(inOut.css).toBe('cubic-bezier(0.65, 0, 0.35, 1)');
    expect([inOut.y(0), inOut.y(0.5), inOut.y(1)]).toEqual([0, expect.closeTo(0.5, 6), 1]);
    expect(inOut.y(0.25) + inOut.y(0.75)).toBeCloseTo(1, 6);
    // Its slope is what its values give.
    const out = bezier(0.33, 1, 0.68, 1);
    for (const x of [0.1, 0.3, 0.6, 0.9])
      expect(out.slope(x)).toBeCloseTo((out.y(x + 1e-5) - out.y(x - 1e-5)) / 2e-5, 3);
    expect(bezier(0.3, 0.6, 0.35, 1).slope(0)).toBeCloseTo(2, 6);
  });
});

describe('glideAt', () => {
  const ease = bezier(0.65, 0, 0.35, 1);
  it('starts at from, at rest, and ends at 0', () => {
    const g = { from: 40, start: 100, duration: 200, ease };
    expect(glideAt(g, 100)).toEqual({ at: 40, speed: 0 });
    expect(glideAt(g, 200).at).toBeCloseTo(20, 6);
    expect(glideAt(g, 200).speed).toBeLessThan(0);
    expect(glideAt(g, 300)).toEqual({ at: 0, speed: 0 });
    // Not started yet: where it starts.
    expect(glideAt({ ...g, start: null }, 500)).toEqual({ at: 40, speed: 0 });
  });
});

describe('easeFrom', () => {
  it('takes over where and as fast as the glide before (kZqxBaSm)', () => {
    const first = { from: 48, start: 0, duration: 240, ease: bezier(0.65, 0, 0.35, 1) };
    for (const [now, by] of [
      [60, 48],
      [120, 48],
      [120, -48],
      [180, 20],
    ] as const) {
      const was = glideAt(first, now);
      const from = was.at + by;
      const next = { from, start: now, duration: 240, ease: easeFrom(from, was.speed, 240) };
      const is = glideAt(next, now + 1e-3);
      expect(is.at).toBeCloseTo(from, 1);
      expect(is.speed).toBeCloseTo(was.speed, 3);
      expect(glideAt(next, now + 240).at).toBe(0);
    }
  });
  it('from rest, the usual in and out', () => {
    expect(easeFrom(30, 0, 240).css).toBe('cubic-bezier(0.65, 0, 0.35, 1)');
  });
  it('keeps within bounds when too fast for its length', () => {
    // 1 px from rest at 5 px/ms: as steep as it goes.
    expect(easeFrom(1, -5, 240).css).toBe('cubic-bezier(0.05, 1, 0.35, 1)');
    // Away from rest: it turns within a few px.
    const away = easeFrom(-24, -0.57, 240);
    expect(away.slope(0)).toBeCloseTo(-5.7, 1);
    const turn = Math.min(...[...Array(100).keys()].map((i) => away.y(i / 100)));
    expect(-24 * (1 - turn)).toBeGreaterThan(-24 - 8);
  });
});

describe('glideToRest', () => {
  let now = 0;
  beforeEach(() => {
    now = 1000;
    vi.stubGlobal('document', {
      timeline: {
        get currentTime() {
          return now;
        },
      },
    });
  });
  /** An element as the motion runtime needs it; its animations recorded, `time` how far in */
  const target = () => {
    const made: {
      frames: Keyframe[];
      options: KeyframeAnimationOptions;
      currentTime: number | null;
      startTime: number | null;
      playState: string;
      finished: Promise<unknown>;
      cancel(): void;
    }[] = [];
    const el = {
      style: {} as Record<string, string>,
      isConnected: true,
      getAnimations: () => made.filter((a) => a.playState === 'running'),
      animate(frames: Keyframe[], options: KeyframeAnimationOptions) {
        const a = {
          frames,
          options,
          currentTime: 0 as number | null,
          startTime: null as number | null,
          playState: 'running',
          finished: new Promise(() => {}),
          cancel: () => ((a.playState = 'idle'), (a.currentTime = null)),
        };
        made.push(a);
        return a;
      },
    } as unknown as Element;
    return { el, made };
  };
  const ty = (k: Keyframe) =>
    Number(/translate\(0px, (-?[\d.]+)px\)/.exec(String(k.transform))?.[1] ?? 0);
  const frame = (px: number) => ({ transform: px ? `translateY(${px}px)` : 'none' });

  it('plays one glide to rest in place of what is under it, on the compositor', () => {
    const { el, made } = target();
    glideToRest(el, 'transform', 48, frame, 240);
    expect(made).toHaveLength(1);
    expect(ty(made[0]!.frames[0]!)).toBe(48);
    expect(made[0]!.frames.at(-1)).toEqual({ transform: 'none' });
    expect(made[0]!.options).toMatchObject({ composite: 'replace', duration: 240 });
    expect(made[0]!.options.easing).toBe('cubic-bezier(0.65, 0, 0.35, 1)');
  });

  it('taken over half way: from where it is plus the new move, at its speed, from this frame', () => {
    const { el, made } = target();
    glideToRest(el, 'transform', 48, frame, 240);
    made[0]!.currentTime = 120;
    now = 1120;
    glideToRest(el, 'transform', 48, frame, 240);
    expect(made[0]!.playState).toBe('idle');
    // (Half way on its in-and-out curve: 24 px left, plus another row's 48.)
    expect(ty(made[1]!.frames[0]!)).toBeCloseTo(24 + 48, 0);
    expect(made[1]!.options.composite).toBe('replace');
    expect(made[1]!.startTime).toBe(1120);
    // (Setting off at the speed it had: not the in-and-out from rest.)
    expect(made[1]!.options.easing).not.toBe('cubic-bezier(0.65, 0, 0.35, 1)');
  });

  it('a sum that would end past rest (the old glide still going) ends at rest', () => {
    const { el, made } = target();
    // A short slow glide down, taken over by a longer one up that ends first: the old one has
    // under a px to go then, a little at a time, which put the sum past rest
    // (phone-board-fab-drag's `lands`: the curve ended at 1.04, ~1 px off rest).
    glideToRest(el, 'transform', 2, frame, 600);
    made[0]!.currentTime = 120;
    now = 1120;
    glideToRest(el, 'transform', -30, frame, 240);
    const stops = /^linear\((.*)\)$/
      .exec(String(made[1]!.options.easing))![1]!
      .split(',')
      .map(Number);
    expect(stops.at(-1)).toBe(1);
    expect(Math.max(...stops)).toBeLessThanOrEqual(1);
  });

  it('one still waiting for its first frame is taken over from where it starts', () => {
    const { el, made } = target();
    glideToRest(el, 'transform', 48, frame, 240);
    glideToRest(el, 'transform', -20, frame, 240);
    expect(ty(made[1]!.frames[0]!)).toBe(28);
  });

  it('one that ends where it is plays nothing', () => {
    const { el, made } = target();
    glideToRest(el, 'transform', 48, frame, 240);
    expect(glideToRest(el, 'transform', -48, frame, 240)).toBeNull();
    expect(made).toHaveLength(1);
    expect(made[0]!.playState).toBe('idle');
  });
});
