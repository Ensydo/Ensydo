import { expect, type CDPSession, type Locator, type Page } from '@playwright/test';
import { settled, setUp, test, touchAgain, withMotion } from './helpers';

/**
 * Phones (Cf39MnzJ, option A in /dev/browse-sheet): Browse opens at half the screen and
 * follows the finger like a sheet. Pushed up, the card rises under the thumb (the row touched
 * stays under it), and once tall the same swipe scrolls its lists; let go up there, it stays tall.
 * Pulled down from tall it rests at half again (a flick too), only the next pull closes it. Before,
 * the first move up made it tall at once, away from the thumb, and a pull down from tall closed it.
 */

type Point = { x: number; y: number };

/** Raw touches with their own timestamps (CDP calls arrive tens of ms apart on a busy page) */
function finger(cdp: CDPSession) {
  let t = Date.now() / 1000;
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: Point, gap = 0.016) => {
    t += gap;
    return cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: p ? [{ x: p.x, y: p.y }] : [],
      timestamp: t,
    });
  };
  return {
    down: (p: Point) => send('touchStart', p, 0),
    move: (p: Point, gap = 0.03) => send('touchMove', p, gap),
    /** Let go, held still `hold` s first (no flick) */
    lift: (hold = 0.3) => send('touchEnd', undefined, hold),
  };
}

/** The card's grip's top, once the card has stopped moving */
async function gripAtRest(a: Page) {
  const grip = a.getByTestId('nav-grip');
  await expect(grip).toBeVisible();
  await settled(a);
  let last = -1;
  await expect
    .poll(async () => {
      const y = (await grip.boundingBox())?.y ?? -1;
      const same = Math.abs(y - last) < 0.5;
      last = y;
      return same;
    })
    .toBe(true);
  return (await grip.boundingBox())!.y;
}

const top = async (el: Locator) => (await el.boundingBox())!.y;

/** What a drag leaves inline on Browse once it rests: nothing */
const leftover = (a: Page) =>
  a.evaluate(() => {
    const card = document.querySelector('[data-testid=nav-menu-places]');
    const left: string[] = [];
    if ((card?.querySelector('[data-testid=all-lists-box]') as HTMLElement)?.style.height)
      left.push('lists height');
    for (const el of card?.querySelectorAll<HTMLElement>('[data-slot=sidebar-content]') ?? [])
      if (el.style.paddingBottom) left.push('lists room');
    if ((card?.querySelector('[data-nav-foot]') as HTMLElement)?.style.translate) left.push('foot');
    if (document.querySelector('[data-pulled]')) left.push('pulled');
    return left;
  });

// @feature:views.phone-bar
test('phone: Browse follows the finger up to tall, and comes back down to half before it closes', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  // (Enough lists that tall is well above half)
  const names = Array.from({ length: 24 }, (_, i) => `List ${String(i + 1).padStart(2, '0')}`);
  let first = '';
  await setUp(
    a,
    `e2e-browse-sheet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    async (s) => {
      for (const name of names) {
        const l = await s.list(name);
        first ||= l.path;
      }
    },
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const f = finger(await ctx.newCDPSession(a));
  const card = a.getByTestId('nav-menu-places');
  const grip = a.getByTestId('nav-grip');

  await a.getByTestId('fab-places').tap();
  await expect(card).toBeVisible();
  const half = await gripAtRest(a);

  // A row in sight, near the card's top: the finger goes down on it and pushes up slowly.
  const rows = card.getByText(/^List \d\d$/);
  const row = rows.first();
  const r0 = (await row.boundingBox())!;
  const at = { x: r0.x + 40, y: r0.y + r0.height / 2 };
  await f.down(at);
  let y = at.y;
  for (let i = 0; i < 4; i++) await f.move({ x: at.x, y: (y -= 6) });
  const g1 = await top(grip);
  const row1 = await top(row);
  await f.move({ x: at.x, y: (y -= 100) });
  // The card's top and the row both went up with the finger, px for px.
  await expect
    .poll(async () => g1 - (await top(grip)), { message: 'the card rose' })
    .toBeGreaterThan(99);
  expect(g1 - (await top(grip))).toBeLessThan(101);
  expect(row1 - (await top(row)), 'the row stayed under the finger').toBeCloseTo(100, 0);

  // On to the screen's top, held, let go: it rests tall, far above half.
  for (let i = 0; i < 10 && y > 20; i++) await f.move({ x: at.x, y: (y = Math.max(10, y - 80)) });
  await f.lift();
  const tall = await gripAtRest(a);
  expect(half - tall, 'tall, well above half').toBeGreaterThan(150);
  expect(await leftover(a), 'left inline, tall').toEqual([]);

  // Pulled down slowly most of the way and held: it rests at half again, still open.
  const pull = async (dy: number, steps: number, gap: number, hold: number) => {
    const g = (await grip.boundingBox())!;
    const from = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
    await f.down(from);
    for (let i = 1; i <= steps; i++) await f.move({ x: from.x, y: from.y + (dy * i) / steps }, gap);
    await f.lift(hold);
  };
  await pull(half - tall + 40, 10, 0.03, 0.3);
  expect(Math.abs((await gripAtRest(a)) - half), 'back at half').toBeLessThan(1);
  await expect(card).toBeVisible();
  expect(await leftover(a), 'left inline, at half').toEqual([]);

  // Tall again (pushed up from the grip), then a flick down: it stops at half, not closed.
  await pull(-(half - tall + 60), 10, 0.03, 0.3);
  expect(Math.abs((await gripAtRest(a)) - tall), 'tall again').toBeLessThan(1);
  await pull(40, 3, 0.016, 0);
  expect(Math.abs((await gripAtRest(a)) - half), 'a flick from tall stops at half').toBeLessThan(1);
  await expect(card).toBeVisible();

  // From half, a long pull closes it.
  await pull(300, 10, 0.03, 0.3);
  await expect(card).toHaveCount(0);

  // Opened again, a tap on a row still opens it (nothing of the drags left on the card).
  await a.getByTestId('fab-places').tap();
  await expect(card).toBeVisible();
  await gripAtRest(a);
  await card.getByText(names[0]!, { exact: true }).tap();
  await expect(card).toHaveCount(0);
  await expect(a).toHaveURL(new RegExp(`${first}$`));
  await ctx.close();
});
