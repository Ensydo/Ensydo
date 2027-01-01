import { expect, type Page } from '@playwright/test';
import { test, setUp, tasks, withMotion } from './helpers';

/** The phone's height with the keyboard down, and its top once it's up (px) */
const H = 800;
const KEYBOARD_TOP = 470;

/** The page resized for an on-screen keyboard (app.html's `interactive-widget=resizes-content`) */
const keyboard = (a: Page, up: boolean) =>
  a.setViewportSize({ width: 390, height: up ? KEYBOARD_TOP : H });

/**
 * Its bottom where it rests: once it has grown out of the + it was tapped on (icAxsGKK: while it
 * grows it's drawn from the +'s box, its place already the one it rests in). Shown first: until
 * it's placed it's in the page hidden at the top, the + not taken over yet, and on a busy runner
 * that was measured, or the first frames of the grow.
 */
const cardBottom = async (a: Page) => {
  await expect(a.getByTestId('new-task-card')).toBeVisible();
  await expect(a.locator('[data-plus-ghost]')).toHaveCount(0);
  const b = (await a.getByTestId('new-task-card').boundingBox())!;
  return b.y + b.height;
};

/** Its bottom within a few px above the keyboard's top, once it has glided there */
const onKeyboard = (a: Page) =>
  expect
    .poll(async () => {
      const b = await cardBottom(a);
      return b > KEYBOARD_TOP - 24 && b <= KEYBOARD_TOP;
    })
    .toBe(true);

test(
  "phone: the floating new task's card sits right above the keyboard, not at the screen's top",
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      ...withMotion,
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: H },
    });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await setUp(a, `e2e-floating-keyboard-${Date.now()}`, async (s) => {
      await s.tasks(
        s.inbox,
        Array.from({ length: 40 }, (_, i) => ({ title: `Task ${i + 1}` })),
      );
      // Sorted by title: + can't write the new task where it goes, so its card floats (in a list in
      // its own order, it opens in place at the end when that's in view, ZxXsCbuv).
      await s.set(s.inbox, { view: { group: 'none', sort: 'title', dir: 'asc' } });
    });
    const card = a.getByTestId('new-task-card');
    // (Exact: the card is named after its task, and the one typed below has "title" in it.)
    const title = card.getByLabel('Title', { exact: true });
    // Far down a long sorted list: + floats the card over the page.
    await tasks(a).filter({ hasText: 'Task 40' }).scrollIntoViewIfNeeded();
    await expect(tasks(a).filter({ hasText: /^Task 1$/ })).not.toBeInViewport();

    // First time: the keyboard comes up a moment later; the card then sits on it.
    await a.getByTestId('fab-add').click();
    await expect(card).toHaveAttribute('data-floating');
    // (Drawn at the screen's bottom before the keyboard comes: on a busy runner the page had
    // resized first, and the card opened right on it.)
    await expect.poll(() => cardBottom(a)).toBeGreaterThan(H - 40);
    // (Every frame's place of its bottom as it glides there: no jump.)
    await a.evaluate(() => {
      const w = window as unknown as { frames_: [number, number][] };
      w.frames_ = [];
      const t0 = performance.now();
      const look = (t: number) => {
        const c = document.querySelector('[data-testid=new-task-card]');
        if (c) w.frames_.push([t, c.getBoundingClientRect().bottom]);
        if (performance.now() - t0 < 1500) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await keyboard(a, true);
    await onKeyboard(a);
    await a.waitForTimeout(1500);
    const seen = await a.evaluate(
      () => (window as unknown as { frames_: [number, number][] }).frames_,
    );
    // Under 100 px per 60 Hz frame: a busy runner drops frames, and the glide then covers more
    // between two of them (119 px over a long frame, Z8eNLuTu). A jump goes the whole way at once.
    const steps = seen
      .slice(1)
      .map(([t, b], i) => Math.abs(b - seen[i]![1]) / Math.max(1, (t - seen[i]![0]) / (1000 / 60)));
    const leaps = seen.slice(1).map(([, b], i) => Math.abs(b - seen[i]![1]));
    expect(Math.max(...seen.map(([, b]) => b))).toBeGreaterThan(H - 40);
    expect(Math.max(...steps)).toBeLessThan(100);
    expect(Math.max(...leaps)).toBeLessThan((H - KEYBOARD_TOP) * 0.8);
    await expect(card).toBeInViewport({ ratio: 1 });
    // Typing a long title, it grows upwards and stays on the keyboard.
    await title.fill(
      'A new task with a title long enough to wrap onto a second line and a third one',
    );
    await expect(card.getByTestId('task-detail')).toHaveAccessibleName(/A new task with a title/);
    await onKeyboard(a);
    await title.press('Enter');
    await expect(card).toHaveCount(0);
    await keyboard(a, false);

    // Next time it goes straight to where the keyboard was, before the page has resized: nothing
    // left to move once it has.
    await tasks(a).filter({ hasText: 'Task 40' }).scrollIntoViewIfNeeded();
    await a.getByTestId('fab-add').click();
    await expect(card).toHaveAttribute('data-floating');
    const before = await cardBottom(a);
    expect(before).toBeGreaterThan(KEYBOARD_TOP - 24);
    expect(before).toBeLessThanOrEqual(KEYBOARD_TOP);
    await keyboard(a, true);
    await a.waitForTimeout(400);
    expect(Math.abs((await cardBottom(a)) - before)).toBeLessThan(2);
    await a.keyboard.press('Escape');
    await expect(card).toHaveCount(0);
    await keyboard(a, false);

    // No keyboard comes (a hardware one): it goes down to the screen's bottom.
    await tasks(a).filter({ hasText: 'Task 40' }).scrollIntoViewIfNeeded();
    await a.getByTestId('fab-add').click();
    // (It waits on the keyboard's last place first, for 2.5 s of drawn frames, each counted as at
    // most 100 ms: on a busy runner that's longer, and the 5 s poll caught it gliding down, ruEDnnlU.)
    await expect.poll(() => cardBottom(a), { timeout: 15_000 }).toBeGreaterThan(H - 40);
    await expect(card).toBeInViewport({ ratio: 1 });
    await ctx.close();
  },
);

test(
  'phone: a keyboard up before the floating card is there is remembered for the next one',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      ...withMotion,
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: H },
    });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await setUp(a, `e2e-floating-keyboard-early-${Date.now()}`, async (s) => {
      await s.tasks(
        s.inbox,
        Array.from({ length: 40 }, (_, i) => ({ title: `Task ${i + 1}` })),
      );
      // Sorted by title: + can't write the new task where it goes, so its card floats (in a list in
      // its own order, it opens in place at the end when that's in view, ZxXsCbuv).
      await s.set(s.inbox, { view: { group: 'none', sort: 'title', dir: 'asc' } });
    });
    const card = a.getByTestId('new-task-card');
    await tasks(a).filter({ hasText: 'Task 40' }).scrollIntoViewIfNeeded();
    // A slow phone: the keyboard (primed by the tap) has resized the page before the card is there.
    await keyboard(a, true);
    await a.getByTestId('fab-add').click();
    await expect(card).toHaveAttribute('data-floating');
    await onKeyboard(a);
    await card.getByLabel('Title').fill('Saffron');
    await card.getByLabel('Title').press('Enter');
    await expect(card).toHaveCount(0);
    await keyboard(a, false);
    // The next time it starts where the keyboard was (CI's emulator: at the screen's bottom, 2uhJkMQM).
    await a.getByTestId('fab-add').click();
    await expect(card).toHaveAttribute('data-floating');
    const before = await cardBottom(a);
    expect(before).toBeGreaterThan(KEYBOARD_TOP - 24);
    expect(before).toBeLessThanOrEqual(KEYBOARD_TOP);
    await ctx.close();
  },
);

test(
  'phone: a resize that changes nothing leaves the floating card on the coming keyboard',
  { tag: '@visual' },
  async ({ browser }) => {
    const ctx = await browser.newContext({
      ...withMotion,
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: H },
    });
    const a = await ctx.newPage();
    await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
    await setUp(a, `e2e-floating-keyboard-noop-${Date.now()}`, async (s) => {
      await s.tasks(
        s.inbox,
        Array.from({ length: 40 }, (_, i) => ({ title: `Task ${i + 1}` })),
      );
      // Sorted by title: + can't write the new task where it goes, so its card floats (in a list in
      // its own order, it opens in place at the end when that's in view, ZxXsCbuv).
      await s.set(s.inbox, { view: { group: 'none', sort: 'title', dir: 'asc' } });
    });
    const card = a.getByTestId('new-task-card');
    await tasks(a).filter({ hasText: 'Task 40' }).scrollIntoViewIfNeeded();
    // Where the keyboard was last time.
    await a.evaluate(
      (top) =>
        localStorage.setItem('ensydo:keyboard-resized-top', JSON.stringify({ width: 390, top })),
      KEYBOARD_TOP,
    );
    await a.getByTestId('fab-add').click();
    await expect(card).toHaveAttribute('data-floating');
    const before = await cardBottom(a);
    expect(before).toBeGreaterThan(KEYBOARD_TOP - 24);
    expect(before).toBeLessThanOrEqual(KEYBOARD_TOP);
    // Brave fires a resize with the window's size unchanged while its keyboard rises, before the
    // page resizes for it. The card stayed put: it glided down behind the keyboard and back up
    // once the page had resized (a flaky gate on CI's emulator, LSwyUVvL).
    await a.evaluate(() => dispatchEvent(new Event('resize')));
    await a.waitForTimeout(400);
    expect(Math.abs((await cardBottom(a)) - before)).toBeLessThan(2);
    await keyboard(a, true);
    await a.waitForTimeout(400);
    expect(Math.abs((await cardBottom(a)) - before)).toBeLessThan(2);
    await ctx.close();
  },
);
