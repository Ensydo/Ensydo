import { expect } from '@playwright/test';
import { createComment } from '@ensydo/kernel';
import { settled, setUp, tasks, test } from './helpers';

/**
 * A task opened with comments it hadn't shown yet marks them read once its card has opened, not
 * while it opens (VRJNLnt6): the write, its read-back and the redraw it brings (every list's
 * unread counts) took the opening's frames on a real phone (worst frame p90 ~100 ms). What
 * the card shows doesn't wait for it: the marks of what was new are taken as it opens.
 *
 * Seen from the row's unread count, per frame: it stays while the opening moves.
 */
// @feature:comments.unread
test('phone: a task opened with new comments marks them read once its card has opened', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
  });
  const a = await ctx.newPage();
  await a.addInitScript(() => localStorage.setItem('ensydo:phone-details', '"inline"'));
  const suffix = Math.random().toString(36).slice(2, 6);
  await setUp(a, `e2e-read-after-open-${Date.now()}-${suffix}`, async (s) => {
    await s.tasks(s.inbox, [{ title: 'Agent report' }]);
    await createComment(s.engine, s.inbox.tasks['Agent report']!, {
      body: 'Checked the build: **two** things left.',
      author: 'e2e-someone-else',
    });
  });
  const row = tasks(a).filter({ hasText: 'Agent report' });
  await expect(row.getByTestId('comment-count')).toHaveAttribute('data-unread', '1');
  await settled(a);

  // Each frame from the tap on: whether the count still says unread, and whether anything moves
  // (as calm.ts's `animationsBusyFor`: finite animations the browser runs).
  await a.evaluate(() => {
    const w = window as unknown as { frames: { unread: boolean; moving: boolean }[] };
    w.frames = [];
    const sample = () => {
      const moving = document.getAnimations().some((an) => {
        if (an.playState !== 'running' && !an.pending) return false;
        const end = an.effect?.getComputedTiming().endTime;
        return typeof end === 'number' && Number.isFinite(end);
      });
      const unread = !!document.querySelector('[data-testid=comment-count][data-unread]');
      w.frames.push({ unread, moving });
      if (w.frames.length < 600) requestAnimationFrame(sample);
    };
    addEventListener('click', () => requestAnimationFrame(sample), { once: true, capture: true });
  });
  await row.getByTestId('task-title').tap();
  await expect(a.getByTestId('inline-detail').getByTestId('comment')).toHaveCount(1);
  // Read in the end.
  await expect(row.getByTestId('comment-count')).not.toHaveAttribute('data-unread');

  const frames = await a.evaluate(
    () => (window as unknown as { frames: { unread: boolean; moving: boolean }[] }).frames,
  );
  const first = frames.findIndex((f) => f.moving);
  expect(first, 'the opening moved').toBeGreaterThanOrEqual(0);
  const end = frames.findIndex((f, i) => i > first && !f.moving);
  const opening = frames.slice(first, end < 0 ? undefined : end);
  expect(opening.length, 'frames drawn while it opened').toBeGreaterThan(2);
  expect(
    opening.filter((f) => !f.unread).length,
    `frames of the opening with the comment already marked read (of ${opening.length})`,
  ).toBe(0);
  await ctx.close();
});
