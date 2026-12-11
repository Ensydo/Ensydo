/**
 * Part of `pnpm motion:check`: Delete in the open task's ⋯ makes the card go where it is; it never
 * shrinks down into its row first (https://app.ensydo.com/t/1z9VTC32). The card over its row
 * (2c) closed into the row it rose from whatever closed it, a trashed task's too: down to the
 * row's strip at full opacity while that row was being covered away, and gone from there; on a
 * busy runner the row was gone a frame before it (motion:check `delete`, a pop;
 * https://app.ensydo.com/t/vImLf9sY).
 */
import { expect, test } from './fixtures';
import { DESKTOP, openStage } from './stage';

test.use(DESKTOP);

test('a card deleted from its ⋯ goes where it is, not down into its row', async ({ page }) => {
  const stage = await openStage(page, 'delete', { setup: true });
  await stage.act('open');
  const card = page.locator('[data-float-card][data-float-task]');
  await expect(card).toBeVisible();
  await stage.settled();
  const rec = await stage.record('delete');
  expect(rec, 'the ⋯ menu and its Delete were there').not.toBeNull();
  await expect(card).toHaveCount(0);
  const key = 'float:Greek yoghurt';
  const shown = rec!.frames.map((f) => f.boxes[key]).filter((b) => !!b && b.o >= 0.9);
  const full = Math.max(...shown.map((b) => b.h));
  // At full opacity, never squeezed toward its row's strip (under 60 % of its height). (It fades
  // where it is; a frame drawn while it rode down showed it 32–74 px of 144.)
  expect(
    shown.filter((b) => b.h < full * 0.6).map((b) => `${Math.round(b.h)} of ${Math.round(full)}`),
  ).toEqual([]);
});
