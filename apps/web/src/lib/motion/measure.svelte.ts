/**
 * Measuring for a card motion: what a row needs drawn in full before it animates.
 * Split out of motion.svelte.ts.
 */
import type { TransitionConfig } from 'svelte/transition';
import { slowed } from '#lib/animation-speed.js';
import { clampSoon } from '#lib/title-clamp.js';
import { drawnUntilAway } from '#lib/near.js';

/**
 * Rows skip drawing what's in them while out of sight (layout.css, content-visibility), and a row
 * just added hasn't been drawn yet: its height is a placeholder's. One about to animate is drawn
 * in full first, or it slides to the placeholder's height and snaps to its own at the end. Call
 * before the transition measures it; `config` is that transition.
 */
export function drawn(node: Element) {
  const el = node as HTMLElement;
  el.style.contentVisibility = 'visible';
  // (Its title cut as it will be: measured whole, it was cut a frame later. Cut before the frame
  // with the other rows drawn in this task, all measured, then all cut (title-clamp.ts
  // `clampSoon`), if it's there already, else as it's attached: `data-clamp-now`.)
  el.setAttribute('data-clamp-now', '');
  clampSoon(el);
  return <T extends TransitionConfig>(config: T): T => {
    const ms = (config.delay ?? 0) + (config.duration ?? 0);
    setTimeout(
      () => {
        // (Skipped again only once it's out of sight: lib/near.ts.)
        drawnUntilAway(el);
        el.removeAttribute('data-clamp-now');
      },
      slowed(ms + 50),
    );
    return config;
  };
}
