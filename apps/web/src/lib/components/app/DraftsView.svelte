<script lang="ts">
  import type { Draft } from '@ensydo/kernel';
  import { app } from '#lib/app.svelte.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import { draftChanges, draftFateText } from '#lib/drafts.js';
  import { formatDateTime } from '#lib/format.svelte.js';
  import { m } from '#lib/i18n.js';
  import { flashing } from '#lib/motion.svelte.js';
  import { plainTitle } from '#lib/links.js';
  import { scrollFade } from '#lib/scroll-fade.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import EmptyState from './EmptyState.svelte';

  /**
   * History's Drafts tab (W1W0v2AG): changes this device kept of tasks and routines
   * deleted for good or moved away elsewhere meanwhile (workspace/drafts.svelte.ts), each with
   * Restore and Let go.
   */
  const { data, drafts } = getWorkspace();

  const view = $derived(data.view);
  const allLists = $derived([...view.lists, ...view.archivedLists, ...view.trashedLists]);
  const listName = (id: string) => {
    const l = allLists.find((x) => x.id === id);
    return l ? (l.inbox ? m.list_inbox() : l.name || m.untitled()) : null;
  };
  const nameOf = (id: string) =>
    app.nameOf(
      id,
      Object.values(app.members)
        .flat()
        .find((u) => u.id === id)?.email ?? null,
    ) || m.comment_someone();

  const title = (d: Draft) => {
    if (d.type !== 'comment') return plainTitle(d.title) || m.untitled();
    // (d.title: where the task was moved to)
    const on = (d.item && view.tasks.get(d.item)?.title) ?? d.title;
    return m.drafts_comment_on({ title: plainTitle(on) || m.untitled() });
  };
  /**
   * "In Home · Ben deleted it for good" (a routine of the user's own was in no list, and a list
   * the user no longer has can't be named)
   */
  const where = (d: Draft) => {
    const missing = drafts.missing(d);
    const fate = draftFateText(drafts.fate(d), app.me?.id, nameOf, listName, missing);
    if (missing === 'list' || drafts.own(d)) return fate;
    return `${m.trash_in_list({ list: listName(d.spaceId) ?? m.trash_a_list() })} · ${fate}`;
  };
</script>

<div
  class="flex-1 overflow-y-auto scrollbar-gutter-stable md:scrollbar-gutter-both px-2 pb-6 max-sm:pb-nav-room md:ps-view-start md:pe-view-end"
  {@attach scrollFade}
  data-testid="drafts-view"
>
  <div class="mx-auto flex max-w-2xl flex-col gap-2 pt-1">
    {#if drafts.list.length}
      <p class="text-muted-foreground px-2 text-xs">{m.drafts_note()}</p>
      <ul class="divide-border divide-y">
        {#each drafts.list as d (d.id)}
          <!-- data-task-id: Show on the note telling of it scrolls here and lights it up
               (Drafts.show → revealTask). -->
          <li
            class="relative flex flex-col gap-2 rounded-md px-2 py-2.5 sm:flex-row sm:items-start sm:gap-3"
            data-testid="draft"
            data-task-id={d.id}
          >
            <div class="min-w-0 flex-1">
              <div class="line-clamp-3 text-sm font-medium wrap-anywhere" data-testid="draft-title">
                {title(d)}
              </div>
              <div class="text-muted-foreground text-xs" data-testid="draft-where">{where(d)}</div>
              <div class="text-muted-foreground text-xs">
                {m.drafts_changed_at({ when: formatDateTime(new Date(d.changedAt ?? d.at)) })}
              </div>
              {#if d.changes.length}
                <div class="mt-0.5 line-clamp-2 text-xs wrap-anywhere" data-testid="draft-changes">
                  {draftChanges(d.changes)}
                </div>
              {/if}
            </div>
            <div class="flex shrink-0 gap-1.5">
              <Button size="sm" onclick={() => drafts.restore(d)} data-testid="draft-restore">
                {m.restore()}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onclick={() => drafts.letGo(d)}
                data-testid="draft-let-go"
              >
                {m.drafts_let_go()}
              </Button>
            </div>
            {#if flashing.has(d.id)}
              <span
                class="row-flash bg-state/12 dark:bg-state/18 pointer-events-none absolute inset-0 rounded-inherit"
                data-testid="row-flash"
                aria-hidden="true"
              ></span>
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <EmptyState text={m.drafts_empty()} />
    {/if}
  </div>
</div>
