import { expect, type Browser, type Locator } from '@playwright/test';
import { createArea, setPlacement } from '@ensydo/kernel';
import { test, settled, setUp } from './helpers';

// Phones: every scrollable view shows a scrollbar with round ends (7rhbe5tw), never the
// browser's square one. Browse's lists show theirs at rest too, as a sheet's do: it wasn't
// obvious there were more lists below (Cf39MnzJ). The list view and sheets have their own specs
// (phone-list-chrome, sheet-scrollbar).

async function phone(browser: Browser, user: string, lists = 0) {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 700 },
  });
  const a = await ctx.newPage();
  await setUp(a, `${user}-${Date.now()}`, async (s) => {
    if (!lists) return;
    const home = await createArea(s.engine, { name: 'Home', order: 'a0' });
    for (let i = 1; i <= lists; i++) {
      const list = await s.list(`List ${String(i).padStart(2, '0')}`);
      await setPlacement(s.engine, list.id, home);
    }
  });
  await expect(a.locator('html')).toHaveAttribute('data-pointer', 'touch');
  return { ctx, a };
}

/** The thumb's ends are round: corners at least half its width */
async function roundEnds(thumb: Locator) {
  const { radius, width } = await thumb.evaluate((el) => ({
    radius: parseFloat(getComputedStyle(el).borderTopRightRadius),
    width: el.getBoundingClientRect().width,
  }));
  expect(width).toBeGreaterThan(0);
  expect(radius).toBeGreaterThanOrEqual(width / 2);
}

test(
  'phone Browse: more lists than it shows has a round scrollbar along them, at rest (7rhbe5tw, Cf39MnzJ)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-browse-bar', 24);
    // By taps (a click is a mouse's: the app would take it for one from then on).
    await a.getByTestId('fab-places').tap();
    const menu = a.getByTestId('nav-menu-places');
    await expect(menu).toBeVisible();
    await settled(a);
    const scroller = menu.locator('[data-sidebar=content]');
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight + 100)).toBe(true);
    // (The browser's own bar is hidden: ours shows instead.)
    expect(await scroller.evaluate((el) => getComputedStyle(el).scrollbarWidth)).toBe('none');

    const bar = a.getByTestId('sheet-scroll-indicator');
    await expect.poll(() => bar.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);
    const lists = (await scroller.boundingBox())!;
    const track = (await bar.boundingBox())!;
    const card = (await a.getByTestId('nav-slide').boundingBox())!;
    // Along the lists, at the card's right edge.
    expect(track.y).toBeGreaterThanOrEqual(lists.y);
    expect(track.y + track.height).toBeLessThanOrEqual(lists.y + lists.height);
    expect(track.x + track.width).toBeGreaterThan(card.x + card.width - 12);
    const thumb = a.getByTestId('sheet-scroll-indicator-thumb');
    expect((await thumb.boundingBox())!.height).toBeLessThan(track.height - 4);
    await roundEnds(thumb);
    // The app-wide one stays away: one bar, not two.
    await scroller.evaluate((el) => el.scrollBy({ top: 120, behavior: 'instant' }));
    await expect(bar).toHaveAttribute('data-scrolling', '');
    await expect(a.getByTestId('touch-scrollbar')).not.toHaveAttribute('data-shown', '');

    // Kept while the card is closed (kV4SOR7S), Browse's thumb isn't carried onto Go to as it
    // opens: on no frame of its motion does the thumb show (Go to holds no long list).
    await a.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await settled(a);
    await a.evaluate(() => {
      const w = window as unknown as { carried: number; watching: boolean };
      w.carried = 0;
      w.watching = true;
      const frame = () => {
        const card = document.querySelector('[data-testid=nav-menu-go]');
        const moving = document
          .querySelector('[data-testid=nav-slide]')
          ?.parentElement?.getAnimations({ subtree: true })
          .some((x) => x.playState === 'running');
        const bar = document.querySelector('[data-testid=sheet-scroll-indicator]');
        if (card && moving && bar?.hasAttribute('data-shown')) w.carried++;
        if (w.watching) requestAnimationFrame(() => setTimeout(frame));
      };
      // (After each frame's own callbacks: what it drew.)
      requestAnimationFrame(() => setTimeout(frame));
    });
    await a.getByTestId('fab-go').tap();
    await expect(a.getByTestId('nav-menu-go')).toBeVisible();
    await settled(a);
    const carried = await a.evaluate(() => {
      const w = window as unknown as { carried: number; watching: boolean };
      w.watching = false;
      return w.carried;
    });
    expect(carried, "frames of Go to's open showing Browse's thumb").toBe(0);
    await expect(bar).not.toHaveAttribute('data-shown', '');
    await ctx.close();
  },
);

test(
  'phone: any other scroller shows a round scrollbar at its right edge while it scrolls, then lets it fade (7rhbe5tw)',
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-touch-bar');
    // A scroller of the page's own (as the calendar's hours or a board's column), and a wheel.
    await a.evaluate(() => {
      const make = (id: string, bare: boolean) => {
        const s = document.createElement('div');
        s.dataset.testid = id;
        if (bare) s.dataset.scrollBare = '';
        s.style.cssText =
          'position: fixed; top: 120px; height: 240px; width: 160px; overflow-y: auto; z-index: 45; background: canvas';
        s.style.left = bare ? '200px' : '20px';
        const inner = document.createElement('div');
        inner.style.height = '1200px';
        s.append(inner);
        document.body.append(s);
      };
      make('probe-scroller', false);
      make('probe-wheel', true);
    });
    const scroller = a.getByTestId('probe-scroller');
    expect(await scroller.evaluate((el) => getComputedStyle(el).scrollbarWidth)).toBe('none');
    const bar = a.getByTestId('touch-scrollbar');
    const thumb = a.getByTestId('touch-scrollbar-thumb');
    await expect(bar).toHaveCount(1);
    const opacity = () => bar.evaluate((el) => Number(getComputedStyle(el).opacity));
    expect(await opacity()).toBe(0);

    // Scrolled: there, along it, at its right edge; the thumb a share of the track.
    await scroller.evaluate((el) => el.scrollBy({ top: 300, behavior: 'instant' }));
    await expect(bar).toHaveAttribute('data-shown', '');
    await expect.poll(opacity).toBe(1);
    const box = (await scroller.boundingBox())!;
    const track = (await bar.boundingBox())!;
    expect(track.x + track.width).toBeLessThanOrEqual(box.x + box.width);
    expect(track.x + track.width).toBeGreaterThan(box.x + box.width - 8);
    expect(track.y).toBeGreaterThanOrEqual(box.y);
    expect(track.y + track.height).toBeLessThanOrEqual(box.y + box.height);
    const t = (await thumb.boundingBox())!;
    expect(t.height).toBeLessThan(track.height / 2);
    await roundEnds(thumb);
    // Following the scroll: at the end, at the track's end.
    await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
    await expect
      .poll(async () => {
        const th = (await thumb.boundingBox())!;
        return Math.abs(track.y + track.height - (th.y + th.height));
      })
      .toBeLessThan(1.5);

    // At rest it fades, and nothing keeps running for it.
    await expect(bar).not.toHaveAttribute('data-shown', '', { timeout: 5_000 });
    await expect.poll(opacity).toBe(0);
    await expect(scroller).not.toHaveAttribute('data-touch-scrolls', '');
    await expect.poll(() => thumb.evaluate((el) => el.getAnimations().length)).toBe(0);

    // A wheel (`data-scroll-bare`) shows none.
    await a
      .getByTestId('probe-wheel')
      .evaluate((el) => el.scrollBy({ top: 300, behavior: 'instant' }));
    await a.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    await expect(bar).not.toHaveAttribute('data-shown', '');

    // The list view has its own (ScrollIndicator): this one stays away from it, one bar, not two.
    const view = a.locator('[data-list-pane] [data-glass-scroller]').first();
    await view.evaluate((el) => {
      const more = document.createElement('div');
      more.style.cssText = 'height: 3000px; flex: none';
      el.append(more);
      el.scrollBy({ top: 400, behavior: 'instant' });
    });
    await expect(a.getByTestId('scroll-indicator')).toHaveAttribute('data-shown', '');
    await expect(bar).not.toHaveAttribute('data-shown', '');
    await ctx.close();
  },
);
