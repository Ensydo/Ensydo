import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURVES, REST, planLayout, type Track } from './plan';
import {
  ID,
  clipKeyframes,
  clipOf,
  insetOf,
  leftAbove,
  ownerOf,
  play,
  release,
  settleOwn,
  startUnder,
  transformOf,
  type Target,
} from './play';
import { clearReports, layoutProperties, reports } from './self-check';

/** A fake animation: enough of WAAPI for play() */
function fakeAnimation(keyframes: Keyframe[], options: KeyframeAnimationOptions) {
  let resolve!: (a: Animation) => void;
  let reject!: (e: unknown) => void;
  const finished = new Promise<Animation>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  finished.catch(() => {});
  const a = {
    keyframes,
    options,
    id: options.id ?? '',
    playState: 'running' as AnimationPlayState,
    startTime: null as CSSNumberish | null,
    paused: false,
    playbackRate: 1,
    time: 0,
    get currentTime(): number | null {
      return a.playState === 'idle' ? null : a.time;
    },
    set currentTime(v: number | null) {
      a.time = Number(v);
    },
    effect: { getComputedTiming: () => ({ endTime: Number(options.duration ?? 0) }) },
    pause() {
      a.paused = true;
    },
    play() {
      a.paused = false;
    },
    finished,
    finish() {
      a.playState = 'finished';
      resolve(a as unknown as Animation);
    },
    cancel() {
      a.playState = 'idle';
      reject(new DOMException('cancelled', 'AbortError'));
    },
  };
  return a;
}
type Fake = ReturnType<typeof fakeAnimation>;

function fakeElement(style: Record<string, string> = {}) {
  const made: Fake[] = [];
  const el: Target & { made: Fake[] } = {
    made,
    style,
    animate(keyframes, options) {
      const a = fakeAnimation(keyframes, options);
      made.push(a);
      return a as unknown as Animation;
    },
    getAnimations: () => made.filter((a) => a.playState === 'running') as unknown as Animation[],
  };
  return el;
}

const move: Track = {
  key: 'row',
  kind: 'move',
  from: { ...REST, ty: 40 },
  to: REST,
  duration: 240,
  delay: 0,
  curve: CURVES.out,
};

beforeEach(() => clearReports());

describe('play', () => {
  it('plays a move as one transform animation, replace, with the curve', () => {
    const el = fakeElement();
    play(el, move);
    expect(el.made).toHaveLength(1);
    const [a] = el.made;
    expect(a!.keyframes).toEqual([{ transform: 'translate(0px, 40px)' }, { transform: 'none' }]);
    expect(a!.options).toMatchObject({ composite: 'replace', easing: CURVES.out.css, id: ID });
  });

  it('puts a clip and a fade in animations of their own', () => {
    const el = fakeElement();
    const plan = planLayout(new Map(), new Map([['new', { x: 0, y: 0, w: 100, h: 50 }]]), {
      duration: 240,
      radius: 8,
    });
    play(el, plan.tracks[0]!);
    const props = el.made.map((a) => Object.keys(a.keyframes[0]!));
    expect(props).toEqual([['opacity'], ['clipPath']]);
    expect(el.made[1]!.keyframes[0]).toEqual({ clipPath: 'inset(0px 0px 49.5px 0px round 8px)' });
  });

  it('only ever animates what the compositor plays', () => {
    const el = fakeElement();
    const plan = planLayout(
      new Map([
        ['a', { x: 0, y: 0, w: 1, h: 1 }],
        ['gone', { x: 0, y: 9, w: 1, h: 30 }],
      ]),
      new Map([
        ['a', { x: 5, y: 90, w: 1, h: 1 }],
        ['new', { x: 0, y: 0, w: 1, h: 30 }],
      ]),
      { duration: 240, radius: 4 },
    );
    for (const t of plan.tracks) play(el, t);
    for (const a of el.made) expect(layoutProperties(a.keyframes)).toEqual([]);
  });

  it('a second play cancels the first: one owner per element', () => {
    const el = fakeElement();
    const first = play(el, move);
    const second = play(el, { ...move, from: { ...REST, ty: -20 } });
    expect(el.made[0]!.playState).toBe('idle');
    expect(ownerOf(el)?.playing).toBe(second);
    expect(first).not.toBe(second);
    expect(reports()).toEqual([]);
  });

  it('reports another system animating the element', () => {
    const el = fakeElement();
    el.animate([{ opacity: '0' }], { duration: 100 });
    play(el, move);
    expect(reports().map((r) => r.rule)).toEqual(['two-systems']);
  });

  it('writes the end of a leave under the animation, and never a z-index', () => {
    const el = fakeElement({ zIndex: '3' });
    const plan = planLayout(new Map([['gone', { x: 0, y: 0, w: 100, h: 40 }]]), new Map(), {
      duration: 240,
    });
    play(el, plan.tracks[0]!);
    expect(el.style).toMatchObject({
      opacity: '0',
      'clip-path': 'inset(0px 0px 39.5px 0px)',
      zIndex: '3',
    });
  });

  it('clears only what it wrote itself', () => {
    const el = fakeElement({ transform: 'translateX(-100%)' });
    play(el, move);
    expect(el.style.transform).toBe('translateX(-100%)');
  });

  it('drops the layer after the motion unless asked to keep it', async () => {
    const el = fakeElement();
    const p = play(el, move);
    el.made[0]!.finish();
    expect(await p.finished).toBe(true);
    expect((el.style as Record<string, string>)['will-change']).toBeUndefined();
  });

  it('keeps the layer after the motion until released, when asked', async () => {
    const el = fakeElement();
    const p = play(el, move, { keep: true });
    el.made[0]!.finish();
    expect(await p.finished).toBe(true);
    expect(ownerOf(el)).toBeUndefined();
    expect((el.style as Record<string, string>)['will-change']).toBe('transform, opacity');
    release(el);
    expect((el.style as Record<string, string>)['will-change']).toBeUndefined();
  });

  it("settleOwn after a pose ended puts it back at rest (its owner's gone by then)", async () => {
    const el = fakeElement();
    const clip = { top: 0, right: 0, bottom: 30, left: 0, r: 8 };
    const p = play(el, {
      ...move,
      kind: 'pose',
      from: { ...REST, clip: null },
      to: { ...REST, clip },
    });
    el.made.forEach((a) => a.finish());
    expect(await p.finished).toBe(true);
    // (What the card's edge in folds checked: the owner, gone before `finished` reaches it.)
    expect(ownerOf(el)).toBeUndefined();
    expect((el.style as Record<string, string>)['clip-path']).toBeTruthy();
    settleOwn(el, p);
    expect((el.style as Record<string, string>)['clip-path'] ?? '').toBe('');
  });

  it('settleOwn leaves an element another motion took over alone', () => {
    const el = fakeElement();
    const p = play(el, move);
    const next = play(el, { ...move, kind: 'pose', to: { ...REST, ty: 10 } });
    settleOwn(el, p);
    expect(ownerOf(el)?.playing).toBe(next);
  });

  it('a cancelled play resolves false', async () => {
    const el = fakeElement();
    const p = play(el, move);
    p.cancel();
    expect(await p.finished).toBe(false);
  });

  it('with duration 0 (reduced motion) animates nothing and lands at once', async () => {
    const el = fakeElement();
    const p = play(el, { ...move, duration: 0 });
    expect(el.made).toEqual([]);
    expect(await p.finished).toBe(true);
  });

  it('pins a group to one clock', () => {
    const el = fakeElement();
    play(el, move, { startTime: 1234 });
    expect(el.made[0]!.startTime).toBe(1234);
  });

  it('writes px values', () => {
    expect(transformOf({ ...REST, tx: 1 / 3, ty: 2 })).toBe('translate(0.333px, 2px)');
    expect(clipOf({ top: 1, right: 0, bottom: 2.5, left: 0, r: 0 })).toBe(
      'inset(1px 0px 2.5px 0px)',
    );
  });
});

describe('clips the compositor plays', () => {
  const box = { top: 0, right: 0, bottom: 0, left: 0, r: 0 };
  const card = { top: 300, right: 8, bottom: 200, left: 8, r: 12 };
  it('rounds both ends when one is round (corners to 0 play on the main thread, s4KzDBsE)', () => {
    expect(clipKeyframes(card, box)).toEqual([
      'inset(300px 8px 200px 8px round 12px)',
      'inset(0px 0px 0px 0px round 0.01px)',
    ]);
    expect(clipKeyframes(null, card)[0]).toBe('inset(0px 0px 0px 0px round 0.01px)');
    expect(clipKeyframes(box, card, true)[0]).toBe('inset(0px 0px 0px 0px round 0.01px / 0.02px)');
    // (Square at both ends: as it was.)
    expect(clipKeyframes(box, { ...box, top: 4 })).toEqual([
      'inset(0px 0px 0px 0px)',
      'inset(4px 0px 0px 0px)',
    ]);
  });
  it('plays a morph to a square full screen with round corners at both ends', () => {
    const el = fakeElement();
    play(el, {
      key: 'card',
      kind: 'pose',
      from: { ...REST, clip: card },
      to: { ...REST, clip: box },
      duration: 260,
      delay: 0,
      curve: CURVES.sheet,
    });
    const clip = el.made.find((a) => 'clipPath' in a.keyframes[0]!)!;
    for (const k of clip.keyframes) expect(String(k.clipPath)).toMatch(/ round (?!0px)\d/);
    // (What it ends on is written under it in the same shape: the handover changes no mask.)
    expect((el.style as Record<string, string>)['clip-path']).toBe(clip.keyframes[1]!.clipPath);
  });
});

describe('held by the finger', () => {
  it('starts paused, moves only when the finger does, and corners stay elliptical', async () => {
    const { hold } = await import('./play');
    const el = fakeElement();
    const sets: number[] = [];
    const p = play(
      el,
      {
        ...move,
        from: { ...move.from, clip: { top: 0, right: 0, bottom: 0, left: 0, r: 12 } },
        to: { ...REST, clip: { top: 0, right: 0, bottom: 0, left: 0, r: 12 } },
      },
      { held: true },
    );
    expect(el.made.map((a) => a.paused)).toEqual([true, true]);
    expect(el.made[1]!.keyframes[0]).toEqual({
      clipPath: 'inset(0px 0px 0px 0px round 12px / 12.01px)',
    });
    for (const a of el.made)
      Object.defineProperty(a, 'currentTime', {
        get: () => a.time,
        set: (v: number) => (sets.push(v), (a.time = v)),
      });
    hold(p, 0.5);
    hold(p, 0.5);
    hold(p, 0.75);
    expect(sets).toEqual([120, 120, 180, 180]);
  });

  it('a held track with a fade of its own timing stays in step with its move', async () => {
    const { hold } = await import('./play');
    const el = fakeElement();
    const p = play(
      el,
      {
        ...move,
        kind: 'leave',
        from: REST,
        to: { ...REST, ty: 40, opacity: 0 },
        fade: { curve: CURVES.linear, duration: 100, delay: 140 },
      },
      { held: true },
    );
    hold(p, 0.5);
    // (Both at the track's 120 ms: the fade hasn't started yet, as `sample` says.)
    expect(el.made.map((a) => a.time)).toEqual([120, 120]);
  });

  it('let go backwards: what it lands on (its start) goes under the animation', async () => {
    const { letGo } = await import('./play');
    const el = fakeElement();
    const plan = planLayout(new Map([['gone', { x: 0, y: 0, w: 100, h: 40 }]]), new Map(), {
      duration: 240,
    });
    const p = play(el, plan.tracks[0]!, { held: true });
    expect(el.style.opacity).toBe('0');
    letGo(p, false);
    expect(el.style.opacity).toBeUndefined();
    expect(el.made.every((a) => a.playbackRate === -1 && !a.paused)).toBe(true);
  });
});

describe('taking over', () => {
  it('a glide that takes over a fade-in goes on fading in from where it was', async () => {
    const { takeOver } = await import('./play');
    const fadeIn: Track = { ...move, from: { ...REST, opacity: 0 }, to: REST };
    const glide: Track = { ...move, from: { ...REST, ty: 20 }, to: REST };
    const t = takeOver(glide, fadeIn, 60);
    expect(t.from.ty).toBe(20);
    expect(t.from.opacity).toBeGreaterThan(0);
    expect(t.from.opacity).toBeLessThan(1);
    expect(t.to.opacity).toBe(1);
  });

  it('what the new one moves itself is left as it says', async () => {
    const { takeOver } = await import('./play');
    const fadeIn: Track = { ...move, from: { ...REST, opacity: 0 }, to: REST };
    const fadeOut: Track = { ...move, from: REST, to: { ...REST, opacity: 0 }, kind: 'leave' };
    expect(takeOver(fadeOut, fadeIn, 60)).toBe(fadeOut);
  });

  it('play() takes over with the drawn opacity', () => {
    const el = fakeElement();
    play(el, { ...move, from: { ...REST, opacity: 0 }, to: REST });
    // (The fake's first animation is the fade; halfway through.)
    Object.defineProperty(el.made[0]!, 'currentTime', { value: 120 });
    play(el, { ...move, from: { ...REST, ty: 10 }, to: REST });
    const fade = el.made.slice(1).find((a) => 'opacity' in a.keyframes[0]!);
    expect(Number(fade!.keyframes[0]!.opacity)).toBeGreaterThan(0.5);
  });

  it('a fade that takes over a glide glides on from where it is drawn, not from its place', async () => {
    const { takeOver } = await import('./play');
    const glide: Track = { ...move, from: { ...REST, ty: 40 }, to: REST };
    const fadeOut: Track = { ...move, from: REST, to: { ...REST, opacity: 0 }, kind: 'leave' };
    const t = takeOver(fadeOut, glide, 60);
    expect(t.from.ty).toBeGreaterThan(0);
    expect(t.from.ty).toBeLessThan(40);
    expect(t.to.ty).toBe(0);
    expect(t.to.opacity).toBe(0);
  });
});

describe('where it is drawn, and stopping there', () => {
  it('a play says how far in it is and where that draws it', () => {
    const el = fakeElement();
    const p = play(el, move);
    el.made[0]!.time = 0;
    expect(p.drawn().ty).toBe(40);
    el.made[0]!.time = 240;
    expect(p.time()).toBe(240);
    expect(p.drawn()).toEqual(REST);
  });

  it('an instant play is drawn at its end, so what takes over starts there', () => {
    const el = fakeElement();
    const away = { ...REST, ty: 30 };
    const p = play(el, { ...move, kind: 'pose', from: REST, to: away, duration: 0 });
    expect(p.drawn()).toEqual(away);
    play(el, { ...move, from: { ...REST, opacity: 0 }, to: REST });
    // (The fade-in doesn't move it: it goes from where the instant one left it, to rest.)
    const glide = el.made.find((a) => 'transform' in a.keyframes[0]!);
    expect(glide!.keyframes[0]).toEqual({ transform: 'translate(0px, 30px)' });
  });

  it('stop() leaves it drawn where it was, as its own style', async () => {
    const { stop } = await import('./play');
    const el = fakeElement();
    play(el, move);
    el.made[0]!.time = 120;
    const at = stop(el)!;
    expect(at.ty).toBeGreaterThan(0);
    expect(at.ty).toBeLessThan(40);
    expect(el.style.transform).toBe(transformOf(at));
    expect(ownerOf(el)).toBeUndefined();
    expect(stop(el)).toBeNull();
  });
});

describe('detached', () => {
  it('reports a motion on an element no longer on the page', () => {
    const el = fakeElement();
    (el as { isConnected?: boolean }).isConnected = false;
    play(el, move);
    expect(reports().map((r) => r.rule)).toEqual(['detached']);
  });
});

describe('insetOf', () => {
  it('reads where a clip cuts an element at its top and left, in px', () => {
    expect(insetOf('inset(12px 4px 0px 8px round 20px)')).toEqual({ top: 12, left: 8 });
    expect(insetOf('inset(6px)')).toEqual({ top: 6, left: 6 });
    expect(insetOf('inset(6px 3px)')).toEqual({ top: 6, left: 3 });
    expect(insetOf('none')).toEqual({ top: 0, left: 0 });
    expect(insetOf('circle(50%)')).toEqual({ top: 0, left: 0 });
  });
});

describe('leftAbove (the end check)', () => {
  it('adds up what the motions of the ancestors still have to go', async () => {
    const body = fakeElement();
    const box = Object.assign(fakeElement(), { parentElement: body });
    const el = Object.assign(fakeElement(), { parentElement: box }) as unknown as Target;
    expect(leftAbove(el)).toEqual({ x: 0, y: 0 });
    play(body, { ...move, from: { ...REST, tx: 8 } });
    play(box, move);
    expect(leftAbove(el)).toEqual({ x: -8, y: -40 });
    box.made[0]!.time = 240;
    expect(leftAbove(el).y).toBeCloseTo(0);
    // Not its own, and nothing once theirs ended.
    play(el, move);
    body.made[0]!.finish();
    box.made[0]!.finish();
    await vi.waitFor(() => expect(leftAbove(el)).toEqual({ x: 0, y: 0 }));
  });
});

describe('by the translate property', () => {
  it('moves by `translate`, leaving the element’s own transform alone', () => {
    const el = fakeElement({ transform: 'rotate(3deg)' });
    play(el, move, { via: 'translate' });
    expect(el.made).toHaveLength(1);
    expect(el.made[0]!.keyframes).toEqual([{ translate: '0px 40px' }, { translate: 'none' }]);
    expect(el.style.transform).toBe('rotate(3deg)');
  });

  it('onto a hold: glides to where the hold has it, and leaves the hold as it was', () => {
    const el = fakeElement({ translate: '0px -20px' });
    play(el, move, { via: 'translate', onto: true });
    expect(el.made[0]!.keyframes).toEqual([{ translate: '0px 20px' }, { translate: '0px -20px' }]);
    expect(el.style.translate).toBe('0px -20px');
  });

  it('a leave by translate writes its end there, and settle() takes it back', async () => {
    const { settle } = await import('./play');
    const el = fakeElement();
    play(el, { ...move, kind: 'leave', from: REST, to: { ...REST, ty: 30 } }, { via: 'translate' });
    expect(el.style.translate).toBe('0px 30px');
    expect(el.style.transform).toBeUndefined();
    settle(el);
    expect(el.style.translate).toBeUndefined();
  });

  it('stop() leaves it drawn by translate where it was', async () => {
    const { stop } = await import('./play');
    const el = fakeElement();
    play(el, move, { via: 'translate' });
    el.made[0]!.time = 120;
    const at = stop(el)!;
    expect(el.style.translate).toBe(`0px ${Math.round(at.ty * 1000) / 1000}px`);
  });
});

describe('taking over by the other property', () => {
  it('a glide by translate taking over a move by transform starts from where that has it', () => {
    const el = fakeElement();
    play(el, move);
    el.made[0]!.time = 120;
    play(el, { ...move, from: { ...REST, ty: 10 } }, { via: 'translate' });
    const glide = el.made.find((a) => 'translate' in a.keyframes[0]!)!;
    const ty = parseFloat(String(glide.keyframes[0]!.translate).split(' ')[1]!);
    // (10 of its own plus what's left of the move's 40.)
    expect(ty).toBeGreaterThan(10);
    expect(ty).toBeLessThan(50);
    expect(el.made[0]!.playState).toBe('idle');
  });
});

describe('what can wait waits for motion (afterPlays, FexwPUA7)', () => {
  /** A fresh runtime: other tests leave fakes playing that never end */
  const fresh = async () => {
    vi.resetModules();
    return import('./play');
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  afterEach(() => vi.useRealTimers());

  it('resolves at once when nothing plays', async () => {
    const rt = await fresh();
    expect(rt.anyPlaying()).toBe(false);
    let done = false;
    void rt.afterPlays().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(true);
  });

  it('waits while a play runs, and goes on as it ends', async () => {
    const rt = await fresh();
    const el = fakeElement();
    rt.play(el, move);
    expect(rt.anyPlaying()).toBe(true);
    let done = false;
    void rt.afterPlays(10_000).then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    el.made[0]!.finish();
    await tick();
    expect(rt.anyPlaying()).toBe(false);
    expect(done).toBe(true);
  });

  it('waits for the last of several, and for one that took over another', async () => {
    const rt = await fresh();
    const a = fakeElement();
    const b = fakeElement();
    rt.play(a, move);
    rt.play(b, move);
    // (Taken over: the first one is cancelled, the second goes on.)
    rt.play(a, { ...move, from: { ...REST, ty: 80 } });
    let done = false;
    void rt.afterPlays(10_000).then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    b.made[0]!.finish();
    await tick();
    expect(done).toBe(false);
    a.made[1]!.finish();
    await tick();
    expect(done).toBe(true);
  });

  it('a cancelled play holds nothing', async () => {
    const rt = await fresh();
    const el = fakeElement();
    const p = rt.play(el, move);
    let done = false;
    void rt.afterPlays(10_000).then(() => (done = true));
    p.cancel();
    await tick();
    expect(done).toBe(true);
  });

  it('never holds longer than its cap, however long a motion plays', async () => {
    vi.useFakeTimers();
    const rt = await fresh();
    rt.play(fakeElement(), move);
    let done = false;
    void rt.afterPlays().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(rt.HOLD_MAX_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(rt.anyPlaying()).toBe(true);
  });

  it('lets go at once when what it holds is wanted now (its signal aborts)', async () => {
    const rt = await fresh();
    rt.play(fakeElement(), move);
    const wanted = new AbortController();
    let done = false;
    void rt.afterPlays(10_000, wanted.signal).then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    wanted.abort();
    await Promise.resolve();
    expect(done).toBe(true);
  });

  it('a motion held under the finger holds nothing until it is let go', async () => {
    const rt = await fresh();
    const el = fakeElement();
    const p = rt.play(el, move, { held: true });
    expect(rt.anyPlaying()).toBe(false);
    rt.letGo(p, true);
    expect(rt.anyPlaying()).toBe(true);
    el.made[0]!.finish();
    await tick();
    expect(rt.anyPlaying()).toBe(false);
  });

  it('an instant play (reduced motion) holds nothing', async () => {
    const rt = await fresh();
    rt.play(fakeElement(), { ...move, duration: 0 });
    expect(rt.anyPlaying()).toBe(false);
  });
});

describe('startUnder (aLvmUDUP)', () => {
  /** A style with the CSSStyleDeclaration calls startUnder makes */
  function fakeStyle() {
    const v = new Map<string, string>();
    return {
      v,
      getPropertyValue: (p: string) => v.get(p) ?? '',
      setProperty: (p: string, x: string) => void v.set(p, x),
      removeProperty: (p: string) => void v.delete(p),
    };
  }
  /** An element whose animations have a target, keyframes and a `ready` let go by hand */
  function readyElement() {
    const style = fakeStyle();
    const made: { go: () => void; drop: () => void; end: () => void; a: Animation }[] = [];
    const el = {
      style,
      animate(keyframes: Keyframe[], options: KeyframeAnimationOptions) {
        let go!: () => void;
        let drop!: () => void;
        const ready = new Promise<Animation>((res, rej) => {
          go = () => res(a as unknown as Animation);
          drop = () => rej(new DOMException('cancelled', 'AbortError'));
        });
        ready.catch(() => {});
        let end!: () => void;
        const finished = new Promise<Animation>(
          (res) => (end = () => res(a as unknown as Animation)),
        );
        const a = {
          id: options.id ?? '',
          playState: 'running',
          currentTime: 0,
          startTime: null,
          ready,
          finished,
          effect: {
            target: el,
            getKeyframes: () =>
              keyframes.map((k, i) => ({ offset: i / (keyframes.length - 1), ...k })),
            getComputedTiming: () => ({
              delay: options.delay ?? 0,
              fill: options.fill ?? 'auto',
              endTime: Number(options.duration ?? 0),
            }),
          },
          cancel: () => drop(),
          pause() {},
        };
        made.push({ go, drop, end, a: a as unknown as Animation });
        return a as unknown as Animation;
      },
      getAnimations: () => [],
    };
    return { el: el as unknown as Target & HTMLElement, style, made };
  }
  let frames: (() => void)[] = [];
  const frame = () => {
    const all = frames;
    frames = [];
    for (const f of all) f();
  };
  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => frames.push(f));
  });
  afterEach(() => vi.unstubAllGlobals());
  const tick = () => new Promise((r) => setTimeout(r, 0));

  const close: Track = {
    key: 'card',
    kind: 'pose',
    from: REST,
    to: { ...REST, ty: 120, opacity: 0.5 },
    duration: 280,
    delay: 0,
    curve: CURVES.out,
  };

  it('keeps the start under a motion until it runs, then its end', async () => {
    const { el, style, made } = readyElement();
    const p = play(el, close);
    // play() wrote its end under it…
    expect(style.v.get('transform')).toBe('translate(0px, 120px)');
    startUnder(p.animations);
    // …which a frame drawn before the animations run would show: the start is there instead.
    expect(style.v.get('transform')).toBe('none');
    expect(style.v.get('opacity')).toBe('1');
    for (const m of made) m.go();
    await tick();
    expect(style.v.get('transform')).toBe('none');
    // (Two frames after it's ready: one given a start time is ready before it's drawn)
    frame();
    expect(style.v.get('transform')).toBe('none');
    frame();
    expect(style.v.get('transform')).toBe('translate(0px, 120px)');
    expect(style.v.get('opacity')).toBe('0.5');
  });

  it('ready only after it ended (a long frame as it began): its end, not its start, once over', async () => {
    const { el, style, made } = readyElement();
    startUnder(play(el, close).animations);
    expect(style.v.get('opacity')).toBe('1');
    for (const m of made) m.end();
    await tick();
    expect(style.v.get('transform')).toBe('translate(0px, 120px)');
    expect(style.v.get('opacity')).toBe('0.5');
  });

  it('puts back nothing over what a motion taking over wrote', async () => {
    const { el, style, made } = readyElement();
    startUnder(play(el, close).animations);
    play(el, { ...close, from: { ...REST, ty: 60 }, to: REST });
    expect(style.v.has('transform')).toBe(false);
    for (const m of made) m.go();
    await tick();
    frame();
    frame();
    expect(style.v.has('transform')).toBe(false);
    expect(style.v.has('opacity')).toBe(false);
  });

  it('holds the start through its delay, as play() makes it (fill backwards)', () => {
    const { el, style } = readyElement();
    startUnder(play(el, { ...close, delay: 40 }).animations);
    expect(style.v.get('transform')).toBe('none');
  });

  it('settled while held: its rest stays, nothing put back over it', async () => {
    const { el, style, made } = readyElement();
    const p = play(el, close);
    startUnder(p.animations);
    p.cancel();
    settleOwn(el, p);
    const rest = new Map(style.v);
    for (const m of made) m.go();
    await tick();
    frame();
    frame();
    expect(style.v).toEqual(rest);
  });

  it('a newer hold of the same property is put back by it alone', async () => {
    const { el, style, made } = readyElement();
    style.setProperty('opacity', '1');
    const first = el.animate([{ opacity: '0.2' }, { opacity: '1' }], {
      duration: 200,
      fill: 'both',
    });
    startUnder([first]);
    const second = el.animate([{ opacity: '0' }, { opacity: '1' }], {
      duration: 200,
      fill: 'both',
    });
    startUnder([second]);
    expect(style.v.get('opacity')).toBe('0');
    // The first one goes: the second's hold stays…
    first.cancel();
    await tick();
    expect(style.v.get('opacity')).toBe('0');
    // …until it runs; then what was there before both.
    made[1]!.go();
    await tick();
    frame();
    frame();
    expect(style.v.get('opacity')).toBe('1');
  });

  it('cancelled before it runs: what was there goes back at once', async () => {
    const { el, style } = readyElement();
    style.setProperty('opacity', '1');
    const a = el.animate([{ opacity: '0' }, { opacity: '1' }], { duration: 200, fill: 'both' });
    startUnder([a]);
    expect(style.v.get('opacity')).toBe('0');
    a.cancel();
    await tick();
    expect(style.v.get('opacity')).toBe('1');
  });

  it('leaves alone an animation not drawn before its delay', () => {
    const { el, style } = readyElement();
    const a = el.animate([{ opacity: '0' }, { opacity: '1' }], { duration: 200, delay: 50 });
    startUnder([a]);
    expect(style.v.has('opacity')).toBe(false);
  });
});
