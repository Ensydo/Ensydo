import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// animationsBusyFor follows the page's animations as they start (watchMotion), and never asks the
// browser for them: document.getAnimations() updated the page's style each call (vfiGcwN6).
vi.mock('./motion-label', () => ({ motionBusyFor: () => 0 }));
vi.mock('./motion/runtime/play', () => ({ HOLD_MAX_MS: 600, afterPlays: async () => {} }));

type Listener = (e: Event) => void;

class FakeAnimation {
  playState = 'running';
  currentTime: number | null = 0;
  playbackRate = 1;
  #on = new Map<string, (() => void)[]>();
  constructor(
    readonly target: FakeElement,
    readonly timing: EffectTiming,
  ) {}
  get effect() {
    return { target: this.target, getTiming: () => this.timing };
  }
  addEventListener(type: string, fn: () => void) {
    this.#on.set(type, [...(this.#on.get(type) ?? []), fn]);
  }
  fire(type: 'finish' | 'cancel') {
    this.playState = type === 'finish' ? 'finished' : 'idle';
    for (const fn of this.#on.get(type) ?? []) fn();
  }
}

class FakeElement {
  isConnected = true;
  attrs = new Set<string>();
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  closest() {
    return null;
  }
  animate(_k: unknown, options: EffectTiming) {
    return new FakeAnimation(this, options);
  }
}
class FakeTransitionEvent {
  constructor(
    readonly type: string,
    readonly target: FakeElement,
    readonly propertyName: string,
  ) {}
}
class FakeAnimationEvent {
  constructor(
    readonly type: string,
    readonly target: FakeElement,
    readonly animationName: string,
  ) {}
}

let listeners: Map<string, Listener>;
let now: number;
const send = (e: FakeTransitionEvent | FakeAnimationEvent) =>
  listeners.get(e.type)!(e as unknown as Event);

async function load() {
  vi.resetModules();
  const calm = await import('./calm');
  calm.watchMotion();
  return calm;
}

beforeEach(() => {
  listeners = new Map();
  now = 1000;
  // A fresh prototype each time: watchMotion patches `animate` on it.
  vi.stubGlobal('Element', FakeElement);
  FakeElement.prototype.animate = function (this: FakeElement, _k: unknown, o: EffectTiming) {
    return new FakeAnimation(this, o);
  } as never;
  vi.stubGlobal('TransitionEvent', FakeTransitionEvent);
  vi.stubGlobal('AnimationEvent', FakeAnimationEvent);
  vi.stubGlobal('document', {
    documentElement: { dataset: { calm: 'on' }, hasAttribute: () => false },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    getAnimations: () => {
      throw new Error('asked the browser for its animations');
    },
  });
  vi.stubGlobal('performance', { now: () => now });
});
afterEach(() => vi.unstubAllGlobals());

describe('animationsBusyFor (vfiGcwN6)', () => {
  it('follows nothing with calm off (nothing would let go of it)', async () => {
    const { animationsBusyFor } = await load();
    document.documentElement.dataset.calm = undefined;
    const el = new FakeElement();
    el.animate([], { duration: 300 });
    send(new FakeTransitionEvent('transitionrun', el, 'opacity'));
    document.documentElement.dataset.calm = 'on';
    expect(animationsBusyFor()).toBe(0);
  });

  it('knows a Web Animation until it ends, without asking the browser', async () => {
    const { animationsBusyFor } = await load();
    const el = new FakeElement();
    const a = el.animate([], { duration: 300 }) as unknown as FakeAnimation;
    expect(animationsBusyFor()).toBe(300);
    a.currentTime = 200;
    expect(animationsBusyFor()).toBe(100);
    a.fire('finish');
    expect(animationsBusyFor()).toBe(0);
  });

  it('leaves out endless, long and paused Web Animations, and drops cancelled ones', async () => {
    const { animationsBusyFor } = await load();
    const el = new FakeElement();
    el.animate([], { duration: 500, iterations: Infinity });
    el.animate([], { duration: 5000 });
    const paused = el.animate([], { duration: 400 }) as unknown as FakeAnimation;
    paused.playState = 'paused';
    expect(animationsBusyFor()).toBe(0);
    const c = el.animate([], { duration: 200, delay: 100 }) as unknown as FakeAnimation;
    expect(animationsBusyFor()).toBe(300);
    c.fire('cancel');
    expect(animationsBusyFor()).toBe(0);
  });

  it('follows a CSS transition from its run to its end, a retarget kept', async () => {
    const { animationsBusyFor } = await load();
    const el = new FakeElement();
    send(new FakeTransitionEvent('transitionrun', el, 'opacity'));
    expect(animationsBusyFor()).toBeGreaterThan(0);
    // Retargeted: a run and a cancel in one frame, either order
    send(new FakeTransitionEvent('transitionrun', el, 'opacity'));
    send(new FakeTransitionEvent('transitioncancel', el, 'opacity'));
    expect(animationsBusyFor()).toBeGreaterThan(0);
    send(new FakeTransitionEvent('transitionend', el, 'opacity'));
    expect(animationsBusyFor()).toBe(0);
  });

  it('lets go of a CSS animation that repeats, runs too long, leaves or counts down', async () => {
    const { animationsBusyFor } = await load();
    const pulse = new FakeElement();
    send(new FakeAnimationEvent('animationstart', pulse, 'pulse'));
    send(new FakeAnimationEvent('animationiteration', pulse, 'pulse'));
    expect(animationsBusyFor()).toBe(0);

    const gone = new FakeElement();
    send(new FakeAnimationEvent('animationstart', gone, 'fade'));
    gone.isConnected = false;
    expect(animationsBusyFor()).toBe(0);

    // A spinner or skeleton repeats: not motion from its start (the sync icon spins each sync)
    send(new FakeAnimationEvent('animationstart', new FakeElement(), 'spin'));
    send(new FakeAnimationEvent('animationstart', new FakeElement(), 'pulse'));
    expect(animationsBusyFor()).toBe(0);

    const ring = new FakeElement();
    ring.attrs.add('data-not-motion');
    send(new FakeAnimationEvent('animationstart', ring, 'time-ring'));
    expect(animationsBusyFor()).toBe(0);

    const slow = new FakeElement();
    send(new FakeTransitionEvent('transitionrun', slow, 'width'));
    expect(animationsBusyFor()).toBeGreaterThan(0);
    now += 2000;
    expect(animationsBusyFor()).toBe(0);
  });
});
