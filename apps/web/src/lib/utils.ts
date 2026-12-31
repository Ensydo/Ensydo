import { createCn } from 'cn/config';

/** clsx + tailwind-merge, knowing our tokens (layout.css, kit.css) */
/** Our token names for class merging: rounded-pill beats rounded-md, text-row is a size (else it
 * would drop text-muted-foreground as another colour), h-11 beats h-control (kit.css "Control
 * sizes"). Shared by `cn` and `tv` (lib/tv.ts). */
export const mergeTheme = {
  radius: ['control', 'surface', 'sheet', 'pill', 'check', 'page', 'inherit', 'tick'],
  spacing: [
    'control',
    'control-xs',
    'control-sm',
    'control-lg',
    'control-bar',
    'control-icon',
    'section-icon',
    'section-mark',
    'safe-top',
    'safe-bottom',
    'safe-left',
    'safe-right',
    'nav-room',
    'view-start',
    'view-end',
    'view-bar-start',
    'view-bar-end',
    'view-bar-end-room',
    'view-rows-start',
    'view-rows-end',
    'tick',
    'check-line',
    'bar-thin',
    'event-phone',
    'menu',
    'menu-full',
    'popover',
    'dialog',
    'dialog-tall',
    'dialog-full',
    'dialog-steps',
    // pb-safe-5, pt-safe-or-4 (kit.css "Edges of the screen and page")
    (value: string) => /^safe(-or)?-\d+$/.test(value),
  ],
  text: ['row', 'row-meta', 'body', 'check', 'section', 'meta', 'micro', 'tiny', 'initials'],
  leading: ['event', 'event-phone'],
  color: [
    'success',
    'warning',
    'info',
    'today',
    'inbox',
    'subtle-foreground',
    'other-month',
    'fill-quiet',
    'outline',
    'state',
    'state-foreground',
    'primary-hover',
    'selection',
    'highlight',
    'destructive-soft',
    'scrim',
    'segment-on',
  ],
};

/** Widths, which would read as colours (border-mark, like border-state) */
export const mergeWidths = {
  'border-w': [{ border: ['mark'] }],
  'ring-w': [{ ring: ['mark'] }],
  'stroke-w': [{ stroke: ['bold'] }],
};

export const cn = createCn({ extend: { theme: mergeTheme, classGroups: mergeWidths } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WithoutChild<T> = T extends { child?: any } ? Omit<T, 'child'> : T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WithoutChildren<T> = T extends { children?: any } ? Omit<T, 'children'> : T;
export type WithoutChildrenOrChild<T> = WithoutChildren<WithoutChild<T>>;
export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null };

/**
 * A full-width row of the date menu (time, reminder and repeat, and the choices in their
 * panels). Taller with bigger text in the phone sheet.
 */
export function menuRow(large: boolean): string {
  return cn(
    'hover:bg-accent focus-ring flex h-control w-full shrink-0 items-center gap-2.5 rounded-md px-2 text-start text-meta active:bg-accent disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
    large && 'rounded-control text-row h-12 gap-3.5 px-3 [&_svg]:size-4.5',
  );
}
