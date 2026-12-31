import type { DraftChange, DraftFate } from '@ensydo/kernel';
import { m } from '#lib/i18n.js';

/** A line of Markdown as plain text: without a list's, heading's or checkbox's marker */
const plainLine = (line: string) =>
  line
    .trim()
    .replace(/^(?:[-*+]\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+|\d+[.)]\s+|>\s*)/, '')
    .trim();

function changeText(c: DraftChange): string {
  switch (c.what) {
    case 'title':
      return m.history_renamed();
    case 'body': {
      const line = c.added.map(plainLine).find(Boolean);
      return line ? m.drafts_body_added({ line }) : m.history_set_body();
    }
    case 'checklist':
      return m.drafts_checklist({ count: c.count });
    case 'files':
      return m.drafts_files({ count: c.count });
    case 'completed':
      return m.history_completed();
    case 'reopened':
      return m.history_reopened();
    case 'dates':
      return m.history_set_due();
    case 'tags':
      return m.history_set_tags();
    case 'priority':
      return m.history_set_priority();
    case 'other':
      return m.drafts_other();
    case 'comments':
      return m.drafts_comments({ count: c.count });
    case 'subtasks':
      return m.drafts_subtasks({ count: c.count });
    case 'comment':
      return m.drafts_comment({ body: c.body.split('\n').map(plainLine).find(Boolean) ?? '' });
  }
}

/** What was changed here, in a line: "Description: + Notes from the train · 1 checklist line" */
export const draftChanges = (changes: DraftChange[]) => changes.map(changeText).join(' · ');

/** What isn't here any more, without a word why: a draft's list, or a routine out of its list */
export type Missing = 'list' | 'routine';

/**
 * What happened to a draft's task: "Ben deleted it for good", "Moved to Work, which you can't
 * edit". The user's own other device isn't named (`me`). `missing`: what isn't here any more
 * when nothing here says why (Drafts.missing).
 */
export function draftFateText(
  fate: DraftFate,
  me: string | null | undefined,
  nameOf: (userId: string) => string,
  listName: (listId: string) => string | null,
  missing?: Missing,
): string {
  if (missing === 'list') return m.drafts_gone();
  if (missing === 'routine') return m.ask_why_gone();
  const name = fate.by && fate.by !== me ? nameOf(fate.by) : '';
  if (fate.how === 'deleted') return name ? m.drafts_deleted_by({ name }) : m.drafts_deleted();
  const list = fate.to ? listName(fate.to) : null;
  if (list) return name ? m.drafts_moved_to_by({ name, list }) : m.drafts_moved_to({ list });
  return name ? m.drafts_moved_by({ name }) : m.drafts_moved();
}
