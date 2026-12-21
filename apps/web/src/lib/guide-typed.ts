import type { Due, Repeat } from '@ensydo/kernel';

// What the guide's texts answer (X6hx668Y): only the lazily loaded EmptyGuide and GuideBubble use
// these, so they stay out of what every start loads (guide.ts rides with guide.svelte.ts).

/**
 * What the first task's title says so far, for the line under the examples (EmptyGuide) or the
 * bubble at a new task: nothing yet, no date (it stays in the Inbox: a date word to add is
 * offered), a date, or a repeat. `q`: the title read as quick add (lib/quickadd.ts).
 */
export type Typed = 'empty' | 'undated' | 'dated' | 'repeats';
export function typedKind(
  q: {
    text: string;
    when: Due | null;
    repeat: Repeat | null;
    evening: boolean;
    deadline: Due | null;
  } | null,
): Typed {
  if (!q || !q.text.trim()) return 'empty';
  if (q.repeat) return 'repeats';
  return q.when || q.evening || q.deadline ? 'dated' : 'undated';
}
