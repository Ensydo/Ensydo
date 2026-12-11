import { reportError } from '#lib/report.js';

/**
 * Looks for sections of another list still shown in `root` (marked `data-section-of`) and reports
 * them: once, two sections of an unrelated list stayed below a list's own after switching
 * (https://app.ensydo.com/t/z4Rz12VF), and it couldn't be reproduced. `shown`: the section IDs
 * the list view means to show, to tell a wrong model from rows Svelte left behind. Only IDs and
 * counts go out, never names.
 */
export function reportLeftoverSections(root: HTMLElement, listId: string, shown: Set<string>) {
  const others = [...root.querySelectorAll<HTMLElement>('[data-section-of]')].filter(
    (el) => el.dataset.sectionOf !== listId,
  );
  if (!others.length) return;
  const lists = new Set(others.map((el) => el.dataset.sectionOf));
  const inModel = others.filter((el) => shown.has(el.dataset.sectionId ?? '')).length;
  const rows = others.reduce((n, el) => n + el.querySelectorAll('[data-testid=task]').length, 0);
  const animations = others.reduce((n, el) => n + el.getAnimations({ subtree: true }).length, 0);
  reportError(
    'leftover sections',
    new Error(
      `${others.length} section(s) of ${lists.size} other list(s) shown in a list ` +
        `(${inModel} in the model, ${rows} rows, ${animations} animations running, ` +
        `page ${document.visibilityState})`,
    ),
  );
}
