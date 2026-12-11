/**
 * Part of `pnpm motion:check`: + dragged slowly up a list with sections and back down, by touch, a
 * few px a frame as a finger does. The new task's outline goes to the spot nearest the finger: it
 * keeps close to it all the way and moves one way while the finger does (it once stuck
 * 30–80 px behind, then caught up in jumps, picked by the rows under the finger while they moved
 * aside for it).
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

test('phone: the outline of + follows a slow drag', async ({ page }) => {
  const stage = await openStage(page, 'phone-fab-sections');
  const fab = (await page.getByTestId('fab-add').boundingBox())!;
  const x = fab.x + fab.width / 2;
  const y0 = fab.y + fab.height / 2;
  const finger = await stage.finger();
  /** The outline's middle on each frame, and where the finger was */
  const frames: { finger: number; ghost: number | null }[] = [];
  const step = async (y: number) => {
    await finger.move(x, y);
    const ghost = await page.evaluate(() => {
      const r = document.querySelector('[data-probe=add-ghost]')?.getBoundingClientRect();
      return r ? r.top + r.height / 2 : null;
    });
    frames.push({ finger: y, ghost });
  };
  await finger.down(x, y0);
  let y = y0;
  while (y > 200) await step((y -= 4));
  const up = frames.length;
  while (y < y0 - 150) await step((y += 4));
  await finger.up();

  const shown = frames.filter((f) => f.ghost !== null);
  expect(shown.length).toBeGreaterThan(frames.length / 2);
  // Never far from the finger: half a row, a little more under a section's heading (its spot is
  // below it), and the glide to a new spot (eased in and out, in step with the rows: a few px more
  // behind as it starts than eased out).
  const far = shown.filter((f) => Math.abs(f.ghost! - f.finger) > 65);
  expect(far, 'frames where the outline is far from the finger').toEqual([]);
  // One way while the finger goes one way.
  const back = (from: number, to: number, dir: number) =>
    frames
      .slice(from, to)
      .map((f, i, all) =>
        i && f.ghost !== null && all[i - 1].ghost !== null
          ? (f.ghost - all[i - 1].ghost!) * dir
          : 0,
      )
      .filter((d) => d > 1);
  expect(back(0, up, 1), 'the outline moved down while the finger went up').toEqual([]);
  expect(back(up, frames.length, -1), 'the outline moved up while the finger went down').toEqual(
    [],
  );
});
