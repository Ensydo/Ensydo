<script lang="ts">
  import { colorBg } from '#lib/colors.js';
  import ListIcon from './ListIcon.svelte';
  import { cn } from '#lib/utils.js';

  /**
   * An area's icon: its icon on a square in its colour (q3: A), white from 2:1 like other marks
   * on a fill (`text-tint-on`; near black on the lightest: yellow, lime, and teal in dark mode).
   */
  let {
    area,
    size = 'sm',
  }: { area: { icon: string | null; color: string | null }; size?: 'sm' | 'md' | 'lg' } = $props();
</script>

<span
  class={cn(
    'inline-flex shrink-0 items-center justify-center',
    area.color ? `${colorBg(area.color)} text-tint-on` : 'bg-foreground/80 text-background',
    size === 'sm' && 'size-5 rounded-sm',
    size === 'md' && 'size-7 rounded-control',
    size === 'lg' && 'size-9 rounded-control',
  )}
  data-testid="area-icon"
>
  <ListIcon
    list={{ icon: area.icon, color: null, inbox: false }}
    class={cn(
      'text-current',
      size === 'sm' && 'size-3!',
      size === 'md' && 'size-4!',
      size === 'lg' && 'size-5!',
    )}
  />
</span>
