import * as v from 'valibot';
import { UuidSchema, RecoverySlotSchema } from './protocol';

/**
 * The encrypted backup (docs/architecture.md, "Backups"): a zip of what the server would hold for
 * the user, so it shows nothing the server doesn't see either:
 *
 * - `backup.json`: the format, when it was made, the user and space IDs with their kind and the
 *   user's role, and the key blob's recovery slot (the master key wrapped by the recovery key;
 *   the passphrase slot stays out: one way in is enough, and it would be one more to guess at);
 * - `records.msgpack`: every record as the server stores it (`[space, id, key, ciphertext]`),
 *   encrypted with the master key or its list's key, which are in key records themselves;
 * - `files/<space>/<file>/<item>`: each attachment's ciphertext, as uploaded.
 *
 * Entries are stored, not compressed: everything but the small JSON is ciphertext. The zip is
 * written and read as a stream, so attachments never have to be in memory all at once.
 */
export const BACKUP_FORMAT = 'ensydo-backup';
/** What backups made before the rename to Ensydo say; they stay readable. */
export const OLD_BACKUP_FORMAT = 'todo-backup';
export const BACKUP_VERSION = 1;

const SpaceSchema = v.object({
  id: UuidSchema,
  kind: v.picklist(['personal', 'list', 'profile']),
  role: v.picklist(['owner', 'editor', 'viewer']),
});

export const BackupManifestSchema = v.object({
  format: v.picklist([BACKUP_FORMAT, OLD_BACKUP_FORMAT]),
  v: v.number(),
  createdAt: v.string(),
  userId: UuidSchema,
  recovery: RecoverySlotSchema,
  spaces: v.array(SpaceSchema),
});

export class BackupFormatError extends Error {
  constructor(message = 'Not a backup of this app') {
    super(message);
    this.name = 'BackupFormatError';
  }
}

/** A backup made by a newer version of the app. */
export class BackupTooNewError extends Error {
  constructor() {
    super('This backup was made by a newer version of the app');
    this.name = 'BackupTooNewError';
  }
}
