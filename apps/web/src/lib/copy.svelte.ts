import { feedback } from './feedback.svelte';
import { m } from './i18n';

/** How long a menu item says Copied before its menu closes */
const SAY_MS = 700;

/** The link a menu item just copied: that item says Copied for a moment. */
export const copied = $state({ url: null as string | null });

/**
 * Puts text on the clipboard. `navigator.clipboard` only exists in a secure context, so on a
 * self-hosted server without HTTPS this falls back to the old way: select a hidden textarea and
 * `execCommand('copy')` (P0Pms0S7). Throws when neither works.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  const focused = document.activeElement as HTMLElement | null;
  // Inside the open dialog if there is one: its focus trap would pull the focus back out.
  (focused?.closest?.('[role=dialog]') ?? document.body).append(area);
  try {
    area.select();
    if (!document.execCommand('copy')) throw new Error('copy not allowed');
  } finally {
    area.remove();
    focused?.focus?.();
  }
}

/** Copies a link; if that's not allowed, a banner says so. */
export async function copyLink(url: string) {
  try {
    await copyText(url);
    return true;
  } catch {
    feedback.warn({ key: 'copy', message: m.link_copy_failed() });
    return false;
  }
}

/**
 * From a menu item: the item says Copied, then `close` (by default the menu closes as if
 * Escape was pressed in it). The item's own select is prevented, so the menu stays meanwhile.
 */
export function copyFromMenu(e: Event, url: string, close?: () => void) {
  e.preventDefault();
  // The item that has the focus (bits-ui's select event doesn't carry the element).
  const item = document.activeElement as HTMLElement | null;
  void copyLink(url).then((ok) => {
    if (!ok) return close?.();
    copied.url = url;
    setTimeout(() => {
      copied.url = null;
      if (close) close();
      else item?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }, SAY_MS);
  });
}
