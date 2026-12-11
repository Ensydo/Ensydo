import type { Sql } from 'postgres';
/** The sync protocol from which apps use Ensydo's labels (protocol.ts SYNC_PROTOCOL 4) */
const LABELS_PROTOCOL = 4;
import { withEmails } from './data-key';

/** What one account still holds under the old "todo…" crypto labels (task d5xdrCQS). */
export type OldLabels = {
  id: string;
  email: string | null;
  kind: 'user' | 'agent';
  /** The passphrase key slot is sealed with old labels; `passphraseLogin`: it's a login slot. */
  passphraseOld: boolean;
  passphraseLogin: boolean;
  /** Informational: the recovery slot is old (it's re-sealed when the user next has the key). */
  recoveryOld: boolean;
  passwordOld: boolean;
  passkeysOld: number;
  /**
   * Live records under old-generation derived IDs: in the personal space unkeyed or keyed with
   * todo's labels (it takes neither any more, sync.ts), in owned lists only those keyed with
   * todo's labels. Lists hold unkeyed ones on purpose (moved copies, occurrences: keys.ts
   * movedRecordId, occurrenceRecordId), which the server can't tell from older ones: those are
   * `cli.js legacy-ids`' (4wxRRTZJ).
   */
  personalOld: number;
  listsOld: number;
  /** Reminders were last uploaded by an app from before this protocol. */
  remindersOld: boolean;
  /** Informational: sessions whose last pull wasn't on this protocol, and the latest of them. */
  sessionsOld: number;
  sessionsLastSeen: Date | null;
};

/**
 * Old-generation derived record IDs: UUIDs with version digit 8 and a variant digit of
 * 8, 9, a, b (the first generation, unkeyed: protocol.ts isLegacyDerivedId) or e, f (the second,
 * keyed with todo's labels: isOldKeyedId).
 */
const OLD_ID = (sql: Sql) =>
  sql`substr(r.id::text, 15, 1) = '8' and substr(r.id::text, 20, 1) in ('8', '9', 'a', 'b', 'e', 'f')`;
/** Only those keyed with todo's labels (isOldKeyedId). */
const OLD_KEYED_ID = (sql: Sql) =>
  sql`substr(r.id::text, 15, 1) = '8' and substr(r.id::text, 20, 1) in ('e', 'f')`;

/** One row per account (agents too), read only. */
export const oldLabels = async (sql: Sql): Promise<OldLabels[]> =>
  withEmails(
    await sql<(Omit<OldLabels, 'email'> & { email: Buffer | null })[]>`
    select u.id, u.email_enc as email,
      case when u.owner_id is null then 'user' else 'agent' end as kind,
      coalesce(k.blob->'passphrase'->>'labels' is null and k.blob->'passphrase' is not null,
        false) as "passphraseOld",
      coalesce(k.blob->'passphrase' ? 'login', false) as "passphraseLogin",
      coalesce(k.blob->'recovery'->>'labels' is null and k.blob->'recovery' is not null,
        false) as "recoveryOld",
      (u.password_hash is not null and u.password_labels is null) as "passwordOld",
      (select count(*)::int from passkeys p
        where p.user_id = u.id and p.wrapped_key is not null
          and p.wrapped_key->>'labels' is null) as "passkeysOld",
      (select count(*)::int from records r
        where r.space_id = u.id and r.ciphertext is not null and ${OLD_ID(sql)}
          and exists (select 1 from spaces s
            where s.id = u.id and s.kind = 'personal' and s.deleted_at is null)) as "personalOld",
      (select count(*)::int from records r
        join spaces s on s.id = r.space_id and s.kind = 'list' and s.deleted_at is null
        join space_members m on m.space_id = s.id and m.user_id = u.id and m.role = 'owner'
        where r.ciphertext is not null and ${OLD_KEYED_ID(sql)}) as "listsOld",
      (exists (select 1 from reminders rm where rm.user_id = u.id)
        and (u.reminders_protocol is null or u.reminders_protocol < ${LABELS_PROTOCOL})
      ) as "remindersOld",
      (select count(*)::int from sessions se
        where se.user_id = u.id
          and (se.sync_protocol is null or se.sync_protocol < ${LABELS_PROTOCOL})) as "sessionsOld",
      (select max(se.last_seen_at) from sessions se
        where se.user_id = u.id
          and (se.sync_protocol is null or se.sync_protocol < ${LABELS_PROTOCOL})) as "sessionsLastSeen"
    from users u left join key_blobs k on k.user_id = u.id
    order by u.created_at, u.id`,
  );

/** Nothing of the account is under old labels any more (recovery slot and sessions don't count). */
export const oldLabelsDone = (row: OldLabels) =>
  !row.passphraseOld &&
  !row.passwordOld &&
  row.passkeysOld === 0 &&
  row.personalOld === 0 &&
  row.listsOld === 0 &&
  !row.remindersOld;
