<script lang="ts">
  import { cn, type WithElementRef } from '#lib/utils.js';
  import type { HTMLInputAttributes, HTMLInputTypeAttribute } from 'svelte/elements';

  type InputType = Exclude<HTMLInputTypeAttribute, 'file'>;

  /**
   * `filled`: a quiet filled field with a ring on focus (a routine's description); `title` the
   * same in big semibold type, for a thing's name heading its editor (New list, New routine).
   * `-lg`: the same in a phone's sheet. `key`: a recovery key as saved; `key-typed` in its blocks;
   * `code`: a backup code; `underlined` (`-lg`): only a line under it, big semibold type (a filter's
   * name); `heading`: small, in a heading's place while it's renamed (a section)
   */
  type Variant =
    | 'default'
    | 'filled'
    | 'filled-lg'
    | 'title'
    | 'title-lg'
    | 'key'
    | 'key-typed'
    | 'code'
    | 'underlined'
    | 'underlined-lg'
    | 'heading';
  type Props = WithElementRef<
    Omit<HTMLInputAttributes, 'type'> &
      ({ type: 'file'; files?: FileList } | { type?: InputType; files?: undefined }) & {
        variant?: Variant;
      }
  >;

  const FILLED =
    'bg-input/30 border-input/30 focus:ring-ring/50 placeholder:text-muted-foreground w-full min-w-0 rounded-lg border px-3 outline-none focus:ring-2 disabled:pointer-events-none disabled:opacity-50';
  const DEFAULT =
    'dark:bg-input/30 border-input focus-ring aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 disabled:bg-input/50 dark:disabled:bg-input/80 h-control rounded-lg border bg-transparent px-2.5 py-1 text-base transition-colors file:h-6 file:text-sm file:font-medium aria-invalid:ring-3 md:text-sm w-full min-w-0 outline-none file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50';
  const UNDERLINED =
    'border-foreground h-auto rounded-none border-0 border-b-2 bg-transparent px-0.5 font-semibold shadow-none [--focus-color:transparent] dark:bg-transparent';
  /** On top of the default's look */
  const ADDED: Partial<Record<Variant, string>> = {
    key: 'font-mono',
    'key-typed': 'font-mono tracking-wider uppercase placeholder:normal-case',
    code: 'font-mono tracking-widest',
    underlined: `${UNDERLINED} py-1.5 text-lg`,
    'underlined-lg': `${UNDERLINED} py-2 text-xl`,
  };
  const LOOKS: Partial<Record<Variant, string>> = {
    filled: cn(FILLED, 'text-foreground h-9 text-sm'),
    'filled-lg': cn(FILLED, 'text-foreground h-11 text-sm'),
    title: cn(FILLED, 'h-10 text-lg font-semibold'),
    'title-lg': cn(FILLED, 'h-12 text-xl font-semibold'),
    heading:
      'border-input focus-ring h-7 rounded-md border bg-transparent px-2 text-sm font-semibold',
  };

  let {
    ref = $bindable(null),
    value = $bindable(),
    type,
    files = $bindable(),
    class: className,
    variant = 'default',
    'data-slot': dataSlot = 'input',
    ...restProps
  }: Props = $props();
</script>

{#if type === 'file'}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(
      LOOKS[variant] ?? [DEFAULT, ADDED[variant]],
      className,
    )}
    type="file"
    bind:files
    bind:value
    {...restProps}
  />
{:else}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(
      LOOKS[variant] ?? [DEFAULT, ADDED[variant]],
      className,
    )}
    {type}
    bind:value
    {...restProps}
  />
{/if}
