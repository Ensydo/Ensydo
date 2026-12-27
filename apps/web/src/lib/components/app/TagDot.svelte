<script lang="ts">
  import { app } from '#lib/app.svelte.js';
  import { colorBg } from '#lib/colors.js';
  import { cn } from '#lib/utils.js';

  /** A tag's colour as a dot: which tag it is. The tag icon means tags in general. */
  let {
    tag,
    row = false,
  }: { tag: string; /** In a menu's row, in its icon's place */ row?: boolean } = $props();
</script>

<span class={cn('grid shrink-0 place-items-center', row && 'size-4.5')} aria-hidden="true">
  <span
    class={cn('rounded-full', row ? 'size-2.5' : 'size-2', colorBg(app.tagColor(tag)))}
    data-testid="tag-dot"
  ></span>
</span>
