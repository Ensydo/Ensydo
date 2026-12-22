import { backAtStart, goBack } from '../back.svelte';

/**
 * Android's Back (@capacitor/app's `backButton`): Back goes back, as without a listener; with
 * nothing to go back to, a layer still open closes (lib/back.svelte.ts), else the app goes to the
 * background, as Android's own Back at an app's start does since Android 12 (no drawer:
 * j1GfkxSY), and comes back warm.
 */
export function onBackButton(canGoBack: boolean, minimize: () => void) {
  if (canGoBack) void goBack();
  else if (!backAtStart()) minimize();
}
