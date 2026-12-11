import { expect, type CDPSession, type Page } from '@playwright/test';
import { settled, setUp, test, touchAgain, withMotion } from './helpers';

/**
 * Phones (BlcFu6D2): every card that opens from the bottom bar (Browse, Search, the header's View,
 * and +'s kinds) closes by pulling it down, like a bottom sheet, with a sheet's grip at its top (not
 * Search's: its field is at its top, iaCy6q3W). The card's top follows the finger; let go, a flick or a pull past 30% closes it, a short one springs back.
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
    /** Down at `from`, `steps` moves of `dy` px each `gap` s apart; held `hold` s at the end */
    async drag(from: Point, dy: number, steps: number, gap: number, hold = 0, lift = true) {
      // (The first moves with the start: a stall before them isn't the gesture's.)
      await Promise.all([
        send('touchStart', from, 0),
        ...[1, 2].map((i) => send('touchMove', { x: from.x, y: from.y + i * dy }, gap)),
      ]);
      for (let i = 3; i <= steps; i++)
        await send('touchMove', { x: from.x, y: from.y + i * dy }, gap);
      if (!lift) return;
      await send('touchEnd', undefined, gap + hold);
    },
    move: (p: Point) => send('touchMove', p, 0.05),
    lift: () => send('touchEnd', undefined, 0.3),
  };
}

/** What's at the open card's top: Browse's grip, Search's field */
type Card = 'go' | 'places';
const grip = (a: Page, which: Card) =>
  which === 'go'
    ? a.getByTestId('nav-menu-go').getByTestId('nav-search')
    : a.getByTestId('nav-grip');

/** The open card's top (its grip, Search's field), at rest (not moving any more) */
async function gripAtRest(a: Page, which: Card) {
  await expect(grip(a, which)).toBeVisible();
  // The card's slide played out first: on a busy box frames stall, and two reads 100 ms apart
  // found the grip in the same place mid-slide (143 px low, run 7422; SjjDq0VM).
  await settled(a);
  let last = -1;
  await expect
    .poll(async () => {
      const y = (await grip(a, which).boundingBox())?.y ?? -1;
      const same = Math.abs(y - last) < 0.5;
      last = y;
      return same;
    })
    .toBe(true);
  return (await grip(a, which).boundingBox())!;
}

test('phone: the bar cards close by pulling them down, and spring back from a short pull', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ ...withMotion, hasTouch: true, isMobile: true });
  const a = await ctx.newPage();
  await setUp(a, `e2e-bar-swipe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, (s) =>
    s.tasks(s.inbox, ['One', 'Two']),
  );
  await touchAgain(a);
  await a.setViewportSize({ width: 390, height: 844 });
  const cdp = await ctx.newCDPSession(a);
  const f = finger(cdp);

  for (const which of ['go', 'places'] as const) {
    const card = a.getByTestId(`nav-menu-${which}`);
    const open = async () => {
      await a.getByTestId(`fab-${which}`).tap();
      await expect(card).toBeVisible();
      return gripAtRest(a, which);
    };

    // The grip (Search: its field) is at the card's top.
    let g = await open();
    const top = (await card.boundingBox())!;
    expect(g.y - top.y, `${which}: the grip is at the card's top`).toBeLessThan(16);
    const height = top.height;

    // Pulled down slowly and held: the card's top (the grip on it) goes down with the finger,
    // px for px from the first move the page gets (Chromium holds moves back for its slop, and
    // like a sheet the card doesn't jump by it), the card still open.
    const at = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
    await f.drag(at, 10, 6, 0.03, 0, false);
    const moved = async () => (await grip(a, which).boundingBox())!.y - g.y;
    await expect
      .poll(moved, { message: `${which}: the card's top moved down` })
      .toBeGreaterThan(20);
    const before = await moved();
    await f.move({ x: at.x, y: at.y + 80 });
    await expect
      .poll(async () => (await moved()) - before, {
        message: `${which}: the card's top follows the finger`,
      })
      .toBeGreaterThan(19);
    expect((await moved()) - before).toBeLessThan(21);
    // Back up to a short pull, held still, let go: it springs back and stays open.
    await f.move({ x: at.x, y: at.y + 30 });
    await expect.poll(moved).toBeLessThan(height * 0.2);
    await f.lift();
    const back = await gripAtRest(a, which);
    expect(Math.abs(back.y - g.y), `${which}: sprang back`).toBeLessThan(1);
    await expect(card).toBeVisible();

    // Pulled slowly most of the way and held before letting go (no flick): it closes.
    g = await gripAtRest(a, which);
    const far = Math.ceil((height * 0.6) / 8);
    await f.drag({ x: g.x + g.width / 2, y: g.y + g.height / 2 }, far, 8, 0.03, 0.2);
    await expect(card, `${which}: a long pull closes it`).toHaveCount(0);
    await expect(a.getByTestId('nav-scrim')).toHaveCount(0);

    // A short flick (30 px in 50 ms) closes it too.
    g = await open();
    await f.drag({ x: g.x + g.width / 2, y: g.y + g.height / 2 }, 10, 3, 0.016);
    await expect(card, `${which}: a flick closes it`).toHaveCount(0);

    // A tap on an item still works after all that (the card isn't left pulled).
    if (which === 'places') {
      g = await open();
      await card.locator('[data-testid=view][data-view-id=upcoming]').tap();
      await expect(card).toHaveCount(0);
      await expect(a).toHaveURL(/\/upcoming$/);
    }
  }

  // (+'s kinds, held, open as a menu over +, not a sheet to pull: menus-in-place.spec.ts)
  await ctx.close();
});
