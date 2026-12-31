import type { TwoStepFlow } from './two-step-flow.svelte';

/**
 * The setup whose dialog MainApp shows. Only this is there at every start: the flow itself comes with
 * the settings that open it (two-step-setup.svelte.ts) and stays when they close.
 */
export const twoStepShown = $state<{ flow: TwoStepFlow | null }>({ flow: null });
