/**
 * A card opened in place rests with its title on the very pixels its row's title had (gg76UKbN: closing a task made the
 * title jump a pixel upwards at the end). The card lined its title field up with the box of the row's title text, and the row's
 * title is inline text: its box sits half the leading below its line, rounded. With 0.632.0's
 * 21 px phone lines (row-air, an odd height) that was a pixel: the title dropped a pixel as the
 * card opened, and jumped back up as it closed into its row.
 *
 * What the eye sees: the task's title painted pure red (row and card), full Chromium at 3× (a
 * phone's density), the red's top edge before the open, with the card at rest, and after the
 * close. A row in the middle of the screen, so nothing scrolls: the title has no reason to move.
 */
import { expect, test, type Page } from './fixtures';
import { ALL_SCENARIOS } from '../src/lib/motion-lab/scenarios';
import { perform, touchOnlyPhone } from './perform';
import { DESKTOP, openStage, PHONE } from './stage';

const IDS = ['path-phone-one', 'path-phone-two', 'path-desktop-one', 'path-desktop-two'];
const ONLY = process.env.MOTION_ONLY?.split(',');

test.use({ channel: 'chromium' });

/** The top of the red (the title's glyphs), in CSS px */
async function redTop(page: Page) {
  const png = (await page.screenshot({ animations: 'disabled' })).toString('base64');
  return page.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data;
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++) {
        const k = (y * img.width + x) * 4;
        // (Its letters' cores: their soft edges come and go with the subpixel position.)
        if (px[k]! > 170 && px[k + 1]! < 110 && px[k + 2]! < 110) return y / devicePixelRatio;
      }
    return null;
  }, png);
}

for (const id of IDS) {
  const scenario = ALL_SCENARIOS.find((s) => s.id === id);
  if (!scenario || (ONLY && !ONLY.includes(id))) continue;
  test(`title rests where its row's was: ${id}`, async ({ browser }) => {
    const phone = scenario.viewport === 'phone';
    const context = await browser.newContext({
      ...(phone ? PHONE : DESKTOP),
      deviceScaleFactor: 3,
    });
    const page = await context.newPage();
    const stage = await openStage(page, id, {
      setup: true,
      ...(phone ? { init: touchOnlyPhone } : {}),
    });
    const start = scenario.task!.slice(0, 20);
    // The task's title red wherever it shows, every other title out of sight
    await page.addStyleTag({
      content: `[data-testid=task-title], [data-detail-title] {
        -webkit-text-fill-color: transparent !important; caret-color: transparent !important }
        [data-red-title], [data-red-title] * { color: rgb(255 0 0) !important;
        -webkit-text-fill-color: rgb(255 0 0) !important; text-decoration-color: transparent !important }`,
    });
    const paint = () =>
      page.evaluate((start) => {
        for (const el of document.querySelectorAll<HTMLElement>(
          '[data-testid=task-title], [data-detail-title]',
        )) {
          const text = el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? '');
          if (text.trim().startsWith(start)) el.dataset.redTitle = '';
        }
      }, start);
    await paint();
    const tops: Record<string, number | null> = { row: await redTop(page) };
    expect(tops.row, 'the title is seen in its row').not.toBeNull();
    for (const action of scenario.sequence.slice(0, 2)) {
      const gesture = await stage.gesture(action);
      expect(gesture, action).toBeTruthy();
      await perform(page, gesture!, stage.phone);
      await page.evaluate(() => window.motionStage!.settled());
      await page.waitForTimeout(500);
      await paint();
      tops[action] = await redTop(page);
    }
    const [open, close] = scenario.sequence;
    // (A third of a CSS px: one device pixel at 3×.)
    expect(
      Math.abs(tops[open!]! - tops.row!),
      `the card's title at rest against its row's (${JSON.stringify(tops)})`,
    ).toBeLessThan(0.34);
    expect(
      Math.abs(tops[close!]! - tops.row!),
      `back in its row (${JSON.stringify(tops)})`,
    ).toBeLessThan(0.34);
    await context.close();
  });
}
