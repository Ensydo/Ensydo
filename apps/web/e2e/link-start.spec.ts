import { expect, type Browser, type BrowserContext } from '@playwright/test';
import { linkCode } from '@ensydo/kernel';
import { PHONE_MAX_SHARE } from '../src/lib/float-card';
import { layoutShifts, setUp, test, withMotion } from './helpers';

// A task's link opened from outside the app (a chat, a mail): the page starts with it. On a phone,
// where a task opens in place, the first frame with the data shows the list where it ends up and
// the task's card over its row (2c, FloatTaskCard: it fades in there, 8 px of slide, as any card
// does), and the list doesn't move after. Before, that frame showed the list at its top
// with its open sections empty (the folded ones above had taken the first rows), then the page
// shaded while the card grew out of sight below, the list jumped ~2,600 px and glided twice
// (VJUoJGYW: a subtask's link in a long list).

/** After each title: long enough to wrap onto two lines on a phone */
const LONG = 'with a longer title, as people write them, that wraps onto a second line';
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/** What the screen shows on each frame, from the page's start (window.frames_) */
type Frame = {
  t: number;
  /** Task rows built */
  rows: number;
  /** A row of the Todo section built */
  todo: boolean;
  scroll: number | null;
  /** The linked task's row: its top in the list's view, unscaled (the list steps back under the card) */
  row: number | null;
  /** The card's top on the screen */
  card: number | null;
  cardHeight: number | null;
  /** The scrim's opacity over the list (FloatCards) */
  shade: number | null;
  /** The desktop's details panel is there */
  panel: boolean;
  /** The linked task's row on the screen: its top and bottom, its left (a board's column) */
  rowTop: number | null;
  rowBottom: number | null;
  rowLeft: number | null;
  rowRight: number | null;
  /** The card's sides on the screen */
  cardLeft: number | null;
  cardRight: number | null;
  /** The phone's task sheet's top on the screen */
  sheet: number | null;
  /** The linked task's row lit up (it's found) */
  lit: boolean;
};

/** Where the task's details open: phones in place or in the sheet, desktops in place or in the side panel */
type Look = { phone: boolean; details: 'inline' | 'sheet' | 'panel' };
const phoneInline: Look = { phone: true, details: 'inline' };

/** A long real-world list's shape: folded sections first, the target a subtask far down. */
async function longList(browser: Browser, user: string, look: Look = phoneInline) {
  const ctx = await browser.newContext({
    ...withMotion,
    ...(look.phone
      ? { hasTouch: true, isMobile: true, viewport: { width: 412, height: 860 } }
      : { viewport: { width: 1400, height: 860 } }),
  });
  const a = await ctx.newPage();
  let seeded!: { list: string; folded: string[]; tall: string; short: string; path: string };
  await setUp(a, `${user}-${Date.now()}`, async (s) => {
    const n = (count: number, title: string, more: object) =>
      Array.from({ length: count }, (_, i) => ({ title: `${title} ${i + 1} ${LONG}`, ...more }));
    const list = await s.list('Projects', {
      sections: ['Before moving', 'Longterm', 'Backlog', 'Todo', 'Doing'],
      tasks: [
        { title: 'Review the lease', completedAt: daysAgo(2) },
        { title: 'turn off the water', section: 'Before moving', completedAt: daysAgo(3) },
        ...n(28, 'Longterm', { section: 'Longterm' }),
        ...n(50, 'Backlog', { section: 'Backlog' }),
        ...n(19, 'Todo', { section: 'Todo' }),
        ...n(30, 'Done house', { section: 'Todo', completedAt: daysAgo(4) }),
        { title: 'Gate: paint it red', section: 'Doing' },
        { title: 'Short one', section: 'Doing' },
        { title: 'Small house fixes', section: 'Doing' },
      ],
    });
    const parent = list.tasks['Small house fixes']!;
    await s.tasks(list, [
      ...n(4, 'Open sub', { section: 'Doing', parent }),
      {
        title: 'The bathroom tap drips again',
        section: 'Doing',
        parent,
        body: Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long note.`).join('\n\n'),
      },
      ...n(11, 'Done sub', { section: 'Doing', parent, completedAt: daysAgo(1) }),
    ]);
    seeded = {
      list: list.id,
      folded: [list.sections['Longterm']!, list.sections['Backlog']!],
      tall: list.tasks['The bathroom tap drips again']!,
      short: list.tasks['Short one']!,
      path: list.path,
    };
    s.open(list);
  });
  // As on a real phone: tasks open in place, two sections folded, Completed shown among the
  // open tasks.
  await a.evaluate(
    ({ list, folded, look }) => {
      const key = look.phone ? 'ensydo:phone-details' : 'ensydo:task-details';
      localStorage.setItem(key, JSON.stringify(look.details));
      localStorage.setItem('ensydo:collapsed-sections', JSON.stringify(folded));
      localStorage.setItem('ensydo:list-looks', JSON.stringify({ [list]: { showDone: true } }));
    },
    { ...seeded, look },
  );
  await a.reload();
  await expect(a.getByTestId('task').first()).toBeVisible();
  await a.close();
  return { ctx, ...seeded };
}

/** A fresh page (a cold start, as from another app) at `path`, its frames recorded until 4 s after its rows came */
async function start(ctx: BrowserContext, path: string, id: string, phone = true) {
  const b = await ctx.newPage();
  // A phone's speed: the steps came apart by hundreds of ms there.
  await (await ctx.newCDPSession(b)).send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const shifts = await layoutShifts(b);
  await b.addInitScript((id) => {
    const frames: Frame[] = [];
    (window as unknown as { frames_: Frame[] }).frames_ = frames;
    const t0 = performance.now();
    const opacity = (el: Element, pseudo?: string) =>
      parseFloat(getComputedStyle(el, pseudo).opacity);
    // As each frame is drawn: after its animation frame callbacks (the app places the list in
    // one) and its layout, where a ResizeObserver's callbacks run. A new observer of the box,
    // made on every frame, is called then, after the app's own (its card lines the list up with
    // its row in one: called first, this one would record the frame before that).
    const tick = document.createElement('div');
    tick.style.cssText = 'position:fixed;top:0;left:0;height:1px;width:1px;visibility:hidden';
    const sample = () => {
      const list = document.querySelector<HTMLElement>('main .overflow-y-auto');
      const card = document.querySelector<HTMLElement>('[data-float-card]:not([data-closing])');
      const c = card?.getBoundingClientRect();
      const scrim = document.querySelector('[data-testid=float-scrim]');
      const row = document.querySelector(`main [data-task-id="${CSS.escape(id)}"]`);
      // (On a board, its column's scroller.)
      const scroller = row?.closest<HTMLElement>('.overflow-y-auto') ?? list;
      const l = scroller?.getBoundingClientRect();
      const r = row?.getBoundingClientRect();
      const scale = scroller?.offsetHeight ? l!.height / scroller.offsetHeight : 1;
      const sheet = document.querySelector('[data-testid=task-sheet]')?.getBoundingClientRect();
      frames.push({
        t: Math.round(performance.now() - t0),
        rows: document.querySelectorAll('main [data-testid=task]').length,
        todo: [...document.querySelectorAll('main [data-testid=task]')].some((r) =>
          r.textContent?.includes('Todo 1 '),
        ),
        scroll: list ? Math.round(list.scrollTop) : null,
        row: l && r ? Math.round((r.top - l.top) / scale) : null,
        card: c ? Math.round(c.top) : null,
        cardHeight: c ? Math.round(c.height) : null,
        shade: scrim ? opacity(scrim) : null,
        panel: !!document.querySelector('[data-testid=detail-panel]'),
        rowTop: r ? Math.round(r.top) : null,
        rowBottom: r ? Math.round(r.bottom) : null,
        rowLeft: r ? Math.round(r.left) : null,
        rowRight: r ? Math.round(r.right) : null,
        cardLeft: c ? Math.round(c.left) : null,
        cardRight: c ? Math.round(c.right) : null,
        sheet: sheet ? Math.round(sheet.top) : null,
        lit: !!row?.querySelector('[data-testid=row-flash]'),
      });
    };
    let ro: ResizeObserver | null = null;
    // Until 4 s after the first frame with rows: a start at 4× throttling on a busy runner took
    // longer than the 8 s this once sampled (BLOFKgpj).
    let rowsAt: number | null = null;
    const f = () => {
      // (Not before the page has its <html>.)
      if (!tick.isConnected) document.documentElement?.append(tick);
      ro?.disconnect();
      ro = new ResizeObserver(sample);
      ro.observe(tick);
      if (rowsAt === null && frames.at(-1)?.rows) rowsAt = performance.now();
      const now = performance.now();
      if (rowsAt === null ? now - t0 < 30_000 : now - rowsAt < 4000) requestAnimationFrame(f);
      else {
        ro?.disconnect();
        (window as unknown as { sampled_: boolean }).sampled_ = true;
      }
    };
    requestAnimationFrame(f);
  }, id);
  await b.goto(path);
  // How fast it starts isn't this test's: what each frame shows is.
  await expect(b.getByTestId('task').first()).toBeVisible({ timeout: 30_000 });
  await b.waitForFunction(() => (window as unknown as { sampled_?: boolean }).sampled_, null, {
    timeout: 30_000,
  });
  const frames = await b.evaluate(() => (window as unknown as { frames_: Frame[] }).frames_);
  // Nothing moves by itself while it starts: on phones, a section of the list was laid out at the
  // top of the page and then moved below the header, or the other way round, 1–5 s into a link's
  // start (0.6–0.97 per shift in telemetry, yUkAIM7o).
  // (A desktop's start moves the sidebar's lists and the header's Add a little, 0.002, zRjgrT0A:
  // there, nothing more than that. A cold desktop link once moved a section of its list by
  // hundreds of px while the card opened, 0.42 in telemetry, q5y6n5wj.)
  const { total, moved } = await shifts.read();
  expect(total, moved).toBeLessThan(phone ? 0.001 : 0.01);
  // A phone from its first frame: not the desktop's layout with its details panel until the
  // screen's width was read (a frame of it showed over the card).
  if (phone) for (const f of frames) expect(f.panel, JSON.stringify(f)).toBe(false);
  return { b, frames: frames.filter((f) => f.rows > 0) };
}

/**
 * Every frame from the first with rows: the list where it ends up and the card over its row, held
 * there (but for its own 8 px slide in), the page shaded around it. Returns where it ends.
 */
function arrived(frames: Frame[]) {
  const [first, ...rest] = frames;
  const last = frames.at(-1)!;
  const shown = (f: Frame) => JSON.stringify(f);
  // The card on the first frame with the list's rows, not the list at its top first.
  expect(first?.card, shown(first!)).not.toBeNull();
  let before = first!;
  for (const f of rest) {
    // The list doesn't move after: no jump, no glide; the card only slides in, only towards where
    // it rests: 8 px, or as far as it rises from its row to fit (a long task's, 60 % of a phone
    // high, rises 10–17 px depending on where the row ends up, qBxNA89g), never a jump. (The list
    // may scroll as its content shifts under the card, the glass header's padding coming late, so
    // the row stays where it shows: what counts is the row.)
    expect(Math.abs(f.row! - first!.row!), shown(f)).toBeLessThanOrEqual(1);
    expect(Math.abs(f.card! - last.card!), shown(f)).toBeLessThanOrEqual(40);
    expect(Math.abs(f.card! - last.card!), shown(f)).toBeLessThanOrEqual(
      Math.abs(before.card! - last.card!) + 1,
    );
    expect(Math.abs(f.cardHeight! - first!.cardHeight!), shown(f)).toBeLessThanOrEqual(1);
    before = f;
  }
  // Shaded around it once it's in.
  expect(last.shade).toBeGreaterThan(0.2);
  return last;
}

test(
  'phone: a link to a subtask far down a long list opens on the first frame where it ends up',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const { ctx, tall, short } = await longList(browser, 'link-start');
    const { b, frames } = await start(ctx, `/t/${linkCode(tall)}`, tall);
    const end = arrived(frames);
    // A long one: PHONE_MAX_SHARE of the screen high at most (2c, qBxNA89g), all of it on the screen, over its row.
    expect(end.card).toBeGreaterThanOrEqual(0);
    expect(end.card! + end.cardHeight!).toBeLessThanOrEqual(860);
    expect(end.cardHeight).toBeLessThanOrEqual(Math.round(860 * PHONE_MAX_SHARE) + 1);
    await b.close();
    // A short one, a task of its own (not a subtask): in the middle.
    const { b: c, frames: more } = await start(ctx, `/t/${linkCode(short)}`, short);
    const at = arrived(more);
    expect(Math.abs(at.card! + at.cardHeight! / 2 - 430)).toBeLessThan(120);
    await c.close();
    await ctx.close();
  },
);

test(
  'phone: a list whose first sections are folded shows the open ones on its first frame',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const { ctx, path } = await longList(browser, 'folded-start');
    const { b, frames } = await start(ctx, path, '');
    // The folded sections' rows aren't drawn: they took no first rows from those below.
    expect(frames[0]?.todo, JSON.stringify(frames[0])).toBe(true);
    await b.close();
    await ctx.close();
  },
);

/**
 * Every frame from the first with the task's row: the list (on a board, the board too) where it
 * ends up, not gliding there from its top (oK7mVfLD). Returns where it ends.
 */
function placed(frames: Frame[]) {
  const shown = (f: Frame) => JSON.stringify(f);
  const at = frames.findIndex((f) => f.rowTop !== null);
  // The row on the first frame with the list's rows: put there at once, not found later.
  expect(at, shown(frames[0]!)).toBe(0);
  const [first, ...rest] = frames;
  for (const f of rest) {
    expect(Math.abs(f.rowTop! - first!.rowTop!), shown(f)).toBeLessThanOrEqual(1);
    expect(Math.abs(f.rowLeft! - first!.rowLeft!), shown(f)).toBeLessThanOrEqual(1);
  }
  // Lit once it's there, so it's found.
  expect(frames.some((f) => f.lit)).toBe(true);
  return frames.at(-1)!;
}

test(
  'phone, details in the sheet: a link opens with the sheet up and the list at the task on the first frame',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const { ctx, short } = await longList(browser, 'link-sheet', {
      phone: true,
      details: 'sheet',
    });
    const { b, frames } = await start(ctx, `/t/${linkCode(short)}`, short);
    const end = placed(frames);
    // The sheet where it rests from the first frame, not sliding up.
    for (const f of frames)
      expect(Math.abs(f.sheet! - end.sheet!), JSON.stringify(f)).toBeLessThanOrEqual(1);
    // Its row above it, in sight.
    expect(end.rowTop).toBeGreaterThanOrEqual(0);
    expect(end.rowBottom).toBeLessThanOrEqual(end.sheet!);
    await b.close();
    await ctx.close();
  },
);

test(
  'desktop, details in the side panel: a link opens with the list at the task on the first frame',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const { ctx, short } = await longList(browser, 'link-panel', {
      phone: false,
      details: 'panel',
    });
    const { b, frames } = await start(ctx, `/t/${linkCode(short)}`, short, false);
    const end = placed(frames);
    expect(end.panel).toBe(true);
    expect(end.rowTop).toBeGreaterThanOrEqual(0);
    expect(end.rowBottom).toBeLessThanOrEqual(860);
    await b.close();
    await ctx.close();
  },
);

test(
  'desktop, details in place: a link opens its card over its row, and it stays over it',
  { tag: '@visual' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const { ctx, short } = await longList(browser, 'link-inline', {
      phone: false,
      details: 'inline',
    });
    const { b, frames } = await start(ctx, `/t/${linkCode(short)}`, short, false);
    // Every frame with the card: over its row, side to side (a few px past it), not where the row
    // was before the list's column took its place by the sidebar's island. It stayed there, ~300 px
    // to the right of its row, the row showing beside it (Mc7wo5Wj).
    const shown = frames.filter((f) => f.cardLeft !== null && f.rowLeft !== null);
    expect(shown.length).toBeGreaterThan(0);
    // The list's column is in its place from its first frame: it doesn't jump sideways after.
    for (const f of shown)
      expect(Math.abs(f.rowLeft! - shown[0]!.rowLeft!), JSON.stringify(f)).toBeLessThan(24);
    for (const f of shown) {
      expect(f.cardLeft!, JSON.stringify(f)).toBeLessThanOrEqual(f.rowLeft!);
      expect(f.cardRight!, JSON.stringify(f)).toBeGreaterThanOrEqual(f.rowRight!);
      expect(f.rowLeft! - f.cardLeft!, JSON.stringify(f)).toBeLessThan(24);
      expect(f.cardRight! - f.rowRight!, JSON.stringify(f)).toBeLessThan(24);
    }
    await b.close();
    await ctx.close();
  },
);
