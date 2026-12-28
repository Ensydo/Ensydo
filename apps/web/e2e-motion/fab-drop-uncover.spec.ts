/**
 * + let go into the list while its outline still glides to its spot, on a busy phone (xDzlhfj8): the
 * outline uncovers its edges to the card's width as it goes (a clip of its own, add-drag's
 * `ghostOut`), and the glide ends meanwhile. The runtime's `end` check took the edge uncovered in
 * one late frame for the glide jumping sideways. What it's there for it still reports: the
 * outline put elsewhere as its glide ends.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

type Report = { rule: string; what: string; detail: string };
type W = Window & { __motionViolations?: Report[]; __late?: number; __cut?: number[] };

for (const jump of [false, true])
  test(`phone: + dropped mid-glide on a busy page${jump ? ', its outline put elsewhere: reported' : ' is no jump'}`, async ({
    page,
  }) => {
    const stage = await openStage(page, 'phone-fab-sections');
    const fab = (await page.getByTestId('fab-add').boundingBox())!;
    const [x, y] = [fab.x + fab.width / 2, fab.y + fab.height / 2];
    await page.evaluate((jump) => {
      const w = window as W;
      w.__motionViolations = [];
      const observer = new MutationObserver(() => {
        const ghost = document.querySelector<HTMLElement>('[data-probe=add-ghost][data-landing]');
        if (!ghost) return;
        observer.disconnect();
        // Both animations as good as stand still (below), two frames are drawn, then the next one
        // shows what a late one would: the glide over, the edges uncovered part of the way.
        const glide = ghost.getAnimations().find((a) => a.id === 'motion-runtime');
        if (!glide) return;
        const end = Number(glide.effect!.getComputedTiming().endTime);
        w.__late = end - Number(glide.currentTime);
        glide.currentTime = end - 60;
        if (jump) void glide.finished.then(() => (ghost.style.marginTop = '12px'));
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const cut = () => parseFloat(getComputedStyle(ghost).clipPath.split(' ')[1] ?? '0');
            w.__cut = [cut()];
            for (const a of ghost.getAnimations()) if (a !== glide) a.currentTime = 100;
            glide.finish();
            requestAnimationFrame(() => {
              w.__cut!.push(cut());
              // (And on to its end, a frame later, once the check has looked.)
              requestAnimationFrame(() => {
                for (const a of ghost.getAnimations()) a.playbackRate = 1;
              });
            });
          }),
        );
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributeFilter: ['data-landing'],
      });
    }, jump);
    const finger = await stage.finger();
    await finger.down(x, y);
    for (let k = 1; k <= 12; k++) await finger.move(x, y - k * 16);
    await page.waitForTimeout(400);
    // (What moves it from here on stands still until the late frame, however busy the runner is.)
    await page.evaluate(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (this: Element, ...args: Parameters<typeof animate>) {
        const a = animate.apply(this, args);
        if (this.matches('[data-probe=add-ghost]')) a.playbackRate = 0.001;
        return a;
      };
    });
    // On to another spot, and let go as the outline sets off (no frame waited for between).
    const moved = finger.move(x, y - 12 * 16 - 60);
    await finger.up();
    await moved;
    await stage.settled();
    const { late, cut, ends } = await page.evaluate(() => {
      const w = window as W;
      return {
        late: w.__late,
        cut: w.__cut!,
        ends: w.__motionViolations!.filter((v) => v.rule === 'end').map((v) => v.detail),
      };
    });
    expect(late, 'the glide still on its way as + was let go').toBeGreaterThan(0);
    expect(cut[0]! - cut[1]!, 'px of its edge uncovered in the late frame').toBeGreaterThan(3);
    if (jump) {
      expect(ends).toHaveLength(1);
      expect(ends[0]).toContain('12 px from where it ended');
      await page.evaluate(() => ((window as W).__motionViolations = []));
    } else expect(ends).toEqual([]);
  });
