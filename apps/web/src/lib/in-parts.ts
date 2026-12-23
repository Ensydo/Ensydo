import { afterFirstFrame } from './calm';

/** Records per part: about 10 ms on a slow computer */
export const PART = 100;

/**
 * `fn` over `items` in parts of `PART`, each after the next frame is drawn: for work on what a
 * sync brought that isn't on screen yet (who did what, for a notification). After hours away
 * that's a thousand records at once, which held up the very frame that shows them (zQK6zDIE).
 * A hidden page draws no frames (and slows its timers down): nothing waits there.
 */
export async function inParts<T, R>(items: T[], fn: (part: T[]) => R[]): Promise<R[]> {
  const out: R[] = [];
  for (let at = 0; at < items.length; at += PART) {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible')
      await afterFirstFrame();
    out.push(...fn(items.slice(at, at + PART)));
  }
  return out;
}
