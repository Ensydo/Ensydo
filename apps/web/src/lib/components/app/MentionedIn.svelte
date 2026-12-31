<script lang="ts">
  import { ROW_CHECKBOX, ROW_NOTE_MARK, TASK_CHECKBOX } from '#lib/checkbox.js';
  import { m } from '#lib/i18n.js';
  import { plainTitle } from '#lib/links.js';
  import { mentionedIn, mentionsOf } from '#lib/mentioned-in.svelte.js';
  import type { Task } from '#lib/tasks.js';
  import { cn } from '#lib/utils.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';
  import * as Dialog from '#lib/components/ui/dialog/index.js';
  import { MenuRow } from '#lib/components/ui/menu-row/index.js';
  import NoteMark from './NoteMark.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import TaskCheckbox from './TaskCheckbox.svelte';

  /**
   * What links to a task or note (dWSuNya2), opened from its ⋯ menu: a dialog, on phones a sheet.
   * A row opens that task.
   */
  const { data, nav, shell } = getWorkspace();

  /** The last one asked for: its list stays while the dialog fades out */
  let shown = $state<string | null>(null);
  $effect.pre(() => {
    if (mentionedIn.task) shown = mentionedIn.task;
  });
  const task = $derived(shown ? data.view.tasks.get(shown) : undefined);
  const from = $derived(
    shown ? mentionsOf(data.view.links, shown).flatMap((id) => data.view.tasks.get(id) ?? []) : [],
  );
  const listNames = $derived(
    new Map([...data.view.lists, ...data.view.archivedLists].map((l) => [l.id, l.name])),
  );
  const isOpen = () => mentionedIn.task !== null;
  const setOpen = (open: boolean) => {
    if (!open) mentionedIn.task = null;
  };
  /** Opened once this has closed: on phones its Back would close the task again */
  let next: Task | null = null;
  function open(t: Task) {
    next = t;
    mentionedIn.task = null;
  }
  function closed() {
    const t = next;
    next = null;
    if (t) nav.followLink(t);
  }
</script>

{#snippet rows(large: boolean)}
  <ul data-testid="mentions">
    {#each from as t (t.id)}
      <li>
        <MenuRow {large} onclick={() => open(t)} data-testid="mention">
          {#if t.kind === 'note'}
            <NoteMark class={ROW_NOTE_MARK} />
          {:else}
            <TaskCheckbox
              mark
              checked={!!t.completedAt}
              cancelled={t.cancelled}
              class={cn(TASK_CHECKBOX, ROW_CHECKBOX)}
            />
          {/if}
          {#if t.completedAt}<span class="sr-only">{m.search_done()}</span>{/if}
          <span class="min-w-0 flex-1 truncate {t.completedAt ? 'text-muted-foreground' : ''}"
            >{plainTitle(t.title).trim() || m.untitled()}</span
          >
          <span class="text-muted-foreground max-w-1/3 shrink-0 truncate text-sm"
            >{listNames.get(t.listId)}</span
          >
        </MenuRow>
      </li>
    {:else}
      <!-- (The last one went while this was open) -->
      <li class="text-muted-foreground px-2 py-2 text-sm">{m.mentioned_in_none()}</li>
    {/each}
  </ul>
{/snippet}

{#if shell.phone}
  <SheetMenu
    bind:open={isOpen, setOpen}
    title={m.mentioned_in()}
    testid="mentioned-in"
    sheet
    onclosed={closed}
  >
    <div class="px-2 pb-2">{@render rows(true)}</div>
  </SheetMenu>
{:else}
  <Dialog.Root bind:open={isOpen, setOpen} onOpenChangeComplete={(o) => !o && closed()}>
    <Dialog.Content class="max-h-dialog overflow-y-auto sm:max-w-md" data-testid="mentioned-in">
      <Dialog.Header>
        <Dialog.Title>{m.mentioned_in()}</Dialog.Title>
        <Dialog.Description class="truncate"
          >{plainTitle(task?.title ?? '').trim() || m.untitled()}</Dialog.Description
        >
      </Dialog.Header>
      {@render rows(false)}
    </Dialog.Content>
  </Dialog.Root>
{/if}
