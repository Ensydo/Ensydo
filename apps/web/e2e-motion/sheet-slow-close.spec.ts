/**
 * A sheet closed on a busy phone still slides away (xDzlhfj8): its slide starts with the next
 * frame, and with that one late the sheet was taken away by its timer before or while it slid.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

test('phone: a sheet closed while the page is busy slides all the way out', async ({ page }) => {
  const stage = await openStage(page, 'phone-list-habit', { setup: true });
  await stage.act('list-habit-open');
  await stage.settled();
  await page.evaluate(() => {
    const w = window as unknown as { __tops: number[]; __gone: boolean };
    w.__tops = [];
    w.__gone = false;
    const sheet = document.querySelector<HTMLElement>('[data-testid=habit-sheet]')!;
    // Busy from the moment it starts to go until after its slide would have been over.
    const observer = new MutationObserver(() => {
      observer.disconnect();
      const until = performance.now() + 400;
      while (performance.now() < until);
      requestAnimationFrame(function frame() {
        if (!sheet.isConnected) return void (w.__gone = true);
        w.__tops.push(sheet.getBoundingClientRect().top);
        requestAnimationFrame(frame);
      });
    });
    observer.observe(sheet, { attributes: true, attributeFilter: ['style'] });
  });
  await stage.act('close-back');
  await page.waitForFunction(() => (window as unknown as { __gone: boolean }).__gone);
  const tops = await page.evaluate(() => (window as unknown as { __tops: number[] }).__tops);
  // Its last frame before it's taken away: out of sight.
  expect(tops.length, 'frames drawn of it going').toBeGreaterThan(0);
  expect(tops.at(-1), `its top, frame by frame: ${tops.map(Math.round).join(' ')}`).toBeGreaterThan(
    PHONE.viewport.height - 2,
  );
});
