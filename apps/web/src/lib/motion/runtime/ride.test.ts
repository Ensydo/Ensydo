import { describe, expect, it } from 'vitest';
import { checkPlan, jumps, length, REST, sample, type Frame } from './plan';
import {
  cardBox,
  checkBox,
  drawnAt,
  eye,
  handover,
  planRide,
  restFade,
  restWindow,
  REST_NEAR,
  MATCH,
  SLOW,
  titleFade,
  titleLine,
  titleOnRow,
  twinPoint,
  MIDDLE,
  type Handover,
  type RideGeometry,
} from './ride';

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

/** A card and its row somewhere on a phone or desktop, as the app lays them out (random) */
function geometry(rand: () => number): RideGeometry {
  const phone = rand() < 0.5;
  const W = phone ? 412 : 1280;
  const H = phone ? 915 : 800;
  const rowTop = 60 + rand() * (H - 160);
  const rowH = 36 + Math.round(rand() * 30);
  const rowLeft = phone ? 0 : 280 + rand() * 40;
  const rowW = phone ? W : 560;
  // (A desktop's card opened in place a third of the time: its line within 2 px of its row's)
  const inPlace = !phone && rand() < 0.33;
  const fs = 17 + Math.round(rand() * 3);
  const card = {
    left: phone ? 0 : rowLeft - 4,
    top: inPlace
      ? rowTop + rowH / 2 - 13 - (fs * 1.3) / 2 + (rand() - 0.5) * 4
      : 20 + rand() * Math.max(10, rowTop - 20),
    width: phone ? W : rowW + 8,
    height: 160 + rand() * 400,
  };
  const field = {
    left: card.left + 40,
    top: card.top + 13,
    width: card.width - 60,
    height: fs * 1.3 * (1 + Math.floor(rand() * 3)),
  };
  const fieldLine = {
    left: field.left,
    mid: field.top + (fs * 1.3) / 2,
    fs,
    h: field.height,
    lh: fs * 1.3,
  };
  const rowFs = 15 + Math.round(rand() * 2);
  const rowLine = {
    left: rowLeft + 36 + rand() * 4,
    mid: rowTop + rowH / 2,
    fs: rowFs,
    h: rowFs * 1.3 * (rand() < 0.3 ? 2 : 1),
    // (How wide its text is, where known: its far end moves as it grows)
    width: rand() < 0.5 ? undefined : 40 + rand() * 400,
  };
  const cs = phone ? 22 : 18;
  return {
    card,
    radius: phone ? 20 : 16,
    row: { left: rowLeft, top: rowTop, width: rowW, height: rowH },
    rowRadius: 8,
    field,
    fieldLine,
    rowLine,
    check: {
      card: { left: card.left + 12, top: fieldLine.mid - cs / 2, width: cs, height: cs },
      row: { left: rowLeft + 10, top: rowLine.mid - 8, width: 16, height: 16 },
    },
    meta: rand() < 0.5,
    rest: rand() < 0.5 ? ['description', 'foot'] : [],
  };
}

/**
 * How far (device px) the title's letters, scaled to `fs` px, are from a twin's at its end's size
 * `own`: by the part their sizes differ, as far as its letters reach from the point the twin
 * follows (half its text's width, its letters' half height)
 */
function offTwin(g: RideGeometry, fs: number, own: number, dpr: number) {
  // (As far as its letters can be: its field's width where the row's text's isn't known or wraps)
  const field = (g.field.width * g.rowLine.fs) / g.fieldLine.fs;
  const w = g.rowLine.width && g.rowLine.h < g.rowLine.fs * 2 ? g.rowLine.width : field;
  const per = Math.min(w, field) / g.rowLine.fs;
  return Math.abs(fs / own - 1) * Math.hypot((per * own) / 2, 0.45 * own) * dpr;
}
const FRAME = 1000 / 60;

const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);
const near = (a: number, b: number, px = 0.5) => Math.abs(a - b) <= px;

function expectOnRow(g: RideGeometry, f: Map<string, Frame>, seed: number) {
  const card = f.get('card')!;
  const box = cardBox(g, card);
  // The card is a strip of its row: within its box, its sides the row's (it can't reach past its
  // own top or bottom, so up and down it may be shorter than the row).
  expect(
    near(box.left, g.row.left) && near(box.width, g.row.width),
    `seed ${seed}: card sides`,
  ).toBe(true);
  expect(
    box.top >= g.row.top - 0.5,
    `seed ${seed}: card top ${box.top} above row ${g.row.top}`,
  ).toBe(true);
  expect(
    box.top + box.height <= g.row.top + g.row.height + 0.5,
    `seed ${seed}: card bottom below the row`,
  ).toBe(true);
  // Its title's first line on the row's, at the row's size.
  const line = titleLine(g, card, f.get('title')!);
  expect(near(line.left, g.rowLine.left), `seed ${seed}: title left`).toBe(true);
  expect(near(line.mid, g.rowLine.mid), `seed ${seed}: title mid`).toBe(true);
  expect(near(line.fs, g.rowLine.fs, 0.01), `seed ${seed}: title size`).toBe(true);
  // Its checkbox on the row's.
  const c = checkBox(g, card, f.get('check')!)!;
  for (const k of ['left', 'top', 'width'] as const)
    expect(near(c[k], g.check!.row[k]), `seed ${seed}: check ${k}`).toBe(true);
  // No shadow on the row.
  expect(f.get('shadow')!.opacity).toBe(0);
}

describe('the card’s ride (random cards and rows, phone and desktop)', () => {
  it.each(SEEDS)('seed %i: opening starts exactly on its row and ends at rest', (seed) => {
    const g = geometry(rng(seed));
    const ride = planRide(g, 'open', 340);
    expectOnRow(g, drawnAt(ride, 0), seed);
    const end = drawnAt(ride, length({ tracks: [...ride.values()] }));
    for (const k of ['card', 'title', 'check', 'shadow'])
      expect({ ...end.get(k)!, clip: null }, `${k}`).toEqual(REST);
    if (g.meta) expect(end.get('meta')!.opacity).toBe(0);
  });

  it.each(SEEDS)('seed %i: closing lands exactly on its row', (seed) => {
    const g = geometry(rng(seed));
    const ride = planRide(g, 'close', 280);
    expectOnRow(g, drawnAt(ride, 280), seed);
    if (g.meta) expect(drawnAt(ride, 280).get('meta')!.opacity).toBe(1);
    for (const r of g.rest ?? []) expect(drawnAt(ride, 280).get(`rest:${r}`)!.opacity).toBe(0);
  });

  it.each(SEEDS)(
    'seed %i: no part turns back or jumps, and each edge of the card goes straight',
    (seed) => {
      const g = geometry(rng(seed));
      for (const dir of ['open', 'close'] as const) {
        const ride = planRide(g, dir, dir === 'open' ? 340 : 280);
        expect(checkPlan({ tracks: [...ride.values()] })).toEqual([]);
        for (const t of ride.values()) expect(jumps(t), `${dir} ${t.key}`).toEqual([]);
        // Each edge of the card's box moves one way (PwG2rAFc: its bottom went up past the row and
        // came back down when its cut and its move had different curves).
        const card = ride.get('card')!;
        const D = length({ tracks: [card] });
        let last = cardBox(g, sample(card, 0));
        const dirs = { top: 0, bottom: 0 };
        for (let i = 1; i <= 60; i++) {
          const b = cardBox(g, sample(card, (D * i) / 60));
          for (const [edge, v, w] of [
            ['top', b.top, last.top],
            ['bottom', b.top + b.height, last.top + last.height],
          ] as const) {
            const s = Math.sign(Math.round((v - w) * 1000));
            if (s && dirs[edge] && s !== dirs[edge])
              throw new Error(`seed ${seed} ${dir}: ${edge} edge turns back at ${i}/60`);
            if (s) dirs[edge] = s;
          }
          last = b;
        }
      }
    },
  );

  it.each(SEEDS.slice(0, 60))(
    'seed %i: closing while it opens goes on from where it’s drawn',
    (seed) => {
      const rand = rng(seed);
      const g = geometry(rand);
      const open = planRide(g, 'open', 340);
      const t = Math.round(rand() * 340);
      const now = drawnAt(open, t);
      const close = planRide(g, 'close', 280, now);
      const first = drawnAt(close, 0);
      for (const [k, f] of now) {
        const c = first.get(k)!;
        expect(
          near(c.tx, f.tx, 1e-6) && near(c.ty, f.ty, 1e-6) && near(c.sx, f.sx, 1e-6),
          `${k} at ${t} ms`,
        ).toBe(true);
        expect(near(c.opacity, f.opacity, 1e-6), `${k} opacity`).toBe(true);
      }
      expectOnRow(g, drawnAt(close, 280), seed);
    },
  );
});

/** A keyframed opacity at `o` (0–1): straight between keyframes, the later of two on one offset */
function opacityAt(frames: { offset: number; opacity: number }[], o: number) {
  let i = frames.length - 1;
  while (i > 0 && frames[i]!.offset > o) i--;
  const a = frames[i]!;
  const b = frames[i + 1];
  if (!b || b.offset === a.offset) return a.opacity;
  return a.opacity + ((b.opacity - a.opacity) * (o - a.offset)) / (b.offset - a.offset);
}

/** Where the title's first line is drawn `t` ms into a ride */
const lineAt = (g: RideGeometry, plan: ReturnType<typeof planRide>, t: number) => {
  const f = drawnAt(plan, t);
  return titleLine(g, f.get('card')!, f.get('title')!);
};

/** A twin's opacity and move at `o` (0–1) of its time */
function twinAt(h: Handover, o: number) {
  const p = o;
  const f = h.frames;
  let i = f.length - 1;
  while (i > 0 && f[i]!.offset > p) i--;
  const [a, b] = [f[i]!, f[i + 1]];
  if (!b || b.offset === a.offset) return a;
  const k = (p - a.offset) / (b.offset - a.offset);
  return {
    offset: p,
    opacity: a.opacity + (b.opacity - a.opacity) * k,
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k,
  };
}

describe('a title of more than a line and its copy laid out as the row’s (fIfRS3I6)', () => {
  it.each(SEEDS)('seed %i: the copy rides as the title does, and the two cross-fade', (seed) => {
    const g = { ...geometry(rng(seed)), wrap: true };
    for (const dir of ['open', 'close'] as const) {
      const D = dir === 'open' ? 340 : 280;
      const ride = planRide(g, dir, D);
      const [title, wrap] = [ride.get('title')!, ride.get('wrap')!];
      expect(checkPlan({ tracks: [...ride.values()] })).toEqual([]);
      for (let i = 0; i <= 40; i++) {
        const t = (D * i) / 40;
        const [a, b] = [sample(title, t), sample(wrap, t)];
        expect({ ...b, opacity: 0 }, `${dir} ${t}`).toEqual({ ...a, opacity: 0 });
        // (Opening, one for the other; closing, the copy in before the title goes: one of them
        // nearly whole on every frame, never both half-seen.)
        if (dir === 'open') expect(a.opacity + b.opacity, `${dir} ${t}`).toBeCloseTo(1, 9);
        else {
          expect(a.opacity + b.opacity, `${dir} ${t}`).toBeGreaterThanOrEqual(1 - 1e-9);
          expect(Math.max(a.opacity, b.opacity), `${dir} ${t}`).toBeGreaterThan(0.7);
        }
      }
      // On the row the copy, on the card the title
      const [onRow, atCard] = dir === 'open' ? [0, D] : [D, 0];
      expect(sample(wrap, onRow).opacity).toBe(1);
      expect(sample(title, atCard).opacity).toBe(1);
      expect(sample(wrap, atCard).opacity).toBe(0);
    }
  });
});

describe('the hand-overs to twins at the ride’s ends (card-title-raster, card-title-flash, card-title-jump)', () => {
  it.each(SEEDS)(
    'seed %i: each twin rides on the title’s line, at rest at its end, and swaps on one frame where it’s fast',
    (seed) => {
      const g = geometry(rng(seed));
      for (const dir of ['open', 'close'] as const) {
        const dpr = [1, 1.25, 1.5, 2.625][seed % 4]!;
        const plan = planRide(g, dir, dir === 'open' ? 340 : 280);
        const title = plan.get('title')!;
        const end = title.delay + title.duration;
        const hs = [];
        for (const at of ['row', 'card'] as const) {
          const h = handover(g, plan, dir, at, dpr)!;
          hs.push(h);
          // On the title's own time; its window at its end: the row's opening and the card's
          // closing first, else last.
          expect([h.delay, h.duration]).toEqual([title.delay, title.duration]);
          expect(h.first).toBe((dir === 'open') === (at === 'row'));
          // Its window: half a frame at least, the title's line slower than SLOW all of it but
          // where that's the least
          const span = (h.first ? h.swap : 1 - h.swap) * title.duration;
          expect(span).toBeGreaterThanOrEqual(FRAME / 2 - 1e-3);
          expect(span).toBeLessThanOrEqual(title.duration * (1 - MIDDLE) + 1e-3);
          const speed = (t: number) => {
            const [a, b] = [lineAt(g, plan, t - 0.25), lineAt(g, plan, t + 0.25)];
            return (Math.hypot(b.left - a.left, b.mid - a.mid) / 0.5) * FRAME;
          };
          // (Where it sets off, a twin only while it's slow; where it comes to rest, while it's slow
          // and for its letters' last half device px up or down, as far as there's room)
          if (h.first && span > FRAME / 2 + 0.5)
            for (let i = 1; i < 20; i++) {
              const t = title.delay + (span * i) / 20;
              expect(speed(t), `seed ${seed} ${dir} ${at} at ${t}`).toBeLessThan(SLOW + 1e-6);
            }
          // (Unless the room between the windows, or the title's cut, ends it first)
          const cutOf = (t: number) => sample(title, t).clip?.bottom ?? 0;
          const room =
            span < (title.duration * (1 - MIDDLE)) / 2 &&
            Math.abs(cutOf(end - span - 0.5) - cutOf(end)) < 0.5 &&
            offTwin(g, lineAt(g, plan, end - span - 0.5).fs, g.fieldLine.fs, dpr) <= MATCH;
          if (!h.first && room) {
            const travel = Math.abs(lineAt(g, plan, end).mid - lineAt(g, plan, title.delay).mid);
            expect(
              Math.abs(lineAt(g, plan, end).mid - lineAt(g, plan, end - span).mid),
              `seed ${seed} ${dir} ${at}: its last half device px a twin's`,
            ).toBeGreaterThanOrEqual(Math.min(travel, 0.5 / dpr) - 0.05);
          }
          // The twin's move in its window: the middle of the title's first line in whole device
          // px towards its own end (less than one off), never back, 0 at its own end, where it's put
          const home = twinPoint(g, lineAt(g, plan, h.first ? title.delay : end));
          let was: { x: number; y: number } | null = null;
          const way = twinPoint(g, lineAt(g, plan, end));
          const from = twinPoint(g, lineAt(g, plan, title.delay));
          for (let i = 0; i <= 200; i++) {
            const o = h.first ? (h.swap * i) / 200 : h.swap + ((1 - h.swap) * i) / 200;
            const t = title.delay + title.duration * o;
            const { x, y } = twinAt(h, o);
            const l = twinPoint(g, lineAt(g, plan, t));
            const near = 1 / dpr + 1e-6;
            expect(
              Math.abs(home.x + x - l.x),
              `seed ${seed} ${dir} ${at} x at ${t}`,
            ).toBeLessThanOrEqual(near);
            expect(
              Math.abs(home.y + y - l.y),
              `seed ${seed} ${dir} ${at} y at ${t}`,
            ).toBeLessThanOrEqual(near);
            // (Nearer its own end than the line is)
            expect(Math.abs(x)).toBeLessThanOrEqual(Math.abs(l.x - home.x) + 1e-6);
            expect(Math.abs(y)).toBeLessThanOrEqual(Math.abs(l.y - home.y) + 1e-6);
            // Where it's drawn (but for the shortest window, its first frame), the scaled title's
            // letters are where its are: half a device px at most for their sizes
            if (span > FRAME / 2 + 0.01)
              expect(
                offTwin(
                  g,
                  lineAt(g, plan, t).fs,
                  at === 'row' ? g.rowLine.fs : g.fieldLine.fs,
                  dpr,
                ),
                `seed ${seed} ${dir} ${at} size at ${t}`,
              ).toBeLessThanOrEqual(MATCH + 1e-6);
            // (Whole device px)
            expect(Math.abs(x * dpr - Math.round(x * dpr))).toBeLessThan(1e-6);
            expect(Math.abs(y * dpr - Math.round(y * dpr))).toBeLessThan(1e-6);
            if (was) {
              expect((x - was.x) * Math.sign(way.x - from.x)).toBeGreaterThanOrEqual(-1e-9);
              expect((y - was.y) * Math.sign(way.y - from.y)).toBeGreaterThanOrEqual(-1e-9);
            }
            was = { x, y };
          }
          // A twin isn't cut: where it's drawn, the title's cut is its end's (but for the
          // shortest window, its first frame)
          const cutAt = (t: number) => sample(title, t).clip?.bottom ?? 0;
          const edge = h.first ? title.delay : end;
          for (let i = 0; i <= 20 && span > FRAME / 2 + 0.01; i++) {
            const t = edge + (h.first ? 1 : -1) * span * (i / 20);
            expect(Math.abs(cutAt(t) - cutAt(edge)), `seed ${seed} ${dir} ${at} cut`).toBeLessThan(
              0.5 + 1e-6,
            );
          }
          const own = h.frames[h.first ? 0 : h.frames.length - 1]!;
          expect([own.x, own.y, own.opacity]).toEqual([0, 0, 1]);
        }
        // Room between the two windows
        const [a, b] = [Math.min(...hs.map((h) => h.swap)), Math.max(...hs.map((h) => h.swap))];
        expect(b - a).toBeGreaterThanOrEqual(MIDDLE - 1e-6);
        // Never both, never neither: the title or a twin all there on every frame, alone.
        const fade = titleFade(plan, hs)!;
        expect(fade.frames.every((f, i, a) => i === 0 || f.offset >= a[i - 1]!.offset)).toBe(true);
        for (let i = 0; i <= 400; i++) {
          const o = i / 400;
          if (hs.some((h) => Math.abs(h.swap - o) < 1e-9)) continue;
          const seen = [opacityAt(fade.frames, o), ...hs.map((h) => twinAt(h, o).opacity)];
          expect(seen.sort(), `seed ${seed} ${dir} at ${o}`).toEqual([0, 0, 1]);
        }
      }
    },
  );

  it.each(SEEDS)(
    'seed %i: every point of the title goes in a straight line, its move and size on one progress',
    (seed) => {
      const rand = rng(seed);
      const g = geometry(rand);
      for (const dir of ['open', 'close'] as const) {
        const D = dir === 'open' ? 340 : 280;
        const plan = planRide(g, dir, D);
        const title = plan.get('title')!;
        // Points of its first line: its start, its end, above and below it (its size on a stretch
        // of its own bent its last letter's way 4.6 px back on a phone, card-title-jump)
        const F = g.fieldLine;
        const points = [0, 0.5, 1].flatMap((u) =>
          [-0.5, 0, 0.5].map((v) => ({
            x: F.left - g.field.left + u * g.field.width,
            y: F.mid - g.field.top + v * F.fs,
          })),
        );
        const at = (t: number, q: { x: number; y: number }) => {
          const f = drawnAt(plan, t);
          const [c, ti] = [f.get('card')!, f.get('title')!];
          return {
            x: g.field.left + c.tx + ti.tx + ti.sx * q.x,
            y: g.field.top + c.ty + ti.ty + ti.sy * q.y,
          };
        };
        for (const q of points) {
          const [a, b] = [at(title.delay, q), at(title.delay + title.duration, q)];
          for (let i = 0; i <= 100; i++) {
            const t = title.delay + (title.duration * i) / 100;
            const p = title.curve.y(i / 100);
            const w = at(t, q);
            expect(
              Math.hypot(w.x - (a.x + (b.x - a.x) * p), w.y - (a.y + (b.y - a.y) * p)),
              `seed ${seed} ${dir} (${q.x}, ${q.y}) at ${t}`,
            ).toBeLessThan(1e-6);
          }
        }
        // The row's details ride with it, on its move and size
        if (g.meta)
          for (let i = 0; i <= 20; i++) {
            const f = drawnAt(plan, (D * i) / 20);
            const [m, ti] = [f.get('meta')!, f.get('title')!];
            expect([m.tx, m.ty, m.sx, m.sy]).toEqual([ti.tx, ti.ty, ti.sx, ti.sy]);
          }
      }
    },
  );
});

describe('the letters’ middle on its way while the title grows (card-title-jump)', () => {
  it.each(SEEDS.slice(0, 80))(
    // (The eye's line goes straight; the twins follow it in whole device px)
    'seed %i: it goes straight in the ride’s progress, the twins with it in whole device px',
    (seed) => {
      const rand = rng(seed);
      // (Its ink's centre a third of its size above its baseline, give or take)
      const g = { ...geometry(rand), ink: 0.25 + rand() * 0.1 };
      const dpr = [1, 1.25, 1.5, 2.625][seed % 4]!;
      for (const dir of ['open', 'close'] as const) {
        const plan = planRide(g, dir, dir === 'open' ? 340 : 280);
        const title = plan.get('title')!;
        const end = title.delay + title.duration;
        const [a, b] = [eye(g, lineAt(g, plan, title.delay)), eye(g, lineAt(g, plan, end))];
        for (let i = 0; i <= 100; i++) {
          const t = title.delay + (title.duration * i) / 100;
          const p = title.curve.y(i / 100);
          const e = eye(g, lineAt(g, plan, t));
          expect(
            Math.abs(e.y - (a.y + (b.y - a.y) * p)),
            `seed ${seed} ${dir} at ${t}`,
          ).toBeLessThan(1e-6);
        }
        for (const at of ['row', 'card'] as const) {
          const h = handover(g, plan, dir, at, dpr)!;
          const home = eye(g, at === 'row' ? g.rowLine : g.fieldLine);
          for (let i = 0; i <= 50; i++) {
            const o = h.first ? (h.swap * i) / 50 : h.swap + ((1 - h.swap) * i) / 50;
            const e = eye(g, lineAt(g, plan, title.delay + title.duration * o));
            expect(
              Math.abs(home.y + twinAt(h, o).y - e.y),
              `seed ${seed} ${dir} ${at} at ${o}`,
            ).toBeLessThanOrEqual(1 / dpr + 1e-6);
          }
        }
      }
    },
  );
});

describe('a ride turned back in its card’s window (card-title-jump)', () => {
  it.each(SEEDS.slice(0, 60))(
    'seed %i: the close’s card twin goes on from where the open’s drew the title',
    (seed) => {
      const g = geometry(rng(seed));
      const dpr = [1, 1.25, 1.5, 2.625][seed % 4]!;
      const open = planRide(g, 'open', 340);
      const ho = handover(g, open, 'open', 'card', dpr)!;
      // Halfway through its window: the twin's drawn, the title at the card's size (as far as
      // its letters are half a device px from the twin's)
      const o = (ho.swap + 1) / 2;
      const now = drawnAt(open, 340 * o);
      const fs = g.fieldLine.fs * now.get('title')!.sx;
      expect(offTwin(g, fs, g.fieldLine.fs, dpr)).toBeLessThanOrEqual(MATCH + 1e-6);
      const close = planRide(g, 'close', 280, now);
      const hc = handover(g, close, 'close', 'card', dpr)!;
      const [a, b] = [twinAt(ho, o), twinAt(hc, 0)];
      expect([b.opacity, b.x, b.y]).toEqual([a.opacity, a.x, a.y]);
      expect(a.opacity).toBe(1);
    },
  );
});

describe('a hand-over at one end only (card-title-raster)', () => {
  it.each(SEEDS.slice(0, 30))('seed %i: a phone’s, and a close turned back midway', (seed) => {
    const g = geometry(rng(seed));
    const open = planRide(g, 'open', 340);
    // A phone: the row's twin only; the title is there all the way to the card's end.
    const h0 = handover(g, open, 'open', 'row')!;
    const fade = titleFade(open, [h0])!;
    expect(fade.frames[0]!.opacity).toBe(0);
    expect(fade.frames.at(-1)).toEqual({ offset: 1, opacity: 1 });
    // Closed halfway through opening: from where the title's drawn, down onto the row's twin.
    const now = drawnAt(open, 170);
    const close = planRide(g, 'close', 280, now);
    // (It goes on from the title as drawn there: its size too, its line on its way)
    const first = drawnAt(close, 0).get('title')!;
    const was = now.get('title')!;
    expect([first.tx, first.ty, first.sx, first.sy].map((v) => +v.toFixed(9))).toEqual(
      [was.tx, was.ty, was.sx, was.sy].map((v) => +v.toFixed(9)),
    );
    for (let i = 0; i <= 50; i++) {
      const t = (280 * i) / 50;
      const [l, w] = [lineAt(g, close, t), lineAt(g, planRide(g, 'close', 280, now), t)];
      expect(Math.abs(l.mid - w.mid) + Math.abs(l.left - w.left)).toBeLessThan(1e-6);
    }
    const h = handover(g, close, 'close', 'row')!;
    expect(h.frames.at(-1)).toEqual({ offset: 1, opacity: 1, x: 0, y: 0 });
    const f = titleFade(close, [h])!;
    for (let i = 0; i <= 200; i++) {
      const o = i / 200;
      if (Math.abs(o - h.swap) < 1e-9) continue;
      expect(opacityAt(f.frames, o) + twinAt(h, o).opacity).toBe(1);
    }
  });
});

describe('a row’s title drawn wider or narrower than its size says (card-title-jump)', () => {
  // Letters placed on whole device px round their advances per size: the row's title came out up
  // to 2.6 % narrower or wider than the card's scaled by the sizes' ratio (Brave on Linux at
  // 1.25x: 0.4 %), and the card's scaled title landed that much off it, then stepped to the row's
  // twin (it "grew at the end of closing").
  it.each(SEEDS.slice(0, 60))('seed %i: the scaled title lands as wide as the row’s', (seed) => {
    const rand = rng(seed);
    const g = geometry(rand);
    const k = g.rowLine.fs / g.fieldLine.fs;
    // The row's first line, and the same text in the card at rest (one line in both)
    const wide = 60 + rand() * 300;
    g.rowLine = { ...g.rowLine, h: g.rowLine.fs * 1.3, width: wide };
    const off = (rand() < 0.5 ? -1 : 1) * (0.004 + rand() * 0.022);
    const cardWide = wide / (k * (1 + off));
    g.across = wide / cardWide;
    const dpr = [1, 1.25, 1.5][seed % 3]!;
    for (const dir of ['open', 'close'] as const) {
      const plan = planRide(g, dir, dir === 'open' ? 340 : 280);
      const title = plan.get('title')!;
      const end = title.delay + title.duration;
      const atRow = dir === 'open' ? title.delay : end;
      // Where it's drawn on the row (its text's ends): the row's, to a hundredth of a px
      const f = drawnAt(plan, atRow);
      const t = f.get('title')!;
      const card = f.get('card')!;
      const line = titleLine(g, card, t);
      expect(Math.abs(line.left - g.rowLine.left), `${dir}: its left`).toBeLessThan(0.01);
      expect(Math.abs(cardWide * t.sx - wide), `${dir}: its width`).toBeLessThan(0.01);
      expect(Math.abs(line.fs - g.rowLine.fs), `${dir}: its size`).toBeLessThan(0.01);
      // The row's details' copy keeps its scale alike both ways (metaCopy lays it out so)
      if (g.meta) {
        const m = f.get('meta')!;
        const plain = titleOnRow({ ...g, across: undefined });
        expect([m.sx, m.sy, m.tx, m.ty]).toEqual([plain.sx, plain.sy, plain.tx, plain.ty]);
      }
      // And where the row's twin takes over in a window of its own (not the open's first frame,
      // where it's fast), the scaled title's last letter is where the twin's is: half a device px
      // for their sizes, a twin moved by whole device px (it was `off` of its width, 1–9 device px)
      const h = handover(g, plan, dir, 'row', dpr)!;
      if ((h.first ? h.swap : 1 - h.swap) * title.duration <= FRAME / 2 + 0.01) continue;
      const swap = title.delay + h.swap * title.duration;
      const at = drawnAt(plan, swap);
      const l = titleLine(g, at.get('card')!, at.get('title')!);
      const lastLetter = l.left + cardWide * at.get('title')!.sx;
      const twin = twinPoint(g, l);
      const home = twinPoint(g, g.rowLine);
      const twinLast = g.rowLine.left + wide + (twin.x - home.x);
      expect(
        Math.abs(lastLetter - twinLast) * dpr,
        `${dir} ${dpr}x: its last letter at the swap`,
      ).toBeLessThanOrEqual(MATCH + 1 + 1e-6);
    }
  });
});

describe('the card’s own shadow and its stand-in’s cross-fade where it rests (card-shadow)', () => {
  it.each(SEEDS.slice(0, 60))(
    'seed %i: within its window the card is drawn at rest, the two opacities add up to 1',
    (seed) => {
      const g = geometry(rng(seed));
      for (const dir of ['open', 'close'] as const) {
        const ms = dir === 'open' ? 340 : 280;
        const plan = planRide(g, dir, ms);
        const w = restWindow(plan, dir)!;
        expect(w, `seed ${seed} ${dir}`).not.toBeNull();
        const card = plan.get('card')!;
        // Two frames at least, half the ride at most, at its rest end
        const span = (dir === 'open' ? 1 - w.from : w.from) * ms;
        expect(span).toBeGreaterThanOrEqual(2 * FRAME - 1e-6);
        expect(span).toBeLessThanOrEqual(ms / 2 + 1e-6);
        // Past its first two frames, the card within REST_NEAR of its box at rest
        const atRest = dir === 'open' ? ms : 0;
        const edge = dir === 'open' ? ms - span : span;
        const offAt = (t: number) => {
          const f = sample(card, t);
          return Math.max(
            Math.abs(f.tx),
            Math.abs(f.ty),
            ...(f.clip ? [f.clip.top, f.clip.right, f.clip.bottom, f.clip.left] : [0]),
          );
        };
        expect(offAt(atRest)).toBeLessThan(1e-6);
        if (span > 2 * FRAME + 1) expect(offAt(edge)).toBeLessThanOrEqual(REST_NEAR + 1e-6);
        // Each is all there at its own end, and out of sight at the other's
        const f = restFade(w, dir);
        const at = (k: { offset: number; opacity: number }[], o: number) => {
          let i = 0;
          while (i < k.length - 2 && k[i + 1]!.offset <= o) i++;
          const [a, b] = [k[i]!, k[i + 1]!];
          return b.offset === a.offset
            ? b.opacity
            : a.opacity + ((b.opacity - a.opacity) * (o - a.offset)) / (b.offset - a.offset);
        };
        const restO = dir === 'open' ? 1 : 0;
        expect(at(f.copy, restO)).toBe(1);
        expect(at(f.stand, restO)).toBe(0);
        expect(at(f.copy, 1 - restO)).toBe(0);
        expect(at(f.stand, 1 - restO)).toBe(1);
        for (let i = 0; i <= 100; i++)
          expect(at(f.copy, i / 100) + at(f.stand, i / 100)).toBeCloseTo(1, 9);
      }
    },
  );
  it('a close turned back midway sets off from no rest: no cross-fade', () => {
    const g = geometry(rng(7));
    const open = planRide(g, 'open', 340);
    expect(restWindow(planRide(g, 'close', 280, drawnAt(open, 120)), 'close')).toBeNull();
  });
});
