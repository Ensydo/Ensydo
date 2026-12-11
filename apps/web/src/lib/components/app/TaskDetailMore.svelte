<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
  import { Button } from '#lib/components/ui/button/index.js';
  import type { DetailProps } from '#lib/task-detail/props.js';
  import type { DetailState } from '#lib/task-detail/state.svelte.js';
  import type { EditBuffer } from '#lib/task-detail/edit-buffer.svelte.js';
  import type { ChecklistMode } from '#lib/task-detail/checklist.svelte.js';
  import { detailMenu } from '#lib/task-detail/menu-model.js';
  import TaskMenuBody from './TaskMenuBody.svelte';

  /**
   * The task's ⋯ on desktops (TaskDetail's bottom row, its last action before Save): the same
   * menu as its row's right-click (TaskMenuBody, xwLID0Cr; a ⊕ first in the row until then).
   */
  let {
    p,
    d,
    edit,
    checklist,
    class: className = '',
  }: {
    p: DetailProps;
    d: DetailState;
    edit: EditBuffer;
    checklist: ChecklistMode;
    class?: string;
  } = $props();
</script>

<DropdownMenu.Root bind:open={d.moreOpen}>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        size="icon-sm"
        class={['text-muted-foreground', className]}
        aria-label={m.more()}
        {...tip(m.more())}
        data-testid="detail-more"
      >
        <Ellipsis />
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content
    align="end"
    side="bottom"
    collisionPadding={8}
    class="max-h-[calc(100dvh-1rem)] w-[18.5rem] max-w-[calc(100vw-1rem)] overflow-y-auto"
    data-testid="more-menu"
  >
    <TaskMenuBody
      kind="dropdown"
      menu={detailMenu(p, d, edit, checklist, false)}
      onclose={() => (d.moreOpen = false)}
    />
  </DropdownMenu.Content>
</DropdownMenu.Root>
