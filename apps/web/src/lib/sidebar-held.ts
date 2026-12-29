import { keyboardFocus } from './focus-modality.js';
import type { Attachment } from 'svelte/attachments';

/**
 * What holds the desktop sidebar open or lit (redesign.css), as attributes on its container
 * instead of `:has()` there (jdiErjNs): Chrome restyled the whole page, every row of a long list,
 * for such a `:has()` whenever the focus moved anywhere (opening a task focuses its title), ~1,800
 * elements several times per click (as SidebarColumn's ⋯ found before, docs/decisions.md).
 *
 * - `data-held`: something in it has the keyboard's focus (not the open list's own row; the
 *   open tool too: folded there, the switcher is hidden and the focus was lost, pozF2KcF), a row's
 *   menu is open, or the account menu is: a board slid under it stays out over the page.
 * - `data-menu-held`: a row's menu or a popup of one of its buttons is open: its colours stay as
 *   under the pointer.
 * - `data-hover`: the pointer is over it. (`:hover` in those rules had Chrome restyle all of the
 *   element the pointer came into, the whole list moving in from the sidebar.)
 */
export const sidebarHeld: Attachment<HTMLElement> = (el) => {
  const update = () => {
    const a = document.activeElement;
    const focus =
      !!a &&
      el.contains(a) &&
      keyboardFocus(a) &&
      (!a.matches('[data-active="true"], [aria-current]') || !!a.closest('[data-testid=tools]'));
    const menu = !!el.querySelector('[data-menu-open]');
    const account = !!el.querySelector('[data-testid="sidebar-account"][data-state="open"]');
    const popup = !!el.querySelector(
      '[data-state="open"]:is([aria-haspopup], [data-context-menu-trigger])',
    );
    el.toggleAttribute('data-held', focus || menu || account);
    el.toggleAttribute('data-menu-held', menu || popup);
  };
  // (After the focus has gone where it goes: during focusout it's on nothing yet.)
  const later = () => queueMicrotask(update);
  const watch = new MutationObserver(update);
  // (Rows coming and going too: one with the focus removed fires no focusout.)
  watch.observe(el, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-menu-open', 'data-state', 'data-active', 'aria-current'],
  });
  // A finger's tap keeps it as `:hover` does, until a press somewhere else.
  const enter = () => el.toggleAttribute('data-hover', true);
  const leave = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') el.removeAttribute('data-hover');
  };
  const away = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && !el.contains(e.target as Node))
      el.removeAttribute('data-hover');
  };
  el.addEventListener('focusin', update);
  el.addEventListener('focusout', later);
  el.addEventListener('pointerenter', enter);
  el.addEventListener('pointerleave', leave);
  document.addEventListener('pointerdown', away, true);
  if (el.matches(':hover')) enter();
  update();
  return () => {
    watch.disconnect();
    el.removeEventListener('focusin', update);
    el.removeEventListener('focusout', later);
    el.removeEventListener('pointerenter', enter);
    el.removeEventListener('pointerleave', leave);
    document.removeEventListener('pointerdown', away, true);
    el.removeAttribute('data-hover');
    el.removeAttribute('data-held');
    el.removeAttribute('data-menu-held');
  };
};
