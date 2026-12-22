<script lang="ts">
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import EmptyState from './EmptyState.svelte';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import ListIcon from './ListIcon.svelte';

  const { data, nav, lists } = getWorkspace();
  const { show } = nav;
</script>

<div
  class="flex-1 overflow-y-auto [scrollbar-gutter:stable] md:[scrollbar-gutter:stable_both-edges] px-2 pb-6 max-sm:pb-[var(--nav-room,7rem)] md:ps-[calc(var(--gs,var(--g,0rem))+1rem)] md:pe-[calc(var(--ge,var(--g,0rem))+1rem)]"
  {@attach scrollFade}
>
  <ul data-testid="archive">
    {#each data.view.archivedLists as l (l.id)}
      <li class="hover:bg-accent flex items-center gap-3 rounded-md px-2 py-1.5">
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-3 text-left text-sm"
          onclick={() => show(l.id)}
        >
          <ListIcon list={l} />
          <span class="truncate">{l.name || m.untitled()}</span>
          <span class="text-muted-foreground text-xs">{l.open.length || ''}</span>
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          {...tip(m.unarchive_list())}
          aria-label={m.unarchive_list()}
          onclick={() => void lists.archiveList(l, false)}
        >
          <Undo2 />
        </Button>
      </li>
    {/each}
  </ul>
  {#if data.view.archivedLists.length === 0}
    <EmptyState text={m.empty_archive()} />
  {/if}
</div>
