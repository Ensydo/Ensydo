/**
 * Part of `pnpm motion:check`: Browse's card and its items move as one, however it closes
 * (n16jmtsq). The card's top edge is a clip on the bar's surface, its items a layer that rides
 * with it; the probe sees neither (the surface's box doesn't change), so this reads both on every
 * frame. Two jumps it caught: let go after a pull down, the card was held at its full height (an
 * empty card above its items, which closed from where the finger left them); closed from its tall
 * height, the items dropped by what the lists' box lost, in the close's first frame.
 */
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';
import type { MotionAction } from '../src/lib/motion-lab/scenarios';

test.use({ ...PHONE, channel: 'chromium' });

/** The card's top edge and its items' layer's on the screen (px), on one frame */
type Frame = { card: number; items: number };

const paths: { name: string; before: MotionAction[]; act: MotionAction }[] = [
  { name: 'closed by its button', before: [], act: 'menu-again' },
  { name: 'closed from its tall height', before: ['menu-grow'], act: 'menu-again' },
  { name: 'pulled down and let go: it closes', before: [], act: 'menu-pull' },
  { name: 'pulled down a little: it springs back', before: [], act: 'menu-pull-back' },
  { name: 'grown to its tall height', before: [], act: 'menu-grow' },
];

for (const path of paths) {
  test(`phone: Browse's items ride with its top edge, ${path.name}`, async ({ page }) => {
    const stage = await openStage(page, 'phone-menus');
    await stage.act('menu-places');
    await stage.settled();
    for (const a of path.before) {
      await stage.act(a);
      await stage.settled();
    }
    const stop = await stage.watch((): Frame | null => {
      const edge = document.querySelector<HTMLElement>('[data-testid=nav-bar] .pill-edge');
      const slide = document.querySelector<HTMLElement>('[data-testid=nav-slide]');
      if (!edge || !slide) return null;
      const m = getComputedStyle(edge).clipPath.match(/inset\(([^)]*?)(?: round|\))/);
      const top = parseFloat((m?.[1] ?? '0').split(' ')[0]!);
      // (Its items gone, faded out: nothing left to ride with)
      if (Number(getComputedStyle(slide.parentElement!).opacity) < 0.05) return null;
      return {
        card: edge.getBoundingClientRect().top + top,
        items: slide.getBoundingClientRect().top,
      };
    });
    const rest = await page.evaluate(() => {
      const edge = document.querySelector<HTMLElement>('[data-testid=nav-bar] .pill-edge')!;
      const m = getComputedStyle(edge).clipPath.match(/inset\(([^)]*?)(?: round|\))/);
      const top = parseFloat((m?.[1] ?? '0').split(' ')[0]!);
      const slide = document.querySelector<HTMLElement>('[data-testid=nav-slide]')!;
      return slide.getBoundingClientRect().top - (edge.getBoundingClientRect().top + top);
    });
    await stage.act(path.act);
    await stage.settled();
    const frames = (await stop()).filter((f): f is Frame => !!f);
    expect(frames.length, 'frames recorded').toBeGreaterThan(5);
    // The card moved at all (else this checked nothing)
    const tops = frames.map((f) => f.card);
    expect(Math.max(...tops) - Math.min(...tops), 'how far the card moved (px)').toBeGreaterThan(
      20,
    );
    const off = frames.map((f) => Math.round(Math.abs(f.items - f.card - rest)));
    expect(Math.max(...off), "the items off the card's top edge, worst frame (px)").toBeLessThan(2);
  });
}
