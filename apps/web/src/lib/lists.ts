export { autoTagColor, colorBg, colorHeading, colorText, PALETTE } from './colors';

export type ListIconRef = { kind: 'lucide'; name: string } | { kind: 'emoji'; emoji: string };

/** What to show for a list: the Inbox icon for the Inbox, else its icon or the list icon. */
export function listIcon(list: { icon: string | null; inbox: boolean }): ListIconRef {
  if (list.inbox) return { kind: 'lucide', name: 'inbox' };
  const [kind, value] = list.icon?.split(/:(.*)/s) ?? [];
  if (kind === 'emoji' && value) return { kind: 'emoji', emoji: value };
  if (kind === 'lucide' && value && /^[a-z0-9-]+$/.test(value))
    return { kind: 'lucide', name: value };
  // A bare name: "Personal" areas made by 0.639.0 were given `house`, not `lucide:house`.
  if (list.icon && /^[a-z0-9-]+$/.test(list.icon)) return { kind: 'lucide', name: list.icon };
  return { kind: 'lucide', name: list.inbox ? 'inbox' : 'list' };
}

/* eslint-disable ensydo-style/tokens -- a colour palette (data) */
/** The smart views' icon colours, the same in the sidebar and above the view. */
export const VIEW_COLOURS: Record<string, string> = {
  today: 'text-amber-500',
  upcoming: 'text-red-500',
  anytime: 'text-teal-600 dark:text-teal-500',
  someday: 'text-stone-500 dark:text-stone-400',
  assigned: 'text-violet-500',
  start: 'text-purple-500',
  // The Notes view (1Gbh2nbZ)
  notes: 'text-sky-600 dark:text-sky-500',
};
/* eslint-enable ensydo-style/tokens */

/** The colours the lists, areas and habits have, which a new one's colour avoids (7JWccrgq) */
export const usedColors = (view: {
  lists: readonly { color: string | null }[];
  habits: readonly { color: string | null }[];
}): (string | null)[] => [...view.lists, ...view.habits].map((x) => x.color);

/** What the list editor changes (of a list there is, only what was changed in it). */
export type ListChanges = {
  name?: string;
  color?: string | null;
  tint?: string | null;
  icon?: string | null;
};
