import { part } from './lazy.svelte';

/**
 * The passkey step after a new account's recovery key (PasskeyStep.svelte), loaded ahead by the
 * recovery key's screen and shown by MainApp.
 */
export const passkeyStepPart = part(() => import('./components/app/PasskeyStep.svelte'));
