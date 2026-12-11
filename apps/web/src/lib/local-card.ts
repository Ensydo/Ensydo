import Smartphone from '@lucide/svelte/icons/smartphone';
import { feedback } from './feedback.svelte';
import { folderBackups } from './backup';
import { m } from './i18n';
import { ui } from './ui.svelte';

/**
 * Local mode's reminder that the tasks are only on this device. It's the backup
 * step of Get started (lib/get-started.ts: after the first steps, Später, and a safety net after
 * two weeks or 30 tasks; NDThBpTl), not a banner of its own; the banner is left for Settings ›
 * Developer's Show backup reminder.
 */
const SINCE_KEY = 'ensydo:local-since';
const REMINDED_KEY = 'ensydo:backup-reminded';

export function localStarted(now = Date.now()) {
  localStorage.setItem(SINCE_KEY, String(now));
}

/** Since when this device runs in local mode (null: from before this was written down) */
export function localSince(): number | null {
  try {
    const since = Number(localStorage.getItem(SINCE_KEY));
    return since || null;
  } catch {
    return null;
  }
}

/**
 * The reminder, now (Settings › Developer's Show backup reminder). The app only: the web shows no
 * backup reminders.
 */
export function showBackupReminder(now = Date.now()) {
  if (!folderBackups) return;
  localStorage.setItem(REMINDED_KEY, String(now));
  feedback.warn({
    key: 'local-backup',
    tone: 'offer',
    icon: Smartphone,
    message: m.local_card_title(),
    detail: m.local_card_android(),
    action: {
      label: m.local_backup_turn_on(),
      run: () => {
        feedback.clear('local-backup');
        // Straight into turning them on (BackupSettings).
        ui.backupTurnOn = true;
        ui.settingsSection = 'data';
        ui.settings = true;
      },
    },
  });
}
