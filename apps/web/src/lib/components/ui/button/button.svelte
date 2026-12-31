<script lang="ts" module>
  import { tv } from '#lib/tv.js';
  import { type VariantProps } from 'tailwind-variants';
  import { cn, type WithElementRef } from '#lib/utils.js';
  import type { HTMLAnchorAttributes, HTMLButtonAttributes } from 'svelte/elements';

  export const buttonVariants = tv({
    base: "focus-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 rounded-lg border border-transparent bg-clip-padding text-sm font-medium aria-invalid:ring-3 active:not-aria-[haspopup]:translate-y-px [&_svg:not([class*='size-'])]:size-control-icon group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-[color,background-color,border-color,box-shadow,translate,opacity] outline-none select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground hover:bg-primary-hover font-(weight:--primary-label-weight)',
        outline:
          'border-border bg-background hover:bg-muted hover:text-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Outlined, see-through in the light too: on a page's own ground (the empty list's examples) */
        'outline-clear':
          'border-border hover:bg-muted hover:text-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 aria-expanded:bg-muted aria-expanded:text-foreground bg-transparent',
        /** Outlined in the accent, see-through: the one action of a card in the accent's tint */
        'outline-accent':
          'border-primary/40 text-primary-text hover:bg-muted hover:text-primary-text dark:bg-input/30 dark:border-input dark:hover:bg-input/50 aria-expanded:bg-muted aria-expanded:text-foreground bg-transparent',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        ghost:
          'hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Ghost with its label in the accent, beside a section's heading */
        'ghost-accent':
          'text-primary-text hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Ghost on a quiet fill: the close of a page in a sheet */
        filled:
          'bg-fill-quiet hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Ghost in the faintest text: a list section's ⋯ on phones, always there but quiet; an
         * open task's ⤢ and × */
        quiet:
          'text-subtle-foreground hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        destructive:
          'bg-destructive/10 hover:bg-destructive/20 focus-ring dark:bg-destructive/20 text-destructive dark:hover:bg-destructive/30',
        /** Solid red: the one button of a question that takes something away for good */
        'destructive-solid':
          'bg-destructive text-white hover:bg-destructive/90 font-(weight:--primary-label-weight)',
        /** Ghost in red, red under the pointer too: leave, revoke, delete beside other actions */
        'destructive-ghost':
          'text-destructive hover:bg-muted hover:text-destructive dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Ghost in red, a red tint under the pointer: deleting from a bar or a row for good */
        'destructive-tint':
          'text-destructive hover:bg-destructive-soft hover:text-destructive dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Outlined, its label red until the pointer is on it: a settings row's way out of an account */
        'destructive-outline':
          'border-border bg-background text-destructive hover:bg-muted hover:text-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Ghost in grey, the text's colour under the pointer: an open task's place in its bottom
         * row and its "Show in <list> →" (fIfRS3I6) */
        muted:
          'text-muted-foreground hover:bg-muted hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** Muted, the accent's tint under the pointer: the calendar's arrows */
        pager:
          'text-muted-foreground hover:bg-accent hover:text-foreground dark:hover:bg-muted/50 aria-expanded:bg-muted aria-expanded:text-foreground',
        /** The accent's tint with its label in the accent: a main button while what it does is on
         * (the calendar's Plan) */
        tinted: 'bg-primary/15 text-primary-text hover:bg-primary/20 font-medium',
        link: 'text-primary-text underline-offset-4 hover:underline',
        /** The accent's tint behind its word: a card's one quiet action (the crash card's Send report) */
        soft: 'text-primary-text bg-current/12 hover:bg-current/18 aria-expanded:bg-current/18',
        /**
         * The phone bar's own buttons: no fill; the one you're at, or under the finger (`data-lit`),
         * in the text's full colour, a grey one (`data-empty`, nothing picked yet) quieter (Browse's row)
         */
        bar: 'text-muted-foreground aria-[current=page]:text-foreground data-lit:text-foreground data-empty:text-muted-foreground/70',
        /** On the page's surface, the label in the brand's gradient (kit.css brand-label): Support Ensydo */
        brand: 'brand-label border-0 font-semibold',
      },
      size: {
        default:
          'h-control gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        xs: "h-control-xs gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-control-sm gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-meta in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-control-lg gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        /** The default height, its label a touch row's size: a phone sheet's plain actions */
        touch:
          'h-control gap-1.5 px-2.5 text-row has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        /** A phone sheet's own action, as round as its cards; -lg where it's the sheet's one Save */
        sheet:
          'h-control gap-1.5 rounded-surface px-2.5 text-base has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        'sheet-lg':
          'h-control-lg gap-1.5 rounded-surface px-2.5 text-base has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        /** One of a few choices side by side, sharing the width; -lg in a phone's sheet */
        choice:
          'h-control-lg gap-1.5 px-2 text-meta has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        'choice-lg':
          'h-control-lg gap-1.5 px-2 text-base has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        /** A small round choice among others: the clipper's dates and lists */
        chip: "h-control-sm gap-1 rounded-pill px-2.5 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        icon: 'size-control',
        /** A round icon button: − and +, a sheet's close */
        'icon-round': 'size-control rounded-full',
        'icon-xs':
          "size-control-xs rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        /** A small round ×, on what it takes away */
        'icon-xs-round': "size-control-xs rounded-full [&_svg:not([class*='size-'])]:size-3",
        'icon-sm':
          'size-control-sm rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg',
        'icon-lg': 'size-control-lg',
        'icon-lg-round': 'size-control-lg rounded-full',
        /** Back to the page before: small, its label the text's size */
        back: "h-control-sm gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-sm in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        /** An open task's bottom row: the default's height, a bigger icon; -touch on phones, -more
         * its ⋯ there */
        quick:
          "size-control rounded-[min(var(--radius-md),12px)] [&_svg:not([class*='size-'])]:size-[18px]",
        'quick-touch':
          "size-control rounded-[min(var(--radius-md),12px)] [&_svg:not([class*='size-'])]:size-[22px]",
        'quick-more': "size-control [&_svg:not([class*='size-'])]:size-[22px]",
        /** The multi-select bar's × on phones, one of its big tiles */
        tile: 'h-14 w-12 rounded-2xl [&_svg]:size-6!',
        /** An emoji for its label; -lg beside a form's field */
        emoji: 'size-control text-lg',
        'emoji-lg': 'size-control-lg text-lg',
        /** Across a panel, no edge of its own; -round in a phone's sheet */
        flush:
          'h-control gap-1.5 border-0 px-2.5 shadow-none has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        'flush-round':
          'h-control gap-1.5 rounded-xl border-0 px-2.5 shadow-none has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        /** The round ↑ that adds what's written, grey until there is something */
        send: 'size-control-lg rounded-full shadow-sm disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none',
        /** An open task's Save; -touch on phones */
        save: "h-control-sm gap-1 rounded-md px-3 text-meta [&_svg:not([class*='size-'])]:size-3.5",
        'save-touch':
          "h-control-sm gap-1 rounded-md px-4 text-row [&_svg:not([class*='size-'])]:size-3.5",
        // A header's or toolbar's icon button: dense with a mouse, a full finger on touch
        'icon-bar': 'size-control-bar',
        /** The same with a bigger icon, beside a page's title */
        'icon-bar-lg': "size-control-bar [&_svg:not([class*='size-'])]:size-5",
        /** Round, a word's room: actions on round cards and sheets */
        pill: 'h-9 gap-1.5 rounded-full px-3.5 font-semibold',
        /** A sheet's full-width actions, thumb-sized */
        'pill-lg': 'h-12 gap-2 rounded-full px-5 text-row font-semibold',
        /** A notice's actions; -quiet for the one that only puts it off */
        notice: 'h-control gap-1.5 px-3.5 text-sm font-semibold',
        'notice-quiet': 'h-control gap-1.5 px-3.5 text-sm font-normal',
        /** The ✓ that keeps what a panel changed; -lg in the phone's date sheet */
        confirm: 'h-control gap-1.5 rounded-control px-2.5 [&_svg]:size-4',
        'confirm-lg': 'h-control gap-1.5 rounded-control px-2.5 [&_svg]:size-4.5',
        /** An icon over its small name, as the phone bar's buttons (Browse's row) */
        bar: 'min-w-0 flex-col rounded-xl px-1',
        /** A sidebar row's room, full width: an icon and its label from the start (Support Ensydo) */
        row: 'h-control-lg w-full justify-start gap-2 rounded-md px-3 text-meta pointer-coarse:text-row',
        /** A link inside a sentence (`variant="link"`): no box, the surrounding text's size;
         * `words` (`-xs`) after a line of small text, in its own size */
        words: 'h-auto rounded-[min(var(--radius-md),12px)] p-0 text-sm',
        'words-xs': 'h-auto rounded-[min(var(--radius-md),12px)] p-0 text-xs',
        inline: 'h-auto rounded-sm p-0 text-[length:inherit] leading-[inherit]',
      },
      /** Shown while its section (`group/section`) is under the pointer: its ⋯ (from `md` up, and
       * while its menu is open) and its + (with the focus on it too); `file` while its file is */
      reveal: {
        menu: 'data-[state=open]:opacity-100 md:opacity-0 md:group-hover/section:opacity-100',
        /** An attached file's row (`group/att`): always there on touch */
        file: 'pointer-fine:opacity-0 pointer-fine:group-hover/att:opacity-100',
        add: 'opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100',
      },
      /** Its label in the text's colour where the line around it is muted */
      ink: { true: 'text-foreground' },
      /** Its label in plain weight: words to put in, not an action */
      plain: { true: 'font-normal' },
      /** A long label on a narrow screen or in large text: goes on in a second line */
      wrap: {
        true: 'h-auto min-h-control max-w-full py-1 text-center text-balance whitespace-normal',
      },
      /** Lies over what's around it */
      raised: { true: 'shadow-sm' },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  });

  export type ButtonVariant = VariantProps<typeof buttonVariants>['variant'];
  export type ButtonSize = VariantProps<typeof buttonVariants>['size'];

  export type ButtonProps = WithElementRef<HTMLButtonAttributes> &
    WithElementRef<HTMLAnchorAttributes> & {
      variant?: ButtonVariant;
      size?: ButtonSize;
      reveal?: VariantProps<typeof buttonVariants>['reveal'];
      ink?: boolean;
      plain?: boolean;
      wrap?: boolean;
      raised?: boolean;
    };
</script>

<script lang="ts">
  let {
    class: className,
    variant = 'default',
    size = 'default',
    reveal = undefined,
    ink = false,
    plain = false,
    wrap = false,
    raised = false,
    ref = $bindable(null),
    href = undefined,
    type = 'button',
    disabled,
    children,
    ...restProps
  }: ButtonProps = $props();
</script>

{#if href}
  <a
    bind:this={ref}
    data-slot="button"
    data-size={size}
    data-variant={variant}
    class={cn(buttonVariants({ variant, size, reveal, ink, plain, wrap, raised }), className)}
    href={disabled ? undefined : href}
    aria-disabled={disabled}
    role={disabled ? 'link' : undefined}
    tabindex={disabled ? -1 : undefined}
    {...restProps}
  >
    {@render children?.()}
  </a>
{:else}
  <button
    bind:this={ref}
    data-slot="button"
    data-size={size}
    data-variant={variant}
    class={cn(buttonVariants({ variant, size, reveal, ink, plain, wrap, raised }), className)}
    {type}
    {disabled}
    {...restProps}
  >
    {@render children?.()}
  </button>
{/if}
