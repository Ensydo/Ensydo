import CalendarDays from '@lucide/svelte/icons/calendar-days';
import Hourglass from '@lucide/svelte/icons/hourglass';
import Flag from '@lucide/svelte/icons/flag';
import UserRound from '@lucide/svelte/icons/user-round';
import TagIcon from '@lucide/svelte/icons/tag';
import ListTree from '@lucide/svelte/icons/list-tree';
import ListChecks from '@lucide/svelte/icons/list-checks';
import Paperclip from '@lucide/svelte/icons/paperclip';
import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
import History from '@lucide/svelte/icons/history';
import Bell from '@lucide/svelte/icons/bell';
import Pin from '@lucide/svelte/icons/pin';
import Link2 from '@lucide/svelte/icons/link-2';
import Copy from '@lucide/svelte/icons/copy';
import { m } from './i18n';

/**
 * A task's actions that can also show as icon-only buttons in the bottom row of its details
 * (Settings → Appearance, synced as `detailActions`), in the row's order. What isn't there stays
 * in ⋯.
 */
export const DETAIL_ACTIONS = [
  { id: 'due', icon: CalendarDays, label: () => m.when() },
  { id: 'deadline', icon: Hourglass, label: () => m.deadline() },
  { id: 'priority', icon: Flag, label: () => m.priority() },
  { id: 'assign', icon: UserRound, label: () => m.assign() },
  { id: 'tags', icon: TagIcon, label: () => m.add_tag() },
  { id: 'subtask', icon: ListTree, label: () => m.add_subtask() },
  { id: 'checklist', icon: ListChecks, label: () => m.checklist() },
  { id: 'attach', icon: Paperclip, label: () => m.attach_file() },
  { id: 'comment', icon: MessageSquarePlus, label: () => m.comment_add() },
  { id: 'activity', icon: History, label: () => m.history_tab() },
  { id: 'follow', icon: Bell, label: () => m.follow_task() },
  { id: 'pin', icon: Pin, label: () => m.pin_task() },
  { id: 'link', icon: Link2, label: () => m.copy_link() },
  { id: 'duplicate', icon: Copy, label: () => m.duplicate() },
] as const;

export type DetailAction = (typeof DETAIL_ACTIONS)[number]['id'];

/**
 * The row until one's chosen. (No Move to: the place at the start of the row opens it. A row chosen
 * with it keeps the name, as a newer app's: `detailActions` leaves it out.)
 */
export const DEFAULT_DETAIL_ACTIONS: DetailAction[] = ['due', 'checklist'];

/** The chosen ones as a set, minus names this version doesn't know (a newer app's). */
export function detailActions(chosen: readonly string[]): Set<DetailAction> {
  const known = new Set<string>(DETAIL_ACTIONS.map((a) => a.id));
  return new Set(chosen.filter((id): id is DetailAction => known.has(id)));
}

/** `chosen` with `id` turned on or off, in the row's order */
export function toggleDetailAction(chosen: readonly string[], id: DetailAction, on: boolean) {
  const set = new Set(chosen);
  if (on) set.add(id);
  else set.delete(id);
  // Unknown names (a newer app's) stay, after the known ones.
  return [
    ...DETAIL_ACTIONS.map((a) => a.id).filter((a) => set.has(a)),
    ...[...set].filter((a) => !DETAIL_ACTIONS.some((d) => d.id === a)),
  ];
}
