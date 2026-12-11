import { part } from '#lib/lazy.svelte.js';

/**
 * Routines' parts other screens show only now and then, loaded on their own (lib/lazy.svelte.ts,
 * start-budget.json): the View options' choices (the phones' View sheet, the desktop's header) and
 * a routine's description line (its details, which open from Today too).
 */
export const routinesViewChoicesPart = part(() => import('./RoutinesViewChoices.svelte'));
export const routineDescriptionPart = part(() => import('./RoutineDescription.svelte'));
