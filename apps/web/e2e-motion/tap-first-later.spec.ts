/**
 * What a tap leaves for after its first frame (docs/development.md#a-tap-does-only-its-first-frame,
 * rule 1; 6qxV6akX): read in that frame's callbacks, before it's drawn, once the tap's own work is
 * done, and again once everything has settled.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { DESKTOP, openStage, PHONE } from './stage';
import type { MotionAction } from '../src/lib/motion-lab/scenarios';

/**
 * Does `action` with real input and returns `look()` as it was in the first frame's callbacks
 * after that input (the first `requestAnimationFrame` asked for as the click or key comes in)
 */
async function inFirstFrame<T>(
  stage: Awaited<ReturnType<typeof openStage>>,
  action: MotionAction,
  look: () => T,
): Promise<T> {
  const page: Page = stage.page;
  await page.evaluate((src) => {
    const w = window as unknown as { __later?: Promise<unknown> };
    const read = new Function(`return (${src})()`) as () => unknown;
    w.__later = new Promise((resolve) => {
      // (As the hot-path guard: a click, not its pointerdown, a frame may come between them.)
      const types = ['click', 'keydown'];
      const off = () => types.forEach((t) => removeEventListener(t, on, true));
      const on = () => {
        off();
        requestAnimationFrame(() => resolve(read()));
      };
      types.forEach((t) => addEventListener(t, on, true));
    });
  }, look.toString());
  await stage.act(action);
  return (await page.evaluate(
    () => (window as unknown as { __later: Promise<unknown> }).__later,
  )) as T;
}

test.describe('desktop', () => {
  test.use(DESKTOP);

  test("another list: its notes' editor comes after the first frame, their text in it", async ({
    page,
  }) => {
    const stage = await openStage(page, 'list-switch');
    const editor = () => !!document.querySelector('[data-testid=list-notes] .ProseMirror');
    const shown = () => !!document.querySelector('[data-testid=list-notes] .tiptap');
    expect(
      await inFirstFrame(stage, 'sidebar-list', () => ({
        editor: !!document.querySelector('[data-testid=list-notes] .ProseMirror'),
        shown: !!document.querySelector('[data-testid=list-notes] .tiptap'),
      })),
    ).toEqual({ editor: false, shown: true });
    await stage.settled();
    await expect.poll(() => page.evaluate(editor)).toBe(true);
    expect(await page.evaluate(shown)).toBe(true);
  });
});

test.describe('phone', () => {
  test.use(PHONE);

  test("the date panel's days are plain cells, not a component each", async ({ page }) => {
    const stage = await openStage(page, 'phone-due-panels');
    await stage.act('open');
    await stage.settled();
    await stage.act('due-open');
    await stage.settled();
    const days = page.getByTestId('calendar-days');
    await expect(days.locator('[data-bits-day]')).toHaveCount(42);
    // (bits-ui's Calendar.Cell and .Day mark theirs so; the Root's keys go by data-bits-day.)
    await expect(days.locator('[data-calendar-cell], [data-calendar-day]')).toHaveCount(0);
  });
});
