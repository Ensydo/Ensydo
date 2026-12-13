import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { ui } from './ui.svelte';
import type { Revoked } from './api';

/**
 * After a password reset that revoked the account's API keys, signed out its agents or removed
 * passkeys (the server's revokeWaysIn: whoever held the account may have made them): says what
 * went, and opens Settings where they're made again (External access, or for passkeys alone
 * Privacy & security).
 */
export function showRevoked(revoked: Revoked | undefined) {
  const passkeys = revoked?.passkeys ?? 0;
  if (!revoked || (!revoked.apiKeys && !revoked.agents && !passkeys)) return;
  const external = !!(revoked.apiKeys || revoked.agents);
  const what = [
    ...(revoked.apiKeys ? [m.reset_revoked_keys({ n: revoked.apiKeys })] : []),
    ...(revoked.agents ? [m.reset_revoked_agents({ n: revoked.agents })] : []),
    ...(passkeys ? [m.reset_revoked_passkeys({ n: passkeys })] : []),
  ];
  const how = [
    ...(external ? [m.reset_revoked_how()] : []),
    ...(passkeys ? [m.reset_revoked_passkeys_how()] : []),
  ];
  feedback.warn({
    key: 'reset-revoked',
    message: m.reset_revoked(),
    detail: `${what.join(' · ')}. ${how.join(' ')}`,
    action: external
      ? {
          label: m.settings_agents(),
          run: () => {
            ui.settingsSection = 'agents';
            ui.settings = true;
          },
        }
      : {
          label: m.settings_privacy_security(),
          run: () => {
            ui.settingsSection = 'privacy';
            ui.settings = true;
          },
        },
  });
}
