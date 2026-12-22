import type { Plugin } from 'vite';

/** An icon as its component in @lucide/svelte holds it (`__iconData`) */
type IconData = {
  name: string;
  size: number;
  aliases?: string[];
  node: [tag: string, attributes: Record<string, string | number>][];
};

const attributes = new URL('../src/lib/icon-attributes.ts', import.meta.url).pathname;
const escape = (value: string | number) =>
  String(value).replace(/[&"<{]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The source of an icon's component in @lucide/svelte with its shapes as plain markup, or null if
 * it isn't one this knows (it stays as it is then).
 */
export function staticIcon(code: string): string | null {
  const json = /export const __iconData = (\{.*\});/.exec(code)?.[1];
  if (!json || !code.includes('<Icon {...props} icon={__iconData} />')) return null;
  const { name, size, aliases = [], node } = JSON.parse(json) as IconData;
  if (size !== 24 || node.some((shape) => shape.length !== 2)) return null;
  const classes = ['lucide', ...[name, ...aliases].map((n) => `lucide-${n}`), 'lucide-icon'];
  const shapes = node.map(
    ([tag, attrs]) =>
      `<${tag} ${Object.entries(attrs)
        .map(([key, value]) => `${key}="${escape(value)}"`)
        .join(' ')} />`,
  );
  return `<script module lang="ts">
export const __iconData = ${json};
export const __iconNode = __iconData.node;
</script>
<script lang="ts">
import { iconAttributes } from ${JSON.stringify(attributes)};
const props = $props();
</script>
<svg {...iconAttributes(props, ${JSON.stringify(classes.join(' '))})}>${shapes.join('')}{@render props.children?.()}</svg>
`;
}

/**
 * Lucide's icons as plain markup. Its components build each shape of an icon at runtime (an
 * `{#each}` of `<svelte:element>`s with spread attributes): a task's row has four or five icons,
 * and they took 40 % of the time to build it. As markup the browser copies them in one go, about
 * four times as fast (TvcCSzE8). The app's own pages only change in speed: the same elements,
 * attributes and classes (static-icons.test.ts). Not taken over: `absoluteStrokeWidth`,
 * `nonScalingStroke` and Lucide's context, which the app doesn't use.
 */
export function staticIcons(): Plugin {
  return {
    name: 'static-icons',
    enforce: 'pre',
    transform: {
      filter: { id: /@lucide[\\/]svelte[\\/]dist[\\/]icons[\\/][\w-]+\.svelte(?:\?v=\w+)?$/ },
      handler(code) {
        const markup = staticIcon(code);
        return markup === null ? undefined : { code: markup, map: null };
      },
    },
  };
}
