import { untrack } from 'svelte';
import { afterFirstFrame, whenIdle } from './calm';

/**
 * A value for something kept built but hidden (the phone bar's cards, MobileNavMenu's `built`):
 * the live one while it's shown, and while it's hidden the last one, brought up to date when the
 * app is idle. What the hidden part works out from it then runs neither in a tap (a check-off
 * worked out Go to's recent tasks from the whole list, unseen: zQK6zDIE) nor in the tap that shows
 * it, unless that one comes before the app was idle. Call it while a component is set up.
 */
export function resting<T>(live: () => T, shown: () => boolean): { readonly current: T } {
  let kept = $state.raw(untrack(live));
  $effect(() => {
    const now = live();
    // (Kept up while shown, so hiding it changes nothing.)
    if (shown()) {
      kept = now;
      return;
    }
    if (untrack(() => kept) === now) return;
    let gone = false;
    // (The frame first: the browser may be idle between a change and the frame that draws it.)
    void afterFirstFrame(() => {
      if (gone) return;
      whenIdle(() => {
        if (!gone) kept = now;
      });
    });
    return () => (gone = true);
  });
  const current = $derived(shown() ? live() : kept);
  return {
    get current() {
      return current;
    },
  };
}
