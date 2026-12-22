import { m } from '#lib/i18n.js';
import groups from './icon-groups.json';

/**
 * The icons the picker shows while browsing: what people make lists for, in everyday groups, each
 * icon in one group, told apart at 24 px. Search still finds every Lucide icon. The groups live in
 * `icon-groups.json`, which the native Android app's copy is made from too (`pnpm icons:android`
 * after a change). Current Lucide names only (lucide.test.ts).
 */
export type IconGroup = keyof typeof groups;
export const ICON_GROUPS: Record<IconGroup, readonly string[]> = groups;
export const GROUP_IDS = Object.keys(groups) as IconGroup[];

/** A group's name, in the app's language */
export const GROUP_LABELS: Record<IconGroup, () => string> = {
  general: m.icons_cat_general,
  home: m.icons_cat_home,
  food: m.icons_cat_food,
  shopping: m.icons_cat_shopping,
  work: m.icons_cat_work,
  health: m.icons_cat_health,
  travel: m.icons_cat_travel,
  nature: m.icons_cat_nature,
  leisure: m.icons_cat_leisure,
  people: m.icons_cat_people,
};

/** The group an icon (its current name) is in; undefined for one only search finds */
export const groupOf = (name: string) => GROUP_IDS.find((id) => ICON_GROUPS[id].includes(name));

/**
 * The Recent icons: the ones picked before, and an icon in no group that the picker opened with
 * ([opened]) or that is picked now ([selected]), so it shows as picked and can be gone back to.
 */
export function recentIcons(
  recents: readonly string[],
  opened: string | null,
  selected: string | null,
): string[] {
  const own = (name: string | null) => (name && !groupOf(name) ? [name] : []);
  return [...new Set([...own(opened), ...recents, ...own(selected)])];
}
