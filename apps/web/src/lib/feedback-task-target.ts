/**
 * Where "Make a task" in the admin's feedback inbox puts the task: the list
 * and section this admin picked, remembered on this device. The server isn't involved: the
 * browser makes the task like any other (end-to-end encrypted). Without a pick, or when the picked
 * list or section is gone, the list named Agents (the agents' plan), else the Inbox.
 */
const KEY = 'ensydo:feedback-task-target';

export interface TaskTarget {
  listId: string;
  section: string | null;
}
interface Pickable {
  id: string;
  name: string;
  kind?: string;
  sections: { id: string; name: string }[];
}

export function savedTarget(): TaskTarget | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<TaskTarget> | null;
    return v && typeof v.listId === 'string'
      ? { listId: v.listId, section: typeof v.section === 'string' ? v.section : null }
      : null;
  } catch {
    return null;
  }
}

export function saveTarget(t: TaskTarget) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    // Storage full or blocked: the pick lasts until the page closes
  }
}

/** The list and section to use now, from what was picked and the lists that exist. */
export function resolveTarget<L extends Pickable>(
  lists: readonly L[],
  inbox: L | null | undefined,
  picked: TaskTarget | null,
): { list: L; section: { id: string; name: string } | null } | null {
  const chosen = picked && lists.find((l) => l.id === picked.listId && l.kind !== 'area');
  const list =
    chosen ?? lists.find((l) => l.name === 'Agents' && l.kind !== 'area') ?? inbox ?? null;
  if (!list) return null;
  const section = (chosen && list.sections.find((s) => s.id === picked.section)) || null;
  return { list, section };
}
