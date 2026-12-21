import { expect, type Page } from '@playwright/test';
import { settled, setUp, tasks, test, withMotion } from './helpers';

/**
 * Phones, cards in place and the on-screen keyboard: the page
 * resizes for the keyboard only once it's (nearly) up, so a card that waited for that was covered
 * first and rose after it, and a new task's card opened where its row goes and slid down onto it.
 * Where the keyboard ended last time is known: the card goes there as its field takes the focus.
 */

/** The phone's height with the keyboard down, and its top once it's up (px) */
const H = 800;
const KEYBOARD_TOP = 470;

const phone = async (browser: import('@playwright/test').Browser, name: string) => {
  const ctx = await browser.newContext({
    ...withMotion,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: H },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  await setUp(a, `${name}-${Date.now()}`, async (s) => {
    await s.tasks(
      s.inbox,
      ['Buy stamps', 'Post the letter', 'Call the bank'].map((title) => ({ title })),
    );
  });
  // Where the keyboard ended last time.
  await a.evaluate(
    (top) =>
      localStorage.setItem('ensydo:keyboard-resized-top', JSON.stringify({ width: 390, top })),
    KEYBOARD_TOP,
  );
  return { ctx, a };
};

/** Every drawn frame's bottom of `testId`'s card (while it's there), from now */
const sample = (a: Page, testId: string) =>
  a.evaluate((id) => {
    const w = window as unknown as { seen_: number[] };
    w.seen_ = [];
    const look = () => {
      const c = document.querySelector<HTMLElement>(`[data-testid=${id}]`);
      // (Not while it grows out of the + it was tapped on, icAxsGKK: drawn from the +'s box then,
      // its place already the one it rests in.)
      if (
        c &&
        getComputedStyle(c).visibility !== 'hidden' &&
        !document.querySelector('[data-plus-ghost]')
      )
        w.seen_.push(c.getBoundingClientRect().bottom);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, testId);

const bottom = async (a: Page, testId: string) => {
  const b = (await a.getByTestId(testId).boundingBox())!;
  return b.y + b.height;
};

/** The page resized for the keyboard (app.html's `interactive-widget=resizes-content`) */
const keyboardUp = (a: Page) => a.setViewportSize({ width: 390, height: KEYBOARD_TOP });

test(
  "phone: a new task's card opens on the coming keyboard and doesn't move",
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-inline-kb-new');
    await sample(a, 'new-task-card');
    await a.getByTestId('fab-add').tap();
    const card = a.getByTestId('new-task-card');
    await expect(card).toBeVisible();
    await a.waitForTimeout(700);
    // (Frames count from the end of the grow out of the +, whose stand-in goes when its animation
    // has finished on the main thread: on a busy runner that left 1–3 of the 700 ms, VZbYkqFI.
    // Watched up to the 4th, however long the grow took, and no further: with no keyboard ever
    // coming, the card leaves its place once the focus's stand-in goes, 2 s after the tap.)
    const frames = await a.evaluate(
      () =>
        new Promise<number[]>((done) => {
          const w = window as unknown as { seen_: number[] };
          const check = () =>
            w.seen_.length > 3 ? done([...w.seen_]) : requestAnimationFrame(check);
          check();
        }),
    );
    // From its first frame on: right above where the keyboard will start, never anywhere else.
    const at = `frames ${frames.map(Math.round).join(' ')}`;
    expect(frames[0]!, at).toBeGreaterThan(KEYBOARD_TOP - 24);
    expect(frames[0]!, at).toBeLessThanOrEqual(KEYBOARD_TOP);
    expect(Math.max(...frames) - Math.min(...frames), at).toBeLessThan(2);
    // The keyboard up: it stays.
    await keyboardUp(a);
    await a.waitForTimeout(500);
    expect(Math.abs((await bottom(a, 'new-task-card')) - frames[0]!)).toBeLessThan(2);
    await ctx.close();
  },
);

test(
  "phone: an open task's card goes onto the keyboard as its field takes the focus",
  { tag: '@visual' },
  async ({ browser }) => {
    const { ctx, a } = await phone(browser, 'e2e-inline-kb-edit');
    await tasks(a).filter({ hasText: 'Buy stamps' }).getByTestId('task-title').tap();
    const card = a.getByTestId('inline-detail');
    await expect(card).toBeVisible();
    await a.waitForTimeout(800);
    // Opened over its row, near the list's top, without the keyboard.
    expect(await bottom(a, 'inline-detail')).toBeLessThan(KEYBOARD_TOP - 60);

    await card.locator('[data-detail-title]').tap();
    // Before the page has resized: already on its way to where the keyboard will start, and there.
    await expect
      .poll(() => bottom(a, 'inline-detail'), { timeout: 900 })
      .toBeGreaterThan(KEYBOARD_TOP - 24);
    // (Where it ends: the poll can catch it in its last frames, a px or two short.)
    await settled(a);
    const there = await bottom(a, 'inline-detail');
    expect(there).toBeLessThanOrEqual(KEYBOARD_TOP);
    // The keyboard up: it stays.
    await keyboardUp(a);
    await a.waitForTimeout(500);
    expect(Math.abs((await bottom(a, 'inline-detail')) - there)).toBeLessThan(2);
    await ctx.close();
  },
);
