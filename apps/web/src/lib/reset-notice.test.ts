import { beforeEach, describe, expect, it } from 'vitest';
import { feedback } from './feedback.svelte';
import { showRevoked } from './reset-notice';
import { ui } from './ui.svelte';

describe('after a password reset', () => {
  beforeEach(() => feedback.clear('reset-revoked'));

  it('says which API keys and agents went, and opens Settings › API keys & agents', () => {
    showRevoked({ apiKeys: 2, agents: 1 });
    const notice = feedback.notices.find((n) => n.key === 'reset-revoked')!;
    expect(notice.message).toBe(
      'The password reset removed ways into your account that someone else may have added.',
    );
    expect(notice.detail).toBe(
      'API keys revoked: 2 · Agents signed out: 1. Create new keys and reconnect your agents in Settings › API keys & agents.',
    );
    notice.action!.run();
    expect(ui).toMatchObject({ settings: true, settingsSection: 'agents' });
  });

  it('says how many passkeys went, and where to add them again', () => {
    showRevoked({ apiKeys: 1, agents: 0, passkeys: 2 });
    expect(feedback.notices.find((n) => n.key === 'reset-revoked')!.detail).toBe(
      'API keys revoked: 1 · Passkeys removed: 2. Create new keys and reconnect your agents in Settings › API keys & agents. Add your passkeys again in Settings › Privacy & security.',
    );
    feedback.clear('reset-revoked');

    showRevoked({ apiKeys: 0, agents: 0, passkeys: 1 });
    const notice = feedback.notices.find((n) => n.key === 'reset-revoked')!;
    expect(notice.detail).toBe(
      'Passkeys removed: 1. Add your passkeys again in Settings › Privacy & security.',
    );
    notice.action!.run();
    expect(ui).toMatchObject({ settings: true, settingsSection: 'privacy' });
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
