import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { ui } from './ui.svelte';

/** What a password reset revoked (the `revoked` of POST /api/auth/password/reset's answer). */
export interface Revoked {
  apiKeys: number;
  agents: number;
}

/**
 * After a password reset that revoked the account's API keys and signed out its agents (the
 * server's revokeKeysAndAgents: whoever held the account may have made them): says what went, and
 * opens Settings › External access to make them again.
 */
export function showRevoked(revoked: Revoked | undefined) {
  if (!revoked || (!revoked.apiKeys && !revoked.agents)) return;
  const what = [
    ...(revoked.apiKeys ? [m.reset_revoked_keys({ n: revoked.apiKeys })] : []),
    ...(revoked.agents ? [m.reset_revoked_agents({ n: revoked.agents })] : []),
  ];
  feedback.warn({
    key: 'reset-revoked',
    message: m.reset_revoked(),
    detail: `${what.join(' · ')}. ${m.reset_revoked_how()}`,
    action: {
      label: m.settings_agents(),
      run: () => {
        ui.settingsSection = 'agents';
        ui.settings = true;
      },
    },
  });
}
