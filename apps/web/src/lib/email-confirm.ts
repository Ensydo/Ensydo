import MailCheck from '@lucide/svelte/icons/mail-check';
import type { Me } from '@ensydo/kernel';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { ui } from './ui.svelte';

/**
 * The banner while this account's email isn't confirmed (task SmU5qJFE): nobody can share a list
 * with it until it is (sharing.ts findUser on the server). It stays, after each sync, until the
 * email is confirmed; ✕ closes it until the next start (Settings › Sign-in & unlock still says
 * so). **Confirm** opens Settings › Email, which mails a code and takes it (QTz8rUC7).
 */
const KEY = 'email-confirm';
let closed = false;

/** For tests: a new start */
export function resetEmailConfirm() {
  closed = false;
  feedback.clear(KEY);
}

/** Whether `me` still has to confirm an email (agents and older servers don't). */
export const unconfirmed = (me: Pick<Me, 'email' | 'emailVerified' | 'agentOf'> | null) =>
  !!me?.email && me.emailVerified === false && !me.agentOf;

export function showEmailConfirm(me: Pick<Me, 'email' | 'emailVerified' | 'agentOf'> | null) {
  if (!unconfirmed(me)) return feedback.clear(KEY);
  if (closed || feedback.notices.some((n) => n.key === KEY)) return;
  feedback.warn({
    key: KEY,
    tone: 'offer',
    icon: MailCheck,
    message: m.email_unconfirmed(),
    detail: m.email_unconfirmed_detail({ email: me!.email! }),
    action: {
      label: m.email_confirm_action(),
      // The action takes the banner down: it's back after the next sync until it's confirmed.
      run: () => {
        ui.emailConfirm = true;
        ui.settingsSection = 'privacy';
        ui.settings = true;
      },
    },
    // A typo at sign-up (nLGOWYoo): the address can be put right before it's confirmed.
    more: [
      {
        label: m.email_change_typo(),
        testid: 'email-confirm-typo',
        run: () => {
          ui.emailChange = true;
          ui.settingsSection = 'privacy';
          ui.settings = true;
        },
      },
    ],
    onclose: () => (closed = true),
  });
}
