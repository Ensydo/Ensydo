/**
 * Part of `pnpm motion:check`: + dragged by touch all over a phone's list, a few px a frame. On
 * every frame there's an outline somewhere (letting go adds the task there), except over the
 * Inbox target and the Cancel target, which show their own. Over the middle of a tall
 * row (and past the list's end, over the header) there was none, so letting go added nothing.
 */
import { byFrame } from './by-frame';
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

const lists = [
  // A long list with a two-line row
  'phone-fab-drag',
  // Sections, scrolled by the drag
  'phone-fab-sections',
  // A board's column
  'phone-board',
  // One open task and a Completed section
  'phone-check-last',
];

for (const scenario of lists)
  test(`phone: + always shows where it adds (${scenario})`, async ({ page }) => {
    const stage = await openStage(page, scenario);
    const fab = (await page.getByTestId('fab-add').boundingBox())!;
    const finger = await stage.finger();
    /** Frames with no outline, and not over the Inbox or Cancel target */
    const bare: string[] = [];
    let frames = 0;
    const at = async (x: number, y: number) => {
      await finger.move(x, y);
      frames++;
      const seen = await page.evaluate(
        ([x, y]) => {
          const near = (sel: string, pad: number) => {
            const r = document.querySelector(sel)?.getBoundingClientRect();
            return (
              !!r && x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad
            );
          };
          return {
            // (Once it's dragged: its Cancel target is there from then on.)
            dragged: !!document.querySelector('[data-testid=add-drop-cancel]'),
            ghost: !!document.querySelector('[data-probe=add-ghost]'),
            own: near('[data-add-drop=inbox]', 0) || near('[data-testid=add-drop-cancel]', 30),
          };
        },
        [x, y],
      );
      if (seen.dragged && !seen.ghost && !seen.own) bare.push(`${Math.round(x)},${Math.round(y)}`);
    };
    const [x0, y0] = [fab.x + fab.width / 2, fab.y + fab.height / 2];
    await finger.down(x0, y0);
    let [x, y] = [x0, y0];
    const to = async (tx: number, ty: number) => {
      const n = Math.ceil(Math.max(Math.abs(tx - x), Math.abs(ty - y)) / 6);
      const [fx, fy] = [x, y];
      for (let i = 1; i <= n; i++)
        await at((x = fx + ((tx - fx) * i) / n), (y = fy + ((ty - fy) * i) / n));
    };
    // Up the right side to the header, which scrolls the list back to its top; across, down the
    // left side to the bar (over the rows' middles all the way), then up the middle.
    await to(350, y0 - 120);
    await to(350, 30);
    await to(40, 30);
    await to(40, y0 - 130);
    await to(x0, y0 - 60);
    await to(x0, 200);
    await to(x0, 400);
    await finger.up();
    expect(frames).toBeGreaterThan(100);
    expect(bare, 'frames with no outline (letting go there adds nothing)').toEqual([]);
  });

test('phone: + let go over the middle of a tall row adds a task next to it', async ({ page }) => {
  // Its description's line under the title: three lines. (Since the rows' details went beside a
  // cut title, its two-line title alone is a 60 px row like a short one with details.)
  const stage = await openStage(page, 'phone-fab-drag', { listView: { notes: true } });
  const row = page.locator('main [data-testid=task]').filter({ hasText: 'Weekend market' });
  // In the screen's middle: right above the bar the + floats there since the five-tab bar
  // (eL4NR16K), its middle in the strip between the + and the Inbox target (which adds nothing).
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await stage.settled();
  const r = (await row.boundingBox())!;
  expect(r.height).toBeGreaterThan(60);
  const fab = (await page.getByTestId('fab-add').boundingBox())!;
  const finger = await stage.finger();
  const [x0, y0] = [fab.x + fab.width / 2, fab.y + fab.height / 2];
  const [x1, y1] = [r.x + r.width / 2, r.y + r.height / 2];
  await finger.down(x0, y0);
  for (let i = 1; i <= 30; i++)
    await finger.move(x0 + ((x1 - x0) * i) / 30, y0 + ((y1 - y0) * i) / 30);
  await page.waitForTimeout(400);
  await expect(page.locator('[data-probe=add-ghost]')).toBeVisible();
  await finger.up();
  // The new task's card opens in the list, where the outline was.
  await expect(page.getByTestId('new-task-card')).toBeVisible();
});

test('phone: + let go into the list keeps its outline rounded as it hands over to the card', async ({
  page,
}) => {
  // kJQrt8l7: letting go widened the outline to the card's edges and squared its corners at once,
  // while the clip that rounds them only came with the transition's keyframes (a Svelte transition
  // plays them once an empty delay animation has finished, and a phone draws frames before a new
  // animation has started on its compositor): for a frame the outline stood full width and square.
  // So what it is without its animations, its own style, is rounded from the frame it lands on.
  // (Its clip is only ever set inline; its corners aren't animated.)
  const stage = await openStage(page, 'phone-fab-drag');
  const fab = (await page.getByTestId('fab-add').boundingBox())!;
  const finger = await stage.finger();
  const [x0, y0] = [fab.x + fab.width / 2, fab.y + fab.height / 2];
  await finger.down(x0, y0);
  for (let i = 1; i <= 30; i++) await finger.move(x0 - 4 * i, y0 - 8 * i);
  await page.waitForTimeout(400);
  await expect(page.locator('[data-probe=add-ghost]')).toBeVisible();
  // Its landing goes on by the frames drawn, not by the clock: a busy runner drew two or three of
  // its 360 ms, too few to judge by. (The empty delay animation before it stays as it is.)
  await byFrame(page, '[data-probe=add-ghost]');
  // Every frame from letting go until the outline is gone: is it drawn with corners?
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { ghostFrames: string[] }).ghostFrames = seen;
    const frame = () => {
      const el = document.querySelector<HTMLElement>('[data-probe=add-ghost]');
      if (!el) return;
      const round =
        parseFloat(getComputedStyle(el).borderTopRightRadius) > 0 ||
        /round [1-9]/.test(el.style.clipPath);
      seen.push(
        `${el.dataset.landing === undefined ? 'drag' : 'landing'}:${round ? 'round' : 'square'}`,
      );
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await finger.up();
  await expect(page.getByTestId('new-task-card')).toBeVisible();
  await expect(page.locator('[data-probe=add-ghost]')).toHaveCount(0);
  const frames = await page.evaluate(
    () => (window as unknown as { ghostFrames: string[] }).ghostFrames,
  );
  // (Square first: a few frames are enough to show that one.)
  const drawn = frames.join(' ');
  expect(frames, `frames drawn square as it lands: ${drawn}`).not.toContain('landing:square');
  expect(
    frames.filter((f) => f.startsWith('landing')).length,
    `frames seen as it lands: ${drawn}`,
  ).toBeGreaterThan(3);
});
