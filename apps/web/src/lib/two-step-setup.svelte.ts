import * as api from './api';
import { TwoStepFlow } from './two-step-flow.svelte';

/** Counts up when the account's two-factor authentication changed here (its settings row reloads). */
export const twoStepChanges = $state({ count: 0 });

/**
 * The setup of this account's two-factor authentication: one for the app, not the settings
 * page's own, so that its backup codes stay when Settings closes or is drawn anew under it (a
 * phone turned, a notification). MainApp shows its dialog.
 */
export const twoStepSetup = new TwoStepFlow(
  {
    start: api.startTwoStep,
    confirm: api.confirmTwoStep,
    renew: api.newBackupCodes,
    isOn: async () => (await api.getTwoStep()).on,
  },
  () => twoStepChanges.count++,
);
