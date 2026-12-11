/**
 * Part of `pnpm motion:check`: the desktop's sheets move as rigid pieces (b67UPNpV). The habit
 * panel beside Routines is the model: the panel slides in from the window's edge while the
 * sheet's edge beside it glides on the same clock, the gap between them kept on every frame.
 *
 * - Folding the sidebar and bringing it back (Ctrl+\\), beside a list with its task panel, beside
 *   Routines with a habit's panel, and on a board: the sheet's left edge keeps to the sidebar's
 *   edge, its right edge (beside the panel) stays where it is, the page's title keeps to the
 *   sheet's edge and Routines' cards to the title. Before: the sheet's surface jumped to its new
 *   place at once under the still-folding sidebar, its right edge jumped in by the fold's width
 *   and slid back, and the cards glided from where they had been two layouts before.
 * - A board's task panel coming and going: it slides with the board's sheet, the gap between them
 *   kept. Before: it faded in from 48 px off while the sheet's edge glided its whole width.
 */
import { expect, test, type Page } from './fixtures';
import { DESKTOP, openStage, type Stage } from './stage';

test.use(DESKTOP);

type Frame = {
  t: number;
  /** The sidebar's right edge as drawn (its inside, less what its clip cuts off) */
  side: number;
  /** The sheet under the page (the inset's ::before): its edges */
  left: number;
  right: number;
  title: number;
  /** The first habit card's left edge (Routines) */
  card: number | null;
  /** The task or habit panel's left edge, if one is shown */
  panel: number | null;
};

function look(): Frame {
  const inner = document.querySelector('[data-probe=sidebar] > [data-slot=sidebar-inner]')!;
  const r = inner.getBoundingClientRect();
  const px = (v: string) => {
    const calc = /^calc\(\s*(-?[\d.]+)%\s*([+-])\s*(-?[\d.]+)px\s*\)$/.exec(v);
    if (calc) return (+calc[1]! / 100) * r.width + (calc[2] === '-' ? -1 : 1) * +calc[3]!;
    if (v.endsWith('%')) return (parseFloat(v) / 100) * r.width;
    return parseFloat(v) || 0;
  };
  const inset = /^inset\((.*?)(?:\s+round\b.*)?\)$/.exec(getComputedStyle(inner).clipPath);
  const parts = inset ? (inset[1]!.match(/calc\([^)]*\)|\S+/g) ?? []) : [];
  const cut = parts.length >= 2 ? px(parts[1]!) : parts.length ? px(parts[0]!) : 0;
  const sheet = document.querySelector('[data-slot=sidebar-inset]')!;
  const box = sheet.getBoundingClientRect();
  const layer = getComputedStyle(sheet, '::before');
  const panel = document.querySelector('[data-testid=detail-panel]')?.getBoundingClientRect();
  return {
    t: performance.now(),
    side: r.right - cut,
    left: box.left + parseFloat(layer.left),
    right: box.right - parseFloat(layer.right),
    title: document.querySelector('[data-slot=sidebar-inset] h1')!.getBoundingClientRect().left,
    card: document.querySelector('[data-habit-id]')?.getBoundingClientRect().left ?? null,
    panel: panel && panel.left < innerWidth ? panel.left : null,
  };
}

/**
 * Every frame from `act` until nothing on the stage moves, as drawn: read after the frame's
 * animation frame callbacks and the promises they and the animations' start settled (an
 * animation lined up with another as that one starts does it in its `ready`, before the paint
 * but after the first callback, jBmXHNyu)
 */
async function framesOf(stage: Stage, act: () => Promise<void>) {
  const page = stage.page;
  await page.evaluate(`(() => {
    const look = ${look.toString()};
    const w = (window.panelFrames_ = { seen: [], on: true });
    requestAnimationFrame(function frame() {
      if (!w.on) return;
      // (A few hops: past what those promises' handlers queue in turn; still before the paint.
      // A first frame a few px off again after a Chromium update: check these hops first.)
      Promise.resolve().then(() => {}).then(() => {}).then(() => w.seen.push(look()));
      requestAnimationFrame(frame);
    });
  })()`);
  await act();
  await page.waitForTimeout(100);
  await stage.settled();
  return page.evaluate(() => {
    const w = (window as unknown as { panelFrames_: { seen: Frame[]; on: boolean } }).panelFrames_;
    w.on = false;
    return w.seen;
  });
}

const round = (f: Frame) =>
  [f.side, f.left, f.right, f.title, f.card, f.panel].map((v) =>
    v === null ? '-' : Math.round(v),
  );
const shown = (frames: Frame[]) => JSON.stringify(frames.map(round));

/** `of(f)` stays between its first and last frames' values (±`slack` px) on every frame */
function between(frames: Frame[], of: (f: Frame) => number, what: string, slack = 2) {
  const [a, b] = [of(frames[0]!), of(frames.at(-1)!)];
  const [lo, hi] = [Math.min(a, b) - slack, Math.max(a, b) + slack];
  const off = frames.filter((f) => of(f) < lo || of(f) > hi);
  expect(off.map(round), `${what} left [${lo}, ${hi}]: ${shown(frames)}`).toEqual([]);
}

/** The sheet's edge moved (`of`), over more than a frame */
function glided(frames: Frame[], what: string, of = (f: Frame) => f.left) {
  const moving = frames.filter((f, i) => i > 0 && Math.abs(of(f) - of(frames[i - 1]!)) > 0.5);
  expect(moving.length, `${what}: the sheet's edge moved: ${shown(frames)}`).toBeGreaterThan(1);
  const ends = [of(frames[0]!), of(frames.at(-1)!)];
  expect(
    moving.filter((f) => ends.every((e) => Math.abs(of(f) - e) > 1)).length,
    `${what}: the sheet's edge glided through places between its ends: ${shown(frames)}`,
  ).toBeGreaterThanOrEqual(1);
}

const FOLDS = [
  { name: 'a list with its task panel', scenario: 'pane', open: 'open' },
  { name: 'Routines with a habit panel', scenario: 'habits', open: 'habit-open' },
  { name: 'a board', scenario: 'board-panel', open: null },
  { name: 'a board with its task panel', scenario: 'board-panel', open: 'open' },
] as const;

for (const c of FOLDS)
  test(`folding the sidebar beside ${c.name}: the sheets move as one`, async ({ page }) => {
    const stage = await openStage(page, c.scenario);
    // (The pointer off the sidebar: over its strip, the folded sidebar would come out over the page)
    await page.mouse.move(900, 780);
    if (c.open) await stage.run(c.open);
    for (const step of ['fold', 'unfold']) {
      const frames = await framesOf(stage, () => page.keyboard.press('Control+Backslash'));
      const what = `${c.scenario} ${step}`;
      // (A board slid under the sidebar for its panel keeps its sheet at the strip: its panel's
      // width follows the pane's, so the edge between them is what moves)
      const leftMoves = Math.abs(frames[0]!.left - frames.at(-1)!.left) > 1;
      glided(frames, what, leftMoves ? (f) => f.left : (f) => f.right);
      between(frames, (f) => f.left - f.side, `${what}: the sheet's gap to the sidebar`);
      between(frames, (f) => f.right, `${what}: the sheet's right edge`, 1);
      between(frames, (f) => f.title - f.left, `${what}: the title's place on the sheet`);
      if (c.open) {
        between(frames, (f) => f.panel ?? NaN, `${what}: the panel`, 1);
        between(frames, (f) => (f.panel ?? NaN) - f.right, `${what}: the gap to the panel`);
      }
      if (c.scenario === 'habits')
        between(frames, (f) => (f.card ?? NaN) - f.title, `${what}: the cards' place by the title`);
    }
  });

/** The panel's gap to the sheet's edge beside it, on every frame it's on the screen */
async function slides(page: Page, stage: Stage, action: 'open' | 'close-escape' | 'habit-open') {
  void page;
  const frames = await framesOf(stage, () => stage.run(action));
  const shownFrames = frames.filter((f) => f.panel !== null);
  expect(shownFrames.length, `${action}: the panel was seen: ${shown(frames)}`).toBeGreaterThan(2);
  const gaps = shownFrames.map((f) => f.panel! - f.right);
  const rest = gaps.at(action === 'close-escape' ? 0 : -1)!;
  expect(
    gaps.filter((g) => Math.abs(g - rest) > 2).map(Math.round),
    `${action}: the panel kept its gap to the sheet (${Math.round(rest)} px): ${shown(frames)}`,
  ).toEqual([]);
  // (It came from, or went to, the window's edge: not a fade near its place)
  const far =
    Math.max(...shownFrames.map((f) => f.panel!)) - Math.min(...shownFrames.map((f) => f.panel!));
  expect(far, `${action}: the panel slid its width: ${shown(frames)}`).toBeGreaterThan(200);
}

test("a board's task panel slides with the board's sheet", async ({ page }) => {
  const stage = await openStage(page, 'board-panel');
  await page.mouse.move(900, 780);
  await slides(page, stage, 'open');
  await slides(page, stage, 'close-escape');
});

test("a habit's panel slides with the cards' sheet (the model)", async ({ page }) => {
  const stage = await openStage(page, 'habits');
  await page.mouse.move(900, 780);
  await slides(page, stage, 'habit-open');
});
