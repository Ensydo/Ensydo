<script lang="ts">
  import BottomSheet from '../BottomSheet.svelte';
  import { m } from '#lib/i18n.js';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Copy from '@lucide/svelte/icons/copy';
  import Plus from '@lucide/svelte/icons/plus';
  import { listSheet, type Action, type Icon } from '#lib/list-sheet.svelte.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import SheetRow from './SheetRow.svelte';
  import SheetChoices from './SheetChoices.svelte';
  import { inPlaceMenu } from '../in-place/part.js';
  import { anchorNow } from '../in-place/pointer.js';

  /**
   * Phones: the header's ⋯, everything about the list itself (from lab /dev/view-card's ⋯ Summaries). A row each, its state in a grey line under
   * its name (who it's shared with, its description, its link, where it is); a choice or a group
   * (Move, Notifications, Add, Copy & export) turns the sheet to it, Back returns. Archive, Delete
   * or Leave alone at the very bottom. How the list is shown is the bar's View.
   */
  let {
    open = $bindable(false),
    title,
    adds = false,
  }: {
    open?: boolean;
    title: string;
    /** Notes, habits, sections can be added here (the header's Add) */
    adds?: boolean;
  } = $props();

  const sheet = listSheet(getWorkspace());
  const top = $derived(sheet.actions.filter((a) => a.group === 'top'));
  const add = $derived(sheet.adds({ adds }));
  const copies = $derived(sheet.actions.filter((a) => a.group === 'copies'));
  const end = $derived(sheet.actions.filter((a) => a.group === 'end'));

  function run(a: Action) {
    if (!a.stay) open = false;
    a.run?.();
  }
  let page = $state<string | null>(null);
  let turned = $state<'in' | 'back' | null>(null);
  function turn(to: string | null) {
    turned = to ? 'in' : 'back';
    page = to;
  }
  const pageAction = $derived(top.find((a) => a.id === page));
  // Opened again: from its first page.
  $effect(() => {
    if (open) return;
    page = null;
    turned = null;
  });
  // Under ⋯, its pages turning in place (Xt2CW60h)
  let anchor = $state<HTMLElement | null>(null);
  let wasOpen = false;
  $effect.pre(() => {
    if (open && !wasOpen) anchor = anchorNow();
    if (open && anchor) void inPlaceMenu.load();
    wasOpen = open;
  });
  /** Shown before Copy & export, in this order; `link` comes right after it */
  const FIRST = ['notes', 'edit', 'rename'];
  const names = (as: Action[]) => as.map((a) => a.label).join(', ');
</script>

<!-- A row: its name over its state; `go` turns the sheet to its choices -->
{#snippet row(
  id: string,
  Glyph: Icon,
  label: string,
  line: string,
  go: boolean,
  onclick: () => void,
)}
  <button
    type="button"
    class="active:bg-accent flex min-h-14 w-full shrink-0 items-center gap-2.5 rounded-control px-2.5 py-1.5 text-left"
    data-testid="list-sheet-{id}"
    {onclick}
  >
    <Glyph class="text-foreground size-5 shrink-0" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span class="truncate text-row font-medium">{label}</span>
      {#if line}<span class="text-muted-foreground truncate text-meta leading-5">{line}</span>{/if}
    </span>
    {#if go}<ChevronRight class="text-muted-foreground size-4 shrink-0" />{/if}
  </button>
{/snippet}

{#snippet plain(a: Action)}
  <SheetRow
    icon={a.icon}
    label={a.label}
    danger={a.danger}
    testid="list-sheet-{a.id}"
    onclick={() => run(a)}
  />
{/snippet}

{#if anchor}
  <!-- (Its code loads apart, first thing after the start) -->
  {#if inPlaceMenu.current}
    <inPlaceMenu.current
      bind:open
      {title}
      testid="list-sheet"
      {anchor}
      width="min(17.5rem, calc(100vw - 1.5rem))">{@render body(true)}</inPlaceMenu.current
    >
  {/if}
{:else}
  <BottomSheet bind:open label={title} testid="list-sheet">{@render body(false)}</BottomSheet>
{/if}

{#snippet body(inPlace: boolean)}
  {#if page}
    <button
      type="button"
      class="active:bg-accent {inPlace
        ? ''
        : 'mx-2'} flex h-11 shrink-0 items-center gap-1 rounded-control ps-1 pe-3 text-left text-base font-semibold"
      data-testid="list-sheet-back"
      onclick={() => turn(null)}
    >
      <ChevronLeft class="text-primary-text size-6 shrink-0" />
      <span class="min-w-0 flex-1 truncate"
        >{pageAction?.label ?? (page === 'add' ? m.header_add() : m.list_copies())}</span
      >
    </button>
  {:else if !inPlace}
    <h2 class="shrink-0 truncate px-5 pt-1 pb-1 text-base font-semibold">{title}</h2>
  {/if}
  <div
    class={[
      'flex min-h-0 flex-col overflow-x-hidden overflow-y-auto overscroll-contain [&>*]:shrink-0',
      !inPlace && 'px-2 pb-[max(1rem,env(safe-area-inset-bottom))]',
    ]}
    data-sheet-scroll
  >
    {#key page}
      <div
        class="flex flex-col [&>*]:shrink-0 {turned ? `list-sheet-turn-${turned}` : ''}"
        data-page={page ?? 'root'}
      >
        {#if !page}
          <!-- The order (Xt2CW60h): Add, description, Edit, Copy & export, link, then the rest -->
          {#snippet topRow(a: Action)}
            {@render row(a.id, a.icon, a.label, a.pick?.short ?? a.line ?? '', !!a.pick, () =>
              a.pick ? turn(a.id) : run(a),
            )}
          {/snippet}
          {#if add.length}
            {@render row('add', Plus, m.header_add(), names(add), true, () => turn('add'))}
          {/if}
          {#each ['notes', 'edit', 'rename'] as id (id)}
            {@const a = top.find((t) => t.id === id)}
            {#if a}{@render topRow(a)}{/if}
          {/each}
          {#if copies.length}
            {@render row('copies', Copy, m.list_copies(), names(copies), true, () =>
              turn('copies'),
            )}
          {/if}
          {#each top
            .filter((t) => !FIRST.includes(t.id))
            .sort((a, b) => +(b.id === 'link') - +(a.id === 'link')) as a (a.id)}{@render topRow(
              a,
            )}{/each}
          {#if end.length}<div
              class="bg-border mx-2.5 my-1.5 h-px shrink-0"
              role="separator"
            ></div>{/if}
          {#each end as a (a.id)}{@render plain(a)}{/each}
        {:else if pageAction?.pick}
          {@const p = pageAction.pick}
          <SheetChoices
            choices={p.choices}
            value={p.value}
            label={pageAction.label}
            set={(v) => {
              p.set(v);
              turn(null);
            }}
          />
        {:else if page === 'add'}
          {#each add as a (a.id)}{@render plain(a)}{/each}
        {:else}
          {#each copies as a (a.id)}{@render plain(a)}{/each}
        {/if}
      </div>
    {/key}
  </div>
{/snippet}

<style>
  /* A group turned to from the right, and back from the left (as Go to's sections). */
  .list-sheet-turn-in {
    animation: list-sheet-turn-in var(--motion-move) var(--ease-out) both;
  }
  .list-sheet-turn-back {
    animation: list-sheet-turn-back var(--motion-move) var(--ease-out) both;
  }
  @keyframes list-sheet-turn-in {
    from {
      opacity: 0;
      translate: 24px 0;
    }
  }
  @keyframes list-sheet-turn-back {
    from {
      opacity: 0;
      translate: -24px 0;
    }
  }
  :global(:where(html[data-motion='reduced'])) .list-sheet-turn-in,
  :global(:where(html[data-motion='reduced'])) .list-sheet-turn-back {
    animation: none;
  }
</style>
