/**
 * The backup being written into the folder right now (backup.ts), whoever started it (Back up
 * now, or the daily one): Settings › Backup shows its bar, also after being left and opened again.
 */
export const backupProgress = $state({
  running: false,
  /** Bytes written so far */
  done: 0,
  /** About how many it will be (records plus attachments); 0 while not known */
  total: 0,
});
