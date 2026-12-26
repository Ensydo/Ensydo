<script lang="ts">
  import Eye from '@lucide/svelte/icons/eye';
  import EyeOff from '@lucide/svelte/icons/eye-off';
  import Focus from '@lucide/svelte/icons/focus';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { Snippet } from 'svelte';
  import * as ContextMenu from '#lib/components/ui/context-menu/index.js';
  import { m } from '#lib/i18n.js';
  import { cn } from '#lib/utils.js';

  /**
   * A row that shows or hides something on a page: the row is the switch (the calendar review's
   * sidebar, variant A). Its icon is its only mark, as in Tasks; a
   * hidden row fades, its icon goes grey and a crossed-out eye stays at its end, so it reads
   * without colour. Alt-click shows only it; right-click (a long press on touch) has Hide/Show,
   * Show only this and Show all. An area's heading (`heading`) switches all its lists and can fold
   * them away (`onfold`). Used by the Habits sidebar and Places; the calendar's lists can take it.
   */
  let {
    shown,
    label,
    icon,
    ontoggle,
    ononly,
    onshowall,
    heading = false,
    folded,
    onfold,
    depth = 0,
    phone = false,
    class: className,
    testid,
    key,
    menu,
    solo,
    onsolo,
  }: {
    shown: boolean;
    label: string;
    icon: Snippet;
    ontoggle: () => void;
    /** Show only this (Alt-click, the menu) */
    ononly?: () => void;
    /** Show everything again (the menu, when anything is hidden) */
    onshowall?: () => void;
    /** An area's heading: bolder, switches its lists */
    heading?: boolean;
    folded?: boolean;
    onfold?: () => void;
    /** Steps in under an area's heading */
    depth?: number;
    /** Phones: taller rows */
    phone?: boolean;
    class?: string;
    testid?: string;
    key?: string;
    /** More menu items, after a line (the calendar: Show all / Hide all of the row's group) */
    menu?: Snippet;
    /**
     * Solo, as a mixer's solo (Routines): a button at the row's end, under the
     * pointer (always on touch, quietly); soloed rows are all that show, more than one adding up.
     * `solo`: this one is soloed.
     */
    solo?: boolean;
    onsolo?: () => void;
  } = $props();

  const EyeIcon = $derived(shown ? Eye : EyeOff);
  const indent = $derived(`${(phone ? 0.625 : 0.5) + depth * 0.75}rem`);
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <div
        {...props}
        class={cn(
          'group/show relative flex min-w-0 items-center rounded-md',
          phone ? 'min-h-11 text-row' : 'hover:bg-sidebar-hover/60 min-h-8 text-sm',
          heading && 'font-semibold',
          className,
        )}
        data-testid={testid}
        data-key={key}
        data-hidden={!shown || undefined}
        data-show-heading={(heading && !phone) || undefined}
      >
        <button
          type="button"
          role="switch"
          aria-checked={shown}
          class={cn(
            'focus-ring flex min-w-0 flex-1 items-center gap-[round(0.5rem,1px)] self-stretch rounded-md text-left',
            phone ? 'px-2.5 [&_svg]:size-5' : 'px-[round(0.5rem,1px)] [&_svg]:size-4',
            '[&_svg]:shrink-0',
          )}
          style={depth
            ? `padding-inline-start: ${indent}; padding-inline-start: round(${indent}, 1px)`
            : undefined}
          title={shown ? m.show_row_hide_tip() : m.show_row_show_tip()}
          onclick={(e) => (e.altKey && ononly ? ononly() : ontoggle())}
        >
          <span
            class={cn(
              'flex shrink-0 items-center transition-[opacity,filter]',
              !shown && 'opacity-40 grayscale',
            )}>{@render icon()}</span
          >
          <span
            class={cn(
              'min-w-0 flex-1 truncate transition-opacity',
              !shown && 'text-muted-foreground opacity-70',
            )}
            data-show-label>{label}</span
          >
          <EyeIcon
            class={cn(
              'text-muted-foreground transition-opacity',
              phone ? 'size-4.5!' : 'size-3.5!',
              shown &&
                'opacity-0 pointer-fine:group-hover/show:opacity-70 group-focus-within/show:opacity-70',
              !shown && 'opacity-70',
            )}
            aria-hidden="true"
          />
        </button>
        {#if onsolo}
          <button
            type="button"
            class={cn(
              'focus-ring flex shrink-0 items-center justify-center rounded-md transition-[opacity,background-color,color]',
              phone ? 'mr-1 size-9 [&_svg]:size-4.5' : 'mr-0.5 size-6 [&_svg]:size-3.5',
              solo
                ? 'text-primary-text bg-primary/12'
                : cn(
                    'text-muted-foreground hover:text-foreground hover:bg-sidebar-hover',
                    // Out of sight until hovered with a mouse; faint but there on touch
                    phone
                      ? 'opacity-50'
                      : 'opacity-50 pointer-fine:opacity-0 pointer-fine:group-hover/show:opacity-100 group-focus-within/show:opacity-100',
                  ),
            )}
            aria-label={m.show_row_solo({ name: label })}
            aria-pressed={!!solo}
            title={m.show_row_solo_tip()}
            data-show-solo
            onclick={onsolo}><Focus strokeWidth={solo ? 2.6 : 2} /></button
          >
        {/if}
        {#if onfold}
          <button
            type="button"
            class={cn(
              'text-muted-foreground hover:text-foreground hover:bg-sidebar-hover focus-ring flex shrink-0 items-center justify-center rounded-md',
              phone ? 'size-9' : 'mr-1 size-6',
            )}
            aria-label={m.toggle_section({ name: label })}
            aria-expanded={!folded}
            data-show-fold
            onclick={onfold}
          >
            <ChevronRight class="motion-chevron size-4 {folded ? '' : 'rotate-90'}" />
          </button>
        {/if}
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content data-testid="show-row-menu">
    <ContextMenu.Item onSelect={ontoggle}>
      {shown ? m.show_row_hide() : m.show_row_show()}
    </ContextMenu.Item>
    {#if ononly}
      <ContextMenu.Item onSelect={ononly}>
        {m.show_row_only()}
        <ContextMenu.Shortcut>{m.show_row_only_key()}</ContextMenu.Shortcut>
      </ContextMenu.Item>
    {/if}
    {#if onshowall}
      <ContextMenu.Item onSelect={onshowall}>{m.calendar_show_all()}</ContextMenu.Item>
    {/if}
    {#if menu}
      <ContextMenu.Separator />
      {@render menu()}
    {/if}
  </ContextMenu.Content>
</ContextMenu.Root>
