import { describe, expect, it } from 'vitest';
import { checkPlan, jumps, REST, sample } from './plan';
import { morphAt, planMorph, type MorphGeometry } from './morph';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

function geometry(rand: () => number): MorphGeometry {
  const phone = rand() < 0.5;
  const W = phone ? 412 : 1280;
  const H = phone ? 915 : 800;
  const card = {
    top: 40 + rand() * 300,
    left: phone ? 0 : 280 + rand() * 40,
    width: phone ? W : 560,
    height: 180 + rand() * 300,
  };
  return {
    card,
    full: {
      top: 0,
      left: 0,
      width: W,
      height: H,
      radius: phone ? 0 : 16,
      padTop: 40,
      padBottom: 12,
    },
    radius: phone ? 20 : 16,
    padTop: 12,
    padBottom: 12,
    gripFull: 12 + 4 - 40,
    phone,
  };
}

const SEEDS = Array.from({ length: 100 }, (_, i) => i + 1);

describe('the card’s morph to full screen', () => {
  it.each(SEEDS)('seed %i: at 0 it’s cut exactly to the card, at 1 to nothing', (seed) => {
    const g = geometry(rng(seed));
    const at0 = morphAt(g, 0, 0).card.clip!;
    // Drawn box = the full box less the insets.
    expect(g.full.top + at0.top).toBeCloseTo(g.card.top, 6);
    expect(g.full.left + at0.left).toBeCloseTo(g.card.left, 6);
    expect(g.full.height - at0.top - at0.bottom).toBeCloseTo(g.card.height, 6);
    expect(at0.r).toBe(g.radius);
    const at1 = morphAt(g, 1, 0);
    expect(at1.card.clip).toEqual({ top: 0, right: 0, bottom: 0, left: 0, r: g.full.radius });
    // Its content where it is full screen, the grip at its place.
    expect(at1.body.ty).toBe(0);
    expect(at1.foot.ty).toBe(0);
    expect(at1.grip.ty).toBe(g.gripFull);
  });

  it.each(SEEDS)('seed %i: the content stays where the card has it at 0', (seed) => {
    const g = geometry(rng(seed));
    const f = morphAt(g, 0, 0);
    // The content's top, laid out full screen and moved, is the card's padding below its top.
    expect(g.full.top + g.full.padTop + f.body.ty).toBeCloseTo(g.card.top + g.padTop, 6);
  });

  it.each(SEEDS)(
    'seed %i: its text scrolled back as it was laid out full screen, it stays where it was at 0 (Crm7Wu2r)',
    (seed) => {
      const rand = rng(seed);
      const g = { ...geometry(rand), scrolled: 1 + rand() * 400 };
      const f = morphAt(g, 0, 0);
      // The text is the scrolled amount further down full screen: moved up as much.
      expect(g.full.top + g.full.padTop + f.body.ty).toBeCloseTo(
        g.card.top + g.padTop - g.scrolled,
        6,
      );
      // The bottom row (it doesn't scroll) stays at the card's bottom, and the stuck title at
      // its top.
      const foot = morphAt({ ...g, scrolled: 0 }, 0, 0);
      expect(f.body.ty + f.foot.ty).toBeCloseTo(foot.body.ty + foot.foot.ty, 6);
      expect(f.body.ty + f.stick.ty).toBeCloseTo(foot.body.ty, 6);
      for (const moves of [false, true]) {
        const m = morphAt({ ...g, moves }, 0.4, 0);
        const m0 = morphAt({ ...g, moves, scrolled: 0 }, 0.4, 0);
        expect(m.body.ty + m.stick.ty).toBeCloseTo(m0.body.ty, 6);
      }
      const at1 = morphAt(g, 1, 0);
      expect([at1.body.ty, at1.foot.ty, at1.stick.ty]).toEqual([0, 0, 0]);
    },
  );

  it.each(SEEDS)(
    'seed %i: moved by a drag, only its clip and content move, not the card (hBvJP1vi)',
    (seed) => {
      const rand = rng(seed);
      const g = { ...geometry(rand), scrolled: rand() < 0.5 ? 0 : rand() * 400 };
      const p = rand();
      const t = (rand() - 0.5) * 600;
      const still = morphAt(g, p, 0);
      const moved = morphAt(g, p, t);
      // A translate and a clip on one element are drawn out of step (the clip a frame late):
      // the card's own box never moves.
      expect(moved.card.ty).toBe(0);
      expect(moved.surface.ty).toBe(0);
      // Its drawn box (the full box less the clip) and its content are `t` further down.
      const c = still.card.clip!;
      const m = moved.card.clip!;
      expect(m.top).toBeCloseTo(c.top + t, 6);
      expect(g.full.height - m.top - m.bottom).toBeCloseTo(g.full.height - c.top - c.bottom, 6);
      expect([m.left, m.right, m.r]).toEqual([c.left, c.right, c.r]);
      expect(moved.body.ty).toBeCloseTo(still.body.ty + t, 6);
      // What's in its content moves with it.
      for (const k of ['foot', 'grip'] as const) expect(moved[k].ty).toBe(still[k].ty);
    },
  );

  it.each(SEEDS)('seed %i: from a drag to either end, no part turns back or jumps', (seed) => {
    const rand = rng(seed);
    const g = { ...geometry(rand), scrolled: rand() < 0.5 ? 0 : rand() * 400 };
    const from = { p: rand(), t: (rand() - 0.5) * 120 };
    for (const to of [0, 1] as const) {
      const plan = planMorph(g, from, to, 260);
      expect(checkPlan({ tracks: [...plan.values()] })).toEqual([]);
      for (const t of plan.values()) expect(jumps(t), `${t.key} → ${to}`).toEqual([]);
      // Starts where the drag left it.
      const start = morphAt(g, from.p, from.t);
      for (const [k, track] of plan) expect(sample(track, 0).ty).toBeCloseTo(start[k].ty, 6);
    }
  });
});

/**
 * Phones (`moves`, jlmcOMlQ): cut by moves alone. What's drawn: the surface's box (`surface` cut
 * at its top, `inner` at its bottom), the card's content cut at the card's top edge and its cut
 * box's bottom edge (each moved there, its content back), the shadow's box moved and stretched.
 */
describe('the card’s morph by moves (phones)', () => {
  const phoneGeometry = (rand: () => number): MorphGeometry => {
    const W = 360 + rand() * 80;
    const H = 700 + rand() * 300;
    const side = rand() * 12;
    const top = 60 + rand() * 300;
    return {
      card: { top, left: side, width: W - 2 * side, height: 160 + rand() * (H - top - 220) },
      full: { top: 0, left: 0, width: W, height: H, radius: 0, padTop: 40, padBottom: 12 },
      radius: 18,
      padTop: 12,
      padBottom: 12,
      gripFull: 12 + 4 - 40,
      phone: true,
      moves: true,
      scrolled: rand() < 0.5 ? 0 : rand() * 400,
    };
  };
  /** What's drawn at (p, t): the surface's box, the shadow's, the content's cut edge and move */
  const drawn = (g: MorphGeometry, p: number, t: number) => {
    const f = morphAt(g, p, t);
    const F = g.full;
    const C = g.card;
    const top = F.top + f.surface.ty;
    return {
      surface: {
        top,
        bottom: F.top + f.surface.ty + f.inner.ty + F.height,
        left: F.left + f.surface.tx,
        right: F.left + f.surface.tx + f.surface.sx * F.width,
      },
      shade: {
        top: C.top + f.shade.ty,
        bottom: C.top + f.shade.ty + f.shade.sy * C.height,
        left: C.left + f.shade.tx,
        right: C.left + f.shade.tx + f.shade.sx * C.width,
        opacity: f.shade.opacity,
      },
      /** Where it cuts what it holds: the card's top edge, its cut box's bottom edge */
      cut: { top: F.top + f.card.ty, bottom: F.top + F.height + f.card.ty + f.cut.ty },
      /** Its content's move on the screen (the card's, the cut box's and its own) */
      content: f.card.ty + f.cut.ty + f.body.ty,
      f,
    };
  };

  it.each(SEEDS)('seed %i: at rest the card, full screen the screen, no clip-path', (seed) => {
    const g = phoneGeometry(rng(seed));
    const C = g.card;
    const at0 = drawn(g, 0, 0);
    for (const box of [at0.surface, at0.shade]) {
      expect(box.top).toBeCloseTo(C.top, 6);
      expect(box.bottom).toBeCloseTo(C.top + C.height, 6);
      expect(box.left).toBeCloseTo(C.left, 6);
      expect(box.right).toBeCloseTo(C.left + C.width, 6);
    }
    expect(at0.cut.top).toBeCloseTo(C.top, 6);
    expect(at0.cut.bottom).toBeCloseTo(C.top + C.height, 6);
    expect(at0.shade.opacity).toBe(1);
    const at1 = morphAt(g, 1, 0);
    for (const k of ['card', 'surface', 'inner', 'cut', 'body', 'foot'] as const)
      expect({ k, ...at1[k] }).toEqual({ k, ...REST });
    expect(at1.shade.opacity).toBe(0);
    for (const f of Object.values(morphAt(g, rng(seed)(), 0))) expect(f.clip).toBeNull();
  });

  it.each(SEEDS)(
    'seed %i: the content is where the clip-path morph has it, cut where its surface ends',
    (seed) => {
      const rand = rng(seed);
      const g = phoneGeometry(rand);
      const p = rand();
      const t = rand() < 0.3 ? rand() * 200 : 0;
      const d = drawn(g, p, t);
      const clipped = morphAt({ ...g, moves: false }, p, t);
      const c = clipped.card.clip!;
      // The same box as the clip-path cut…
      expect(d.surface.top).toBeCloseTo(g.full.top + c.top, 6);
      expect(d.surface.bottom).toBeCloseTo(g.full.top + g.full.height - c.bottom, 6);
      expect(d.surface.left).toBeCloseTo(g.full.left + c.left, 6);
      expect(d.surface.right).toBeCloseTo(g.full.left + g.full.width - c.right, 6);
      for (const k of ['top', 'bottom', 'left', 'right'] as const)
        expect(d.shade[k]).toBeCloseTo(d.surface[k], 6);
      // …what it holds cut at its edges (its text pulled back full screen is above the card's
      // top: cut there, not drawn over the rows above), and where it was.
      expect(d.cut.top).toBeCloseTo(d.surface.top, 6);
      expect(d.cut.bottom).toBeCloseTo(d.surface.bottom, 6);
      expect(d.content).toBeCloseTo(clipped.body.ty, 6);
      for (const k of ['foot', 'grip'] as const) expect(d.f[k].ty).toBe(clipped[k].ty);
    },
  );

  it.each(SEEDS)(
    'seed %i: played, its parts stay together on every frame (each a straight line between its ends)',
    (seed) => {
      const rand = rng(seed);
      const g = phoneGeometry(rand);
      const from = { p: rand(), t: rand() < 0.3 ? rand() * 120 : 0 };
      for (const to of [0, 1] as const) {
        const plan = planMorph(g, from, to, 260);
        expect(checkPlan({ tracks: [...plan.values()] })).toEqual([]);
        // The compositor plays each layer's move on its own: at any point of the curve, each
        // one's frame must be the morph's there, or the cut and its surface come apart.
        for (const k of [0.1, 0.37, 0.5, 0.81]) {
          const want = morphAt(g, from.p + (to - from.p) * k, from.t * (1 - k));
          for (const [part, track] of plan) {
            const a = track.from;
            const b = track.to;
            const lerp = (x: number, y: number) => x + (y - x) * k;
            for (const prop of ['tx', 'ty', 'sx', 'sy', 'opacity'] as const)
              expect(lerp(a[prop], b[prop]), `${part}.${prop} at ${k} → ${to}`).toBeCloseTo(
                want[part][prop],
                6,
              );
          }
        }
      }
    },
  );
});

describe('the strip and the shape going sooner (a drag that minimizes)', () => {
  const looks = [{ stripBy: 0.33 }, { stripBy: 0.11 }, { stripBy: 0.11, shapeBy: 0.25 }];
  it.each(SEEDS)('seed %i: at 0 and 1 it’s the same as evenly', (seed) => {
    for (const moves of [false, true]) {
      const g = { ...geometry(rng(seed)), moves };
      for (const look of looks)
        for (const p of [0, 1]) expect(morphAt({ ...g, ...look }, p, 0)).toEqual(morphAt(g, p, 0));
    }
  });
  it.each(SEEDS)(
    'seed %i: past `stripBy` the content is the card’s padding below its top edge, the grip home',
    (seed) => {
      const g = geometry(rng(seed));
      for (const look of looks)
        for (const q of [look.stripBy, 0.4, 0.7]) {
          const f = morphAt({ ...g, ...look }, 1 - q, 0);
          expect(g.full.padTop + f.body.ty).toBeCloseTo(f.card.clip!.top + g.padTop, 6);
          expect(f.grip.ty).toBeCloseTo(0, 6);
        }
    },
  );
  it.each(SEEDS)('seed %i: its bottom row stays where it is evenly', (seed) => {
    const g = geometry(rng(seed));
    for (const look of looks)
      for (const p of [0.2, 0.5, 0.95]) {
        const even = morphAt(g, p, 0);
        const f = morphAt({ ...g, ...look }, p, 0);
        expect(f.body.ty + f.foot.ty).toBeCloseTo(even.body.ty + even.foot.ty, 6);
        expect(f.card.clip!.bottom).toBeCloseTo(even.card.clip!.bottom, 6);
      }
  });
  it.each(SEEDS)('seed %i: from a drag to either end, no part turns back or jumps', (seed) => {
    const g = geometry(rng(seed));
    for (const look of looks)
      for (const [from, to] of [
        [0.6, 0],
        [0.6, 1],
        [0.95, 0],
      ] as const) {
        const plan = planMorph({ ...g, ...look }, { p: from, t: 0 }, to, 300);
        expect(checkPlan({ tracks: [...plan.values()] })).toEqual([]);
        for (const t of plan.values()) expect(jumps(t), `${t.key} → ${to}`).toEqual([]);
      }
  });
});
