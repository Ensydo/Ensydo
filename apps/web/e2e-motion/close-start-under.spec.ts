/**
 * A close's first frame drawn before its animations are applied shows where the close starts, not
 * where it ends (aLvmUDUP). A phone drew a tap-outside close's first two frames at the close's end
 * (the card cut to its row's strip, the row's title and details copies at full opacity, the row
 * lit), then the open card again, and the close played from there: the browser applies new
 * animations a frame or more after the one they're made in when that frame brings new layers, and
 * the motion runtime writes each part's end state under its animation (docs/motion.md).
 *
 * Desktop Chromium applies them in time, so here they're held back the way the phone did: every
 * animation made from the tap on draws nothing (its effect swapped for an empty one before the next frame) and
 * isn't `ready` until let go. A screenshot then is what that frame shows; it must be the open card
 * as it was before the tap (startUnder, motion/runtime/play.ts). Then the animations are let go
 * and the close ends in its row as ever.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from './fixtures';
import { openStage, PHONE } from './stage';

test.use(PHONE);

type Held = {
  a: Animation;
  effect: AnimationEffect | null;
  /** Where it was when it was taken off */
  at: CSSNumberish | null;
  go: () => void;
};
type W = Window & { __holdAnims?: boolean; __held?: Held[]; __letGo?: () => void };

/** In the page before the app: animations made while `__holdAnims` is on are held back */
function holdBack() {
  const w = window as W;
  w.__held = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
    const a = animate.apply(this, args);
    if (!w.__holdAnims) return a;
    let go!: () => void;
    const ready = new Promise<Animation>((r) => (go = () => r(a)));
    Object.defineProperty(a, 'ready', { get: () => ready, configurable: true });
    const held: Held = { a, effect: null, at: null, go };
    w.__held!.push(held);
    // (Taken off before the next frame, not here: whoever made it reads it in the same task.)
    requestAnimationFrame(() => {
      if (!w.__holdAnims) return;
      held.effect = a.effect;
      held.at = a.currentTime;
      // (Nothing drawn, and not over before it's let go: an animation without an effect would end
      // at once, and with its own length the close was done, its card gone, by the time a busy
      // runner took the screenshot, xDzlhfj8.)
      a.effect = new KeyframeEffect(null, [], { ...a.effect?.getTiming(), duration: 1e6 });
    });
    return a;
  };
  w.__letGo = () => {
    w.__holdAnims = false;
    for (const h of w.__held!.splice(0)) {
      if (h.effect) {
        h.a.effect = h.effect;
        h.a.currentTime = h.at;
      }
      h.go();
    }
  };
}

/** Share of pixels in `box` that differ by more than a little between two PNGs (in the page) */
async function differs(
  page: import('@playwright/test').Page,
  a: Buffer,
  b: Buffer,
  box: { x: number; y: number; width: number; height: number },
) {
  return page.evaluate(
    async ({ a, b, box }) => {
      const read = async (data: string) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const c = document.createElement('canvas');
        [c.width, c.height] = [img.width, img.height];
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const k = img.width / innerWidth;
        return g.getImageData(
          Math.round(box.x * k),
          Math.round(box.y * k),
          Math.round(box.width * k),
          Math.round(box.height * k),
        ).data;
      };
      const [p, q] = [await read(a), await read(b)];
      let off = 0;
      for (let i = 0; i < p.length; i += 4)
        if (
          Math.abs(p[i]! - q[i]!) +
            Math.abs(p[i + 1]! - q[i + 1]!) +
            Math.abs(p[i + 2]! - q[i + 2]!) >
          48
        )
          off++;
      return off / (p.length / 4);
    },
    { a: a.toString('base64'), b: b.toString('base64'), box },
  );
}

for (const scenario of ['path-loose-close', 'path-long-middle']) {
  test(`${scenario}: a close drawn before its animations run shows the open card`, async ({
    page,
  }) => {
    const stage = await openStage(page, scenario, { init: holdBack });
    for (const round of [1, 2]) {
      await stage.act('open');
      await stage.settled();
      await page.waitForTimeout(300);
      const box = (await page.locator('[data-float-card]').boundingBox())!;
      const open = await page.screenshot();
      await page.evaluate(() => ((window as W).__holdAnims = true));
      await stage.act('close-outside');
      // (Its animations made and taken off, two frames drawn without them)
      await page.waitForFunction(() => {
        const held = (window as W).__held!;
        return held.some((h) => h.effect !== null);
      });
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      const early = await page.screenshot();
      await page.evaluate(() => (window as W).__letGo!());
      await stage.settled();
      // (Down to the phone's bar and its +: they come back as the card goes, a motion of their own)
      const below = await page.evaluate(() =>
        Math.min(
          ...['[data-testid=nav-bar]', '[data-testid=fab-add]'].map(
            (q) => document.querySelector(q)?.getBoundingClientRect().top ?? Infinity,
          ),
        ),
      );
      box.height = Math.min(box.height, below - box.y);
      const off = await differs(page, open, early, box);
      const shots = process.env.CLOSE_SHOTS;
      if (shots) {
        mkdirSync(shots, { recursive: true });
        writeFileSync(`${shots}/${scenario}-${round}-open.png`, open);
        writeFileSync(`${shots}/${scenario}-${round}-early.png`, early);
        console.log(
          `${scenario} close ${round}: ${(off * 100).toFixed(1)}% off, box ${JSON.stringify(box)}`,
        );
      }
      test.info().annotations.push({
        type: `round ${round}`,
        description: `${(off * 100).toFixed(1)}% off`,
      });
      expect(
        off,
        `close ${round}: the frame before its animations run is the open card`,
      ).toBeLessThan(0.02);
      // (It ends in its row as ever)
      await expect(page.locator('[data-float-card]')).toHaveCount(0);
    }
  });
}
