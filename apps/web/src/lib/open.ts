import { openInApp } from './task-links.svelte.js';

/**
 * Opens a link from a task: one to a task or list of this server right here (task-links), any
 * other in a new tab.
 */
export function openLink(href: string) {
  if (openInApp(href)) return;
  window.open(href, '_blank', 'noopener,noreferrer');
}
