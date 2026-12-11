import { PersistedState } from 'runed';

/**
 * Search by meaning on this device (Settings › Assist; n232y15P), on unless turned off. Apart from
 * meaning.svelte.ts so the app's start reads it without loading the rest.
 */
export const meaningOn = new PersistedState<boolean>('ensydo:meaning-on', true);
