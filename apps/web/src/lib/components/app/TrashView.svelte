<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import List from '@lucide/svelte/icons/list';
  import LogOut from '@lucide/svelte/icons/log-out';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import X from '@lucide/svelte/icons/x';
  import { TRASH_DAYS } from '@ensydo/kernel';
  import { Button } from '#lib/components/ui/button/index.js';
  import { onlyLooks } from '#lib/areas.svelte.js';
  import { daysLeft, type List as ListT, type Task, type View } from '#lib/tasks.js';
  import WindowedRows from './WindowedRows.svelte';

  let {
    view,
    onrestoretask,
    onrestorelist,
    onpurgetask,
    onpurgelist,
    onleavelist,
    ownsList,
    canPurgeTask,
  }: {
    view: View;
    onrestoretask: (t: Task) => void;
    onrestorelist: (l: ListT) => void;
    onpurgetask: (t: Task) => void;
    onpurgelist: (l: ListT) => void;
    /** For lists someone else owns: only the owner can delete them for good. */
    onleavelist: (l: ListT) => void;
    ownsList: (l: ListT) => boolean;
    canPurgeTask: (t: Task) => boolean;
  } = $props();

  // A list made for a routine isn't one to the user (no sidebar, no list page): Share trashes it
  // when its routine moves out, and it doesn't show here either.
  const trashedLists = $derived(view.trashedLists.filter((l) => !l.forRoutine));
  const listName = (id: string) => view.lists.find((l) => l.id === id)?.name ?? '';
  const left = (deletedAt: string) => {
    const d = daysLeft(deletedAt, TRASH_DAYS);
    return d <= 1 ? m.trash_purge_day() : m.trash_purge_days({ count: d });
  };
  /** "In Work · Deleted for good in 30 days" */
  const where = (t: { listId: string; deletedAt: string | null }) =>
    `${m.trash_in_list({ list: listName(t.listId) || m.trash_a_list() })} · ${left(t.deletedAt!)}`;
  const count = (l: ListT) => {
    const n = l.open.length + l.done.length + l.trashed.length;
    return m.task_count({ count: n });
  };
</script>

{#snippet actions(
  restore: (() => void) | null,
  purge: (() => void) | null,
  what: 'task' | 'list',
  leave?: () => void,
)}
  {#if restore}
    <Button
      variant="ghost"
      size="icon-sm"
      {...tip(m.restore())}
      aria-label={what === 'task' ? m.restore_task() : m.restore_list()}
      onclick={restore}
    >
      <Undo2 />
    </Button>
  {/if}
  {#if purge}
    <Button
      variant="destructive-tint"
      size="icon-sm"
      {...tip(m.purge())}
      aria-label={what === 'task' ? m.purge_task() : m.purge_list()}
      onclick={purge}
    >
      <X />
    </Button>
  {:else if leave}
    <Button
      variant="ghost"
      size="icon-sm"
      {...tip(m.share_leave())}
      aria-label={m.share_leave()}
      onclick={leave}
    >
      <LogOut />
    </Button>
  {/if}
{/snippet}

{#if trashedLists.length === 0 && view.trashedTasks.length === 0}
  <p class="text-muted-foreground mt-12 text-center text-sm">{m.trash_empty()}</p>
{:else}
  <p class="text-muted-foreground px-2 pb-2 text-xs">
    {m.trash_note({ count: TRASH_DAYS })}
  </p>
  <ul>
    {#each trashedLists as l (l.id)}
      <li class="flex items-center gap-3 rounded-md px-2 py-1.5" data-testid="trashed">
        <List class="text-muted-foreground size-4 shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm">{l.name || m.untitled()}</div>
          <div class="text-muted-foreground text-xs">
            {m.trash_list_with({ tasks: count(l) })} · {left(l.deletedAt!)}
          </div>
        </div>
        {@render actions(
          onlyLooks(l.id) ? null : () => onrestorelist(l),
          ownsList(l) ? () => onpurgelist(l) : null,
          'list',
          () => onleavelist(l),
        )}
      </li>
    {/each}
    <WindowedRows items={view.trashedTasks}>
      {#snippet row(t)}
        <li class="flex items-center gap-3 rounded-md px-2 py-1.5" data-testid="trashed">
          <div class="min-w-0 flex-1 pl-7">
            <div class="line-clamp-12 text-sm wrap-anywhere">{t.title || m.untitled()}</div>
            <div class="text-muted-foreground text-xs">
              {where(t)}
            </div>
          </div>
          {@render actions(
            // (Who may delete it for good may restore it: anyone but a viewer.)
            canPurgeTask(t) ? () => onrestoretask(t) : null,
            canPurgeTask(t) ? () => onpurgetask(t) : null,
            'task',
          )}
        </li>
      {/snippet}
    </WindowedRows>
  </ul>
{/if}
