<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';
  import { app } from '#lib/app.svelte.js';
  import { colorBg, colorText } from '#lib/lists.js';
  import { m } from '#lib/i18n.js';
  import Check from '@lucide/svelte/icons/check';
  import TagIcon from '@lucide/svelte/icons/tag';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import { MAX_TAG_LENGTH, MAX_TAGS } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import * as Command from '#lib/components/ui/command/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { tagKey, withTag } from '#lib/tasks.js';
  import { appliedTags, tagPicks } from '#lib/tag-picks.js';
  import { untrack } from 'svelte';

  /**
   * A task's tags as chips, and a picker that suggests existing tags or makes a new one. `part`
   * shows only the chips, only the picker (as an icon button), or only a popover with the picker
   * (opened from elsewhere, like the ⋯ menu, at `at`), so they can sit apart. The picker lists every tag
   * in its colour, ticks the ones on, switches one on or off per pick and stays open (NN9A03kT);
   * with `many` (the selection bar) it says how many of the tasks have each.
   */
  let {
    open = $bindable(false),
    tags,
    suggestions,
    onchange,
    part = 'all',
    at = null,
    text,
    textClass,
    triggerClass,
    many,
    onpick,
  }: {
    tags: string[];
    /** Tags in use elsewhere */
    suggestions: string[];
    onchange: (tags: string[]) => void;
    part?: 'all' | 'chips' | 'picker' | 'dialog' | 'at';
    open?: boolean;
    /**
     * parts 'at' and 'dialog': the picker opens at this element (a row's tags, V0Tfz1RQ; the
     * button that opened it from the ⋯ menu), its tags ticked
     */
    at?: Element | null;
    /** part 'picker': a label beside the icon (the selection bar's), its class, the button's */
    text?: string;
    textClass?: string;
    triggerClass?: string;
    /** For several tasks at once: each one's tags (then `onpick` instead of `onchange`) */
    many?: string[][];
    onpick?: (tag: string, add: boolean) => void;
  } = $props();

  let query = $state('');
  /** "#work" and "work" are the same; spaces aren't allowed in a tag. */
  const typed = $derived(
    query.trim().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, MAX_TAG_LENGTH),
  );
  const sets = $derived(many ?? [tags]);
  /** The tags on when the menu opened: they stay on top while switched on and off */
  let first = $state<string[]>([]);
  $effect(() => {
    if (open) first = untrack(() => appliedTags(sets));
  });
  const picks = $derived(tagPicks(sets, suggestions, first));
  const isNew = $derived(!!typed && !picks.some((p) => tagKey(p.tag) === tagKey(typed)));
  /** A task can't take another tag (the selection bar adds to those that can) */
  const full = $derived(!many && tags.length >= MAX_TAGS);

  /**
   * Part 'at': where it opened. Taking off the tag it opened at removes that element; the menu
   * stays where it was rather than following it out of the page.
   */
  let lastAt: DOMRect | null = null;
  const anchor = $derived(
    at && {
      getBoundingClientRect: () => {
        if (at.isConnected || !lastAt) lastAt = at.getBoundingClientRect();
        return lastAt;
      },
    },
  );

  /** On for all of them unless all have it, then off for all. */
  function pick(tag: string) {
    const add = (picks.find((p) => tagKey(p.tag) === tagKey(tag))?.count ?? 0) < sets.length;
    if (many) onpick?.(tag, add);
    else onchange(add ? withTag(tags, tag) : tags.filter((t) => tagKey(t) !== tagKey(tag)));
    query = '';
  }
</script>

{#snippet list()}
  <Command.Root class="gap-0 p-1">
    <Command.Input placeholder={m.tag_placeholder()} bind:value={query} />
    <Command.List class="pt-1">
      {#if isNew && !full}
        <Command.Item value={`new:${typed}`} forceMount onSelect={() => pick(typed)}>
          <Plus />
          {typed}
        </Command.Item>
      {/if}
      {#each picks as { tag, count } (tagKey(tag))}
        {@const state = count === 0 ? 'none' : count < sets.length ? 'some' : 'all'}
        <Command.Item
          value={tag}
          onSelect={() => pick(tag)}
          disabled={full && state === 'none'}
          data-testid="tag-option"
          data-applied={state}
        >
          <!-- (In a span: the highlighted item greys its own icons, not the tag's colour.) -->
          <span class="contents"><TagIcon class={colorText(app.tagColor(tag))} /></span>
          <span class="flex-1 truncate">{tag}</span>
          {#if state === 'some'}
            <span class="text-muted-foreground text-xs tabular-nums" data-testid="tag-count"
              >{count}/{sets.length}</span
            >
          {:else if state === 'all'}
            <Check />
          {/if}
        </Command.Item>
      {/each}
    </Command.List>
  </Command.Root>
{/snippet}

{#snippet picker()}
  <Popover.Root bind:open onOpenChange={(o) => !o && (query = '')}>
    <Popover.Trigger>
      {#snippet child({ props })}
        {#if part === 'picker'}
          <Button
            {...props}
            variant="ghost"
            size={text ? 'sm' : 'icon-sm'}
            class={cn('text-muted-foreground', triggerClass)}
            aria-label={m.add_tag()}
            {...tip(m.add_tag())}
          >
            <TagIcon />
            {#if text}<span class={textClass}>{text}</span>{/if}
          </Button>
        {:else}
          <Button
            {...props}
            variant="ghost"
            size="xs"
            class="text-muted-foreground rounded-pill"
            aria-label={m.add_tag()}
          >
            {#if tags.length}<Plus />{:else}<TagIcon /> {m.add_tag()}{/if}
          </Button>
        {/if}
      {/snippet}
    </Popover.Trigger>
    <Popover.Content
      class="w-56 p-0"
      align={part === 'picker' ? 'end' : 'start'}
      data-testid="tag-popover"
    >
      {@render list()}
    </Popover.Content>
  </Popover.Root>
{/snippet}

{#if part === 'at' || part === 'dialog'}
  <Popover.Root bind:open onOpenChange={(o) => !o && (query = '')}>
    <Popover.Content
      class="w-56 p-0"
      align={part === 'dialog' ? 'end' : 'start'}
      customAnchor={anchor}
      data-testid={part === 'dialog' ? 'tag-dialog' : 'tag-popover'}
    >
      {@render list()}
    </Popover.Content>
  </Popover.Root>
{:else if part === 'picker'}
  {@render picker()}
{:else if part === 'all' || tags.length}
  <div class="flex flex-wrap items-center gap-1" data-testid="tag-editor">
    {#each tags as tag (tag)}
      <!-- Grey like the other chips; the tag's colour is a dot (as in the rows). -->
      <span
        class="bg-muted text-foreground inline-flex h-6 items-center gap-1.5 rounded-pill pr-0.5 pl-2.5 text-xs"
        data-testid="tag"
      >
        <span class="size-1.5 shrink-0 rounded-full {colorBg(app.tagColor(tag))}" aria-hidden="true"
        ></span>
        {tag}
        <button
          type="button"
          class="hover:bg-background text-muted-foreground hover:text-foreground rounded-full p-0.5"
          aria-label={m.remove_tag({ tag })}
          onclick={() => onchange(tags.filter((t) => t !== tag))}
        >
          <X class="size-3" />
        </button>
      </span>
    {/each}
    {#if part === 'all' && tags.length < MAX_TAGS}
      {@render picker()}
    {/if}
  </div>
{/if}
