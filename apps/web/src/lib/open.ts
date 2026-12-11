import { isNative } from './native/platform';
import { openInApp } from './task-links.svelte.js';

/**
 * Opens a link from a task: one to a task or list of this server right here (task-links), any
 * other in a new tab, or in the app the system's browser (a Custom Tab).
 */
export async function openLink(href: string) {
  if (openInApp(href)) return;
  if (!isNative) {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url: href });
}
