import { untrack } from 'svelte';
import { ownerOf, type Target } from './play';
import { motionIn, motionOut, preset, type MotionParams } from './transitions';

/**
 * Content that stays on the page while it leaves, its leave played by the runtime, in place of
 * `{#if open}` with `out:motionOut`: Svelte pauses everything inside an outro, and a submenu's
 * bits-ui layers in a closing menu stayed on that way, its Escape layer taking the next Escape
 * (⋯ › More › Follow, then Escape kept the details open: late-edits.spec). Here bits-ui sees the
 * menu closed at once and turns its layers off, as it does for its own forceMount.
 *
 * ```svelte
 * {#if shown.shown(open)}<div {...props} {@attach shown.motion(open, () => params)}>…</div>{/if}
 * ```
 */
export function presence() {
  let phase: 'closed' | 'open' | 'leaving' = 'closed';
  /** Bumped as a leave ends, so the `{#if}` looks again */
  let left = $state(0);
  let latest: () => MotionParams = () => ({ preset: preset('fade') });
  /** The attachment for closed, and for open */
  const attachments: (((node: Element) => void) | undefined)[] = [];
  return {
    /** Whether the content is on the page: open, or leaving */
    shown(open: boolean) {
      void left;
      if (open) phase = 'open';
      else if (phase === 'open') phase = 'leaving';
      return phase !== 'closed';
    },
    /**
     * Plays it in as it opens (from where it's drawn when it comes back as it leaves), out as it
     * closes. The same attachment while `open` stays (bits-ui hands its snippet new arguments on
     * every placement; a new one would play it in again, or cut a leave short).
     */
    motion(open: boolean, params: () => MotionParams) {
      latest = params;
      return (attachments[open ? 1 : 0] ??= (node: Element) =>
        untrack(() => {
          const el = node as HTMLElement;
          if (open) {
            el.inert = false;
            motionIn(node, latest());
            return;
          }
          // (Leaving: nothing in it answers a pointer or takes the focus, so no submenu opens from
          // it. Not an inline style: bits-ui's props write the whole style attribute anew.)
          el.inert = true;
          motionOut(node, latest());
          const playing = ownerOf(node as unknown as Target)?.playing;
          const gone = () => {
            // (Only its own leave's end: back meanwhile, or that leave taken over, it stays.)
            if (phase !== 'leaving' || (playing && ownerOf(node as unknown as Target))) return;
            phase = 'closed';
            left++;
          };
          if (playing) void playing.finished.then(gone);
          else gone();
        }));
    },
  };
}
