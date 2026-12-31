import { expect, type Locator, type Page } from '@playwright/test';
import { setUp, swipeFull, tasks, test, touchDrag, withMotion } from './helpers';

/**
 * The card a task opens in over its row (2c, FloatTaskCard; trt0NprP):
 *
 * - Phones (Android's bottom sheet): a swipe down closes it, the row lighting up
 *   as it's back; a short slow one springs back; a swipe up goes full screen and down from there
 *   is a card again. Each threshold crossed buzzes once.
 * - Its text scrolls first: a drag in a long description scrolls it, the card stays.
 * - Desktops: a click on a row's title puts the caret there in the card's title; the card goes to
 *   the side panel and back; on a board it stays in its column as the board scrolls sideways.
 *
 * Real touch events by CDP, each with its own timestamp: dispatched one after the other, they
 * reach a busy page 50–80 ms apart and every flick would read as slow (touch flicks are timed from
 * the events' own timestamps, not frames).
 */

const LONG = Array.from(
  { length: 40 },
  (_, i) => `Line ${i + 1} of the notes about the move, the boxes and who takes what.`,
).join('\n\n');

async function phone(browser: import('@playwright/test').Browser, name: string) {
  const ctx = await browser.newContext({
    ...withMotion,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const a = await ctx.newPage();
  // Every buzz, counted (lib/haptics.ts: a browser's navigator.vibrate).
  await a.addInitScript(() => {
    localStorage.setItem('ensydo:phone-details', '"inline"');
    const w = window as unknown as { buzzes: number };
    w.buzzes = 0;
    Object.defineProperty(navigator, 'vibrate', {
      value: () => {
        w.buzzes++;
        return true;
      },
      configurable: true,
    });
  });
  await setUp(a, `e2e-float-${name}-${Date.now()}`, async (s) =>
    s.open(
      await s.list('Move', {
        tasks: ['Pack the kitchen', { title: 'Notes for the move', body: LONG }, 'Call the movers'],
      }),
    ),
  );
  return { ctx, a };
}

const drag = touchDrag;

const buzzes = (a: Page) => a.evaluate(() => (window as unknown as { buzzes: number }).buzzes);

/** The card at rest (its opening done) */
async function rested(card: Locator) {
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-state', 'card');
  await expect
    .poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
}

// @feature:tasks.open-details
test('phone: the card swipes down closed, springs back from a short drag, and up full screen', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'swipes');
  const card = a.getByTestId('inline-detail');
  const row = tasks(a).filter({ hasText: 'Pack the kitchen' });

  // A short slow drag down: back to the card, no buzz (no threshold crossed).
  await row.getByTestId('task-title').tap();
  await rested(card);
  let box = (await card.boundingBox())!;
  await a.evaluate(() => ((window as unknown as { buzzes: number }).buzzes = 0));
  await drag(a, box.x + box.width / 2, box.y + 40, box.y + 70, 500);
  await rested(card);
  expect(Math.abs((await card.boundingBox())!.y - box.y), 'back where it rests').toBeLessThan(2);
  expect(await buzzes(a), 'no threshold crossed').toBe(0);

  // Pulled down slowly till its top is below the screen's middle (Android's "released low"; not
  // flung, that's where it lets go closed): a buzz as it crossed there; let go, it's closed and
  // saved, its row lit as it's back.
  const pull = Math.max(box.height, 844 / 2 - box.y) + 60;
  await drag(a, box.x + box.width / 2, box.y + 40, box.y + 40 + pull, 1200, 40);
  await expect(card).toHaveCount(0);
  await expect(a.locator('[data-float-card]')).toHaveCount(0);
  await expect(row.getByTestId('row-flash')).toBeVisible();
  expect(await buzzes(a), 'a buzz as it crossed into closing').toBeGreaterThan(0);

  // Swiped up: full screen; a little down from there: the card again.
  await row.getByTestId('task-title').tap();
  await rested(card);
  box = (await card.boundingBox())!;
  await drag(a, box.x + box.width / 2, box.y + 40, box.y - 300, 200);
  await expect(card).toHaveAttribute('data-state', 'full');
  await expect.poll(async () => Math.round((await card.boundingBox())!.y)).toBeLessThan(2);
  await a.waitForTimeout(600);
  // (Gently: flung down past where it rests, it hides, as Android's sheet does.)
  await drag(a, 195, 60, 160, 600);
  await rested(card);
  await ctx.close();
});

test(
  'phone: swiped up partway, the card keeps its shadow, fading only toward full screen',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'shade');
    const card = a.getByTestId('inline-detail');
    await tasks(a).filter({ hasText: 'Pack the kitchen' }).getByTestId('task-title').tap();
    await rested(card);
    const box = (await card.boundingBox())!;
    const cdp = await ctx.newCDPSession(a);
    const t0 = Date.now() / 1000;
    const x = box.x + box.width / 2;
    const y = box.y + 40;
    const touch = (type: string, i: number, dy?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: dy === undefined ? [] : [{ x, y: y - dy }],
        timestamp: t0 + i * 0.05,
      });
    /** The shadow's strength while held (the layer's opacity; none: 0) */
    const shadow = () =>
      a.evaluate(() => {
        const l = document.querySelector<HTMLElement>('[data-morph-shadow]');
        return l ? Number(getComputedStyle(l).opacity) : 0;
      });
    await touch('touchStart', 0, 0);
    for (let i = 1; i <= 6; i++) await touch('touchMove', i, i * 5);
    await expect(card).toHaveAttribute('data-morphing', '');
    expect(await shadow(), 'a few px up: as strong as at rest').toBeGreaterThan(0.85);
    for (let i = 7; i <= 30; i++) await touch('touchMove', i, 30 + (i - 6) * 20);
    const late = await shadow();
    expect(late, 'most of the way: fading').toBeLessThan(0.6);
    await touch('touchEnd', 31);
    await expect(card).toHaveAttribute('data-state', 'full');
    await expect(a.locator('[data-morph-shadow]')).toHaveCount(0);
    await ctx.close();
  },
);

test('phone: in a long description a swipe up enlarges the card, and the same swipe scrolls its text on', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'scroll');
  const card = a.getByTestId('inline-detail');
  await tasks(a).filter({ hasText: 'Notes for the move' }).getByTestId('task-title').tap();
  await rested(card);
  const box = (await card.boundingBox())!;
  const scroller = card.getByTestId('inline-scroll');
  expect(
    await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 50),
    'the description is longer than the card',
  ).toBe(true);
  // Up from within its text, further than the card's way to full screen: full screen, and the
  // rest of the swipe scrolled the text (as iOS's sheets do).
  const text = (await scroller.boundingBox())!;
  const y = text.y + text.height - 30;
  const way = box.y;
  await drag(a, box.x + box.width / 2, y, y - way - 200, 900, 30);
  await expect(card).toHaveAttribute('data-state', 'full');
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(60);
  await ctx.close();
});

test(
  'phone: scrolled to the end of a long description, a swipe up enlarges the card, its text never jumping (Crm7Wu2r, z3SpbGtv)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'rest-end');
    const card = a.getByTestId('inline-detail');
    await tasks(a).filter({ hasText: 'Notes for the move' }).getByTestId('task-title').tap();
    await rested(card);
    const box = (await card.boundingBox())!;
    const scroller = card.getByTestId('inline-scroll');
    const end = () => scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    // Scrolled to its end within the card (a swipe up there enlarges it now: as a wheel would).
    const text = (await scroller.boundingBox())!;
    const y = text.y + text.height - 30;
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
    expect(await end(), 'at the end').toBeLessThan(2);
    await expect(scroller.getByText('Line 40 of the notes')).toBeInViewport();
    await a.waitForTimeout(500);
    const at = await ends(a);

    /** Every frame: the text's end (its last line) stays on the bottom row as it was, and moves on
     * smoothly (z3SpbGtv: laid out full screen its scroll was pulled back, the text jumped 400 px
     * and the reply field below it went off the screen). `step`: the most it moves in a 60th of a
     * second. A frame that took longer covers more of the way: a busy machine drew most of a glide
     * back in one of 83 ms (AGvzrtMO). So that a long frame hides no jump, the whole way is checked
     * too: out less than `out` and never past where it was, one way only, or with `back` out and
     * back once. */
    const smooth = (
      frames: Frame[],
      step: number,
      out: number,
      { title = false, row = 2, back = false } = {},
    ) => {
      expect(frames.length, 'tracked').toBeGreaterThan(5);
      let prev: Frame = { ...at, t: frames[0]!.t };
      let [far, near] = [0, Infinity];
      for (const f of frames) {
        expect(
          Math.abs(f.foot - f.last - (at.foot - at.last)),
          'the text stays on the bottom row',
        ).toBeLessThan(row);
        const sixtieths = Math.max(1, ((f.t - prev.t) * 60) / 1000);
        expect(Math.abs(f.last - prev.last), 'no jump').toBeLessThan(step * sixtieths);
        const now = f.last - at.last;
        expect(now, 'not out further').toBeLessThan(out);
        expect(now, 'not past where it was').toBeGreaterThan(-1);
        if (back) expect(now, 'back, and not out again').toBeLessThan(near + 1);
        else expect(now, 'no step back').toBeGreaterThan(far - 1);
        far = Math.max(far, now);
        if (now < far - 1) near = Math.min(near, now);
        // (Only a little way to full screen: its top padding barely changed.)
        if (title)
          expect(Math.abs(f.title - at.title), "the stuck title on the card's top").toBeLessThan(5);
        prev = f;
      }
    };

    // A short slow pull on up: back as it was, its text still at the end (z3SpbGtv: it once came back
    // at the title).
    await trackEnds(a);
    await drag(a, box.x + box.width / 2, y, y - 20, 600);
    await rested(card);
    // (Slow: a few px a frame. The text rides the card's bottom edge: up to 19 px out, and back.)
    smooth(await trackedEnds(a), 12, 20, { title: true, back: true });
    expect(Math.abs((await ends(a)).title - at.title), 'the stuck title back').toBeLessThan(1);
    expect(Math.abs((await card.boundingBox())!.y - box.y), 'back where it rests').toBeLessThan(2);
    expect(Math.abs((await ends(a)).last - at.last), 'its text back where it was').toBeLessThan(2);
    expect(await end(), 'still at the end').toBeLessThan(2);

    // Swiped up: full screen (the gesture of old), its text gliding with the bottom row.
    await trackEnds(a);
    await drag(a, box.x + box.width / 2, y, y - 300, 200);
    await expect(card).toHaveAttribute('data-state', 'full');
    await expect.poll(async () => Math.round((await card.boundingBox())!.y)).toBeLessThan(2);
    await expect
      .poll(() => card.evaluate((el) => el.getAnimations({ subtree: true }).length))
      .toBe(0);
    // (Its glide to full screen moves it up to ~60 px a frame; the jump was 400. The strip over the
    // grip goes first, up to ~2/3 of its top padding's change with it: a little off the bottom row
    // midway.)
    const full = (await ends(a)).last - at.last;
    smooth(await trackedEnds(a), 100, full + 2, { row: 10 });
    expect(await end(), 'full screen at the end of its text').toBeLessThan(2);
    await ctx.close();
  },
);

type Ends = { last: number; foot: number; title: number };
/** Those in one frame, and when it was (ms) */
type Frame = Ends & { t: number };
/**
 * Where the text's end (its last paragraph) and the bottom row are (viewport px), and the stuck
 * title from the card's drawn top (its clip's top while it morphs)
 */
function ends(a: Page) {
  return a.evaluate(measureEnds);
}
function measureEnds(): Ends {
  const card = document.querySelector<HTMLElement>('[data-float-card]')!;
  const top = (el: Element | null) => el!.getBoundingClientRect().top;
  const inset = /inset\(([\d.]+)px/.exec(getComputedStyle(card).clipPath)?.[1];
  return {
    last: top([...card.querySelectorAll('[data-testid=inline-scroll] p')].at(-1)!),
    foot: top(card.querySelector('[data-detail-foot]')),
    title:
      top(card.querySelector('[data-testid=inline-title]')) -
      top(card) -
      (inset ? parseFloat(inset) : 0),
  };
}
/** From now on, each frame: `ends`, until `trackedEnds` */
async function trackEnds(a: Page) {
  await a.evaluate((measure) => {
    const w = window as unknown as { ends: Frame[]; endsOn: boolean };
    const m = new Function(`return (${measure})()`) as () => Ends;
    w.ends = [];
    w.endsOn = true;
    const step = (t: number) => {
      if (!document.querySelector('[data-float-card]') || !w.endsOn) return;
      w.ends.push({ ...m(), t });
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, measureEnds.toString());
}
function trackedEnds(a: Page) {
  return a.evaluate(() => {
    const w = window as unknown as { ends: Frame[]; endsOn: boolean };
    w.endsOn = false;
    return w.ends;
  });
}

/** From now on, each frame: the floating card's box (viewport px), until it's gone */
async function trackCard(a: Page) {
  await a.evaluate(() => {
    const w = window as unknown as { cardBoxes: { top: number; bottom: number }[] };
    w.cardBoxes = [];
    const step = () => {
      const el = document.querySelector('[data-float-card]');
      if (!el) return;
      const r = el.getBoundingClientRect();
      w.cardBoxes.push({ top: r.top, bottom: r.bottom });
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
const cardBoxes = (a: Page) =>
  a.evaluate(
    () => (window as unknown as { cardBoxes: { top: number; bottom: number }[] }).cardBoxes,
  );

/** Once what a finger flicked has stopped gliding: the same place for ten frames */
const stoppedScrolling = (scroller: Locator) =>
  scroller.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        let at = el.scrollTop;
        let still = 0;
        const frame = () => {
          still = el.scrollTop === at ? still + 1 : 0;
          at = el.scrollTop;
          if (still >= 10) resolve();
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );

test('phone: full screen, pulled up past the end it closes off the top, saved; a short pull stays at the end (VBFnoNnj, Nfnkpwsi)', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'end');
  const card = a.getByTestId('inline-detail');
  await tasks(a).filter({ hasText: 'Notes for the move' }).getByTestId('task-title').tap();
  await rested(card);
  // Something typed, which closing keeps.
  await card.getByLabel('Title').fill('Notes for the big move');
  await swipeFull(a, card);
  await expect.poll(async () => Math.round((await card.boundingBox())!.y)).toBeLessThan(2);
  const scroller = card.getByTestId('inline-scroll');
  const end = () => scroller.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  // Scrolled to its end by hand, each pull once the last one's glide is over: one that begins at
  // the end closes the card, and a glide may still get there after its position was read.
  for (let i = 0; i < 12; i++) {
    await stoppedScrolling(scroller);
    if ((await end()) <= 1) break;
    await drag(a, 195, 640, 140, 250);
  }
  expect(await end(), 'at the end').toBeLessThan(2);
  const text = (await scroller.boundingBox())!;
  const y = text.y + text.height - 60;
  // A short slow pull on up past it: back, still at the end (it once came back at the
  // title).
  await drag(a, 195, y, y - 120, 600);
  await a.waitForTimeout(800);
  await expect(card).toHaveAttribute('data-state', 'full');
  expect(await end(), 'still at the end after a short pull').toBeLessThan(2);
  await expect(card.getByTestId('inline-title')).toHaveAttribute('data-stuck', '');

  // Pulled on up slowly past a third of the screen: let go, it goes on off the top, closed, and
  // what was typed is kept.
  await trackCard(a);
  await drag(a, 195, y, y - 420, 1200, 30);
  await expect(card).toHaveCount(0);
  await expect(a.locator('[data-float-card]')).toHaveCount(0);
  const boxes = await cardBoxes(a);
  expect(Math.max(...boxes.map((b) => b.top)), 'never moved down').toBeLessThan(2);
  expect(boxes.at(-1)!.bottom, 'went off the top').toBeLessThan(844 / 2);
  await expect(tasks(a).filter({ hasText: 'Notes for the big move' })).toHaveCount(1);
  await expect(a).not.toHaveURL(/\/t\//);
  await ctx.close();
});

test("phone: a new task's card has no enlarge button; full screen, flicked up it closes off the top and is added (VBFnoNnj)", async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'new-up');
  // An open task's card has none…
  await tasks(a).filter({ hasText: 'Pack the kitchen' }).getByTestId('task-title').tap();
  const open = a.getByTestId('inline-detail');
  await rested(open);
  await expect(open.getByTestId('detail-more')).toBeVisible();
  await expect(open.getByTestId('detail-expand')).toHaveCount(0);
  await a.goBack();
  await expect(a.locator('[data-float-card]')).toHaveCount(0);

  // …nor a new task's; a swipe up makes it full screen, and a flick up from there adds it.
  await a.getByTestId('fab-add').tap();
  const card = a.getByTestId('new-task-card');
  await expect(card.getByLabel('Title')).toBeFocused();
  await card.getByLabel('Title').fill('Buy stamps');
  await expect(card.getByTestId('detail-more')).toBeVisible();
  await expect(card.getByTestId('detail-expand')).toHaveCount(0);
  await swipeFull(a, card);
  await trackCard(a);
  const box = (await card.boundingBox())!;
  await drag(a, 195, box.y + box.height - 160, box.y + box.height - 260, 80, 6);
  await expect(card).toHaveCount(0);
  const boxes = await cardBoxes(a);
  expect(Math.max(...boxes.map((b) => b.top)), 'never moved down').toBeLessThan(2);
  expect(boxes.at(-1)!.bottom, 'went off the top').toBeLessThan(844 / 2);
  await expect(tasks(a).filter({ hasText: 'Buy stamps' })).toHaveCount(1);
  await ctx.close();
});

test('phone: a swipe on its checklist moves the card; long lines wrap; the line being added stays clear of the fade', async ({
  browser,
}) => {
  const { ctx, a } = await phone(browser, 'checklist');
  const card = a.getByTestId('inline-detail');
  const row = tasks(a).filter({ hasText: 'Pack the kitchen' });
  await row.getByTestId('task-title').tap();
  await rested(card);
  await card.getByTestId('checklist-toggle').tap();
  const add = card.getByTestId('checklist-add');
  const items = card.getByTestId('checklist-item');
  const scroller = card.getByTestId('inline-scroll');
  /** How far the add field reaches into the scroller's bottom fade (≤ 0: clear of it) */
  const underFade = () =>
    scroller.evaluate((s) => {
      if (!s.hasAttribute('data-fade-bottom')) return 0;
      const px = (prop: string) => {
        const v = getComputedStyle(s).getPropertyValue(prop).trim();
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        return v.endsWith('rem') ? parseFloat(v) * rem : parseFloat(v) || 0;
      };
      const field = s.querySelector('[data-testid=checklist-add]')!.getBoundingClientRect();
      const r = s.getBoundingClientRect();
      return Math.round(field.bottom - (r.bottom - px('--fade') - px('--fade-bottom-at')));
    });
  for (const t of ['plates', 'cups', 'pans']) {
    await add.fill(t);
    await add.press('Enter');
  }
  await expect(items).toHaveCount(3);
  await add.blur();
  await rested(card);

  // Up on a line: full screen; down on a line from there: the card again (the lines once took no
  // swipes).
  let box = (await items.nth(1).boundingBox())!;
  await drag(a, box.x + box.width / 2, box.y + box.height / 2, box.y - 300, 200);
  await expect(card).toHaveAttribute('data-state', 'full');
  await a.waitForTimeout(600);
  box = (await items.nth(1).boundingBox())!;
  await drag(a, box.x + box.width / 2, box.y + box.height / 2, box.y + 100, 600);
  await rested(card);

  // Many lines and a long one: each added line stays clear of the bottom fade, the long one shows
  // whole, on more than one line.
  const long = 'Toiletry bag (toothbrush, toothpaste, face wash, razor, deodorant, plasters)';
  for (const t of ['bowls', 'knives', 'forks', 'spoons', long, 'kettle', 'toaster', 'mugs']) {
    await add.tap();
    await add.fill(t);
    await add.press('Enter');
    await expect(add).toHaveValue('');
    await expect.poll(underFade, `typing after "${t}": clear of the fade`).toBeLessThanOrEqual(1);
  }
  const text = items.nth(7).locator('textarea');
  await expect(text).toHaveValue(long);
  const shape = await text.evaluate((el) => ({
    lines: el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
    hiddenX: el.scrollWidth - el.clientWidth,
    hiddenY: el.scrollHeight - el.clientHeight,
  }));
  expect(shape.lines, 'wrapped').toBeGreaterThan(1.5);
  expect(shape.hiddenX, 'nothing cut at its end').toBeLessThanOrEqual(1);
  expect(shape.hiddenY, 'nothing cut below').toBeLessThanOrEqual(1);

  // Down on a line with its text at the top: closed.
  await add.blur();
  await scroller.evaluate((el) => (el.scrollTop = 0));
  await rested(card);
  box = (await card.boundingBox())!;
  const line = (await items.nth(1).boundingBox())!;
  const pull = Math.max(box.height, 844 / 2 - box.y) + 60;
  await drag(a, line.x + line.width / 2, line.y + line.height / 2, line.y + pull, 1200, 40);
  await expect(card).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.open-details
test('desktop: the caret where the title was clicked; the side panel and back', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1280, height: 800 } });
  const a = await ctx.newPage();
  // (A test's default is the side panel: here the app's own, the card over the row.)
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await setUp(a, `e2e-float-desk-${Date.now()}`, async (s) =>
    s.open(await s.list('Move', { tasks: ['Pack the kitchen boxes', 'Call the movers'] })),
  );
  const card = a.getByTestId('inline-detail');
  // On "kitchen", after "Pack the kit": the caret there in the card's title.
  const title = tasks(a).filter({ hasText: 'Pack the kitchen' }).getByTestId('task-title');
  const at = await title.evaluate((el) => {
    const range = document.createRange();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node = walk.nextNode();
    while (node && !node.textContent?.includes('kitchen')) node = walk.nextNode();
    if (!node) throw new Error('no "kitchen" in the row’s title');
    const i = node.textContent!.indexOf('kitchen') + 3;
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getBoundingClientRect();
    return { x: r.left + 1, y: r.top + r.height / 2 };
  });
  await a.mouse.click(at.x, at.y);
  await rested(card);
  const field = card.getByLabel('Title', { exact: true });
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((el) => {
      const s = getSelection();
      if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)
        return el.selectionStart;
      if (!s?.rangeCount) return -1;
      const r = s.getRangeAt(0).cloneRange();
      r.selectNodeContents(el);
      r.setEnd(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset);
      return r.toString().length;
    }),
    'the caret after "Pack the kit"',
  ).toBe('Pack the kit'.length);

  // ⤢: the task panel apart (the redesign's G2, 1Gbh2nbZ), beside the list's sheet; its ⤡: the
  // card again over its row.
  const pane = a.locator('[data-list-pane]');
  const panel = a.getByTestId('detail-panel');
  await card.getByTestId('detail-expand').click();
  await expect(card).toHaveCount(0);
  await expect(panel.getByLabel('Title', { exact: true })).toHaveValue('Pack the kitchen boxes');
  await expect
    .poll(async () => {
      const [l, p] = [(await pane.boundingBox())!, (await panel.boundingBox())!];
      return l.x + l.width <= p.x;
    })
    .toBe(true);
  await panel.getByTestId('detail-inline').click();
  await expect(panel).toHaveCount(0);
  await rested(card);
  await expect(card).toHaveAttribute('data-state', 'card');
  await a.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await ctx.close();
});

// @feature:tasks.open-details
test('desktop: enlarged to the side panel, its edge resizes it and the list makes room (ZKqHbw90)', async ({
  browser,
}) => {
  // (Wide enough for the list to give the panel 100 px above its 480 px least, gjwzs0xU)
  const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1600, height: 800 } });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:task-details', '"inline"'));
  await setUp(a, `e2e-float-resize-${Date.now()}`, async (s) =>
    s.open(await s.list('Move', { tasks: ['Pack the kitchen boxes', 'Call the movers'] })),
  );
  const card = a.getByTestId('inline-detail');
  await tasks(a).filter({ hasText: 'Pack the kitchen' }).getByTestId('task-title').click();
  await rested(card);
  // (Enlarged, it's the task panel apart: the redesign's G2, 1Gbh2nbZ)
  await card.getByTestId('detail-expand').click();
  const panel = a.getByTestId('detail-panel');
  await expect(card).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect
    .poll(() => panel.evaluate((el) => el.getAnimations({ subtree: true }).length))
    .toBe(0);
  const pane = a.locator('[data-list-pane]');
  const box = async () => (await panel.boundingBox())!;
  const before = await box();

  // The grip on its left edge: dragged 100 px left, the panel is 100 px wider, its right edge
  // where it was, and the list gives it that room.
  const grip = panel.getByTestId('detail-resize');
  await expect(grip).toBeVisible();
  const at = (await grip.boundingBox())!;
  const y = at.y + at.height / 2;
  await a.mouse.move(at.x + at.width / 2, y);
  await a.mouse.down();
  await a.mouse.move(at.x + at.width / 2 - 100, y, { steps: 5 });
  await a.mouse.up();
  await expect.poll(async () => (await box()).width).toBeGreaterThan(before.width + 90);
  const after = await box();
  expect(Math.abs(after.x + after.width - (before.x + before.width))).toBeLessThan(2);
  await expect
    .poll(async () => ((l) => l.x + l.width)((await pane.boundingBox())!))
    .toBeLessThanOrEqual(after.x);

  // The keyboard and a double-click too: Home its narrowest, double-click its usual width.
  await grip.focus();
  await a.keyboard.press('Home');
  await expect.poll(async () => (await box()).width).toBeLessThan(before.width);
  await grip.dblclick();
  await expect.poll(async () => Math.abs((await box()).width - before.width)).toBeLessThan(2);
  await ctx.close();
});

test(
  'desktop board: the card stays in its column as the board scrolls sideways',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({ ...withMotion, viewport: { width: 1100, height: 760 } });
    const a = await ctx.newPage();
    // (A test's default is the floating card: here the app's own, the card in its column.)
    await a.addInitScript(() => localStorage.setItem('ensydo:board-details', '"column"'));
    await setUp(a, `e2e-float-board-${Date.now()}`, async (s) =>
      s.open(
        await s.list('Move', {
          layout: 'board',
          sections: ['To do', 'Doing', 'Done', 'Later', 'Maybe'],
          tasks: [{ title: 'Pack the kitchen', section: 'Doing' }],
        }),
      ),
    );
    const card = a.getByTestId('inline-detail');
    const row = tasks(a).filter({ hasText: 'Pack the kitchen' });
    await row.getByTestId('task-title').click();
    await rested(card);
    const before = { card: (await card.boundingBox())!, row: (await row.boundingBox())! };
    await a.getByTestId('board').evaluate((el) => (el.scrollLeft += 150));
    await a.waitForTimeout(300);
    const after = { card: (await card.boundingBox())!, row: (await row.boundingBox())! };
    const moved = after.row.x - before.row.x;
    expect(Math.abs(moved), 'the board scrolled').toBeGreaterThan(100);
    expect(Math.abs(after.card.x - before.card.x - moved), 'the card went with it').toBeLessThan(1);
    await ctx.close();
  },
);
