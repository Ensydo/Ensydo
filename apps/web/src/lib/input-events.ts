/** What starts an interaction, whose first frame waits for it: a tap, a click, a key, Back */
export const INPUT_EVENTS = ['pointerdown', 'click', 'keydown', 'popstate'] as const;
/**
 * Keys held back for a view or dialog still loading (held-keys.ts): no listener after that one hears
 * of them, so who waits for inputs (between-inputs.ts) looks here too
 */
export const heldInputs = { count: 0 };
