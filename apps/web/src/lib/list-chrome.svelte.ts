import type { OutlineForm } from './section-outline.js';

/**
 * What the list shown tells its header (PageHeader) about where it's scrolled to: the section in
 * view, and whether its outline in the margin names it (SectionOutline); whether the filter chips
 * have scrolled out of sight (TagFilterBar). The header then says it instead: "› This week" and
 * the chosen tags (B6UPcQs4).
 */
export const listChrome = $state({
  /** The list's sections, as the outline shows them */
  sections: [] as { id: string; name: string }[],
  /** The section in view */
  current: null as string | null,
  /** How the outline shows the sections ('none' on phones and in narrow windows) */
  form: 'none' as OutlineForm,
  /** The first section's heading has scrolled out of sight at the top */
  past: false,
  /** Scrolls the list to a section */
  jump: null as ((id: string) => void) | null,
  /** The filter chips (in the list) have scrolled out of sight at the top */
  chipsAway: false,
});
