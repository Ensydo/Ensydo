/**
 * Part of `pnpm motion:check`: Browse pulled down by a finger, a few px a frame (5IJXhLzs: pulling down the browse card was laggy, jumpy and
 * sometimes showed content behind it).
 * The pull laid the card's clip anew on every move (its surface, edge, rim and the shadow's size):
 * each move was painted on the main thread, while the items rode down by a translate, so on a busy
 * phone the two landed in different frames and the card lagged and moved in steps. Now only
 * transforms follow the finger, so the moves paint nothing and lay nothing out; the clip is laid
 * once as the pull starts and once as it's let go. And it still looks like a card pulled down:
 * its top (the grip) goes down with the finger, its bottom stays the bar's.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use({ ...PHONE, channel: 'chromium' });

type TraceEvent = { name: string; ph: string; ts: number; args?: { data?: { nodeName?: string } } };

test('phone: Browse pulled down paints nothing while the finger moves', async ({
  page,
  browser,
}) => {
  const stage = await openStage(page, 'phone-menus');
  await stage.act('menu-places');
  await stage.settled();
  // (At its tall height: the pull below is a short one there, it springs back. At its first
  // height, half the screen since n16jmtsq, it would close.)
  await stage.act('menu-grow');
  await stage.settled();
  const grip = page.getByTestId('nav-grip');
  const bar = page.getByTestId('nav-bar');
  /** What a pull leaves inline on the bar's layers: nothing, once let go */
  const leftover = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[data-testid=nav-bar] :is(.pill-pull, .pill-shape, .pill-shadow), [data-pulled]',
        ),
        ...[document.querySelector<HTMLElement>('[data-testid=nav-slide]')?.parentElement],
      ]
        .filter(
          (el) =>
            el &&
            (el.style.transform ||
              (el.matches('.pill-pull') && el.style.clipPath) ||
              el.hasAttribute('data-pulled')),
        )
        .map((el) => el!.className.split(' ')[0]),
    );
  const g = (await grip.boundingBox())!;
  const barAt = (await bar.boundingBox())!;
  const x = g.x + g.width / 2;
  const y0 = g.y + g.height / 2;
  const finger = await stage.finger();
  await finger.down(x, y0);
  // (Past the slop: the pull has started, its clip laid once.)
  let y = y0;
  for (let i = 0; i < 4; i++) await finger.move(x, (y += 4));
  const before = (await grip.boundingBox())!.y;
  await browser.startTracing(page, { categories: ['devtools.timeline'] });
  for (let i = 0; i < 30; i++) await finger.move(x, (y += 4));
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    traceEvents: TraceEvent[];
  };
  const moved = (await grip.boundingBox())!.y - before;
  // Drawn as a card pulled down: just above the bar's bottom the card is hit, just below it not
  // (the rest of the card slides under there, clipped).
  const hit = (y: number) =>
    page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('[data-testid=nav-bar]'),
      [barAt.x + 30, y],
    );
  expect(await hit(barAt.y + barAt.height - 4), 'the bar is still there').toBe(true);
  expect(await hit(barAt.y + barAt.height + 4), 'nothing of the card below the bar').toBe(false);
  await finger.up();
  await stage.settled();

  const paints = trace.traceEvents.filter((e) => e.ph === 'X' && e.name === 'Paint');
  const layouts = trace.traceEvents.filter((e) => e.ph === 'X' && e.name === 'Layout');
  console.log(`30 moves: ${paints.length} paints, ${layouts.length} layouts, grip moved ${moved}`);
  expect(moved, "the card's top follows the finger").toBeGreaterThan(115);
  expect(moved).toBeLessThan(125);
  expect(paints.length, 'paints while the finger moved').toBeLessThanOrEqual(2);
  expect(layouts.length, 'layouts while the finger moved').toBeLessThanOrEqual(2);
  // A short pull: it sprang back open, with nothing of the pull left on it.
  expect(Math.abs((await grip.boundingBox())!.y - g.y), 'sprang back').toBeLessThan(1);
  expect(await leftover(), 'left after the pull').toEqual([]);

  // Closed by something else while pulled (Escape, the finger still down): it closes from where
  // it is, nothing of the pull left on it.
  const g2 = (await grip.boundingBox())!;
  await finger.down(x, g2.y + g2.height / 2);
  y = g2.y + g2.height / 2;
  for (let i = 0; i < 10; i++) await finger.move(x, (y += 6));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('nav-menu-places')).toHaveCount(0);
  expect(await leftover(), 'left after a close mid-pull').toEqual([]);
  await finger.up();
});
