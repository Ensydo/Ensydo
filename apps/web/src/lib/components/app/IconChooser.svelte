<script lang="ts">
  import { segmentGlide } from '#lib/segment-glide.js';
  import { m } from '#lib/i18n.js';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Tooltip from '#lib/components/ui/tooltip/index.js';
  import { colorText } from '#lib/lists.js';
  import { cn } from '#lib/utils.js';

  /** Picks an icon ("lucide:<name>") or an emoji ("emoji:<emoji>"), or the default (null). */
  let {
    value,
    color,
    onchange,
    stacked = false,
    phone = false,
  }: {
    value: string | null;
    /** The icons' colour (a palette name) */
    color: string | null;
    onchange: (icon: string | null) => void;
    /** Narrow (a popover, a phone): the Icons/Emoji switch on a row of its own, full width */
    stacked?: boolean;
    /** Bigger search and icons, for fingers */
    phone?: boolean;
  } = $props();

  /** The tab clicked; until then, the one of the icon it has */
  let picked = $state<'icons' | 'emoji' | null>(null);
  const tab = $derived(picked ?? (value?.startsWith('emoji:') ? 'emoji' : 'icons'));
  /** The emoji picker with its data (~420 KB): loaded once a chooser shows, not with the app */
  const emojiPicker = import('./EmojiPicker.svelte');
  /** The icon picker with its categories and popular icons: not with the app either (BFysQHqP) */
  const iconPicker = import('./IconPicker.svelte');
</script>

{#snippet tabs()}
  <div
    class={cn('segmented grid grid-cols-2', stacked && 'w-full')}
    role="tablist"
    {@attach segmentGlide}
    aria-label={m.icon_type()}
  >
    {#each [{ value: 'icons', label: m.icons() }, { value: 'emoji', label: m.emoji() }] as t (t.value)}
      <button
        type="button"
        role="tab"
        aria-selected={tab === t.value}
        class="segment"
        onclick={() => (picked = t.value as 'icons' | 'emoji')}
      >
        {t.label}
      </button>
    {/each}
  </div>
{/snippet}

<div class="flex min-h-0 min-w-0 flex-col gap-2">
  <div class="flex items-center gap-2">
    <span class="flex-1 text-sm font-medium">{m.icon()}</span>
    <Tooltip.Provider>
      <Tooltip.Root>
        <Tooltip.Trigger>
          {#snippet child({ props })}
            <Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label={m.reset_default()}
              disabled={!value}
              onclick={() => onchange(null)}
            >
              <RotateCcw />
            </Button>
          {/snippet}
        </Tooltip.Trigger>
        <Tooltip.Content>{m.reset_default()}</Tooltip.Content>
      </Tooltip.Root>
    </Tooltip.Provider>
    {#if !stacked}{@render tabs()}{/if}
  </div>
  {#if stacked}{@render tabs()}{/if}
  {#if tab === 'icons'}
    {#await iconPicker}
      <div class="h-80 min-h-40"></div>
    {:then { default: IconPicker }}
      <IconPicker
        value={value?.startsWith('lucide:') ? value.slice('lucide:'.length) : null}
        colorClass={colorText(color)}
        {phone}
        onselect={(name) => onchange(`lucide:${name}`)}
      />
    {/await}
  {:else}
    {#await emojiPicker}
      <!-- EmojiPicker's height, so nothing moves when it's there -->
      <div class="h-80 min-h-40"></div>
    {:then { default: EmojiPicker }}
      <EmojiPicker
        {phone}
        value={value?.startsWith('emoji:') ? value.slice('emoji:'.length) : null}
        onselect={(e) => onchange(`emoji:${e}`)}
      />
    {/await}
  {/if}
</div>
