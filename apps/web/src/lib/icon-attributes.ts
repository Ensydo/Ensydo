import type { ClassValue } from 'svelte/elements';

/** What an icon component takes: Lucide's own props, and any attribute of its `<svg>` */
type IconProps = {
  color?: string;
  size?: number | string;
  width?: number | string;
  height?: number | string;
  strokeWidth?: number | string;
  class?: ClassValue;
  children?: unknown;
} & Record<string, unknown>;

/** An attribute that names the icon for a screen reader (Lucide's hasA11yProp) */
const naming = (key: string) => key === 'role' || key === 'title' || key.startsWith('aria-');

/**
 * The attributes of an icon's `<svg>`, as Lucide's own `Icon` gives them: hidden from screen
 * readers unless something names it, `classes` before the caller's. For the icons
 * dev/static-icons.ts turns into plain markup.
 */
export function iconAttributes(props: IconProps, classes: string): Record<string, unknown> {
  const {
    color,
    size,
    width,
    height,
    strokeWidth,
    class: own,
    // (Rendered by the icon, not an attribute.)
    children: _children,
    ...rest
  } = props;
  const named = Object.entries(rest).some(([key, value]) => value != null && naming(key));
  return {
    xmlns: 'http://www.w3.org/2000/svg',
    width: width ?? size ?? 24,
    height: height ?? size ?? 24,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color ?? 'currentColor',
    'stroke-width': strokeWidth ?? 2,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    ...(named ? {} : { 'aria-hidden': 'true' }),
    ...rest,
    class: [classes, own],
  };
}
