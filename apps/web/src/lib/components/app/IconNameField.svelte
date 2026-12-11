<script lang="ts">
  import type { Snippet } from 'svelte';
  import { m } from '#lib/i18n.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import IconPickButton from './IconPickButton.svelte';

  /**
   * A name with its icon on a tile beside it (New list, BFysQHqP: beside the field, not inside
   * it), as lists, areas and routines have it: the tile opens the icon and colour picker (a
   * popover on desktop holding `chooser`; on phones `onpick` opens the sheet's own page), the name
   * is the Input's `title` field. `fixed` shows a name that can't change instead (the
   * Inbox).
   */
  let {
    icon,
    name = $bindable(''),
    input = $bindable(null),
    area = false,
    phone = false,
    pen = true,
    fixed,
    placeholder,
    maxlength,
    testid,
    popoverTestid,
    chooser,
    onpick,
  }: {
    /** What the tile shows */
    icon: { icon: string | null; color: string | null; inbox?: boolean };
    name?: string;
    /** The name's input, to focus it */
    input?: HTMLInputElement | null;
    /** An area's tile: white on a square in its colour */
    area?: boolean;
    phone?: boolean;
    /** The tile's small pen (an existing one: it reads as changeable) */
    pen?: boolean;
    /** A name that can't change, shown in place of the field */
    fixed?: string;
    placeholder: string;
    maxlength?: number;
    /** The tile's test ID */
    testid: string;
    /** The desktop popover's test ID */
    popoverTestid: string;
    /** The icon and colour picker (the desktop popover's content) */
    chooser: Snippet;
    /** Phones: the tile was tapped */
    onpick: () => void;
  } = $props();

  let open = $state(false);
</script>

{#snippet tile(props: Record<string, unknown>)}
  <IconPickButton {...props} {icon} {area} {phone} {pen} {testid} />
{/snippet}

<div class="flex shrink-0 items-center gap-2" data-glide>
  {#if phone}
    {@render tile({ onclick: onpick })}
  {:else}
    <Popover.Root bind:open>
      <Popover.Trigger>
        {#snippet child({ props })}{@render tile(props)}{/snippet}
      </Popover.Trigger>
      <Popover.Content
        class="max-h-(--bits-floating-available-height) w-[24rem] p-3"
        align="start"
        collisionPadding={8}
        data-testid={popoverTestid}
      >
        {@render chooser()}
      </Popover.Content>
    </Popover.Root>
  {/if}
  {#if fixed !== undefined}
    <span class="flex-1 px-1 text-lg font-semibold">{fixed}</span>
  {:else}
    <Input
      bind:ref={input}
      bind:value={name}
      variant={phone ? 'title-lg' : 'title'}
      class="flex-1"
      {placeholder}
      {maxlength}
      aria-label={m.name()}
      enterkeyhint="done"
    />
  {/if}
</div>
