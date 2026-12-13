<script lang="ts">
  import { m } from '#lib/i18n.js';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import { Button } from '#lib/components/ui/button/index.js';
  import MoveSheet from './MoveSheet.svelte';
  import { app } from '#lib/app.svelte.js';
  import Flag from '@lucide/svelte/icons/flag';
  import UserRoundX from '@lucide/svelte/icons/user-round-x';
  import { PRIORITIES } from '#lib/priority.js';
  import MemberAvatar from './MemberAvatar.svelte';
  import SheetMenu from './SheetMenu.svelte';
  import SheetMenuItem from './SheetMenuItem.svelte';
  import TagSheet from './TagSheet.svelte';
  import { cn } from '#lib/utils.js';
  import { afterClose } from '#lib/back.svelte.js';
  import { MenuSheet } from './menu-sheet/index.js';
  import TaskMenuBody from './TaskMenuBody.svelte';
  import { detailMenu } from '#lib/task-detail/menu-model.js';
  import type { DetailProps } from '#lib/task-detail/props.js';
  import type { DetailState } from '#lib/task-detail/state.svelte.js';
  import type { EditBuffer } from '#lib/task-detail/edit-buffer.svelte.js';
  import type { ChecklistMode } from '#lib/task-detail/checklist.svelte.js';

  /**
   * Phones: the sheets over a task's details (TaskDetail): priority, assignee, place, tags and ⋯.
   */
  let {
    p,
    d,
    edit,
    checklist,
  }: {
    p: DetailProps;
    d: DetailState;
    edit: EditBuffer;
    checklist: ChecklistMode;
  } = $props();
</script>

{#snippet phoneSheets()}
  <SheetMenu
    sheet
    bind:open={() => d.picker('priority'), (o) => d.setPicker('priority', o)}
    title={m.priority()}
    testid="priority-sheet"
  >
    {#each PRIORITIES as level (level.value)}
      <SheetMenuItem
        checked={p.task.priority === level.value}
        onclick={() => {
          p.onchange(p.task.id, { priority: level.value });
          d.phoneSheet = null;
        }}
      >
        {#snippet icon()}<Flag class={cn(level.text, level.value && 'fill-current')} />{/snippet}
        {level.label()}
      </SheetMenuItem>
    {/each}
  </SheetMenu>

  {#if d.members.length > 1}
    <SheetMenu
      sheet
      bind:open={() => d.picker('assignee'), (o) => d.setPicker('assignee', o)}
      title={m.assign()}
      testid="assignee-sheet"
    >
      {#each d.members as u (u.id)}
        <SheetMenuItem
          checked={p.task.assignee === u.id}
          onclick={() => {
            edit.flush();
            p.onchange(p.task.id, { assignee: u.id });
            d.phoneSheet = null;
          }}
        >
          {#snippet icon()}<MemberAvatar userId={u.id} email={u.email} class="size-6" />{/snippet}
          {u.id === app.me?.id
            ? m.assignee_you({ name: app.nameOf(u.id, u.email) })
            : app.nameOf(u.id, u.email)}
        </SheetMenuItem>
      {/each}
      {#if p.task.assignee}
        <SheetMenuItem
          onclick={() => {
            edit.flush();
            p.onchange(p.task.id, { assignee: null });
            d.phoneSheet = null;
          }}
        >
          {#snippet icon()}<UserRoundX />{/snippet}
          {m.unassign()}
        </SheetMenuItem>
      {/if}
    </SheetMenu>
  {/if}

  <!-- Opened away from its list: there, beside the title (fIfRS3I6; it was a line of its own
       above the task's title). -->
  {#snippet showIn()}
    <Button
      variant="muted"
      size="sm"
      class="min-w-0 shrink"
      data-testid="detail-locate"
      onclick={() => {
        edit.flush();
        d.phoneSheet = null;
        void afterClose(() => p.onlocate!());
      }}
    >
      <span class="truncate">{m.details_show_in({ list: d.listName })}</span>
      <ArrowRight />
    </Button>
  {/snippet}
  <SheetMenu
    sheet
    bind:open={() => d.picker('place'), (o) => d.setPicker('place', o)}
    title={m.move_to()}
    testid="place-sheet"
    action={p.onlocate && !p.draft ? showIn : undefined}
  >
    <MoveSheet
      lists={p.lists}
      listId={p.task.listId}
      section={d.taskSection?.id ?? null}
      onpick={(listId, section) => {
        edit.flush();
        d.phoneSheet = null;
        if (p.draft && listId === p.task.listId) p.onchange(p.task.id, { section });
        // Once the sheet's history entry is left (else it would open the task again as it closes).
        else void afterClose(() => p.onmove(listId, section));
      }}
    />
  </SheetMenu>

  <TagSheet
    bind:open={() => d.picker('tags'), (o) => d.setPicker('tags', o)}
    tags={p.task.tags}
    suggestions={p.tags}
    onchange={(t) => {
      edit.flush();
      p.onchange(p.task.id, { tags: t });
    }}
  />

  <!-- The ⋯ sheet: the same menu as a row's and a desktop's ⋯ (TaskMenuBody, xwLID0Cr). -->
  <MenuSheet
    sheet
    bind:open={() => d.phoneSheet === 'more', (o) => (d.phoneSheet = o ? 'more' : null)}
    title={p.task.title.trim() || m.more()}
    testid="more-sheet"
  >
    <TaskMenuBody kind="sheet" menu={detailMenu(p, d, edit, checklist, true)} />
  </MenuSheet>
{/snippet}

{@render phoneSheets()}
