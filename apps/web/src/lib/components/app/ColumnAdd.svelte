<script lang="ts">
  import { m } from '#lib/i18n.js';
  import Plus from '@lucide/svelte/icons/plus';
  import { addKey } from '#lib/add-key.svelte.js';
  import { named } from '#lib/named.js';
  import { Kbd } from '#lib/components/ui/kbd/index.js';
  import { getWorkspace } from '#lib/workspace/workspace.svelte.js';

  /**
   * "New task" at the bottom of a desktop board column (ASjd9HR9, crtxoBjt: the '+ New Task' stays at the
   * bottom, sticky, if the column is too long): opens the new-task card at the column's end. It sits
   * under the column's scroller (in ColumnBelow: a card dropped on it goes to the column's end),
   * so a long column scrolls above it and it stays in sight. Quiet
   * like a list's AddRow: with a mouse only on the column the pointer is over (always on an empty
   * one), with touch always (layout.css [data-column-add]); T beside it until that's been used a
   * few times (lib/add-key). The board's + menu and T/N click the first one (AddBar
   * addFromHeader). Hidden in its room while the new task it opened is being written in the
   * column (`adding`, 9cy4QWb8: hide the 'new task' button while the new task is being
   * edited, not move it somewhere). It's one more row of
   * the column (HhbJHJsf: same spacing as other tasks use between them, and the
   * + aligned with the checkboxes): the cards' height and pitch, its + centred on their checkboxes.
   */
  let {
    name,
    empty = false,
    adding = false,
    onopen,
  }: { name: string; empty?: boolean; adding?: boolean; onopen: () => void } = $props();

  const { drag } = getWorkspace();
</script>

<button
  type="button"
  class="text-muted-foreground hover:text-foreground focus-ring mx-1 -mt-1 flex h-8.5 w-[calc(100%-0.5rem)] shrink-0 items-center gap-2.5 rounded-control px-2 text-sm"
  aria-label={named(m.board_add_task(), m.add_to_section({ name }))}
  data-column-add
  data-empty={empty || undefined}
  data-dragging={drag.dragging || undefined}
  data-adding={adding || undefined}
  onclick={onopen}
>
  <Plus class="size-4" />
  {m.board_add_task()}
  {#if addKey.hint}<Kbd variant="quiet" class="pointer-coarse:hidden" aria-hidden="true">T</Kbd
    >{/if}
</button>
