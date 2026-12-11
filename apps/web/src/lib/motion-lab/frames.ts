/**
 * How smooth one action was, for /dev/calm: every frame from just before the action until a
 * moment after its animations ended, split into the tap (until the first frame), the motion (while
 * a finite animation runs) and after it (where work that waited for the motion lands).
 */

export interface FrameReport {
  /** From the action to its first frame: the tap's own work (ms) */
  tapMs: number;
  /** From the action to the first frame where something moves (ms): what a tap feels like */
  startMs: number;
  /** Frames drawn while something moved */
  frames: number;
  /** Screen refreshes missed while something moved */
  dropped: number;
  /** The longest frame while something moved (ms) */
  worstMs: number;
  /** How long it moved (ms) */
  motionMs: number;
  /** The longest frame in the half second after (ms): the work that waited */
  afterMs: number;
  /** The display's frame time (ms) */
  budgetMs: number;
  /** The first frames from the action on (ms each), `*` where something moved */
  timeline: string;
}

/** Longer isn't motion (a countdown): as calm.ts */
const LONGEST_MOTION_MS = 2000;

/** Whether an animation has an end (and a short one): asked once per animation */
const finiteness = new WeakMap<Animation, boolean>();
const finite = (a: Animation) => {
  let f = finiteness.get(a);
  if (f === undefined) {
    const end = a.effect?.getComputedTiming().endTime;
    f = typeof end === 'number' && Number.isFinite(end) && end > 0 && end <= LONGEST_MOTION_MS;
    finiteness.set(a, f);
  }
  return f;
};

/**
 * The finite animations running, collected as they start rather than asked for every frame (asking
 * the browser for all of them restyles the page: ~3 ms a frame on a slow phone, which the
 * measuring itself then lost), and dropped as they finish or are cancelled (asking each for its
 * state every frame cost as much again with a dozen of them). Web Animations as they're made; CSS
 * ones on the frame they start.
 */
class Started {
  #running = new Set<Animation>();
  #look = false;
  /** Collecting (only while measuring: nothing kept otherwise) */
  on = false;
  /** When the first animation started after measuring began (performance.now()) */
  firstNew = 0;
  constructor() {
    const animate = Element.prototype.animate;
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- read inside the patched method
    const self = this;
    Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
      const a = animate.apply(this, args);
      if (self.on && self.#add(a) && !self.firstNew) self.firstNew = performance.now();
      return a;
    };
    const started = () => {
      this.#look = this.on;
      if (this.on && !this.firstNew) this.firstNew = performance.now();
    };
    document.addEventListener('transitionrun', started, true);
    document.addEventListener('animationstart', started, true);
  }
  /** Whether it counts (finite): kept until it ends */
  #add(a: Animation) {
    if (this.#running.has(a)) return true;
    if (!finite(a)) return false;
    this.#running.add(a);
    const gone = () => this.#running.delete(a);
    a.addEventListener('finish', gone, { once: true });
    a.addEventListener('cancel', gone, { once: true });
    a.addEventListener('remove', gone, { once: true });
    return true;
  }
  look() {
    this.#look = true;
  }
  clear() {
    this.#running.clear();
  }
  /** Something finite moves now (once a frame) */
  moving() {
    if (this.#look) {
      this.#look = false;
      for (const a of document.getAnimations())
        if (a.playState === 'running' || a.pending) this.#add(a);
    }
    return this.#running.size > 0;
  }
}

export class FrameMeter {
  /** Recent frame intervals, for the display's frame time */
  #recent: number[] = [];
  #last = 0;
  #log: { t: number; moving: boolean }[] | null = null;
  #t0 = 0;
  #started = new Started();

  constructor() {
    const loop = (now: number) => {
      if (this.#last) {
        this.#recent.push(now - this.#last);
        if (this.#recent.length > 120) this.#recent.shift();
      }
      this.#last = now;
      if (this.#log) this.#log.push({ t: now, moving: this.#started.moving() });
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** The display's frame time: the shortest tenth of recent frames (16.7 at 60 Hz, 8.3 at 120) */
  budget() {
    if (this.#recent.length < 20) return 1000 / 60;
    const sorted = [...this.#recent].sort((a, b) => a - b);
    return Math.max(4, sorted[Math.floor(sorted.length * 0.1)]!);
  }

  start() {
    this.#t0 = performance.now();
    this.#log = [];
    this.#started.on = true;
    this.#started.firstNew = 0;
    // What's already moving counts too.
    this.#started.look();
  }

  /** Waits until it has stopped moving (at most 4 s), and half a second more; then the report */
  async stop(): Promise<FrameReport> {
    const budget = this.budget();
    const log = this.#log ?? [];
    const began = performance.now();
    let stillSince = 0;
    while (performance.now() - began < 4000) {
      await new Promise((r) => requestAnimationFrame(r));
      const moved = log.some((f) => f.moving);
      const last = log.at(-1);
      if (moved && last && !last.moving) stillSince ||= last.t;
      else if (last?.moving) stillSince = 0;
      if (stillSince && performance.now() - stillSince > 500) break;
      // Nothing moved at all within a second: nothing to wait for.
      if (!moved && performance.now() - this.#t0 > 1000) break;
    }
    this.#log = null;
    this.#started.on = false;
    this.#started.clear();
    const first = log[0];
    const tapMs = first ? first.t - this.#t0 : 0;
    const firstMoving = log.findIndex((f) => f.moving);
    let lastMoving = -1;
    for (let i = log.length - 1; i >= 0; i--)
      if (log[i]!.moving) {
        lastMoving = i;
        break;
      }
    let dropped = 0;
    let worst = 0;
    let frames = 0;
    // Frames ending while it moved (the frame that ends the motion included)
    const end = Math.min(log.length - 1, lastMoving + 1);
    for (let i = Math.max(1, firstMoving + 1); firstMoving >= 0 && i <= end; i++) {
      const dt = log[i]!.t - log[i - 1]!.t;
      frames++;
      worst = Math.max(worst, dt);
      dropped += Math.max(0, Math.round(dt / budget) - 1);
    }
    let after = 0;
    const endT = log[end]?.t ?? 0;
    for (let i = end + 1; i < log.length; i++)
      if (log[i]!.t - endT <= 500) after = Math.max(after, log[i]!.t - log[i - 1]!.t);
    return {
      tapMs: Math.round(tapMs),
      // (The first frame begun after something new started: rAF times are when a frame begins.)
      startMs: (() => {
        const from = this.#started.firstNew;
        const f = from ? log.find((x) => x.t >= from) : undefined;
        return f ? Math.round(f.t - this.#t0) : 0;
      })(),
      frames,
      dropped,
      worstMs: Math.round(worst),
      motionMs: firstMoving >= 0 ? Math.round(endT - log[firstMoving]!.t) : 0,
      afterMs: Math.round(after),
      budgetMs: Math.round(budget * 10) / 10,
      timeline: log
        .slice(0, 10)
        .map((f, i) => `${Math.round(f.t - (i ? log[i - 1]!.t : this.#t0))}${f.moving ? '*' : ''}`)
        .join(' '),
    };
  }
}
