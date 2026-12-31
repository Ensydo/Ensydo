/**
 * Groups of choices with the keyboard: every radiogroup and tablist is one Tab stop, the chosen one
 * (Settings had 18 stops before its page, a colour picker 23), and the arrows go through it. Loaded
 * with the first Tab (+layout), for every group there is, so none has to bring its own.
 *
 * An arrow only moves the focus: Space or Enter chooses. A choice here often does something at once
 * (saves, syncs, goes to the next question), so none is made on the way to another.
 */

const GROUP = '[role=radiogroup],[role=tablist]';
const CHOICE = '[role=radio],[role=tab]';
const CHOSEN = '[aria-checked=true],[aria-selected=true]';

const groupOf = (el: EventTarget | null) =>
  el instanceof Element && el.matches(CHOICE) ? el.closest<HTMLElement>(GROUP) : null;

/** A group's choices that can be gone to (another group inside has its own) */
const choices = (group: HTMLElement) =>
  [...group.querySelectorAll<HTMLElement>(CHOICE)].filter(
    (el) => el.closest(GROUP) === group && !el.matches(':disabled') && el.checkVisibility(),
  );

/** Where a key goes from the `at`th of `n`, around the ends; null: not a key of ours */
export function choiceAt(key: string, at: number, n: number): number | null {
  if (key === 'ArrowDown' || key === 'ArrowRight') return (at + 1) % n;
  if (key === 'ArrowUp' || key === 'ArrowLeft') return (at - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}

/** Starts it; returns the stop */
export function choiceKeys(doc: Document): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  /** Tab is moving the focus right now */
  let tabbing = false;

  // Before anything else hears it: a dialog's focus trap looks for what Tab goes to as well.
  doc.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Tab') return;
      tabbing = true;
      const group = groupOf(e.target);
      const others = group ? choices(group).filter((el) => el !== e.target) : [];
      const had = others.map((el) => el.getAttribute('tabindex'));
      for (const el of others) el.tabIndex = -1;
      setTimeout(() => {
        tabbing = false;
        others.forEach((el, i) => {
          if (had[i] === null) el.removeAttribute('tabindex');
          else el.setAttribute('tabindex', had[i]!);
        });
      });
    },
    { capture: true, signal },
  );

  doc.addEventListener(
    'focusin',
    (e) => {
      const group = tabbing && groupOf(e.target);
      if (!group || group.contains(e.relatedTarget as Node | null)) return;
      const chosen = choices(group).find((el) => el.matches(CHOSEN));
      if (chosen && chosen !== e.target) chosen.focus();
    },
    { signal },
  );

  doc.addEventListener(
    'keydown',
    (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const group = groupOf(e.target);
      if (!group) return;
      const all = choices(group);
      const to = choiceAt(e.key, all.indexOf(e.target as HTMLElement), all.length);
      if (to === null) return;
      // (Not the page's own arrow keys too, e.g. the calendar's next week.)
      e.preventDefault();
      e.stopPropagation();
      all[to]?.focus();
    },
    { signal },
  );

  return () => controller.abort();
}
