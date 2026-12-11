import { describe, expect, it } from 'vitest';
import {
  CURVES,
  REST,
  checkPlan,
  interrupt,
  jumps,
  length,
  planLayout,
  sample,
  velocity,
  type Box,
  type Track,
} from './plan';

/** A seeded random source, so a failing case is the same on every run (its seed is in the name) */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

/** A list of `n` rows of random heights, top to bottom from `y` */
function rows(rand: () => number, keys: string[], y = 0): Map<string, Box> {
  const out = new Map<string, Box>();
  for (const k of keys) {
    const h = 32 + Math.round(rand() * 40);
    out.set(k, { x: 0, y, w: 360, h });
    y += h;
  }
  return out;
}

/** A random layout change of a list: rows reordered, some gone, some new */
function change(rand: () => number) {
  const n = 3 + Math.floor(rand() * 12);
  const keys = Array.from({ length: n }, (_, i) => `r${i}`);
  const kept = keys.filter(() => rand() > 0.2);
  const added = Array.from({ length: Math.floor(rand() * 3) }, (_, i) => `n${i}`);
  const next = shuffle([...kept, ...added], rand);
  return { before: rows(rand, keys), after: rows(rand, next, Math.round(rand() * 40)) };
}

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);

/** Shuffled with `rand` (Fisher–Yates): the same order on every engine (a random comparator to
 * `sort` isn't: CI's Node ordered seed 145 otherwise than a local machine's) */
function shuffle<T>(items: T[], rand: () => number) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

describe('planLayout', () => {
  it('moves what stayed from its old place to its new one, and only that', () => {
    const before = new Map([
      ['a', { x: 0, y: 0, w: 100, h: 40 }],
      ['b', { x: 0, y: 40, w: 100, h: 40 }],
    ]);
    const after = new Map([
      ['b', { x: 0, y: 0, w: 100, h: 40 }],
      ['a', { x: 0, y: 40, w: 100, h: 40 }],
    ]);
    const plan = planLayout(before, after, { duration: 240 });
    expect(plan.tracks.map((t) => [t.key, t.kind, t.from.ty])).toEqual([
      ['b', 'move', 40],
      ['a', 'move', -40],
    ]);
    expect(plan.tracks.every((t) => t.to === REST)).toBe(true);
  });

  it('leaves alone what moved less than a pixel or stayed out of view', () => {
    const before = new Map([
      ['still', { x: 0, y: 10, w: 100, h: 40 }],
      ['far', { x: 0, y: 2000, w: 100, h: 40 }],
    ]);
    const after = new Map([
      ['still', { x: 0, y: 10.4, w: 100, h: 40 }],
      ['far', { x: 0, y: 2100, w: 100, h: 40 }],
    ]);
    const view = { x: 0, y: 0, w: 400, h: 800 };
    expect(planLayout(before, after, { duration: 240, view }).tracks).toEqual([]);
  });

  it('uncovers what came and covers what went, a fade on its own curve', () => {
    const plan = planLayout(
      new Map([['gone', { x: 0, y: 0, w: 100, h: 40 }]]),
      new Map([['new', { x: 0, y: 0, w: 100, h: 50 }]]),
      { duration: 240, radius: 8 },
    );
    const enter = plan.tracks.find((t) => t.key === 'new')!;
    const leave = plan.tracks.find((t) => t.key === 'gone')!;
    // (Half a px short of empty, at opacity 0: an empty shape plays on the main thread, `shut`)
    expect(enter.from.clip).toEqual({ top: 0, right: 0, bottom: 49.5, left: 0, r: 8 });
    expect(sample(enter, 240)).toEqual(REST);
    expect(enter.fade).toBeDefined();
    expect(sample(leave, 240).clip?.bottom).toBe(39.5);
    expect(sample(leave, 240).opacity).toBe(0);
  });

  it('with reduced motion only fades, nothing moves', () => {
    for (const seed of SEEDS.slice(0, 50)) {
      const { before, after } = change(rng(seed));
      const plan = planLayout(before, after, { duration: 240, reduced: true });
      for (const t of plan.tracks) {
        expect(t.from.tx, `seed ${seed}`).toBe(0);
        expect(t.from.ty, `seed ${seed}`).toBe(0);
        expect(t.from.clip, `seed ${seed}`).toBeNull();
      }
    }
  });
});

describe('a plan keeps the rules (random layout changes)', () => {
  it.each(SEEDS)('seed %i: ends on the layout, never turns back, never jumps', (seed) => {
    const { before, after } = change(rng(seed));
    const plan = planLayout(before, after, { duration: 240, radius: 8 });
    expect(checkPlan(plan)).toEqual([]);
    for (const t of plan.tracks) expect(jumps(t), t.key).toEqual([]);
  });
});

describe('interrupt', () => {
  it.each(SEEDS)('seed %i: goes on from where each element is drawn, at its speed', (seed) => {
    const rand = rng(seed);
    const first = change(rand);
    const plan = planLayout(first.before, first.after, { duration: 240 });
    const t = Math.round(rand() * 240);
    // A second change of the same list while the first plays.
    const keys = shuffle([...first.after.keys()], rand);
    const next = rows(rand, keys);
    const plan2 = interrupt(plan, t, first.after, next, { duration: 240 });
    expect(checkPlan(plan2)).toEqual([]);
    for (const tr of plan2.tracks) {
      const old = plan.tracks.find((o) => o.key === tr.key);
      const a = old ? sample(old, t - 1000 / 60) : null;
      const b = old ? sample(old, t) : null;
      // (What it moved on the frame before, or at its speed then: taken over a ms after it started,
      // that frame was mostly before it, seed 140.)
      const v = old ? velocity(old, t) : { x: 0, y: 0 };
      const lead =
        a && b
          ? Math.max(Math.hypot(b.tx - a.tx, b.ty - a.ty), Math.hypot(v.x, v.y) * (1000 / 60))
          : 0;
      expect(jumps(tr, undefined, undefined, undefined, lead), tr.key).toEqual([]);
    }
    for (const track2 of plan2.tracks) {
      const old = plan.tracks.find((o) => o.key === track2.key);
      if (!old || track2.kind !== 'move' || old.kind !== 'move') continue;
      // Drawn at the same place on the screen in the frame of the switch.
      const box = first.after.get(track2.key)!;
      const now = next.get(track2.key)!;
      const was = sample(old, t);
      const is = sample(track2, 0);
      expect(now.y + is.ty).toBeCloseTo(box.y + was.ty, 6);
      expect(now.x + is.tx).toBeCloseTo(box.x + was.tx, 6);
      // And sets off the way it was going (no kink): same direction, unless it was at rest.
      const v1 = velocity(old, t).y;
      const v2 = velocity(track2, 0).y;
      if (Math.abs(v1) > 0.05 && Math.abs(is.ty) > 4) expect(Math.sign(v2)).toBe(Math.sign(v1));
    }
  });
});

describe('checkPlan', () => {
  const move: Track = {
    key: 'a',
    kind: 'move',
    from: { ...REST, ty: 100 },
    to: REST,
    duration: 240,
    delay: 0,
    curve: CURVES.out,
  };

  it('passes a plain move', () => expect(checkPlan({ tracks: [move] })).toEqual([]));

  it('fails a track that doesn’t end at rest', () => {
    const rules = checkPlan({ tracks: [{ ...move, to: { ...REST, ty: 0.5 } }] }).map((v) => v.rule);
    expect(rules).toContain('ends-at-rest');
  });

  it('fails a curve that overshoots and comes back', () => {
    const back = {
      ...move,
      curve: {
        ...CURVES.out,
        y: (x: number) => Math.sin(x * Math.PI * 0.75) / Math.sin(Math.PI * 0.75),
      },
    };
    expect(checkPlan({ tracks: [back] }).map((v) => v.rule)).toContain('turns-back');
  });

  it('fails two tracks for one element', () => {
    expect(checkPlan({ tracks: [move, move] }).map((v) => v.rule)).toContain('one-owner');
  });

  it('jumps finds a step far bigger than its neighbours', () => {
    const step = { ...move, curve: { ...CURVES.out, y: (x: number) => (x < 0.5 ? 0 : 1) } };
    expect(jumps(step).length).toBeGreaterThan(0);
    expect(jumps(move)).toEqual([]);
  });

  it('length is the end of the last track', () => {
    expect(length({ tracks: [move, { ...move, key: 'b', delay: 60 }] })).toBe(300);
  });
});

describe('opacity stops', () => {
  it('follow the track’s eased progress, straight between stops', async () => {
    const { stopsAt } = await import('./plan');
    expect(stopsAt(1, [[0.45, 0]], 0, 0)).toBe(1);
    expect(stopsAt(1, [[0.45, 0]], 0, 0.225)).toBeCloseTo(0.5, 9);
    expect(stopsAt(1, [[0.45, 0]], 0, 0.6)).toBe(0);
    expect(stopsAt(0, [[0.5, 1]], 1, 0.25)).toBeCloseTo(0.5, 9);
    const t: Track = {
      key: 'a',
      kind: 'leave',
      from: REST,
      to: { ...REST, opacity: 0, tx: 40 },
      duration: 200,
      delay: 0,
      curve: CURVES.inOut,
      opacityStops: [[0.45, 0]],
    };
    // Gone once the move is 45 % of the way.
    const half = sample(t, 100);
    expect(half.opacity).toBe(0);
    expect(sample(t, 0).opacity).toBe(1);
  });
});

describe('turnsOf', () => {
  it('counts how often a curve turns back: none for an ease, each overshoot of a spring', async () => {
    const { turnsOf } = await import('./plan');
    expect(turnsOf(CURVES.out)).toBe(0);
    // (Past 1 and back, below it and back up, past it again a little: three turns.)
    const spring = {
      css: '',
      y: (x: number) => 1 - Math.cos(3 * Math.PI * x) * (1 - x),
      slope: () => 0,
    };
    expect(turnsOf(spring as never)).toBe(3);
  });
});
