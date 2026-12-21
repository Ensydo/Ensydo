import { move as moveIds } from '@dnd-kit/helpers';
import { dragLabel } from '#lib/telemetry-span.js';
import type { DragDropProvider } from '@dnd-kit/svelte';
import { SHARED_WITH_YOU, type AreaGroup } from '@ensydo/kernel';
import type { ComponentProps } from 'svelte';
import { ownsList } from './areas.svelte.js';
import type { List } from './tasks.js';
import { tips } from './tips.svelte.js';

type Dnd = ComponentProps<typeof DragDropProvider>;

/**
 * Lists dragged among their areas (the sidebar, phones' Arrange sheet): among an area's lists and
 * into another area (dropped among its lists or on its heading, an `AreaDrop`); only into "Shared
 * with you" what's someone else's, and someone else's list in a shared area stays in it (its owner
 * moves it out). The rows are `AreaSortable`s (type `area-list`); other drags are left alone.
 * Call it while a component is made (it has an effect).
 */
export function areaListDrag(p: {
  groups: () => AreaGroup<List>[];
  lists: () => List[];
  /** Dropped: into `to` (an area's key), at `index` among `before`, the lists shown there now */
  onmove: (list: List, to: string, before: List[], index: number) => void;
}) {
  /** List IDs by area while dragging, until the new order shows */
  let order = $state<Record<string, string[]> | null>(null);
  let dragging = false;
  const ids = () =>
    Object.fromEntries(p.groups().map((g) => [g.key, g.lists.map((x) => x.list.id)]));
  const placeOf = (by: Record<string, string[]>, id: string) =>
    Object.keys(by).find((k) => by[k]!.includes(id));
  /** Where a list may go from where it is */
  function mayGo(list: List, from: string | undefined, to: string) {
    if (from === to) return true;
    if (to === SHARED_WITH_YOU) return !ownsList(list.id);
    // Someone else's list shared through its area: its owner moves it out.
    return ownsList(list.id) || !list.sharedParent;
  }
  // Saved (or changed under us): show the lists as they are.
  $effect(() => {
    const now = JSON.stringify(ids());
    if (order && !dragging && now === JSON.stringify(order)) order = null;
  });
  const ours = (e: { operation: { source: { type?: unknown } | null } }) =>
    e.operation.source?.type === 'area-list';

  const onDragStart: Dnd['onDragStart'] = (e) => {
    if (!ours(e)) return;
    dragLabel('area-drag', true);
    dragging = true;
    order = ids();
  };
  const onDragOver: Dnd['onDragOver'] = (e) => {
    if (!order || !ours(e)) return;
    const id = String(e.operation.source?.id);
    const list = p.lists().find((l) => l.id === id);
    const from = placeOf(ids(), id);
    // Over a heading: to the end of that area.
    const head = e.operation.target?.type === 'area' ? String(e.operation.target.id) : null;
    let next: Record<string, string[]>;
    if (head) {
      next = Object.fromEntries(
        Object.entries(order).map(([k, v]) => [k, v.filter((x) => x !== id)]),
      );
      next[head] = [...(next[head] ?? []), id];
    } else next = moveIds(order, e);
    const to = placeOf(next, id);
    if (!list || !to || !mayGo(list, from, to)) return;
    order = next;
  };
  const onDragEnd: Dnd['onDragEnd'] = (e) => {
    dragLabel(e.canceled ? 'drag-cancel' : 'drop', false);
    if (!ours(e)) return;
    dragging = false;
    const id = e.operation.source?.id;
    const after = order;
    if (e.canceled || !after || typeof id !== 'string') return void (order = null);
    const list = p.lists().find((l) => l.id === id);
    const to = placeOf(after, id);
    const group = p.groups().find((g) => g.key === to);
    if (!list || !to || !group) return void (order = null);
    const before = group.lists.map((x) => x.list);
    const index = after[to]!.indexOf(id);
    const moved = placeOf(ids(), id) !== to;
    if (!moved && before.findIndex((l) => l.id === id) === index) return void (order = null);
    // Dropped on an area's heading: the way the tip shows (Move to area points at it).
    if (e.operation.target?.type === 'area') tips.learned('nest-drag');
    p.onmove(list, to, before, index);
  };

  return {
    /** An area's lists as shown: in their new order while dragged */
    shownIn(g: AreaGroup<List>) {
      const shown = order?.[g.key];
      if (!shown) return g.lists;
      const all = p.groups().flatMap((x) => x.lists);
      return shown.flatMap((id) => all.find((x) => x.list.id === id) ?? []);
    },
    onDragStart,
    onDragOver,
    onDragEnd,
  };
}
