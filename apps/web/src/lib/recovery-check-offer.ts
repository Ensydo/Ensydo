import KeyRound from '@lucide/svelte/icons/key-round';
import { feedback } from './feedback.svelte';
import { m } from './i18n';
import { claimStart } from './offers';
import { due, later, startFrom } from './recovery-check';
import { ui } from './ui.svelte';

type Seen = Readonly<Record<string, string>>;

/** The synced `tipsSeen`, as the app keeps it (`app.synced.tipsSeen`) */
export interface SeenSetting {
  current: Seen;
}

/** I can't find it: where a new recovery key is made (Privacy & security; local mode: Your data). */
export function openLostRecoveryKey(local = false) {
  ui.settingsSection = local ? 'data' : 'privacy';
  ui.settings = true;
}

/**
 * The recovery key check's banner (recovery-check.ts) when it's due, by the rules of offers.ts
 * (one a start). Check it opens RecoveryCheckDialog; I can't find it opens Settings where a new
 * one is made; Not now and ✕ ask again in a week. First notes when the schedule starts, for an
 * account seen with a recovery key for the first time. Returns whether it showed.
 */
export function showRecoveryCheck({ seen, local }: { seen: SeenSetting; local: boolean }): boolean {
  const now = Date.now();
  const started = startFrom(seen.current, now);
  if (started) {
    seen.current = started;
    return false;
  }
  if (!due(seen.current, now)) return false;
  if (!claimStart('recovery-check')) return false;
  const wait = () => (seen.current = later(seen.current, Date.now()));
  feedback.warn({
    key: 'recovery-check',
    tone: 'offer',
    icon: KeyRound,
    message: m.rk_check_offer_title(),
    detail: local ? m.rk_check_offer_text_local() : m.rk_check_offer_text_password(),
    action: { label: m.rk_check_offer_check(), run: () => (ui.recoveryCheck = true) },
    more: [
      {
        label: m.rk_check_offer_lost(),
        run: () => {
          wait();
          openLostRecoveryKey(local);
        },
      },
      {
        label: m.rk_check_offer_later(),
        faint: true,
        testid: 'recovery-check-later',
        run: () => {
          wait();
          feedback.note(m.rk_check_offer_closed());
        },
      },
    ],
    onclose: () => {
      wait();
      feedback.note(m.rk_check_offer_closed());
    },
  });
  return true;
}
