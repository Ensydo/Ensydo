/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Conformance of the motion runtime's primitives in a real browser
 * (docs/decisions/one-motion-runtime.md, "Kept: the unit tests prove the planners' math,
 * not compositor and handoff bugs, so one conformance spec per primitive in a real browser stays").
 *
 * Each test plays a primitive on a bare box of /dev/motion-conform (the runtime on `window.__mr`)
 * and reads what Chrome draws every frame: `getBoundingClientRect`, computed opacity and clip in a
 * `requestAnimationFrame` callback (the values of the frame being drawn), the element's own
 * `getAnimations()`, and for layers and clips the compositor itself (CDP LayerTree, a screenshot).
 * Nothing waits on a timer: a test waits for the animations' `finished` and counts frames after.
 */
import { expect, test, type Page } from './fixtures';

test.use({ viewport: { width: 1280, height: 800 } });

interface Sample {
  i: number;
  tag: string;
  /** Left and top relative to the box's place in the layout (its row's padding) */
  dx: number;
  dy: number;
  w: number;
  h: number;
  o: number;
  clip: string;
  /** How far in the current play is drawn (`Playing.time()`), ms */
  t: number | null;
  /** The plan's frame at `t` (where the runtime says it is drawn) */
  plan: { tx: number; ty: number; opacity: number } | null;
  anims: number;
  /** The frame's timeline time (a dropped frame covers more time) */
  now: number;
  present: boolean;
  state: string | null;
  inline: string;
}

/**
 * The frame recorder, in the page: `__rec({ sel, start, each, after })` calls `start(el, ctx)` in
 * a frame's rAF callback (it sets `ctx.playing` and `ctx.done`), `each(el, ctx, i)` on every later
 * frame (a takeover, a hold), reads the box after each, and resolves `after` frames after
 * `ctx.done` settled. `ctx.read(tag)` reads an extra sample within the same frame.
 */
function recorder() {
  (window as any).__rec = (o: {
    sel: string;
    start: (el: HTMLElement | null, ctx: any) => void;
    each?: (el: HTMLElement | null, ctx: any, i: number) => void;
    after?: number;
    max?: number;
  }) =>
    new Promise((resolve) => {
      const out: any[] = [];
      const mr = (window as any).__mr;
      let row: Element | null = null;
      let i = 0;
      let settledAt: number | null = null;
      const ctx: any = {
        playing: null,
        done: null,
        read(tag: string) {
          const el = document.querySelector<HTMLElement>(o.sel);
          if (el) row = el.parentElement;
          const rr = row?.getBoundingClientRect() ?? { left: NaN, top: NaN };
          const r = el?.getBoundingClientRect();
          const cs = el ? getComputedStyle(el) : null;
          const t = ctx.playing ? ctx.playing.time() : null;
          const f = ctx.playing && ctx.track ? mr.sample(ctx.track, t) : null;
          out.push({
            i,
            tag,
            dx: r ? r.left - (rr.left + 300) : NaN,
            dy: r ? r.top - rr.top : NaN,
            w: r?.width ?? 0,
            h: r?.height ?? 0,
            o: cs ? Number(cs.opacity) : NaN,
            clip: cs?.clipPath ?? '',
            t,
            plan: f ? { tx: f.tx, ty: f.ty, opacity: f.opacity } : null,
            anims: el ? el.getAnimations().length : 0,
            // (The frame time animations are sampled at, not when this callback happened to run.)
            now: Number(document.timeline.currentTime),
            present: !!el,
            state: el?.getAttribute('data-state') ?? null,
            inline: el?.style.cssText ?? '',
          });
        },
      };
      const frame = () => {
        i++;
        const el = document.querySelector<HTMLElement>(o.sel);
        o.each?.(el, ctx, i);
        ctx.read('frame');
        if (settledAt !== null && i - settledAt >= (o.after ?? 5)) return resolve(out);
        if (i > (o.max ?? 900)) return resolve(out);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(o.sel);
        ctx.read('before');
        o.start(el, ctx);
        ctx.read('start');
        const watchDone = (p: Promise<unknown>) =>
          p.then(() => {
            // (A takeover set another `done` meanwhile: wait for that one.)
            if (ctx.done === p) settledAt = i;
            else watchDone(ctx.done);
          });
        watchDone(ctx.done ?? Promise.resolve());
        requestAnimationFrame(frame);
      });
    });
}

async function open(page: Page) {
  await page.route('**/api/**', (r) => r.fulfill({ status: 204 }));
  await page.addInitScript(() => {
    (window as any).__motionChecks = 'report';
  });
  await page.addInitScript(recorder);
  await page.goto('/dev/motion-conform');
  await page.waitForFunction(() => !!(window as any).__mr, null, { timeout: 60_000 });
  // Two frames drawn before anything plays.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  await page.evaluate(() => (window as any).__mr.clearReports());
}

const frames = (page: Page, n: number) =>
  page.evaluate(
    (n) =>
      new Promise<void>((r) => {
        const step = (k: number) => (k <= 0 ? r() : requestAnimationFrame(() => step(k - 1)));
        step(n);
      }),
    n,
  );

const running = (s: Sample[]) => s.filter((x) => x.tag === 'frame' && x.anims > 0);
const ended = (s: Sample[]) => {
  const last = s.findLastIndex((x) => x.anims > 0);
  return s.slice(last + 1).filter((x) => x.tag === 'frame');
};

/** Where the runtime says it's drawn matches what Chrome draws, every frame (±1 px, ±0.03) */
function expectDrawnAsPlanned(s: Sample[]) {
  for (const x of running(s)) {
    if (!x.plan) continue;
    expect.soft(Math.abs(x.dx - x.plan.tx), `frame ${x.i} at ${x.t} ms`).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(x.o - x.plan.opacity), `frame ${x.i} opacity`).toBeLessThanOrEqual(0.03);
  }
}

/**
 * No frame moves further than `px` per 60 Hz frame from the one before (a jump), scaled by the
 * time between them: a frame the renderer dropped under load covers more time, not a jump
 */
function expectNoJump(s: Sample[], px: number) {
  const f = s.filter((x) => x.tag !== 'before' && x.present);
  for (let k = 1; k < f.length; k++) {
    const frames = Math.max(1, (f[k]!.now - f[k - 1]!.now) / (1000 / 60));
    expect
      .soft(
        Math.abs(f[k]!.dx - f[k - 1]!.dx),
        `frame ${f[k]!.i} (${f[k]!.tag}) after ${f[k - 1]!.i}, ${Math.round(frames * 10) / 10} frames' time`,
      )
      .toBeLessThanOrEqual(px * frames);
  }
}

test.beforeEach(async ({ page }) => open(page));

test('play(): first frame at `from`, drawn as planned, last at `to`, nothing moves after the end', async ({
  page,
}) => {
  const { s, kinds } = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    let kinds: any[] = [];
    const s = await (window as any).__rec({
      sel: '[data-box=a]',
      start(el: HTMLElement, ctx: any) {
        // A pose: it rests at `to`, not at the layout (what's written under the animation).
        ctx.track = {
          key: 'pose',
          kind: 'pose',
          from: { ...mr.REST, tx: -200 },
          to: { ...mr.REST, tx: 120, opacity: 0.5 },
          duration: 500,
          delay: 0,
          curve: mr.CURVES.out,
        };
        ctx.playing = mr.play(el, ctx.track);
        ctx.done = ctx.playing.finished;
        kinds = el.getAnimations().map((a) => ({
          id: a.id,
          composite: (a.effect as KeyframeEffect).composite,
          props: [
            ...new Set(
              (a.effect as KeyframeEffect)
                .getKeyframes()
                .flatMap((k) => Object.keys(k))
                .filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)),
            ),
          ],
        }));
      },
    });
    return { s, kinds };
  });
  // Only the runtime's, each property its own animation, all `replace`.
  expect(kinds).toEqual([
    { id: 'motion-runtime', composite: 'replace', props: ['transform'] },
    { id: 'motion-runtime', composite: 'replace', props: ['opacity'] },
  ]);
  const start = s.find((x) => x.tag === 'start')!;
  // The first frame drawn is `from`, and the end state is under it already.
  expect(Math.abs(start.dx + 200)).toBeLessThanOrEqual(1);
  expect(start.o).toBeCloseTo(1, 2);
  expect(start.inline).toContain('translate(120px, 0px)');
  expect(start.inline).toContain('opacity: 0.5');
  const run = running(s);
  expect(run.length).toBeGreaterThan(10);
  expectDrawnAsPlanned(s);
  // Never turns back.
  for (let k = 1; k < run.length; k++)
    expect(run[k]!.dx).toBeGreaterThanOrEqual(run[k - 1]!.dx - 0.5);
  // Its last frame is at `to` (an out curve: the last step is a fraction of a px).
  expect(Math.abs(run.at(-1)!.dx - 120)).toBeLessThanOrEqual(2);
  // After the end: still there, frame after frame, and nothing left playing.
  const after = ended(s);
  expect(after.length).toBeGreaterThanOrEqual(4);
  for (const x of after) {
    expect(Math.abs(x.dx - 120)).toBeLessThanOrEqual(0.5);
    expect(x.o).toBeCloseTo(0.5, 2);
    expect(x.anims).toBe(0);
  }
  expectNoJump(s, 40);
  expect(await page.evaluate(() => (window as any).__mr.reports())).toEqual([]);
});

test('takeover mid-flight: goes on from where it is drawn, no jump, the old one cancelled', async ({
  page,
}) => {
  const { s, oldDone } = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    let old: any;
    let taken = false;
    const s = await (window as any).__rec({
      sel: '[data-box=a]',
      start(el: HTMLElement, ctx: any) {
        ctx.track = {
          key: 'a',
          kind: 'move',
          from: { ...mr.REST, tx: -300 },
          to: mr.REST,
          duration: 800,
          delay: 0,
          curve: mr.CURVES.linear,
        };
        old = ctx.playing = mr.play(el, ctx.track);
        ctx.done = old.finished;
      },
      each(el: HTMLElement, ctx: any) {
        if (taken || ctx.playing.time() < 300) return;
        taken = true;
        ctx.read('pre');
        // From where it's drawn, on to a place of its own the other way.
        ctx.track = {
          key: 'b',
          kind: 'pose',
          from: ctx.playing.drawn(),
          to: { ...mr.REST, tx: 150 },
          duration: 800,
          delay: 0,
          curve: mr.CURVES.linear,
        };
        ctx.playing = mr.play(el, ctx.track);
        ctx.done = ctx.playing.finished;
        ctx.read('post');
      },
    });
    return { s, oldDone: await old.finished };
  });
  expect(oldDone).toBe(false);
  const pre = s.find((x) => x.tag === 'pre')!;
  const post = s.find((x) => x.tag === 'post')!;
  expect(Math.abs(post.dx - pre.dx)).toBeLessThanOrEqual(1);
  // Linear: ~6 px a frame before, ~6 px a frame after (300 px in 800 ms both).
  expectNoJump(s, 15);
  expectDrawnAsPlanned(s);
  for (const x of ended(s)) expect(Math.abs(x.dx - 150)).toBeLessThanOrEqual(0.5);
  expect(await page.evaluate(() => (window as any).__mr.reports())).toEqual([]);
});

test('takeover by a fade: the glide it takes over goes on from where it is drawn', async ({
  page,
}) => {
  const s = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    let taken = false;
    return (window as any).__rec({
      sel: '[data-box=a]',
      start(el: HTMLElement, ctx: any) {
        ctx.track = {
          key: 'a',
          kind: 'move',
          from: { ...mr.REST, tx: -300 },
          to: mr.REST,
          duration: 800,
          delay: 0,
          curve: mr.CURVES.linear,
        };
        ctx.playing = mr.play(el, ctx.track);
        ctx.done = ctx.playing.finished;
      },
      each(el: HTMLElement, ctx: any) {
        if (taken || ctx.playing.time() < 300) return;
        taken = true;
        ctx.read('pre');
        // Moves nothing itself: what it leaves alone goes on from the old one's frame.
        ctx.playing = mr.play(el, {
          key: 'fade',
          kind: 'leave',
          from: mr.REST,
          to: { ...mr.REST, opacity: 0.2 },
          duration: 400,
          delay: 0,
          curve: mr.CURVES.linear,
        });
        ctx.track = null;
        ctx.done = ctx.playing.finished;
        ctx.read('post');
      },
    });
  });
  const pre = s.find((x: Sample) => x.tag === 'pre')!;
  const post = s.find((x: Sample) => x.tag === 'post')!;
  expect(pre.dx).toBeLessThan(-50);
  expect(Math.abs(post.dx - pre.dx)).toBeLessThanOrEqual(1);
  expectNoJump(s, 15);
  const after = s.filter((x: Sample) => x.i > post.i);
  for (let k = 1; k < after.length; k++)
    expect(after[k]!.dx).toBeGreaterThanOrEqual(after[k - 1]!.dx - 0.5);
  for (const x of ended(s)) {
    expect(Math.abs(x.dx)).toBeLessThanOrEqual(0.5);
    expect(x.o).toBeCloseTo(0.2, 2);
  }
});

test('cross-channel takeover: a transform glide taken over by `translate` onto a hold', async ({
  page,
}) => {
  const s = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    let taken = false;
    const el = document.querySelector<HTMLElement>('[data-box=a]')!;
    // Someone else's hold (a drag's room): the runtime glides onto it and leaves it as it is.
    el.style.translate = '40px 0px';
    return (window as any).__rec({
      sel: '[data-box=a]',
      start(el: HTMLElement, ctx: any) {
        ctx.playing = mr.play(el, {
          key: 'glide',
          kind: 'move',
          from: { ...mr.REST, tx: -300 },
          to: mr.REST,
          duration: 800,
          delay: 0,
          curve: mr.CURVES.linear,
        });
        ctx.done = ctx.playing.finished;
      },
      each(el: HTMLElement, ctx: any) {
        if (taken || ctx.playing.time() < 300) return;
        taken = true;
        ctx.read('pre');
        ctx.playing = mr.play(
          el,
          {
            key: 'onto',
            kind: 'move',
            from: mr.REST,
            to: mr.REST,
            duration: 800,
            delay: 0,
            curve: mr.CURVES.linear,
          },
          { via: 'translate', onto: true },
        );
        ctx.done = ctx.playing.finished;
        ctx.read('post');
      },
    });
  });
  const start = s.find((x: Sample) => x.tag === 'start')!;
  const pre = s.find((x: Sample) => x.tag === 'pre')!;
  const post = s.find((x: Sample) => x.tag === 'post')!;
  // The hold and the glide compose (CSS translate, then transform).
  expect(Math.abs(start.dx - (40 - 300))).toBeLessThanOrEqual(1);
  expect(pre.dx).toBeLessThan(-50);
  expect(Math.abs(post.dx - pre.dx)).toBeLessThanOrEqual(1);
  expectNoJump(s, 15);
  // It lands on the hold, with the hold as its writer left it and the transform gone.
  for (const x of ended(s)) {
    expect(Math.abs(x.dx - 40)).toBeLessThanOrEqual(0.5);
    expect(x.inline).toMatch(/translate: 40px( 0px)?;/);
    expect(x.inline).not.toContain('transform');
  }
});

test('hold/letGo: drawn where the finger has it, every channel in step; let go, it plays on from there', async ({
  page,
}) => {
  const track = (mr: any) => ({
    key: 'held',
    kind: 'move',
    from: { ...mr.REST, tx: -200, opacity: 0 },
    to: mr.REST,
    duration: 400,
    delay: 0,
    curve: mr.CURVES.out,
    // The fade on a timing of its own: `hold` must keep it in step with the move.
    fade: { curve: mr.CURVES.linear, duration: 150, delay: 0 },
  });
  const held = await page.evaluate(async (src) => {
    const mr = (window as any).__mr;
    const tr = new Function('return ' + src)()(mr);
    const el = document.querySelector<HTMLElement>('[data-box=a]')!;
    const p = mr.play(el, tr, { held: true });
    (window as any).__held = { p, tr };
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const out = [];
    for (const k of [0, 0.2, 0.5, 0.8]) {
      mr.hold(p, k);
      await raf();
      await raf();
      const r1 = el.getBoundingClientRect().left;
      await raf();
      const r2 = el.getBoundingClientRect().left;
      const base = el.parentElement!.getBoundingClientRect().left + 300;
      const f = mr.sample(tr, k * mr.length({ tracks: [tr] }));
      out.push({ k, dx: r1 - base, still: r2 - r1, o: Number(getComputedStyle(el).opacity), f });
    }
    return out;
  }, track.toString());
  for (const h of held) {
    expect(Math.abs(h.dx - h.f.tx), `held at ${h.k}`).toBeLessThanOrEqual(1);
    expect(Math.abs(h.o - h.f.opacity), `opacity held at ${h.k}`).toBeLessThanOrEqual(0.03);
    // Held still: nothing plays on by itself.
    expect(h.still).toBe(0);
  }
  // Let go backwards from 0.8: back to its start, from where the finger left it.
  const back = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    const { p, tr } = (window as any).__held;
    return (window as any).__rec({
      sel: '[data-box=a]',
      start(_el: HTMLElement, ctx: any) {
        ctx.track = tr;
        ctx.playing = p;
        mr.letGo(p, false);
        ctx.done = p.finished;
      },
    });
  });
  expectNoJump(back, 25);
  const run = running(back);
  expect(run.length).toBeGreaterThan(3);
  for (let k = 1; k < run.length; k++) expect(run[k]!.dx).toBeLessThanOrEqual(run[k - 1]!.dx + 0.5);
  // At its start for good: what it lands on was written under it.
  for (const x of ended(back)) {
    expect(Math.abs(x.dx + 200)).toBeLessThanOrEqual(0.5);
    expect(x.o).toBeCloseTo(0, 2);
  }
  // And forwards from half way: on to its end.
  const fwd = await page.evaluate(async (src) => {
    const mr = (window as any).__mr;
    const tr = new Function('return ' + src)()(mr);
    return (window as any).__rec({
      sel: '[data-box=b]',
      start(el: HTMLElement, ctx: any) {
        ctx.track = tr;
        ctx.playing = mr.play(el, tr, { held: true });
        mr.hold(ctx.playing, 0.5);
        ctx.read('held');
        mr.letGo(ctx.playing, true);
        ctx.done = ctx.playing.finished;
      },
    });
  }, track.toString());
  expectNoJump(fwd, 25);
  for (const x of ended(fwd)) {
    expect(Math.abs(x.dx)).toBeLessThanOrEqual(0.5);
    expect(x.o).toBeCloseTo(1, 2);
  }
});

test('stop() leaves it drawn where it was; settle() puts it at rest and clears what it wrote', async ({
  page,
}) => {
  const r = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    const el = document.querySelector<HTMLElement>('[data-box=a]')!;
    const base = () => el.parentElement!.getBoundingClientRect().left + 300;
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const p = mr.play(el, {
      key: 'long',
      kind: 'pose',
      from: { ...mr.REST, tx: -300, opacity: 0.2 },
      to: { ...mr.REST, tx: 100 },
      duration: 1000,
      delay: 0,
      curve: mr.CURVES.linear,
    });
    while (p.time() < 400) await raf();
    const drawnBefore = el.getBoundingClientRect().left - base();
    const frame = mr.stop(el);
    const drawnSame = el.getBoundingClientRect().left - base();
    const later = [];
    for (let k = 0; k < 4; k++) {
      await raf();
      later.push({
        dx: el.getBoundingClientRect().left - base(),
        o: Number(getComputedStyle(el).opacity),
        anims: el.getAnimations().length,
      });
    }
    const owned = !!mr.ownerOf(el);
    const cancelled = await p.finished;
    // Now a pose under way, settled mid-flight: at rest, nothing of it left.
    const q = mr.play(el, {
      key: 'pose',
      kind: 'pose',
      from: mr.REST,
      to: {
        ...mr.REST,
        tx: 100,
        opacity: 0.5,
        clip: { top: 10, right: 0, bottom: 0, left: 0, r: 8 },
      },
      duration: 1000,
      delay: 0,
      curve: mr.CURVES.linear,
    });
    while (q.time() < 300) await raf();
    mr.settle(el);
    await raf();
    const rest = {
      dx: el.getBoundingClientRect().left - base(),
      o: Number(getComputedStyle(el).opacity),
      clip: getComputedStyle(el).clipPath,
      anims: el.getAnimations().length,
      inline: el.style.cssText,
      owned: !!mr.ownerOf(el),
    };
    return { drawnBefore, frame, drawnSame, later, owned, cancelled, rest };
  });
  expect(Math.abs(r.drawnSame - r.drawnBefore)).toBeLessThanOrEqual(1);
  expect(Math.abs(r.frame.tx - r.drawnBefore)).toBeLessThanOrEqual(1);
  for (const x of r.later) {
    expect(Math.abs(x.dx - r.frame.tx)).toBeLessThanOrEqual(0.5);
    expect(x.o).toBeCloseTo(r.frame.opacity, 2);
    expect(x.anims).toBe(0);
  }
  expect(r.owned).toBe(false);
  expect(r.cancelled).toBe(false);
  expect(r.rest).toEqual({ dx: 0, o: 1, clip: 'none', anims: 0, inline: '', owned: false });
});

/** Whether the box has a compositor layer of its own (CDP LayerTree) */
async function ownLayer(page: Page, sel: string) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('DOM.getDocument', { depth: -1 });
  const { result } = await cdp.send('Runtime.evaluate', {
    expression: `document.querySelector(${JSON.stringify(sel)})`,
  });
  const { node } = await cdp.send('DOM.describeNode', { objectId: result.objectId! });
  let layers: { backendNodeId?: number }[] = [];
  let seen = 0;
  cdp.on('LayerTree.layerTreeDidChange', (e) => {
    if (e.layers) [layers, seen] = [e.layers, seen + 1];
  });
  await cdp.send('LayerTree.enable');
  // (Commits, so the tree is sent: a frame with a change on the page, then the latest tree.)
  for (let k = 0; k < 20 && !seen; k++) {
    await page.evaluate(() => {
      const p = document.querySelector<HTMLElement>('.conform > p')!;
      p.style.color = p.style.color ? '' : 'rgb(1 1 1)';
    });
    await frames(page, 2);
  }
  await frames(page, 2);
  await cdp.detach();
  expect(seen, 'a layer tree came').toBeGreaterThan(0);
  return layers.some((l) => l.backendNodeId === node.backendNodeId);
}

test('keep: the layer survives the end only when asked, and goes on release()', async ({
  page,
}) => {
  await page.evaluate(async () => {
    const mr = (window as any).__mr;
    const track = (key: string) => ({
      key,
      kind: 'move',
      from: { ...mr.REST, tx: -100, opacity: 0.5 },
      to: mr.REST,
      duration: 200,
      delay: 0,
      curve: mr.CURVES.out,
    });
    const a = mr.play(document.querySelector('[data-box=a]'), track('kept'), { keep: true });
    const b = mr.play(document.querySelector('[data-box=b]'), track('not'));
    await Promise.all([a.finished, b.finished]);
  });
  await frames(page, 3);
  const style = await page.evaluate(() =>
    ['a', 'b'].map((k) => {
      const el = document.querySelector<HTMLElement>(`[data-box=${k}]`)!;
      return { will: el.style.willChange, kept: el.hasAttribute('data-kept-layer') };
    }),
  );
  expect(style).toEqual([
    { will: 'transform, opacity', kept: true },
    { will: '', kept: false },
  ]);
  expect(await ownLayer(page, '[data-box=a]')).toBe(true);
  expect(await ownLayer(page, '[data-box=b]')).toBe(false);
  await page.evaluate(() => (window as any).__mr.release(document.querySelector('[data-box=a]')));
  await frames(page, 2);
  expect(await ownLayer(page, '[data-box=a]')).toBe(false);
});

test('motionIn/motionOut: comes in from its preset, leaves frozen in place, removed at the end', async ({
  page,
}) => {
  const comeIn = await page.evaluate(() =>
    (window as any).__rec({
      sel: '[data-box=pop]',
      start(_el: HTMLElement, ctx: any) {
        (window as any).__mr.show(true);
        ctx.done = new Promise<void>((r) => {
          let cancelled = false;
          const wait = () => {
            const el = document.querySelector('[data-box=pop]');
            if (!el) return requestAnimationFrame(wait);
            // (Mounted in this frame's task: what this frame paints.)
            if (!ctx.mounted) [ctx.mounted] = [true, ctx.read('mounted')];
            const anims = el.getAnimations();
            // (One cancelled rejects: then the one that takes its place is waited for.)
            if (cancelled && !anims.length) return requestAnimationFrame(wait);
            void Promise.all(anims.map((a) => a.finished)).then(
              () => r(),
              () => ((cancelled = true), wait()),
            );
          };
          // (Svelte mounts it in its next flush.)
          queueMicrotask(wait);
        });
      },
    }),
  );
  // Its first painted frame (read in the task that mounted it) is the preset's away frame:
  // transparent, at 96 %.
  const first = comeIn.find((x: Sample) => x.tag === 'mounted')!;
  expect(first.i).toBe(0);
  expect(first.o).toBeLessThanOrEqual(0.01);
  expect(Math.abs(first.w - 96)).toBeLessThanOrEqual(0.5);
  const shown = comeIn.filter((x: Sample) => x.present && x.tag !== 'before');
  for (let k = 1; k < shown.length; k++) {
    expect(shown[k].o).toBeGreaterThanOrEqual(shown[k - 1].o - 0.01);
    expect(shown[k].w).toBeGreaterThanOrEqual(shown[k - 1].w - 0.1);
  }
  const rest = shown.at(-1);
  expect(rest).toMatchObject({ o: 1, w: 100, anims: 0 });
  // Going: frozen where it is (a fade only, closed from its first frame), then removed.
  const out = await page.evaluate(() =>
    (window as any).__rec({
      sel: '[data-box=pop]',
      after: 3,
      start(_el: HTMLElement, ctx: any) {
        (window as any).__mr.show(false);
        ctx.done = new Promise<void>((r) => {
          const wait = () =>
            document.querySelector('[data-box=pop]') ? requestAnimationFrame(wait) : r();
          wait();
        });
      },
    }),
  );
  const leaving = out.filter((x: Sample) => x.present && x.tag === 'frame');
  expect(leaving.length).toBeGreaterThan(3);
  for (const x of leaving) {
    expect(x.state).toBe('closed');
    expect(Math.abs(x.dx - rest.dx)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(x.dy - rest.dy)).toBeLessThanOrEqual(0.5);
    expect(x.w).toBe(100);
  }
  for (let k = 1; k < leaving.length; k++)
    expect(leaving[k].o).toBeLessThanOrEqual(leaving[k - 1].o + 0.01);
  expect(out.at(-1).present).toBe(false);
});

test('motionOut while motionIn plays: goes from where it is drawn, no flash', async ({ page }) => {
  const s = await page.evaluate(() => {
    let left = false;
    return (window as any).__rec({
      sel: '[data-box=pop]',
      after: 3,
      start(_el: HTMLElement, ctx: any) {
        (window as any).__mr.show(true);
        ctx.done = new Promise<void>((r) => (ctx.gone = r));
      },
      each(el: HTMLElement | null, ctx: any) {
        if (!el) {
          if (left) ctx.gone();
          return;
        }
        if (!left && Number(getComputedStyle(el).opacity) >= 0.4) {
          left = true;
          ctx.read('pre');
          (window as any).__mr.show(false);
        }
      },
    });
  });
  const pre = s.find((x: Sample) => x.tag === 'pre')!;
  const after = s.filter((x: Sample) => x.i > pre.i && x.present);
  expect(after.length).toBeGreaterThan(0);
  // Never more opaque than where it was taken over, and fading from there.
  for (const x of after) expect(x.o).toBeLessThanOrEqual(pre.o + 0.02);
  expect(Math.abs(after[0].o - pre.o)).toBeLessThanOrEqual(0.15);
  expect(s.at(-1).present).toBe(false);
});

/** Pixels of the 100 px box at `box` in a screenshot (what the compositor drew), at `points` */
async function pixels(
  page: Page,
  box: { x: number; y: number },
  points: Record<string, [number, number]>,
) {
  const png = await page.screenshot({ clip: { ...box, width: 100, height: 100 } });
  return page.evaluate(
    async ([b64, points]) => {
      // (Decoded here, not fetched as a data: URL: the image's CSP blocks that, CI's motion run.)
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      return Object.fromEntries(
        Object.entries(points).map(([k, [x, y]]) => [
          k,
          [...g.getImageData(x, y, 1, 1).data.slice(0, 3)],
        ]),
      );
    },
    [png.toString('base64'), points] as const,
  );
}

/** Cut away: the page's white, give or take a corner's antialiasing */
const white = (c: number[]) => Math.min(...c) >= 235;
/** Shown: the box's blue (at 0.75 opacity on white: 64,64,255) */
const blue = (c: number[]) => c[2]! > 200 && c[0]! < 100;

test('a clip with round corners: px insets on its own animation, corners cut on screen', async ({
  page,
}) => {
  const r = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    const el = document.querySelector<HTMLElement>('[data-box=a]')!;
    const p = mr.play(
      el,
      {
        key: 'clip',
        // (A pose: its clip keeps its corners all the way; one to rest rounds them off as it goes.)
        kind: 'pose',
        from: { ...mr.REST, opacity: 0.5, clip: { top: 0, right: 0, bottom: 100, left: 0, r: 24 } },
        to: { ...mr.REST, clip: { top: 0, right: 0, bottom: 0, left: 0, r: 24 } },
        duration: 400,
        delay: 0,
        curve: mr.CURVES.linear,
      },
      { held: true },
    );
    mr.hold(p, 0.5);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const props = el
      .getAnimations()
      .map((a) =>
        Object.keys((a.effect as KeyframeEffect).getKeyframes()[0]!).filter(
          (k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k),
        ),
      );
    const box = el.getBoundingClientRect();
    (window as any).__clipP = p;
    return { clip: getComputedStyle(el).clipPath, props, box: { x: box.left, y: box.top } };
  });
  // One property per animation: a clip with a fade in one animation goes to the main thread.
  expect(r.props).toEqual([['opacity'], ['clipPath']]);
  // In px with round corners in px (in % with round, Chrome plays it on the main thread).
  expect(r.clip).toMatch(/^inset\(0px 0px 50px( 0px)? round 24px/);
  // What's on the screen half way (the compositor's frame of the held clip): the top half shown,
  // its corners cut round, the bottom half cut away.
  const held = await pixels(page, r.box, {
    corner: [1, 1],
    bottomCorner: [1, 48],
    inside: [50, 20],
    edge: [50, 45],
    cut: [50, 75],
  });
  for (const k of ['corner', 'bottomCorner', 'cut'])
    expect(white(held[k]!), `held ${k} ${held[k]}`).toBe(true);
  for (const k of ['inside', 'edge']) expect(blue(held[k]!), `held ${k} ${held[k]}`).toBe(true);
  // Let go: uncovered to the end, resting on its round corners, nothing left playing.
  const end = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    const p = (window as any).__clipP;
    mr.letGo(p, true);
    await p.finished;
    await new Promise((r) => requestAnimationFrame(r));
    const el = document.querySelector<HTMLElement>('[data-box=a]')!;
    return { clip: getComputedStyle(el).clipPath, anims: el.getAnimations().length };
  });
  expect(end.clip).toMatch(/^inset\(0px round 24px\)$/);
  expect(end.anims).toBe(0);
  // At rest on its round corners, on the screen: corners cut, the rest shown.
  const rest = await pixels(page, r.box, {
    corner: [1, 1],
    bottomCorner: [1, 98],
    inside: [50, 20],
    edge: [50, 95],
  });
  for (const k of ['corner', 'bottomCorner'])
    expect(white(rest[k]!), `rest ${k} ${rest[k]}`).toBe(true);
  for (const k of ['inside', 'edge']) expect(blue(rest[k]!), `rest ${k} ${rest[k]}`).toBe(true);
});

test('the self-check reports a deliberate jump (start and end), and nothing when there is none', async ({
  page,
}) => {
  const rules = await page.evaluate(async () => {
    const mr = (window as any).__mr;
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const el = document.querySelector<HTMLElement>('[data-box=a]')!;
    const at = () => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top };
    };
    const track = (key: string) => ({
      key,
      kind: 'move',
      from: { ...mr.REST, tx: -100 },
      to: mr.REST,
      duration: 200,
      delay: 0,
      curve: mr.CURVES.out,
    });
    const settleFrames = async () => {
      for (let k = 0; k < 4; k++) await raf();
    };
    const out: Record<string, string[]> = {};
    const run = async (name: string, f: () => Promise<void>) => {
      mr.clearReports();
      await f();
      await settleFrames();
      out[name] = mr.reports().map((r: any) => `${r.rule} ${r.what}`);
    };
    // Honest: it was drawn 100 px to the left, and its first frame is there.
    await run('honest', async () => {
      const was = at();
      await mr.play(el, track('honest'), { drawn: { x: was.x - 100, y: was.y } }).finished;
    });
    // A start jump: the caller says it was drawn 40 px off where its first frame is.
    await run('start', async () => {
      const was = at();
      await mr.play(el, track('start-jump'), { drawn: { x: was.x - 60, y: was.y } }).finished;
    });
    // An end jump: something moves it the moment its motion ends.
    await run('end', async () => {
      await mr.play(el, track('end-jump')).finished;
      el.style.marginLeft = '60px';
    });
    el.style.marginLeft = '';
    return out;
  });
  expect(rules).toEqual({
    honest: [],
    start: ['start start-jump'],
    end: ['end end-jump'],
  });
});
