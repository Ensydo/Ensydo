/**
 * A task opening in place on a phone: the list stays as it is behind it. Its header never moved
 * (ZfETk5Pr), and the rows don't zoom out either, they only fade back. Every
 * frame of an opening and a closing, the header's box is where it was and a row is as wide.
 */
import { expect, test, type Page } from './fixtures';
import { openStage, PHONE } from './stage';

test.use({ ...PHONE, channel: 'chromium' });

type Box = [number, number, number, number];

/** Each frame's boxes of the header and of `row` until `stop()` (in the page) */
function sample(page: Page, row: string) {
  return page.evaluate((row) => {
    const w = window as unknown as { zzFrames: { header: Box; row: Box }[]; zzStop: boolean };
    w.zzFrames = [];
    w.zzStop = false;
    const box = (el: Element | null): Box => {
      const r = el!.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height];
    };
    const header = document.querySelector('[data-list-pane] > [data-page-top]');
    const rowEl = [...document.querySelectorAll('main [data-testid=task]')].find((e) =>
      e.textContent?.includes(row),
    )!;
    const tick = () => {
      w.zzFrames.push({ header: box(header), row: box(rowEl) });
      if (!w.zzStop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, row);
}
const stop = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { zzFrames: { header: Box; row: Box }[]; zzStop: boolean };
    w.zzStop = true;
    return w.zzFrames;
  });

test('the list stays as it is as the rows step back and forward', async ({ page }) => {
  const stage = await openStage(page, 'phone-list');
  await stage.settled();
  for (const action of ['open', 'close-back'] as const) {
    await sample(page, 'Bananas');
    await stage.act(action);
    // Back closes it a few frames later (popstate): until the card is there or gone, nothing may
    // run yet, and a wait for "no animation running" would end before the close began.
    await expect(page.locator('[data-float-card]')).toHaveCount(action === 'open' ? 1 : 0);
    await stage.settled();
    const frames = await stop(page);
    expect(frames.length, action).toBeGreaterThan(5);
    const [first] = frames;
    for (const [i, f] of frames.entries())
      for (const k of [0, 1, 2, 3])
        expect(
          Math.abs(f.header[k]! - first!.header[k]!),
          `${action}, frame ${i}: header ${f.header.join(' ')} (was ${first!.header.join(' ')})`,
        ).toBeLessThan(0.5);
    // The rows don't zoom out: a row is as wide on every frame (where it is may change, the list
    // scrolling to make room for the card).
    const widths = frames.map((f) => f.row[2]!);
    expect(
      Math.max(...widths) - Math.min(...widths),
      `${action}: ${widths.join(' ')}`,
    ).toBeLessThan(0.5);
  }
});
