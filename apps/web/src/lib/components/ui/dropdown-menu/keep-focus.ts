/**
 * The mouse leaving an item focuses its menu (bits-ui): not once the item opened something that
 * took the focus (a new list's name, while this menu fades out under the mouse). The event can't
 * be cancelled, so the focus is handed back right away.
 */
export function keepFocus(item: Element) {
  const menu = item.closest('[role=menu]');
  const focused = document.activeElement;
  if (!menu || !(focused instanceof HTMLElement) || menu.contains(focused)) return;
  if (focused === document.body) return;
  queueMicrotask(() => {
    if (menu.contains(document.activeElement)) focused.focus({ preventScroll: true });
  });
}
