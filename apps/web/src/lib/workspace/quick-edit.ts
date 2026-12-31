import { changeable } from '#lib/changeable.js';
import { addDays, nextMonday } from '#lib/dates.js';
import { m } from '#lib/i18n.js';
import { PRIORITIES } from '#lib/priority.js';
import { whenOf, type List, type Task } from '#lib/tasks.js';

/**
 * Quick edit (aflUdm3v): the common changes a dragged task can be dropped on, by the bottom pill.
 * Each option's `id` is what `data-quick` holds and `Drag.#quickDropped` applies.
 */
export interface QuickOption {
  id: string;
  label: string;
  /** The priority's colour class (Priority's options) */
  tint?: string;
}

/** The day a When option sets (null: no date), or undefined for any other option. */
export function quickDate(id: string, today: string): string | null | undefined {
  if (id === 'today') return today;
  if (id === 'tomorrow') return addDays(today, 1);
  if (id === 'week') return nextMonday(today); // next week's Monday (2vuEaFFg)
  if (id === 'nodate') return null;
  return undefined;
}

/**
 * The groups of options: When, Priority, and the task's list's sections (a list with sections)
 * or the lists to move it to. Complete is its own button.
 */
export function quickGroups(
  task: Task | undefined,
  lists: List[],
): { name: string; options: QuickOption[] }[] {
  const list = lists.find((l) => l.id === task?.listId);
  return [
    {
      name: m.when(),
      options: [
        { id: 'today', label: m.day_today() },
        { id: 'tomorrow', label: m.day_tomorrow() },
        { id: 'week', label: m.next_week() },
        { id: 'nodate', label: m.no_date() },
      ],
    },
    {
      name: m.priority(),
      options: PRIORITIES.map((p) => ({ id: `p${p.value}`, label: p.label(), tint: p.text })),
    },
    list?.sections.length
      ? {
          name: m.section(),
          options: [
            { id: 's:', label: m.no_section() },
            ...list.sections.map((s) => ({ id: `s:${s.id}`, label: s.name || m.untitled() })),
          ],
        }
      : {
          name: m.move_to(),
          options: lists
            .filter(changeable)
            .map((l) => ({ id: `l:${l.id}`, label: l.name || m.untitled() })),
        },
  ];
}

/** The task already has what the option sets: it shows greyed, and a drop there does nothing. */
export function quickCurrent(task: Task | undefined, id: string, today: string): boolean {
  if (!task) return false;
  const date = quickDate(id, today);
  if (date !== undefined) {
    const when = whenOf(task, today)?.date ?? null;
    return id === 'week' ? false : when === date;
  }
  if (/^p[0-3]$/.test(id)) return task.priority === Number(id.slice(1));
  if (id.startsWith('s:')) return (task.section ?? '') === id.slice(2);
  if (id.startsWith('l:')) return task.listId === id.slice(2);
  return false;
}
