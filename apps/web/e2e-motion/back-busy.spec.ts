/**
 * A phone's Back while the page is busy: the card closes in the Back itself, the URL follows once
 * SvelteKit's navigation has landed, however long that takes.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';
import { perform, touchOnlyPhone } from './perform';
import type { Gesture } from '../src/lib/motion-lab/stage';

test.use(PHONE);

test('a Back that lands late closes the task and stays in the list', async ({ page }) => {
  // (title-glide path-long-low on a busy runner: the navigation took 1.7 s to land, the app took it
  // for one that never would after 1.5 s, saw the closed task's entry and went Back again: out of
  // the page.)
  const stage = await openStage(page, 'path-long-low', { init: touchOnlyPhone });
  const list = page.url();
  await stage.act('open');
  await stage.settled();
  expect(page.url()).not.toBe(list);
  await page.evaluate(() => {
    const w = window as unknown as { backs_: number };
    w.backs_ = 0;
    const back = history.back.bind(history);
    history.back = () => {
      w.backs_++;
      back();
    };
    // A landing later than any wait set in the Back: those waits (a second and more) end at once
    // instead, before SvelteKit's navigation, which takes a task at least, has landed.
    const real = window.setTimeout;
    window.setTimeout = ((f: () => void, ms = 0) => {
      if (ms < 1000) return real(f, ms);
      queueMicrotask(f);
      return 0;
    }) as typeof setTimeout;
    addEventListener('popstate', () => real(() => (window.setTimeout = real)), { once: true });
  });
  const g = await stage.gesture('close-back');
  if (g?.type !== 'back') throw new Error('no entry to go Back from');
  await perform(page, g, true);
  await page.waitForTimeout(1000);
  expect(page.url(), 'still in the list').toBe(list);
  expect(await page.evaluate(() => (window as unknown as { backs_: number }).backs_)).toBe(0);
  await expect(page.locator('[data-float-card]')).toHaveCount(0);
});

/**
 * The app's own Back from a task closed with ✓, held until the test lets it go: after a second the
 * app no longer counts on it (`goBack`), after 1.5 s with a task open it no longer waits for it.
 */
for (const next of ['open', 'switch'] as const)
  for (const waited of [1200, 3000])
    test(`a task tapped while the last one's own Back is late stays open (${next}, ${waited} ms)`, async ({
      page,
    }) => {
      // (The Back landed after the tap and was read as the user's: the card just opened closed
      // again. On a loaded emulator it takes up to 2 s to land, 5Pc6Ajlu.)
      const stage = await openStage(page, 'phone-card-bar', { init: touchOnlyPhone });
      const card = page.locator('[data-float-card]:not([data-closing])');
      const act = async (action: 'open' | 'close-save' | 'switch' | 'close-back') => {
        const g = await stage.gesture(action);
        if (!g) throw new Error(`nothing to do for ${action}`);
        await perform(page, g as Gesture, true);
      };
      const list = page.url();
      await act('open');
      await stage.settled();
      const first = page.url();
      expect(first).not.toBe(list);
      await page.evaluate(() => {
        const w = window as unknown as { land_?: () => void };
        const back = history.back.bind(history);
        history.back = () => {
          w.land_ = () => {
            history.back = back;
            back();
          };
        };
      });
      await act('close-save');
      await expect(card).toHaveCount(0);
      await page.waitForFunction(() => 'land_' in window);
      expect(page.url(), 'the Back is still held').toBe(first);
      await act(next);
      await expect(card).toHaveCount(1);
      await page.waitForTimeout(waited);
      await page.evaluate(
        () =>
          new Promise<void>((landed) => {
            addEventListener('popstate', () => setTimeout(landed, 500), { once: true });
            (window as unknown as { land_: () => void }).land_();
          }),
      );
      await stage.settled();
      await expect(card, 'the task tapped is still open').toHaveCount(1);
      if (next === 'open') expect(page.url()).toBe(first);
      else expect([first, list]).not.toContain(page.url());
      // The user's Back closes it, and stays in the list.
      await act('close-back');
      await expect(card).toHaveCount(0);
      await stage.settled();
      expect(page.url()).toBe(list);
    });

test("a task closed again while the last one's own Back is late leaves one entry, not two", async ({
  page,
}) => {
  // (Its own Back came on top: past the list. And the first one's landing with nothing open left
  // the app waiting for it: the user's next Back did nothing.)
  const stage = await openStage(page, 'phone-card-bar', { init: touchOnlyPhone });
  const card = page.locator('[data-float-card]:not([data-closing])');
  const act = async (action: 'open' | 'close-save' | 'close-back') => {
    const g = await stage.gesture(action);
    if (!g) throw new Error(`nothing to do for ${action}`);
    await perform(page, g as Gesture, true);
  };
  const list = page.url();
  await act('open');
  await stage.settled();
  await page.evaluate(() => {
    const w = window as unknown as { backs_: number; land_: () => void };
    const back = history.back.bind(history);
    w.backs_ = 0;
    w.land_ = () => {
      history.back = back;
      back();
    };
    history.back = () => void w.backs_++;
  });
  const backs = () => page.evaluate(() => (window as unknown as { backs_: number }).backs_);
  await act('close-save');
  await expect.poll(backs).toBe(1);
  await act('open');
  await expect(card).toHaveCount(1);
  await page.waitForTimeout(3000);
  await act('close-save');
  await expect(card).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await backs(), 'no second Back').toBe(1);
  await page.evaluate(() => (window as unknown as { land_: () => void }).land_());
  await expect.poll(() => page.url()).toBe(list);
  // The next task's Back is the user's.
  await act('open');
  await stage.settled();
  await expect(card).toHaveCount(1);
  await act('close-back');
  await expect(card).toHaveCount(0);
  await stage.settled();
  expect(page.url()).toBe(list);
});

for (const then of ['closed', 'closed, another tapped'] as const)
  test(`the last task's own Back landing late holds the URL's writing until the page has followed (${then})`, async ({
    page,
  }) => {
    // (The page is on the list's entry already, its URL still the open task's: a task closed right
    // then went Back once more, past the list.)
    const stage = await openStage(page, 'phone-card-bar', { init: touchOnlyPhone });
    const card = page.locator('[data-float-card]:not([data-closing])');
    const act = async (action: 'open' | 'close-save' | 'close-back') => {
      const g = await stage.gesture(action);
      if (!g) throw new Error(`nothing to do for ${action}`);
      await perform(page, g as Gesture, true);
    };
    const list = page.url();
    await act('open');
    await stage.settled();
    const first = page.url();
    await page.evaluate(() => {
      const w = window as unknown as { backs_: number; land_: () => void };
      const back = history.back.bind(history);
      w.backs_ = 0;
      w.land_ = back;
      history.back = () => {
        // (The first is held; one more goes at once, as it would.)
        if (w.backs_++) back();
      };
    });
    const backs = () => page.evaluate(() => (window as unknown as { backs_: number }).backs_);
    await act('close-save');
    await expect.poll(backs).toBe(1);
    await act('open');
    await stage.settled();
    await page.waitForTimeout(3000);
    const save = await stage.gesture('close-save');
    const other = await stage.gesture('switch');
    if (save?.type !== 'tap' || other?.type !== 'tap') throw new Error('nothing to tap');
    // In the Back's own popstate, after the app's: its URL can't have followed yet.
    const at = await page.evaluate(
      ({ save, other }) =>
        new Promise<string>((tapped) => {
          const row = document
            .elementsFromPoint(other.x, other.y)
            .find((el) => el.closest('[data-title-area]')) as HTMLElement;
          addEventListener(
            'popstate',
            () => {
              (document.elementFromPoint(save.x, save.y) as HTMLElement).click();
              if (other.tap) queueMicrotask(() => row.click());
              tapped(location.pathname);
            },
            { once: true },
          );
          (window as unknown as { land_: () => void }).land_();
        }),
      {
        save: { x: save.x, y: save.y },
        other: { x: other.x, y: other.y, tap: then !== 'closed' },
      },
    );
    expect(at).toBe(new URL(list).pathname);
    await expect(card).toHaveCount(then !== 'closed' ? 1 : 0);
    await page.waitForTimeout(1000);
    expect(await backs(), 'no second Back').toBe(1);
    if (then !== 'closed') {
      await stage.settled();
      expect([first, list]).not.toContain(page.url());
      await act('close-back');
      await expect(card).toHaveCount(0);
      await stage.settled();
    }
    expect(page.url(), 'in the list').toBe(list);
  });

test("a view chosen and a task opened in it while the last task's own Back lands late both get an entry", async ({
  page,
}) => {
  // (Only the task got one: the next Back went past its view, to the list before.)
  const stage = await openStage(page, 'phone-card-bar', { init: touchOnlyPhone });
  const card = page.locator('[data-float-card]:not([data-closing])');
  const act = async (action: 'open' | 'close-save' | 'close-back') => {
    const g = await stage.gesture(action);
    if (!g) throw new Error(`nothing to do for ${action}`);
    await perform(page, g as Gesture, true);
  };
  const list = page.url();
  await act('open');
  await stage.settled();
  await page.evaluate(() => {
    const w = window as unknown as { land_?: () => void };
    const back = history.back.bind(history);
    history.back = () => {
      w.land_ = () => {
        history.back = back;
        back();
      };
    };
  });
  await act('close-save');
  await page.waitForFunction(() => 'land_' in window);
  await act('open');
  await stage.settled();
  await page.waitForTimeout(3000);
  // SvelteKit waits for this one before the page follows a Back.
  await page.evaluate(() => {
    const w = window as unknown as { land_: () => void; follow_: () => void };
    const all = Promise.all.bind(Promise);
    const held = new Promise<void>((follow) => {
      w.follow_ = () => {
        Promise.all = all;
        follow();
      };
    });
    Promise.all = ((of: Iterable<unknown>) =>
      all(of).then((r) => held.then(() => r))) as typeof all;
    w.land_();
  });
  await expect.poll(() => page.evaluate(() => location.pathname)).toBe(new URL(list).pathname);
  await act('close-save');
  await expect(card).toHaveCount(0);
  const heading = page.locator('h1');
  const before = await heading.textContent();
  await page.locator('[data-nav-button=slot-0]').tap();
  await expect(heading).not.toHaveText(before!);
  const row = page.locator('main [data-testid=task-title]').first();
  await expect(row).toBeVisible();
  await row.tap();
  await expect(card).toHaveCount(1);
  await page.evaluate(() => (window as unknown as { follow_: () => void }).follow_());
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/t\//);
  await stage.settled();
  const task = page.url();
  // Back closes the task in its view, the next one leaves that for the list.
  await page.goBack();
  await expect(card).toHaveCount(0);
  await stage.settled();
  expect([task, list]).not.toContain(page.url());
  await page.goBack();
  await expect(heading).toHaveText(before!);
  expect(page.url()).toBe(list);
});
