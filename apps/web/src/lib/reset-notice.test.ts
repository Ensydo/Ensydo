import { beforeEach, describe, expect, it } from 'vitest';
import { feedback } from './feedback.svelte';
import { showRevoked } from './reset-notice';
import { ui } from './ui.svelte';

describe('after a password reset', () => {
  beforeEach(() => feedback.clear('reset-revoked'));

  it('says which API keys and agents went, and opens Settings › External access', () => {
    showRevoked({ apiKeys: 2, agents: 1 });
    const notice = feedback.notices.find((n) => n.key === 'reset-revoked')!;
    expect(notice.message).toBe(
      'After the password reset, your API keys and agents can no longer access your account.',
    );
    expect(notice.detail).toBe(
      'API keys revoked: 2 · Agents signed out: 1. Create new keys and reconnect your agents in Settings › External access.',
    );
    notice.action!.run();
    expect(ui).toMatchObject({ settings: true, settingsSection: 'agents' });
  });

  it('leaves out what had nothing, and says nothing when nothing went', () => {
    showRevoked({ apiKeys: 0, agents: 3 });
    expect(feedback.notices.find((n) => n.key === 'reset-revoked')!.detail).toMatch(
      /^Agents signed out: 3\. /,
    );
    feedback.clear('reset-revoked');
    showRevoked({ apiKeys: 0, agents: 0 });
    showRevoked(undefined);
    expect(feedback.notices.some((n) => n.key === 'reset-revoked')).toBe(false);
  });
});
