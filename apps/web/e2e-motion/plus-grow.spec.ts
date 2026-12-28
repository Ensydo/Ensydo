/**
 * Part of `pnpm motion:check`: a tap on the phone's + grows the new task's card out of it
 * (icAxsGKK): the card's window plays from the +'s box (`plus-grow`), a copy of the + over it fades
 * (`plus-face`), and + itself is hidden meanwhile. Closed with nothing written (Back), the card goes
 * back into the + the same way, and + is there again after.
 */
import { expect, test, type Page } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

/**
 * The + grow's motion loaded: it's a lazy part, which the stage doesn't prefetch, so a first tap
 * (and Back) loads it, as a user's first tap does
 */
async function motionLoaded(page: Page) {
  await page.getByTestId('fab-add').tap();
  await expect(page.getByTestId('new-task-card')).toBeVisible();
  await page.waitForTimeout(600);
  await page.goBack();
  await expect(page.getByTestId('new-task-card')).toHaveCount(0);
  await expect
    .poll(() => page.getByTestId('fab-add').evaluate((el) => getComputedStyle(el).visibility))
    .toBe('visible');
}

/**
 * The card's window as the grow starts: every animation stopped at its start, the card's box as
 * drawn (its translate) cut by its clip, then played on
 */
async function windowAtStart(page: Page) {
  return page.evaluate(() => {
    const anims = document.getAnimations();
    for (const a of anims) {
      a.pause();
      a.currentTime = 0;
    }
    const el = document.querySelector<HTMLElement>('[data-testid=new-task-card]')!;
    const r = el.getBoundingClientRect();
    const inset = getComputedStyle(el).clipPath.match(/inset\(([^)]*?)(?: round|\))/)?.[1] ?? '0px';
    const v = inset.split(' ').map(parseFloat);
    const [t, rt, b, l] = [v[0]!, v[1] ?? v[0]!, v[2] ?? v[0]!, v[3] ?? v[1] ?? v[0]!];
    for (const a of anims) a.play();
    return { left: r.left + l, top: r.top + t, width: r.width - l - rt, height: r.height - t - b };
  });
}

/**
 * +'s shadow drawn by its own rules: shown and not faded out. (Its bar goes `invisible` a moment
 * after a card opens, which the shadow would inherit either way: read with the bar's taken out.)
 */
const shadowShown = (page: Page) =>
  page.locator('.plus-shadow').evaluate((el) => {
    const bar = el.parentElement!;
    const was = bar.style.visibility;
    bar.style.visibility = 'visible';
    const s = getComputedStyle(el);
    const shown = s.visibility === 'visible' && parseFloat(s.opacity) > 0;
    bar.style.visibility = was;
    return shown;
  });

/** The motions `animate()` was asked for, by name, on which element */
const played = (page: Page) =>
  page.evaluate(() => (window as unknown as { motions: string[] }).motions.splice(0));

test('phone: a tap on + grows the new card out of it, and Back takes it back in', async ({
  page,
}) => {
  await openStage(page, 'phone-fab-drag', {
    init: () => {
      const w = window as unknown as { motions: string[]; hold?: boolean };
      w.motions = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (k, o) {
        const motion = (o as { motion?: string } | undefined)?.motion;
        if (motion) w.motions.push(motion);
        const played = animate.call(this, k, o);
        if (w.hold && motion?.startsWith('plus-')) played.pause();
        return played;
      };
    },
  });
  const fab = page.getByTestId('fab-add');
  const card = page.getByTestId('new-task-card');
  // (Its motion loads after the start: a tap before that opens the card as before.)
  await motionLoaded(page);
  const plus = (await fab.evaluate((el) => {
    const r = el.parentElement!.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }))!;
  await played(page);

  // Held at its start until `windowAtStart` plays it on: on a busy machine the grow was over before
  // the checks below had asked (the first frame's left 296 px off, xDzlhfj8).
  const hold = (on: boolean) =>
    page.evaluate((on) => void ((window as { hold?: boolean }).hold = on), on);
  await hold(true);
  await fab.tap();
  await expect(card).toBeVisible();
  // While it grows: the +'s face is on the card, the + itself hidden.
  await expect(page.locator('[data-plus-ghost]')).toHaveCount(1);
  expect(await fab.evaluate((el) => getComputedStyle(el).visibility)).toBe('hidden');
  // +'s shadow (a layer of its own under the bar) went with it: none left under no + (8eKCER2Q)
  expect(await shadowShown(page), 'the + shadow while + is hidden').toBe(false);
  // Its first frame: the window onto the card is where the + is (as drawn: pressed, it's lifted
  // 3 px and a touch bigger than its place).
  await hold(false);
  const first = await windowAtStart(page);
  for (const k of ['left', 'top', 'width', 'height'] as const)
    expect(Math.abs(first[k] - plus[k]), `the first frame's ${k}`).toBeLessThan(8);
  await expect.poll(() => page.locator('[data-plus-ghost]').count()).toBe(0);
  const opening = await played(page);
  expect(opening).toContain('plus-grow');
  expect(opening).toContain('plus-face');
  // Grown: the card whole, nothing left cut.
  expect(await card.evaluate((el) => getComputedStyle(el).clipPath)).toMatch(
    /^(none|inset\(0px\))$/,
  );

  // Back with nothing written: into the + again, and the + is there after.
  await page.goBack();
  await expect(card).toHaveCount(0);
  expect(await played(page)).toContain('plus-grow');
  await expect.poll(() => fab.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible');
  // (And its shadow with it)
  await expect.poll(() => shadowShown(page)).toBe(true);
});

test('phone: a new card with a title closes into its row, not the +, and + is back after', async ({
  page,
}) => {
  await openStage(page, 'phone-fab-drag', {
    init: () => {
      const w = window as unknown as { motions: string[] };
      w.motions = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (k, o) {
        const motion = (o as { motion?: string } | undefined)?.motion;
        if (motion) w.motions.push(motion);
        return animate.call(this, k, o);
      };
    },
  });
  const fab = page.getByTestId('fab-add');
  const card = page.getByTestId('new-task-card');
  await motionLoaded(page);
  await fab.tap();
  await expect(card.getByLabel('Title')).toBeFocused();
  await expect.poll(() => page.locator('[data-plus-ghost]').count()).toBe(0);
  await page.keyboard.type('Lemons');
  await played(page);
  await page.goBack();
  await expect(card).toHaveCount(0);
  await expect(page.getByTestId('task').filter({ hasText: 'Lemons' }).first()).toBeVisible();
  expect(await played(page), 'not back into the +').not.toContain('plus-grow');
  await expect.poll(() => fab.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible');
});
