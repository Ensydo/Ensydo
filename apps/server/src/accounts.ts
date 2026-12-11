import type { FilesConfig } from './config';
import type { KdfParams } from '@ensydo/core/protocol';
import { createPersonalSpace, storedKdf } from './auth';
import { cancelForDeletion, type BillingProviders } from './billing-providers';
import type { Sql } from './db';
import { storeOf } from './storage';

/**
 * Deleting an account (task eZ25CUm9, docs/decisions.md): the person, their agents and
 * everything that's only theirs. What they wrote in lists of others stays (comments, tasks,
 * files): the members see the author as "Deleted user".
 */

/** What happens to a list the person owns that others are in: handed to a member, or deleted. */
export interface ListChoice {
  list: string;
  /** The member who takes it over (a person in the list), or null to delete it for everyone */
  to: string | null;
}

/** `shared_lists`: a shared list they own isn't in `choices` (self-service names every one) */
/** `billing_unreachable`: a subscription that still bills couldn't be stopped at its provider */
export type DeleteAccountError =
  'not_found' | 'last_admin' | 'shared_lists' | 'billing_unreachable';

export interface DeletedAccount {
  /** Everyone who was in a space with them, to tell their devices */
  notify: string[];
  /** Lists handed over, by list ID: the new owner */
  handedOver: Record<string, string>;
  /** Shared lists deleted for everyone */
  deletedLists: string[];
  /** `restart`: the new, empty account under the same login */
  restartedAs?: string;
}

/**
 * Deletes a person's account: their agents, their personal and profile spaces, lists only they
 * (and their agents) are in, their sessions, devices, passkeys, keys, push subscriptions,
 * reminders, invitations and shares (most of it by `on delete cascade` from `users`). Lists they
 * own that other people are in go to the member named in `choices` (`to: null` deletes it), else
 * to the person who's been in it longest; only a list with no other person in it is deleted.
 * `chooseAll` (self-service): refuses, changing nothing, unless `choices` names every such list.
 * Lists of others they were in, they leave: the owner's app makes a new key (`rekey_at`). Stored
 * files of the deleted spaces go at once.
 *
 * Touches only rows of this account, its agents and spaces they own or are in. The last admin
 * can't be deleted while other people are left (someone must run the instance).
 */
export async function deleteAccount(
  sql: Sql,
  files: FilesConfig | undefined,
  userId: string,
  choices: ListChoice[] = [],
  {
    chooseAll = false,
    restart,
    providers = new Map(),
  }: {
    chooseAll?: boolean;
    /**
     * Where its subscriptions are stopped first (billing-providers.ts). One at a provider that
     * isn't here (the CLI) refuses the deletion: it would keep charging.
     */
    providers?: BillingProviders;
    /**
     * Starting over after a password reset without the recovery key (docs/decisions.md):
     * the same transaction makes a new, empty account with the same login and this
     * password hash. Role, block, language and email settings carry over, so the last admin can
     * start over too. `kdf`: what the new password's login keys were derived with.
     */
    restart?: { hash: string; kdf: KdfParams | null };
  } = {},
): Promise<DeletedAccount | DeleteAccountError> {
  const result = await sql
    .begin(async (tx) => {
      // Admin changes and deletions one at a time, so two can't each leave the other as last admin.
      await tx`select pg_advisory_xact_lock(hashtext('ensydo admin roles'))`;
      const [user] = await tx<{ admin: boolean }[]>`
      select role = 'admin' as admin from users where id = ${userId} and owner_id is null
      for update`;
      if (!user) return 'not_found' as const;
      if (user.admin && !restart) {
        const [row] = await tx<{ admins: number; people: number }[]>`
        select count(*) filter (where role = 'admin' and blocked_at is null)::int as admins,
          count(*)::int as people
        from users where owner_id is null and id <> ${userId}`;
        if (row!.people > 0 && row!.admins === 0) return 'last_admin' as const;
      }
      const agents = await tx<{ id: string }[]>`select id from users where owner_id = ${userId}`;
      const gone = [userId, ...agents.map((a) => a.id)];
      const notify = await tx<{ user_id: string }[]>`
      select distinct m2.user_id from space_members m
      join space_members m2 on m2.space_id = m.space_id
      where m.user_id in ${tx(gone)} and m2.user_id not in ${tx(gone)}`;

      const chosen = new Map(choices.map((c) => [c.list, c.to]));
      const handedOver: Record<string, string> = {};
      const deletedLists: string[] = [];
      /** Stored files of the spaces emptied here: they go after the commit */
      const storedFiles: { space_id: string; id: string }[] = [];
      const owned = await tx<{ id: string; kind: string; owner: string }[]>`
      select s.id, s.kind, m.user_id as owner from spaces s join space_members m on m.space_id = s.id
      where m.user_id in ${tx(gone)} and m.role = 'owner' and s.deleted_at is null
      for update of s`;
      for (const s of owned) {
        if (s.kind === 'list') {
          // People who stay, longest in it first (agents never own lists).
          const heirs = await tx<{ user_id: string }[]>`
          select m.user_id from space_members m join users u on u.id = m.user_id
          where m.space_id = ${s.id} and u.owner_id is null and m.user_id not in ${tx(gone)}
          order by m.created_at, m.user_id`;
          // The person decides about each of their lists others are in (7Pck1ZTq); one an agent of theirs owns goes to the longest in it.
          if (chooseAll && s.owner === userId && heirs.length && !chosen.has(s.id))
            throw new Refused('shared_lists');
          const choice = chosen.get(s.id);
          const heir =
            choice === null
              ? undefined
              : (heirs.find((h) => h.user_id === choice) ?? heirs[0])?.user_id;
          if (heir) {
            // The heir can't leave meanwhile (removeMember locks the list too); if the row is
            // gone anyway, nothing is deleted rather than a list left without an owner.
            const promoted = await tx`update space_members set role = 'owner'
            where space_id = ${s.id} and user_id = ${heir} returning user_id`;
            if (!promoted.length) throw new Error(`the new owner of list ${s.id} left meanwhile`);
            handedOver[s.id] = heir;
            continue;
          }
          if (heirs.length) deletedLists.push(s.id);
        }
        storedFiles.push(
          ...(await tx<{ space_id: string; id: string }[]>`
          delete from files where space_id = ${s.id} returning space_id, id`),
        );
        await tx`delete from records where space_id = ${s.id}`;
        await tx`delete from space_members where space_id = ${s.id}`;
        await tx`delete from space_shares where space_id = ${s.id}`;
        // A list's row stays, so offline pushes can't create it again (like deleting a list).
        if (s.kind === 'list') await tx`update spaces set deleted_at = now() where id = ${s.id}`;
        else await tx`delete from spaces where id = ${s.id}`;
      }

      // Lists of others: they leave. The owner's app rotates the key, and members see "Deleted user".
      const left = await tx<{ space_id: string; user_id: string }[]>`
      select m.space_id, m.user_id from space_members m join spaces s on s.id = m.space_id
      where m.user_id in ${tx(gone)} and s.kind = 'list' and s.deleted_at is null`;
      for (const { space_id, user_id } of left)
        await tx`insert into deleted_members (space_id, user_id) values (${space_id}, ${user_id})
        on conflict do nothing`;
      const rekey = [...new Set(left.map((l) => l.space_id))];
      if (rekey.length) await tx`update spaces set rekey_at = now() where id in ${tx(rekey)}`;

      // Nothing refused it: a subscription that still bills stops at its provider, or it keeps
      // charging. Starting over keeps the billing account and so its subscription.
      if (!restart && !(await cancelForDeletion(tx, providers, userId)))
        throw new Refused('billing_unreachable');
      // The rest goes with the users rows (memberships, shares, sessions, keys, devices, ...).
      await tx`delete from users where owner_id = ${userId}`;
      // Starting over keeps the billing account (subscriptions, free sync) for the new ID;
      // deleting the account deletes it (its subscriptions were stopped at their providers above).
      const [billing] = restart
        ? await tx<{ id: string }[]>`select id from billing_accounts where person_id = ${userId}`
        : await tx<{ id: string }[]>`
          delete from billing_accounts where person_id = ${userId} returning id`;
      // An admin who gave themselves free sync is the old ID, which is gone.
      const selfGiven = billing
        ? await tx<{ id: string }[]>`
          select id from grants where account_id = ${billing.id} and given_by = ${userId}`
        : [];
      const [old] = await tx<Record<string, unknown>[]>`
      delete from users where id = ${userId}
      returning role, blocked_at, telemetry, email_reminders, locale, email_enc, email_hmac`;
      let restartedAs: string | undefined;
      if (restart) {
        // A new ID: the old one's authorship in lists of others stays "Deleted user".
        const [row] = await tx<{ id: string }[]>`
        insert into users ${tx({
          ...old,
          password_hash: restart.hash,
          login_kdf: storedKdf(tx, restart.kdf),
          email_verified: true,
        })}
        returning id`;
        restartedAs = row!.id;
        if (billing) {
          await tx`update billing_accounts set person_id = ${restartedAs} where id = ${billing.id}`;
          if (selfGiven.length)
            await tx`update grants set given_by = ${restartedAs}
              where id in ${tx(selfGiven.map((g) => g.id))}`;
        }
        await createPersonalSpace(tx, restartedAs);
      }
      return {
        notify: notify.map((r) => r.user_id),
        handedOver,
        deletedLists,
        storedFiles,
        ...(restartedAs ? { restartedAs } : {}),
      };
    })
    .catch((err: unknown) => {
      // Thrown, so what the loop changed before is rolled back.
      if (err instanceof Refused) return err.code;
      throw err;
    });
  if (typeof result === 'string') return result;
  const { storedFiles, ...deleted } = result;
  if (files) {
    const store = storeOf(files);
    for (const f of storedFiles)
      await store.delete(`${f.space_id}/${f.id}`).catch((err: unknown) =>
        // The hourly cleanup can't find it again (no row): log it for the admin.
        console.warn('deleting a stored file failed:', (err as Error).message),
      );
  }
  return deleted;
}

class Refused extends Error {
  constructor(readonly code: DeleteAccountError) {
    super(code);
  }
}

/**
 * Clears a list's rekey mark once its owner made a new key version (up to the mark it saw), and
 * forgets who left it by deleting their account (`deleted_members`): the new key shuts them out,
 * and from then on a dump shows only who is in the list now (HS7FANsw). Their comments and tasks
 * show as by a former member. One who leaves meanwhile marks the list again (that update waits
 * for this one), so their row waits for the next key.
 */
export async function rekeyed(sql: Sql, spaceId: string, userId: string, seen: Date) {
  return sql.begin(async (tx) => {
    const rows = await tx`
      update spaces s set rekey_at = null
      where s.id = ${spaceId} and date_trunc('milliseconds', s.rekey_at) <= ${seen} and exists (
        select 1 from space_members m
        where m.space_id = s.id and m.user_id = ${userId} and m.role = 'owner')`;
    if (!rows.count) return false;
    await tx`delete from deleted_members where space_id = ${spaceId}`;
    return true;
  });
}
