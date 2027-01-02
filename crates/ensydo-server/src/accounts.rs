//! Deleting an account: `accounts.ts` `deleteAccount` (task eZ25CUm9). The person, their agents
//! and everything that's only theirs go; what they wrote in lists of others stays (comments,
//! tasks, files), and the members see the author as "Deleted user".

use std::collections::{BTreeMap, BTreeSet};

use ensydo_types::keys::KdfParams;
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::auth::{create_personal_space, stored_kdf};
use crate::billing_providers::{StillBilling, still_billing, stop_billing};
use crate::error::ApiError;
use crate::http::AppState;
use crate::storage::Store;
use crate::sync::{self, Going};

/// What happens to a list the person owns that others are in: handed to `to` (a person in the
/// list), or deleted for everyone when `to` is `None`: `ListChoice`.
#[derive(Debug, Clone, Copy)]
pub struct ListChoice {
    /// The list.
    pub list: Uuid,
    /// The member who takes it over, or `None` to delete it for everyone.
    pub to: Option<Uuid>,
}

/// Starting over after a password reset without the recovery key: the same transaction makes a
/// new, empty account with the same login and this password hash. Role, block, language and
/// email settings carry over, so the last admin can start over too.
#[derive(Debug, Clone)]
pub struct Restart {
    /// The new password's argon2 hash.
    pub hash: String,
    /// The hash there was when the reset was checked: another one means the password or the
    /// address changed since, and the new one may be derived from the old address.
    pub old_hash: Option<String>,
    /// What the new password's login keys were derived with.
    pub kdf: Option<KdfParams>,
}

/// How [`delete_account`] runs.
#[derive(Debug, Clone, Default)]
pub struct DeleteOptions {
    /// Self-service: refuses, changing nothing, unless the choices name every list the person
    /// owns that others are in.
    pub choose_all: bool,
    /// Start over instead of only deleting.
    pub restart: Option<Restart>,
}

/// What was deleted: `DeletedAccount`.
#[derive(Debug, Clone, Default)]
pub struct Deleted {
    /// Everyone who was in a space with them, to tell their devices.
    pub notify: Vec<Uuid>,
    /// Lists handed over, by list id: the new owner.
    pub handed_over: BTreeMap<Uuid, Uuid>,
    /// Shared lists deleted for everyone.
    pub deleted_lists: Vec<Uuid>,
    /// With [`DeleteOptions::restart`]: the new, empty account under the same login.
    pub restarted_as: Option<Uuid>,
}

/// Why [`delete_account`] refused, changing nothing: `DeleteAccountError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeleteError {
    /// No such person (an agent isn't one).
    NotFound,
    /// The last admin while other people are left: someone must run the instance.
    LastAdmin,
    /// Self-service named not every shared list they own.
    SharedLists,
    /// A subscription that still bills couldn't be stopped at its provider.
    BillingUnreachable,
    /// The login changed since a restart was checked ([`Restart::old_hash`]).
    LoginChanged,
}

impl DeleteError {
    /// The error code the routes answer with.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::LastAdmin => "last_admin",
            Self::SharedLists => "shared_lists",
            Self::BillingUnreachable => "billing_unreachable",
            Self::LoginChanged => "keys_changed",
        }
    }
}

/// Deletes a person's account: their agents, their personal and profile spaces, lists only they
/// (and their agents) are in, their sessions, devices, passkeys, keys, push subscriptions,
/// reminders, invitations and shares (most of it by `on delete cascade` from `users`). Lists they
/// own that other people are in go to the member named in `choices` (`to: None` deletes it), else
/// to the person who's been in it longest; only a list with no other person in it is deleted.
/// Lists of others they were in, they leave: the owner's app makes a new key (`rekey_at`). Stored
/// files of the deleted spaces go at once, after the commit.
///
/// Touches only rows of this account, its agents and spaces they own or are in. The last admin
/// can't be deleted while other people are left. A subscription that still bills stops at its
/// provider first; one that can't be stopped (its provider isn't set up here or didn't answer)
/// refuses the deletion: it would keep charging.
///
/// # Errors
/// [`DeleteError`] for a refusal (nothing changed), [`ApiError`] when the database fails.
pub async fn delete_account(
    state: &AppState,
    user_id: Uuid,
    choices: &[ListChoice],
    options: &DeleteOptions,
) -> Result<Result<Deleted, DeleteError>, ApiError> {
    let store = state.files.as_deref().map(|files| &files.store);
    let mut stopped = BTreeSet::new();
    // A subscription that still bills rolls the deletion back; it's stopped with no connection
    // or lock held (its provider may take its time), then the deletion runs again. One more may
    // have started meanwhile, but not every time.
    for _ in 0..STOP_ROUNDS {
        let mut db = state.pool.get().await?;
        let tried = delete_once(&mut db, user_id, choices, options, &stopped).await?;
        drop(db);
        match tried {
            Ok((deleted, stored)) => {
                delete_stored(store, &stored).await;
                return Ok(Ok(deleted));
            }
            Err(Halt::Refused(refused)) => return Ok(Err(refused)),
            Err(Halt::Billing(subs)) => {
                if !stop_billing(&state.providers, &subs).await {
                    break;
                }
                stopped.extend(subs);
            }
        }
    }
    Ok(Err(DeleteError::BillingUnreachable))
}

/// How often [`delete_account`] stops subscriptions and tries again before it gives up.
const STOP_ROUNDS: usize = 3;

/// [`delete_account`] without a running server: on this connection, deleting the stored files
/// from `store` (the admin CLI's `deleteAccount(sql, loadFilesConfig(env), id)`). It has no
/// billing providers: a subscription that still bills refuses the deletion.
///
/// # Errors
/// As [`delete_account`].
pub async fn delete_account_with(
    db: &mut deadpool_postgres::Client,
    store: Option<&Store>,
    user_id: Uuid,
    choices: &[ListChoice],
    options: &DeleteOptions,
) -> Result<Result<Deleted, DeleteError>, ApiError> {
    match delete_once(db, user_id, choices, options, &BTreeSet::new()).await? {
        Ok((deleted, stored)) => {
            delete_stored(store, &stored).await;
            Ok(Ok(deleted))
        }
        Err(Halt::Refused(refused)) => Ok(Err(refused)),
        Err(Halt::Billing(_)) => Ok(Err(DeleteError::BillingUnreachable)),
    }
}

/// Why a try at a deletion changed nothing.
enum Halt {
    /// For good.
    Refused(DeleteError),
    /// These still bill: they stop at their providers first.
    Billing(Vec<StillBilling>),
}

impl From<DeleteError> for Halt {
    fn from(refused: DeleteError) -> Self {
        Self::Refused(refused)
    }
}

/// One try, in one transaction; `stopped` are the subscriptions stopped at their providers
/// already.
async fn delete_once(
    db: &mut deadpool_postgres::Client,
    user_id: Uuid,
    choices: &[ListChoice],
    options: &DeleteOptions,
    stopped: &BTreeSet<StillBilling>,
) -> Result<Result<(Deleted, StoredFiles), Halt>, ApiError> {
    let tx = db.transaction().await?;
    let done = delete_in(&*tx, user_id, choices, options, stopped).await?;
    if done.is_ok() {
        tx.commit().await?;
    } else {
        // Back to before what the loop changed, and the lock is free, before anyone goes on.
        tx.rollback().await?;
    }
    Ok(done)
}

/// The stored files of the spaces emptied, `(space, id)`: they go after the commit.
type StoredFiles = Vec<(Uuid, Uuid)>;

#[expect(
    clippy::too_many_lines,
    reason = "one transaction, step by step as accounts.ts"
)]
async fn delete_in(
    tx: &impl GenericClient,
    user_id: Uuid,
    choices: &[ListChoice],
    options: &DeleteOptions,
    stopped: &BTreeSet<StillBilling>,
) -> Result<Result<(Deleted, StoredFiles), Halt>, ApiError> {
    // Admin changes and deletions one at a time, so two can't each leave the other as last admin.
    tx.execute(
        "select pg_advisory_xact_lock(hashtext('ensydo admin roles'))",
        &[],
    )
    .await?;
    let Some(user) = tx
        .query_opt(
            "select role = 'admin' as admin, password_hash from users where id = $1 and owner_id is null
             for update",
            &[&user_id],
        )
        .await?
    else {
        return Ok(Err(DeleteError::NotFound.into()));
    };
    if let Some(restart) = &options.restart
        && user.get::<_, Option<String>>("password_hash") != restart.old_hash
    {
        return Ok(Err(DeleteError::LoginChanged.into()));
    }
    if user.get::<_, bool>("admin") && options.restart.is_none() {
        let row = tx
            .query_one(
                "select count(*) filter (where role = 'admin' and blocked_at is null)::int as admins,
                   count(*)::int as people
                 from users where owner_id is null and id <> $1",
                &[&user_id],
            )
            .await?;
        if row.get::<_, i32>("people") > 0 && row.get::<_, i32>("admins") == 0 {
            return Ok(Err(DeleteError::LastAdmin.into()));
        }
    }
    let mut gone = vec![user_id];
    gone.extend(
        tx.query("select id from users where owner_id = $1", &[&user_id])
            .await?
            .iter()
            .map(|r| r.get::<_, Uuid>("id")),
    );
    let notify: Vec<Uuid> = tx
        .query(
            "select distinct m2.user_id from space_members m
             join space_members m2 on m2.space_id = m.space_id
             where m.user_id = any($1) and not m2.user_id = any($1)",
            &[&gone],
        )
        .await?
        .iter()
        .map(|r| r.get("user_id"))
        .collect();

    let chosen: BTreeMap<Uuid, Option<Uuid>> = choices.iter().map(|c| (c.list, c.to)).collect();
    let mut deleted = Deleted {
        notify,
        ..Deleted::default()
    };
    let mut stored = StoredFiles::new();
    // Every list this writes to, in the one order pushes take them in.
    let lists: Vec<Uuid> = tx
        .query(
            "select distinct space_id from space_members where user_id = any($1)",
            &[&gone],
        )
        .await?
        .iter()
        .map(|r| r.get("space_id"))
        .collect();
    let held = sync::copies_of(tx, &lists, &[], Going::ForAll).await?;
    sync::lock_with(tx, &lists, &held).await?;
    let held: BTreeSet<(Uuid, Uuid)> = held.into_iter().collect();
    let mut raised: Vec<Uuid> = Vec::new();
    let owned = tx
        .query(
            "select s.id, s.kind, m.user_id as owner from spaces s
             join space_members m on m.space_id = s.id
             where m.user_id = any($1) and m.role = 'owner' and s.deleted_at is null
             for update of s",
            &[&gone],
        )
        .await?;
    for s in &owned {
        let space: Uuid = s.get("id");
        let list = s.get::<_, &str>("kind") == "list";
        if list {
            // People who stay, longest in it first (agents never own lists).
            let heirs: Vec<Uuid> = tx
                .query(
                    "select m.user_id from space_members m join users u on u.id = m.user_id
                     where m.space_id = $1 and u.owner_id is null and not m.user_id = any($2)
                     order by m.created_at, m.user_id",
                    &[&space, &gone],
                )
                .await?
                .iter()
                .map(|r| r.get("user_id"))
                .collect();
            // The person decides about each of their lists others are in (7Pck1ZTq); one an
            // agent of theirs owns goes to the longest in it.
            let owner: Uuid = s.get("owner");
            if options.choose_all
                && owner == user_id
                && !heirs.is_empty()
                && !chosen.contains_key(&space)
            {
                return Ok(Err(DeleteError::SharedLists.into()));
            }
            let heir = match chosen.get(&space) {
                Some(None) => None,
                Some(Some(to)) => heirs
                    .iter()
                    .find(|h| *h == to)
                    .or_else(|| heirs.first())
                    .copied(),
                None => heirs.first().copied(),
            };
            if let Some(heir) = heir {
                // The heir can't leave meanwhile (removing a member locks the list too); if the
                // row is gone anyway, nothing is deleted rather than a list left without an owner.
                let promoted = tx
                    .execute(
                        "update space_members set role = 'owner'
                         where space_id = $1 and user_id = $2",
                        &[&space, &heir],
                    )
                    .await?;
                if promoted == 0 {
                    return Err(ApiError::Internal(format!(
                        "the new owner of list {space} left meanwhile"
                    )));
                }
                forget_key_version(tx, space).await?;
                deleted.handed_over.insert(space, heir);
                continue;
            }
            if !heirs.is_empty() {
                deleted.deleted_lists.push(space);
            }
        }
        stored.extend(
            tx.query(
                "delete from files where space_id = $1 returning space_id, id",
                &[&space],
            )
            .await?
            .iter()
            .map(|r| (r.get::<_, Uuid>("space_id"), r.get::<_, Uuid>("id"))),
        );
        let mut copies = sync::copies_of(tx, &[space], &[], Going::ForAll).await?;
        copies.retain(|copy| held.contains(copy)); // their lists are locked
        tx.execute("delete from records where space_id = $1", &[&space])
            .await?;
        tx.execute("delete from space_members where space_id = $1", &[&space])
            .await?;
        tx.execute("delete from space_shares where space_id = $1", &[&space])
            .await?;
        // A list's row stays, so offline pushes can't create it again (like deleting a list).
        if list {
            tx.execute(
                "update spaces set deleted_at = now() where id = $1",
                &[&space],
            )
            .await?;
        } else {
            tx.execute("delete from spaces where id = $1", &[&space])
                .await?;
        }
        sync::send_copies(tx, &copies).await?;
        raised.extend(sync::lists_of(&copies));
    }

    for user in sync::members_of(tx, &raised).await? {
        if let Ok(user) = user.parse()
            && !deleted.notify.contains(&user)
            && !gone.contains(&user)
        {
            deleted.notify.push(user);
        }
    }

    // Lists of others: they leave. The owner's app rotates the key, and members see "Deleted
    // user".
    let left = tx
        .query(
            "select m.space_id, m.user_id from space_members m join spaces s on s.id = m.space_id
             where m.user_id = any($1) and s.kind = 'list' and s.deleted_at is null",
            &[&gone],
        )
        .await?;
    let mut rekey: Vec<Uuid> = Vec::new();
    for row in &left {
        let space: Uuid = row.get("space_id");
        let user: Uuid = row.get("user_id");
        tx.execute(
            "insert into deleted_members (space_id, user_id) values ($1, $2)
             on conflict do nothing",
            &[&space, &user],
        )
        .await?;
        if !rekey.contains(&space) {
            rekey.push(space);
        }
    }
    if !rekey.is_empty() {
        tx.execute(
            "update spaces set rekey_at = now() where id = any($1)",
            &[&rekey],
        )
        .await?;
    }

    // Nothing refused it: a subscription that still bills stops at its provider, or it keeps
    // charging. Starting over keeps the billing account and so its subscription.
    if options.restart.is_none() {
        let mut live = still_billing(tx, user_id).await?;
        live.retain(|sub| !stopped.contains(sub));
        if !live.is_empty() {
            return Ok(Err(Halt::Billing(live)));
        }
    }
    // The rest goes with the users rows (memberships, shares, sessions, keys, devices, ...).
    tx.execute("delete from users where owner_id = $1", &[&user_id])
        .await?;
    // Starting over keeps the billing account (subscriptions, free sync) for the new id;
    // deleting the account deletes it.
    let billing: Option<Uuid> = if options.restart.is_some() {
        tx.query_opt(
            "select id from billing_accounts where person_id = $1",
            &[&user_id],
        )
        .await?
    } else {
        tx.query_opt(
            "delete from billing_accounts where person_id = $1 returning id",
            &[&user_id],
        )
        .await?
    }
    .map(|r| r.get("id"));
    // An admin who gave themselves free sync is the old id, which is gone.
    let self_given: Vec<Uuid> = match billing {
        Some(account) => tx
            .query(
                "select id from grants where account_id = $1 and given_by = $2",
                &[&account, &user_id],
            )
            .await?
            .iter()
            .map(|r| r.get("id"))
            .collect(),
        None => Vec::new(),
    };
    if let Some(restart) = &options.restart {
        // A new id: the old one's authorship in lists of others stays "Deleted user".
        let kdf = stored_kdf(restart.kdf.as_ref())?;
        let row = tx
            .query_one(
                "with old as (
                   delete from users where id = $1
                   returning role, blocked_at, telemetry, email_reminders, locale, email_enc,
                     email_hmac
                 )
                 insert into users (role, blocked_at, telemetry, email_reminders, locale,
                   email_enc, email_hmac, password_hash, login_kdf, email_verified)
                 select role, blocked_at, telemetry, email_reminders, locale, email_enc,
                   email_hmac, $2, $3::jsonb, true
                 from old
                 returning id",
                &[&user_id, &restart.hash, &kdf],
            )
            .await?;
        let new_id: Uuid = row.get("id");
        if let Some(account) = billing {
            tx.execute(
                "update billing_accounts set person_id = $1 where id = $2",
                &[&new_id, &account],
            )
            .await?;
            if !self_given.is_empty() {
                tx.execute(
                    "update grants set given_by = $1 where id = any($2)",
                    &[&new_id, &self_given],
                )
                .await?;
            }
        }
        create_personal_space(tx, new_id).await?;
        deleted.restarted_as = Some(new_id);
    } else {
        tx.execute("delete from users where id = $1", &[&user_id])
            .await?;
    }
    Ok(Ok((deleted, stored)))
}

/// Deletes the stored files of the spaces emptied, after the commit. A failure is only logged:
/// the hourly cleanup can't find it again (no row), so it's for the admin.
async fn delete_stored(store: Option<&Store>, stored: &[(Uuid, Uuid)]) {
    // The hourly cleanup can't find one again (no row): a failure is logged for the admin.
    if let Some(store) = store {
        for &(space, id) in stored {
            if let Err(err) = store.delete(space, id).await {
                tracing::warn!("deleting a stored file failed: {err}");
            }
        }
    }
}

/// A list has a new owner: the key version noted was the one before's word, which must not bind
/// the next one. In the transaction that changes the owner.
pub(crate) async fn forget_key_version(
    tx: &impl GenericClient,
    space: Uuid,
) -> Result<(), ApiError> {
    tx.execute(
        "update spaces set key_version = null where id = $1",
        &[&space],
    )
    .await?;
    Ok(())
}
