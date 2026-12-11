/**
 * Part of `pnpm motion:check`: the activity card (someone else's comment) holds its time only for
 * a mouse that moves on it, never for a pointer that was already there when it came, nor for a
 * finger; and a tap outside it closes it (a click doesn't). ozBp23XH: it held on `pointerenter`, so a
 * card that came under a still pointer stayed for minutes over the phone's header, whose menu
 * button couldn't be tapped.
 */
import { expect, test, type Page } from './fixtures';
import { DESKTOP, openStage, PHONE } from './stage';

/** A card's time (ACTIVITY_MS in src/lib/activity-card.svelte.ts, which only Svelte can load) */
const ACTIVITY_MS = 8000;

/** Long enough for an unheld card to have gone (its time, its pop out and some slack) */
const GONE = ACTIVITY_MS + 2500;

/** Someone comments: their card comes (not `stage.run`, which waits for its time bar too) */
const comment = async (page: Page) => {
  await page.evaluate(() => window.motionStage!.act('activity-in'));
  await expect(page.getByTestId('activity-card')).toBeVisible();
  // (Its pop in.)
  await page.waitForTimeout(300);
};

const middle = async (page: Page) => {
  const r = (await page.getByTestId('activity-card').boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};

test.describe('desktop', () => {
  test.use(DESKTOP);

  test('a card that comes under a still mouse goes on time', async ({ page }) => {
    await openStage(page, 'activity');
    // Where the card will be (the top right corner), then still.
    await page.mouse.move(DESKTOP.viewport.width - 120, 40, { steps: 4 });
    await comment(page);
    const card = page.getByTestId('activity-card');
    const box = (await card.boundingBox())!;
    expect(box.x < DESKTOP.viewport.width - 120 && box.y < 40 && box.y + box.height > 40).toBe(
      true,
    );
    await expect(card).toHaveCount(0, { timeout: GONE });
  });

  test('a mouse moving on the card holds it; off it, it goes on', async ({ page }) => {
    await openStage(page, 'activity');
    await page.mouse.move(400, 400);
    await comment(page);
    const card = page.getByTestId('activity-card');
    const { x, y } = await middle(page);
    await page.mouse.move(x, y, { steps: 8 });
    await page.waitForTimeout(ACTIVITY_MS + 2000);
    await expect(card).toBeVisible();
    await page.mouse.move(400, 400, { steps: 8 });
    await expect(card).toHaveCount(0, { timeout: GONE });
  });

  test('a click elsewhere leaves the card (its news stays its time)', async ({ page }) => {
    await openStage(page, 'activity');
    await comment(page);
    await page.mouse.click(400, 400);
    await page.waitForTimeout(1000);
    await expect(page.getByTestId('activity-card')).toBeVisible();
  });
});

test.describe('phone', () => {
  test.use(PHONE);

  test('a finger resting on the card doesn’t hold it', async ({ page }) => {
    const stage = await openStage(page, 'phone-activity');
    await comment(page);
    const card = page.getByTestId('activity-card');
    const finger = await stage.finger();
    const { x, y } = await middle(page);
    await finger.down(x, y);
    await expect(card).toHaveCount(0, { timeout: GONE });
    await finger.up();
  });

  test('a tap outside the card closes it, and does what it taps', async ({ page }) => {
    await openStage(page, 'phone-activity');
    await comment(page);
    const card = page.getByTestId('activity-card');
    const row = page.locator('main [data-testid=task]', { hasText: 'Bananas' }).first();
    const clicked = row.evaluate(
      (el) =>
        new Promise<boolean>((done) => {
          el.addEventListener('click', () => done(true), { once: true, capture: true });
          setTimeout(() => done(false), 5000);
        }),
    );
    await row.tap();
    expect(await clicked).toBe(true);
    await expect(card).toHaveCount(0, { timeout: 1000 });
  });
});
