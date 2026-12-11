import { beforeEach, describe, expect, it, vi } from 'vitest';
import { feedback } from './feedback.svelte';
import { resetEmailConfirm, showEmailConfirm } from './email-confirm';
import { ui } from './ui.svelte';

vi.mock('./i18n', () => ({
  m: new Proxy(
    {},
    { get: (_, key) => (args?: object) => `${String(key)}${args ? JSON.stringify(args) : ''}` },
  ),
}));

const notice = () => feedback.notices.find((n) => n.key === 'email-confirm');
const me = (emailVerified?: boolean, agentOf: string | null = null) => ({
  email: 'bob@example.org',
  emailVerified,
  agentOf,
});

describe('email confirmation banner', () => {
  beforeEach(() => {
    resetEmailConfirm();
    Object.assign(ui, { settings: false, settingsSection: null, emailConfirm: false });
  });

  it('shows only while the email is unconfirmed, and goes once it is', () => {
    showEmailConfirm(me(true));
    showEmailConfirm(me(undefined)); // an older server: nothing to say
    showEmailConfirm(me(false, 'owner')); // agents have no address of their own
    showEmailConfirm(null);
    expect(notice()).toBeUndefined();
    showEmailConfirm(me(false));
    expect(notice()).toMatchObject({
      tone: 'offer',
      message: 'email_unconfirmed',
      detail: 'email_unconfirmed_detail{"email":"bob@example.org"}',
      action: { label: 'email_confirm_action' },
    });
    showEmailConfirm(me(true));
    expect(notice()).toBeUndefined();
  });

  it('opens Settings › Email to confirm with a code, and is back until confirmed', async () => {
    showEmailConfirm(me(false));
    const action = notice()!.action!;
    feedback.clear('email-confirm'); // what pressing it does first (Notices.svelte)
    await action.run();
    expect(ui).toMatchObject({ settings: true, settingsSection: 'privacy', emailConfirm: true });
    showEmailConfirm(me(false)); // the next sync
    expect(notice()).toBeDefined();
  });

  it('stays closed after ✕ until the next start', () => {
    showEmailConfirm(me(false));
    notice()!.onclose!();
    feedback.clear('email-confirm');
    showEmailConfirm(me(false));
    expect(notice()).toBeUndefined();
    resetEmailConfirm();
    showEmailConfirm(me(false));
    expect(notice()).toBeDefined();
  });
});
