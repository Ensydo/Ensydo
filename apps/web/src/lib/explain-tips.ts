import { m } from './i18n';
import type { ExplainId } from './tips.svelte';

/**
 * What the first-checklist and first-subtask tips say (tips.explain, Qa09AQO3): their own module,
 * loaded when one is about to show, so their long texts aren't in what every start loads.
 */
export const EXPLAIN_TEXT: Record<ExplainId, () => string> = {
  'explain-checklist': () => m.tip_explain_checklist(),
  'explain-subtask': () => m.tip_explain_subtask(),
};
