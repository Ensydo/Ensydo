import FingerprintPattern from '@lucide/svelte/icons/fingerprint-pattern';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { claimStart } from './offers';
import { PasskeyCancelled, PasskeyFailed, passkeyHere, passkeysAvailable } from './passkeys';
import type { PasskeyInfo } from '@ensydo/kernel';

/** An offer is waiting on this device: set by an unlock that took more than a tap */
const DUE = 'ensydo:passkey-offer-due';
/** Its ✕, in the synced `tipsSeen`: no more offers, on any device */
export const PASSKEY_OFFER_SEEN = 'passkey-offer';

/**
 * What a new passkey does: one that can't unlock still needs the password to (Kwquf957).
 */
export function passkeyAddedNote(passkey: PasskeyInfo): string {
  return passkey.key ? m.passkeys_added() : m.passkeys_added_signin_password();
}

/**
 * After an unlock that took more than a tap (passphrase, another device, recovery key): a passkey
 * is offered, so next time one tap signs in and unlocks. The banner itself comes with
 * `showPasskeyOffer`, on this and every later start, until ✕ (on every device) or a passkey
 * was added or used here (Rahr5kXZ). Settings › Sign-in & unlock has it for good.
 */
export function offerPasskey() {
  if (!passkeysAvailable() || passkeyHere()) return;
  try {
    localStorage.setItem(DUE, '1');
  } catch {
    // No storage: no offer.
  }
}

/** The step after a new account's recovery key waits (PasskeyStep): kept across a reload */
const STEP = 'ensydo:passkey-step';

/**
 * A new account: "Log in faster next time" comes right after the recovery key (PasskeyStep),
 * where this browser can make passkeys and has none for it yet.
 */
export function markPasskeyStep() {
  if (!passkeysAvailable() || passkeyHere()) return;
  try {
    localStorage.setItem(STEP, '1');
  } catch {
    // No storage: no step.
  }
}

export function passkeyStepDue(): boolean {
  try {
    return !!localStorage.getItem(STEP);
  } catch {
    return false;
  }
}

/** Answered (a passkey, or Not now): it doesn't come back, and no banner offers it again. */
export function donePasskeyStep() {
  try {
    localStorage.removeItem(STEP);
  } catch {
    // No storage: nothing kept.
  }
  done();
}

function due(): boolean {
  try {
    return !!localStorage.getItem(DUE);
  } catch {
    return false;
  }
}

function done() {
  try {
    localStorage.removeItem(DUE);
  } catch {
    // No storage: nothing kept.
  }
}

/**
 * The passkey banner when one is offered on this device (offerPasskey), by the rules of offers.ts
 * (one a start), except that ✕ ends it for good, synced (`dismiss`; `dismissed`: it was, maybe
 * on another device). Returns whether it showed.
 */
export function showPasskeyOffer({
  add,
  dismissed,
  dismiss,
}: {
  add: () => Promise<PasskeyInfo>;
  dismissed: boolean;
  dismiss: () => void;
}): boolean {
  if (!due()) return false;
  if (dismissed || passkeyHere() || !passkeysAvailable()) {
    done();
    return false;
  }
  if (!claimStart('passkey-offer')) return false;
  feedback.warn({
    key: 'passkey-offer',
    tone: 'offer',
    icon: FingerprintPattern,
    message: m.passkey_offer_title(),
    detail: m.passkey_offer_text(),
    action: {
      label: m.passkey_offer_add(),
      run: async () => {
        try {
          const passkey = await add();
          done();
          feedback.note(passkeyAddedNote(passkey));
        } catch (err) {
          if (err instanceof PasskeyCancelled) return;
          feedback.warn({
            key: 'passkey-offer',
            message:
              err instanceof PasskeyFailed && err.code === 'exists'
                ? m.passkeys_exists()
                : m.passkeys_failed(),
          });
        }
      },
    },
    onclose: () => {
      done();
      dismiss();
      feedback.note(m.passkey_offer_closed());
    },
  });
  return true;
}
