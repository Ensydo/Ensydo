import type { SettingsSection } from '#lib/components/app/settings/section-ids.js';

/** App-wide UI state that several components open or read. */
export const ui = $state({
  /** The Settings dialog (opened from the sidebar, or the phone bar's Me) */
  settings: false,
  /** The Settings section to open on, e.g. Devices from the account menu (cleared once shown) */
  settingsSection: null as SettingsSection | null,
  /** Opens the Admin menu (its list of sections on phones), not Settings (cleared once shown) */
  settingsAdmin: false,
  /** The section shown while Settings is open, for the URL ('': a phone's list of them) */
  settingsAt: null as string | null,
  /** The keyboard shortcuts overview */
  shortcuts: false,
  /** The account sheet (NavUser's account row) */
  account: false,
  /** Settings › Your data starts turning backups on as it opens (the backup reminder's button) */
  backupTurnOn: false,
  /** The recovery key check (recovery-check.ts), from its banner */
  recoveryCheck: false,
  /** Settings › Privacy & security opens its email change form (the confirm banner's Wrong address?) */
  emailChange: false,
  /** Settings › Privacy & security confirms the email with a code (the confirm banner's Confirm) */
  emailConfirm: false,
});

/** Whether this is an Apple device, where shortcuts use ⌘ instead of Ctrl. */
export const isApple =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(
    (navigator as Navigator & { userAgentData?: { platform: string } }).userAgentData?.platform ??
      navigator.platform,
  );
