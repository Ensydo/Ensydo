import { desktop } from './desktop';

/** Opens a page in the system browser from the desktop app, else in a new tab. */
export async function openExternal(url: string): Promise<void> {
  if (desktop) return desktop.openExternal(url);
  window.open(url, '_blank', 'noopener');
}
