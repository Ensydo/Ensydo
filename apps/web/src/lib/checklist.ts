import type { ChecklistItem, ChecklistValues } from '@ensydo/kernel';

export { checklistItems, type ChecklistItem } from '@ensydo/kernel';

const LINE = /^\s*[-*+]\s+\[([ xX])\][ \t]?(.*)$/;

/**
 * Turning a description into a checklist: its Markdown checkbox lines ("- [ ] milk") become
 * checklist lines, the rest stays the description.
 */
export function splitChecklist(body: string): {
  body: string;
  items: { text: string; done: boolean }[];
} {
  const items: { text: string; done: boolean }[] = [];
  const rest: string[] = [];
  for (const line of body.split('\n')) {
    const match = LINE.exec(line);
    if (!match) rest.push(line);
    // An empty box is no line worth keeping.
    else if (match[2]!.trim()) items.push({ text: match[2]!.trim(), done: match[1] !== ' ' });
  }
  return { body: rest.join('\n').trim(), items };
}

/** The other way: the checklist goes to the end of the description as Markdown checkbox lines. */
export function joinChecklist(body: string, items: readonly ChecklistItem[]): string {
  const lines = items
    .filter((i) => i.text.trim())
    .map((i) => `- [${i.done ? 'x' : ' '}] ${i.text}`);
  return [body.trimEnd(), lines.join('\n')].filter(Boolean).join('\n\n');
}

/**
 * The lines with changes applied that the view may not show yet (a line just typed or added
 * right before the checklist is turned off), in the view's order: open ones, then checked ones.
 */
export function withChanges(
  items: readonly ChecklistItem[],
  changes: Record<string, Partial<ChecklistValues>>,
): ChecklistItem[] {
  const byId = new Map(items.map((i) => [i.id, { ...i, deletedAt: null as string | null }]));
  for (const [id, c] of Object.entries(changes)) {
    const old = byId.get(id);
    if (old) byId.set(id, { ...old, ...c });
    else if (c.order !== undefined && !c.deletedAt)
      byId.set(id, { id, text: '', done: null, deletedAt: null, ...c, order: c.order });
  }
  const lines = [...byId.values()]
    .filter((l) => !l.deletedAt)
    .map(({ id, text, done, order }) => ({ id, text, done, order }))
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1));
  return [...lines.filter((i) => !i.done), ...lines.filter((i) => i.done)];
}
