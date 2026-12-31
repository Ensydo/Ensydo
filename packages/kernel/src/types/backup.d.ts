import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupFormatError,
  BackupManifestSchema,
  BackupTooNewError,
} from '../data/backup';
export {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupFormatError,
  BackupManifestSchema,
  BackupTooNewError,
};
import { readBackup, writeBackup } from '../shell/backup';
export { readBackup, writeBackup };
import * as v from 'valibot';
import { type RecoverySlot, type SpaceInfo } from './protocol';
/** A record in a backup: what the server stores, without its seq. */
export interface BackupRecord {
  space_id: string;
  id: string;
  key_id: string;
  ciphertext: Uint8Array;
  /** The server had it as it was when the backup was made; missing in older backups. */
  sent?: boolean;
}
export type BackupManifest = v.InferOutput<typeof BackupManifestSchema>;
/** An attachment in a backup: its list, file ID, the task or comment it's on, its ciphertext. */
export interface BackupFile {
  space: string;
  id: string;
  item: string;
  data: Uint8Array;
}
export interface BackupContents {
  userId: string;
  recovery: RecoverySlot;
  spaces: Pick<SpaceInfo, 'id' | 'kind' | 'role'>[];
  records: BackupRecord[];
  /** Attachments, one after the other; null for one that can't be had (skipped, counted). */
  files: AsyncIterable<{
    space: string;
    id: string;
    item: string;
    data: Uint8Array | null;
  }>;
}
export interface BackupWritten {
  records: number;
  files: number;
  /** Attachments that couldn't be had (not cached and the server unreachable) */
  missing: number;
  bytes: number;
}
/** A backup's first part, read before its attachments. */
export interface BackupHead {
  manifest: BackupManifest;
  records: BackupRecord[];
}
/**
 * The backup's master key, with the recovery key. Throws WrongRecoveryKeyError if it doesn't
 * match.
 */
export declare function openBackupKey(
  manifest: BackupManifest,
  recoveryKey: string,
): Promise<Uint8Array>;
