<script lang="ts" module>
  import { tv } from '#lib/tv.js';
  import { type VariantProps } from 'tailwind-variants';

  export const sidebarMenuButtonVariants = tv({
    // motion-exception: the button's size changes between full and icon-only (collapsible=icon)
    base: 'focus-ring-inset hover:bg-sidebar-hover/60 hover:text-sidebar-accent-foreground active:bg-sidebar-accent active:text-sidebar-accent-foreground data-active:bg-sidebar-accent data-active:hover:bg-sidebar-accent data-active:text-sidebar-accent-foreground data-open:hover:bg-sidebar-accent data-open:hover:text-sidebar-accent-foreground gap-[round(0.5rem,1px)] rounded-md p-[round(0.5rem,1px)] text-left text-sm transition-[width,height,padding] group-data-[collapsible=icon]:size-control! group-data-[collapsible=icon]:p-2! data-active:font-medium peer/menu-button group/menu-button flex w-full items-center overflow-hidden outline-hidden disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:size-[round(up,1rem,2px)] [&_svg]:shrink-0 [&>span:last-child]:truncate',
    variants: {
      variant: {
        default: 'hover:bg-sidebar-hover hover:text-sidebar-accent-foreground',
        /** An area's name, heading its lists */
        heading: 'hover:bg-sidebar-hover hover:text-sidebar-accent-foreground font-semibold',
        /** Grey: New at the column's foot */
        quiet: 'hover:bg-sidebar-hover hover:text-sidebar-accent-foreground text-muted-foreground',
        outline:
          'bg-background hover:bg-sidebar-hover hover:text-sidebar-accent-foreground ring-1 ring-sidebar-border hover:ring-sidebar-accent',
      },
      size: {
        // (Whole even pixels at any text size, so a row's icon and progress pie, centred in it,
        // rest on whole ones: the pie sat half a pixel off in Browse.)
        default: 'h-[round(var(--control),2px)] text-sm pointer-coarse:text-row',
        sm: 'h-control-sm text-xs',
        lg: 'h-12 text-sm group-data-[collapsible=icon]:p-0!',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  });

  export type SidebarMenuButtonVariant = VariantProps<typeof sidebarMenuButtonVariants>['variant'];
  export type SidebarMenuButtonSize = VariantProps<typeof sidebarMenuButtonVariants>['size'];
</script>

<script lang="ts">
  import { mergeProps } from 'bits-ui';
  import * as Tooltip from '#lib/components/ui/tooltip/index.js';
  import { cn, type WithElementRef, type WithoutChildrenOrChild } from '#lib/utils.js';
  import { useSidebar } from './context.svelte.js';
  import type { ComponentProps, Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    ref = $bindable(null),
    class: className,
    children,
    child,
    variant = 'default',
    size = 'default',
    isActive = false,
    opensMenu = false,
    tooltipContent,
    tooltipContentProps,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLButtonElement>, HTMLButtonElement> & {
    isActive?: boolean;
    /** It opens a menu: tinted while that's open */
    opensMenu?: boolean;
    variant?: SidebarMenuButtonVariant;
    size?: SidebarMenuButtonSize;
    tooltipContent?: Snippet | string;
    tooltipContentProps?: WithoutChildrenOrChild<ComponentProps<typeof Tooltip.Content>>;
    child?: Snippet<[{ props: Record<string, unknown> }]>;
  } = $props();

  const sidebar = useSidebar();

  const buttonProps = $derived({
    class: cn(
      sidebarMenuButtonVariants({ variant, size }),
      opensMenu && 'data-[state=open]:bg-sidebar-accent',
      className,
    ),
    'data-slot': 'sidebar-menu-button',
    'data-sidebar': 'menu-button',
    'data-size': size,
    'data-active': isActive,
    ...restProps,
  });
</script>

{#snippet Button({ props }: { props?: Record<string, unknown> })}
  {@const mergedProps = mergeProps(buttonProps, props)}
  {#if child}
    {@render child({ props: mergedProps })}
  {:else}
    <button bind:this={ref} {...mergedProps}>
      {@render children?.()}
    </button>
  {/if}
{/snippet}

{#if !tooltipContent}
  {@render Button({})}
{:else}
  <Tooltip.Root>
    <Tooltip.Trigger>
      {#snippet child({ props })}
        {@render Button({ props })}
      {/snippet}
    </Tooltip.Trigger>
    <Tooltip.Content
      side="right"
      align="center"
      hidden={sidebar.state !== 'collapsed' || sidebar.isMobile}
      {...tooltipContentProps}
    >
      {#if typeof tooltipContent === 'string'}
        {tooltipContent}
      {:else if tooltipContent}
        {@render tooltipContent()}
      {/if}
    </Tooltip.Content>
  </Tooltip.Root>
{/if}
