<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    inset,
    current = false,
    tone,
    variant = 'default',
    onpointerleave,
    ...restProps
  }: DropdownMenuPrimitive.ItemProps & {
    inset?: boolean;
    /** The one you're at (a page's section) */
    current?: boolean;
    /** `accent`: the one to notice; `muted`: said quietly */
    tone?: 'accent' | 'muted';
    variant?: 'default' | 'destructive';
  } = $props();

  /**
   * The mouse leaving an item focuses its menu (bits-ui): not once the item opened something that
   * took the focus (a new list's name, while this menu fades out under the mouse). The event can't
   * be cancelled, so the focus is handed back right away.
   */
  function leave(e: PointerEvent & { currentTarget: HTMLDivElement }) {
    onpointerleave?.(e);
    const menu = e.currentTarget.closest('[role=menu]');
    const focused = document.activeElement;
    if (!menu || !(focused instanceof HTMLElement) || menu.contains(focused)) return;
    if (focused === document.body) return;
    queueMicrotask(() => {
      if (menu.contains(document.activeElement)) focused.focus({ preventScroll: true });
    });
  }
</script>

<DropdownMenuPrimitive.Item
  bind:ref
  data-slot="dropdown-menu-item"
  data-inset={inset}
  data-variant={variant}
  class={cn(
    "focus:bg-accent focus:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:focus:text-destructive data-[variant=destructive]:*:[svg]:text-destructive not-data-[variant=destructive]:focus:[&_*]:text-accent-foreground gap-2 rounded-md px-2 py-1.5 text-sm min-h-control pointer-coarse:text-row data-inset:pl-9 [&_svg:not([class*='size-'])]:size-4 group/dropdown-menu-item relative flex cursor-pointer items-center outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
    current && 'font-medium',
    tone === 'accent' &&
      'text-primary-text focus:text-primary-text [&_svg]:text-primary-text',
    tone === 'muted' && 'text-muted-foreground',
    className,
  )}
  {...restProps}
  onpointerleave={leave}
/>
