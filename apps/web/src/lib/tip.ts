import { isApple } from '#lib/ui.svelte.js';

/** The modifier key of shortcuts on this device: ⌘ on Apple devices, Ctrl elsewhere. */
export const mod = isApple ? '⌘' : 'Ctrl';

/**
 * Gives an element an in-app tooltip (shown by `TipHost`, instead of the browser's `title`).
 * Spread it on the element: `<button {...tip(m.create_task(), 'N')}>`. `keys` is the shortcut, shown as
 * key chips: one key, or several pressed together (`[mod, 'K']`). `side` is where the tooltip opens
 * (above by default). Nothing without a label.
 */
export function tip(
  label: string | undefined | null,
  keys?: string | string[],
  side?: 'top' | 'right' | 'bottom' | 'left',
): Record<string, string> {
  if (!label) return {};
  const list = typeof keys === 'string' ? [keys] : (keys ?? []);
  return {
    'data-tip': label,
    ...(list.length && { 'data-tip-keys': list.join(' ') }),
    ...(side && { 'data-tip-side': side }),
  };
}
