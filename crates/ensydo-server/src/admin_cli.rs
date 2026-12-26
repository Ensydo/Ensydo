//! Admin commands, run next to the server (same DATABASE_URL), as
//! `ensydo-server <command>`:
//!
//! ```text
//! ensydo-server set-password <email>    password from stdin
//! ensydo-server invite <email> [--free] prints an invitation link (and doesn't email it);
//!                                       --free: the account comes with free sync
//! ensydo-server set-plan <email> free [<until YYYY-MM-DD>] | none
//!                                       free sync for good or until a date, or none
//! ensydo-server set-plan --all free     every person's account now: before turning billing on
//! ensydo-server set-role <email> admin|user
//! ensydo-server block <email>           ends their sessions, refuses logins; unblock undoes it
//! ensydo-server delete-user <email>     deletes the account (shared lists go to a member)
//! ensydo-server formats                 records per record format and space owner
//! ensydo-server legacy-ids              records still under unkeyed derived IDs
//! ensydo-server old-labels              accounts still holding data under todo's crypto labels
//! ensydo-server new-epoch               after restoring a dump that kept sync_epoch
//! ensydo-server migrate                 migrate, as a deploy step (after a dump)
//! ensydo-server change-data-key         from ENSYDO_DATA_KEY_OLD to ENSYDO_DATA_KEY (after a dump)
//! ensydo-server check-data-key          whether ENSYDO_DATA_KEY alone opens everything
//! ```
//!
//! They migrate only a fresh database; with migrations pending they ask to start the server
//! first (or to run `migrate`). `migrate` is for MIGRATE_ON_START=false, where several server
//! instances leave migrations to the deploy, which dumps the database first; so is
//! `change-data-key` (else the start changes the key). check-data-key changes nothing.
//!
//! set-password resets a forgotten password or creates the account (the admin vouches for the
//! email) and ends the user's sessions, API keys and agents' sessions (like a reset by email,
//! which also removes passkeys: here they stay); the user unlocks once with their recovery key,
//! which moves the data to the new password. invite, set-role and block do what the app's Admin
//! menu does, without an admin signed in (the first admin, an instance without SMTP).
//! delete-user does what Admin › People does: the account, its agents and what only they had go;
//! shared lists they own pass to the member who's been in them longest. formats shows whether
//! records in an old format are left before a release drops one. legacy-ids counts the records
//! devices haven't moved to keyed IDs yet, per space kind. set-plan gives family and friends free
//! sync on a server with billing; `none` takes a free plan away, a paid one stays the
//! provider's. new-epoch starts a new sync epoch: every device pulls everything again and pushes
//! what the restored database lacks.
//!
//! Every error ends the command with its message on stderr and exit code 1 (where TS threw
//! something other than its `CliError`, Node printed the stack and exited with 1 too).

use ensydo_kernel::keys::{LOGIN_KDF, derive_login_keys};
use uuid::Uuid;

use crate::accounts::{DeleteError, DeleteOptions, delete_account_with};
use crate::admin::{ChangeError, create_invitation, join_link, update_account};
use crate::auth::{create_password_user, find_password_user};
use crate::billing::{days_from_civil, remove_free_plan, set_free_plan};
use crate::billing_providers::Providers;
use crate::config::{self, Env};
use crate::data_key::DataKey;
use crate::data_key_change::verify;
use crate::data_key_check::{
    Checked, May, OLD_UNKNOWN, check_data_key, only_this_key, prepare_data_key,
};
use crate::db;
use crate::logins::{mark_email_verified, revoke_ways_in_but_passkeys, set_password};
use crate::old_labels::old_labels;
use crate::passwords::{MIN_PASSWORD_LENGTH, hash_password};
use crate::storage::Store;
use crate::sync::{legacy_ids, record_formats, renew_sync_epoch};

/// What a command reads and writes: the process's in main.rs, the test's own in the tests:
/// `CliIo`.
pub struct CliIo<'a> {
    /// The environment (DATABASE_URL, the `ENSYDO_*` settings).
    pub env: &'a Env,
    /// One line to stdout.
    pub out: &'a mut dyn FnMut(&str),
    /// One line to stderr.
    pub err: &'a mut dyn FnMut(&str),
    /// The password for set-password: what stdin holds (its trailing newline is dropped here).
    pub password: &'a mut dyn FnMut() -> std::io::Result<String>,
}

impl CliIo<'_> {
    fn out(&mut self, line: &str) {
        (self.out)(line);
    }
}

/// A command's refusal: its message goes to stderr and the process exits with 1.
type Refused = String;

const WITH_EMAIL: [&str; 5] = ["set-password", "invite", "block", "unblock", "delete-user"];

const USAGE: &str = "usage: ensydo-server set-password <email>  (password on stdin)
       ensydo-server invite <email> [--free]
       ensydo-server set-plan <email> free [<until YYYY-MM-DD>] | none
       ensydo-server set-plan --all free
       ensydo-server set-role <email> admin|user
       ensydo-server block <email> | unblock <email>
       ensydo-server delete-user <email>
       ensydo-server formats
       ensydo-server legacy-ids
       ensydo-server old-labels
       ensydo-server new-epoch
       ensydo-server migrate
       ensydo-server change-data-key
       ensydo-server check-data-key";

/// Runs one admin command (`args` without the program); returns the exit code: `runCli`.
pub async fn run_cli(args: &[String], mut io: CliIo<'_>) -> u8 {
    match dispatch(args, &mut io).await {
        Ok(()) => 0,
        Err(message) => {
            (io.err)(&message);
            1
        }
    }
}

/// `str.trim()` of JS (its whitespace, not Rust's).
fn js_trim(s: &str) -> &str {
    config::js::trim(s)
}

/// `/^\d{4}-\d{2}-\d{2}$/`.
fn is_day(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        })
}

/// `new Date(`${until}T23:59:59Z`)` in ms: a day past the month's end runs into the next month,
/// as in V8; a month or day V8 refuses is `None`.
fn end_of_day(until: &str) -> Option<i64> {
    let part = |range: std::ops::Range<usize>| until.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (part(0..4)?, part(5..7)?, part(8..10)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let days = days_from_civil(year, month, 1) + day - 1;
    Some(days * 86_400_000 + 86_399_000)
}

/// Turns any error into the refusal's message.
fn msg(err: impl std::fmt::Display) -> Refused {
    err.to_string()
}

#[expect(
    clippy::too_many_lines,
    reason = "one dispatch, step by step as admin-cli.ts"
)]
async fn dispatch(args: &[String], io: &mut CliIo<'_>) -> Result<(), Refused> {
    // An empty argument is none, as JS's falsy ''.
    let arg = |i: usize| args.get(i).map(String::as_str).filter(|a| !a.is_empty());
    let command = arg(0).unwrap_or("");
    let (raw_email, role, until) = (arg(1), arg(2), arg(3));
    let until_ok = until.is_none_or(is_day);
    let known = matches!(
        command,
        "formats"
            | "legacy-ids"
            | "old-labels"
            | "new-epoch"
            | "migrate"
            | "change-data-key"
            | "check-data-key"
    ) || (WITH_EMAIL.contains(&command) && raw_email.is_some())
        || (command == "set-role" && raw_email.is_some() && matches!(role, Some("admin" | "user")))
        || (command == "set-plan"
            && raw_email.is_some()
            && matches!(role, Some("none" | "free"))
            && until_ok)
        || (command == "invite" && raw_email.is_some() && matches!(role, None | Some("--free")));
    if !known {
        return Err(USAGE.into());
    }
    let Some(database_url) = io.env.get("DATABASE_URL").filter(|u| !u.is_empty()) else {
        return Err("DATABASE_URL is not set".into());
    };
    let email = js_trim(raw_email.unwrap_or("")).to_lowercase();
    let mut password = String::new();
    if command == "set-password" {
        let read = (io.password)().map_err(|e| format!("stdin: {e}"))?;
        // `.replace(/\r?\n$/, '')`
        let read = read
            .strip_suffix('\n')
            .map_or(read.as_str(), |r| r.strip_suffix('\r').unwrap_or(r));
        password = read.to_owned();
        if password.encode_utf16().count() < MIN_PASSWORD_LENGTH {
            return Err(format!(
                "The password needs at least {MIN_PASSWORD_LENGTH} characters."
            ));
        }
    }
    let app = config::app_env(io.env);
    let app_url = app.get("APP_URL").filter(|u| !u.is_empty());
    if command == "invite" && app_url.is_none() {
        return Err("APP_URL is not set (the link needs it)".into());
    }
    // The same key as the server's (DATA_KEY): every command but `migrate` reads or writes
    // addresses.
    let key = if command == "migrate" {
        None
    } else {
        Some(config::data_key_of(&app).map_err(msg)?)
    };
    let ca = config::database_ca_of(&app).map_err(msg)?;
    let pool = db::Database::new(database_url, ca.as_deref())
        .and_then(|database| database.pool())
        .map_err(msg)?;
    let mut client = pool.get().await.map_err(|e| format!("database: {e}"))?;
    let Some(key) = key else {
        // migrate
        let applied = db::migrate(&mut client).await.map_err(msg)?;
        io.out(&if applied.is_empty() {
            "No migrations to apply.".to_owned()
        } else {
            format!("applied migrations: {}", applied.join(", "))
        });
        return Ok(());
    };
    if command == "check-data-key" {
        // It writes nothing, the schema included.
        let missing = db::unapplied_migrations(&client).await.map_err(msg)?;
        if !missing.is_empty() {
            return Err(pending_migrations(&missing));
        }
    } else {
        ready(&mut client).await?;
    }
    let old = config::data_key_old_of(&app)
        .map_err(msg)?
        .filter(|old| !old.same_secret(&key));
    if command == "check-data-key" {
        let settled = check_data_key(&mut client, &key, old.as_ref(), May::Read)
            .await
            .map_err(msg)?;
        if settled.old_unknown {
            return Err(OLD_UNKNOWN.into());
        }
        let report = verify(&**client, &settled.key).await.map_err(msg)?;
        io.out(&only_this_key(&report, settled.key.id()));
        return Ok(());
    }
    let change = command == "change-data-key";
    if change && old.is_none() {
        return Err("ENSYDO_DATA_KEY_OLD is not set, or is the same as ENSYDO_DATA_KEY: set it to the key the database has now".into());
    }
    let may = if change { May::Change } else { May::Store };
    let prepared = prepare_data_key(&mut client, &key, old.as_ref(), may)
        .await
        .map_err(msg)?;
    for line in prepared.lines() {
        io.out(&line);
    }
    if change {
        if prepared.old_unknown {
            return Err(OLD_UNKNOWN.into());
        }
        if prepared.checked == Checked::Ok {
            io.out("data key: ENSYDO_DATA_KEY is the database's key already, nothing to change.");
        }
        return Ok(());
    }
    let key = prepared.key;
    match command {
        "formats" => formats(&client, &key, io).await,
        "legacy-ids" => legacy(&client, io).await,
        "old-labels" => labels(&client, &key, io).await,
        "new-epoch" => {
            let epoch = renew_sync_epoch(&**client).await.map_err(msg)?;
            io.out(&format!(
                "New sync epoch {epoch}: devices pull everything again."
            ));
            Ok(())
        }
        "invite" => {
            let free_plan = role == Some("--free");
            let made = create_invitation(&mut client, &key, &email, None, None, free_plan)
                .await
                .map_err(msg)?;
            let app_url = url::Url::parse(app_url.map_or("", String::as_str))
                .map_err(|_| "APP_URL is not a valid URL".to_owned())?;
            io.out(&format!(
                "Invitation for {email}{}, works once for 14 days:\n{}",
                if free_plan { " with free sync" } else { "" },
                join_link(&app_url, &made.token)
            ));
            Ok(())
        }
        "delete-user" => delete_user(&mut client, &key, io, &email).await,
        "set-plan" => {
            let all = raw_email == Some("--all");
            set_plan(
                &mut client,
                &key,
                io,
                all,
                &email,
                role.unwrap_or(""),
                until,
            )
            .await
        }
        "set-role" | "block" | "unblock" => {
            change_account(&mut client, &key, io, command, &email, role).await
        }
        "set-password" => set_password_command(&mut client, &key, io, &email, &password).await,
        _ => Err(format!("ensydo-server: no handler for {command}")),
    }
}

type Client = deadpool_postgres::Object;

/// Migrates only a fresh database: an existing one with pending migrations waits for the server,
/// which a deployment starts only after a dump: `ready`.
async fn ready(client: &mut Client) -> Result<(), Refused> {
    let pending = db::pending_migrations(client).await.map_err(msg)?;
    if !pending.is_empty() {
        return Err(pending_migrations(&pending));
    }
    db::migrate(client).await.map_err(msg)?;
    Ok(())
}

fn pending_migrations(pending: &[&str]) -> Refused {
    format!(
        "The database needs migrations ({}): back it up, then start the server or run `ensydo-server migrate`.",
        pending.join(", ")
    )
}

async fn formats(client: &Client, key: &DataKey, io: &mut CliIo<'_>) -> Result<(), Refused> {
    let rows = record_formats(&***client, key).await.map_err(msg)?;
    for row in &rows {
        io.out(&format!(
            "{}\tformat {}\t{} records",
            row.email.as_deref().unwrap_or("(no owner)"),
            row.format,
            row.records
        ));
    }
    if rows.is_empty() {
        io.out("No records.");
    }
    Ok(())
}

async fn legacy(client: &Client, io: &mut CliIo<'_>) -> Result<(), Refused> {
    let rows = legacy_ids(&***client, None).await.map_err(msg)?;
    for row in &rows {
        io.out(&format!(
            "{}\t{} records\t{} tombstones\tin {} spaces",
            row.kind, row.live, row.tombstones, row.spaces
        ));
    }
    if rows.is_empty() {
        io.out("No records under unkeyed IDs.");
    } else if rows.iter().any(|r| r.kind == "list") {
        io.out("(In lists, moved copies and completed occurrences have unkeyed IDs on purpose.)");
    }
    Ok(())
}

async fn labels(client: &Client, key: &DataKey, io: &mut CliIo<'_>) -> Result<(), Refused> {
    let rows = old_labels(&***client, key).await.map_err(msg)?;
    let mut pending = 0;
    for row in &rows {
        let mut items = Vec::new();
        if row.passphrase_old {
            items.push(format!(
                "passphrase slot {}",
                if row.passphrase_login {
                    "(login)"
                } else {
                    "(type the passphrase once)"
                }
            ));
        }
        if row.recovery_old {
            items.push("recovery slot".to_owned());
        }
        if row.password_old {
            items.push("password hash".to_owned());
        }
        if row.passkeys_old > 0 {
            items.push(format!("{} passkeys", row.passkeys_old));
        }
        if row.personal_old > 0 {
            items.push(format!("{} personal records", row.personal_old));
        }
        if row.lists_old > 0 {
            items.push(format!("{} list records", row.lists_old));
        }
        if row.reminders_old {
            items.push("reminders".to_owned());
        }
        if row.sessions_old > 0 {
            items.push(format!(
                "{} sessions (last seen {})",
                row.sessions_old,
                row.sessions_last_seen.as_deref().unwrap_or("undefined")
            ));
        }
        let done = row.done();
        if !done {
            pending += 1;
        }
        let what = if done && items.is_empty() {
            "done".to_owned()
        } else {
            items.join(", ")
        };
        let who = row.email.clone().unwrap_or_else(|| row.id.to_string());
        io.out(&format!("{who}\t{}\t{what}", row.kind));
    }
    io.out(&format!(
        "{pending} of {} accounts still on todo's labels.",
        rows.len()
    ));
    Ok(())
}

/// People only (agents have no email), oldest first.
async fn people_with(client: &Client, key: &DataKey, email: &str) -> Result<Vec<Uuid>, Refused> {
    let rows = client
        .query(
            "select id from users where email_hmac = $1 and owner_id is null order by created_at",
            &[&key.email_lookup(email).map_err(msg)?],
        )
        .await
        .map_err(|e| format!("database: {e}"))?;
    rows.iter()
        .map(|r| r.try_get("id").map_err(|e| format!("database: {e}")))
        .collect()
}

async fn delete_user(
    client: &mut Client,
    key: &DataKey,
    io: &mut CliIo<'_>,
    email: &str,
) -> Result<(), Refused> {
    let rows = people_with(client, key, email).await?;
    let id = match rows.as_slice() {
        [] => return Err(format!("No account with the email {email}.")),
        [id] => *id,
        more => {
            return Err(format!(
                "{} accounts have the email {email}: delete them in Admin › People.",
                more.len()
            ));
        }
    };
    let store = match config::load_files_config(io.env).map_err(msg)? {
        Some(cfg) => Some(Store::of(&cfg)?),
        None => None,
    };
    // No billing provider here: a subscription that still bills refuses the deletion.
    let providers = Providers::default();
    let deleted = delete_account_with(
        client,
        &providers,
        store.as_ref(),
        id,
        &[],
        &DeleteOptions::default(),
    )
    .await
    .map_err(msg)?;
    let deleted = match deleted {
        Ok(deleted) => deleted,
        Err(DeleteError::LastAdmin) => {
            return Err(format!(
                "{email} is the only admin: make someone else admin first."
            ));
        }
        Err(_) => return Err(format!("No account with the email {email}.")),
    };
    let handed = deleted.handed_over.len();
    io.out(&format!(
        "Deleted the account {email}.{}",
        if handed > 0 {
            format!(" {handed} shared list(s) went to another member.")
        } else {
            String::new()
        }
    ));
    Ok(())
}

async fn set_plan(
    client: &mut Client,
    key: &DataKey,
    io: &mut CliIo<'_>,
    all: bool,
    email: &str,
    role: &str,
    until: Option<&str>,
) -> Result<(), Refused> {
    if all && role != "free" {
        return Err("set-plan --all only gives free plans.".into());
    }
    let rows = if all {
        client
            .query(
                "select id from users u where owner_id is null and not exists (
                   select 1 from billing_accounts a
                   where a.person_id = u.id and (exists (select 1 from grants g
                     where g.account_id = a.id and g.kind = 'free')
                     or exists (select 1 from subscriptions s where s.account_id = a.id)))",
                &[],
            )
            .await
            .map_err(|e| format!("database: {e}"))?
            .iter()
            .map(|r| r.try_get("id").map_err(|e| format!("database: {e}")))
            .collect::<Result<Vec<Uuid>, _>>()?
    } else {
        people_with(client, key, email).await?
    };
    if rows.is_empty() {
        return Err(if all {
            "Every account has a plan already.".into()
        } else {
            format!("No account with the email {email}.")
        });
    }
    let end = match until {
        Some(day) => Some(end_of_day(day).ok_or_else(|| format!("{day} is not a date."))?),
        None => None,
    };
    for id in &rows {
        if role == "none" {
            remove_free_plan(&***client, *id).await.map_err(msg)?;
        } else {
            set_free_plan(client, *id, None, end).await.map_err(msg)?;
        }
    }
    let who = if all {
        format!("{} account(s)", rows.len())
    } else {
        email.to_owned()
    };
    io.out(&if role == "none" {
        format!("{who} has no free plan now.")
    } else {
        format!(
            "{who} {} free sync {}.",
            if all { "have" } else { "has" },
            until.map_or_else(|| "for good".to_owned(), |d| format!("until {d}"))
        )
    });
    Ok(())
}

async fn change_account(
    client: &mut Client,
    key: &DataKey,
    io: &mut CliIo<'_>,
    command: &str,
    email: &str,
    role: Option<&str>,
) -> Result<(), Refused> {
    let rows = people_with(client, key, email).await?;
    if rows.is_empty() {
        return Err(format!("No account with the email {email}."));
    }
    let (admin, blocked) = if command == "set-role" {
        (Some(role == Some("admin")), None)
    } else {
        (None, Some(command == "block"))
    };
    for id in rows {
        // No admin is signed in: `by` is nobody, so nobody is blocking themselves.
        match update_account(client, Uuid::nil(), id, admin, blocked)
            .await
            .map_err(msg)?
        {
            None => {}
            Some(ChangeError::LastAdmin) => {
                return Err(format!(
                    "{email} is the only admin: make someone else admin first."
                ));
            }
            Some(ChangeError::Blocked) => {
                return Err(format!("{email} is blocked: unblock them first."));
            }
            Some(other) => return Err(format!("Not changed: {}", other.code())),
        }
    }
    io.out(&match command {
        "set-role" => format!(
            "{email} is {} now.",
            if role == Some("admin") {
                "an admin"
            } else {
                "no admin"
            }
        ),
        "block" => format!("{email} is blocked: signed out everywhere, logins refused."),
        _ => format!("{email} can sign in again."),
    });
    Ok(())
}

async fn set_password_command(
    client: &mut Client,
    key: &DataKey,
    io: &mut CliIo<'_>,
    email: &str,
    password: &str,
) -> Result<(), Refused> {
    // The server only ever sees the key derived from the password, like from the app: with
    // 64 MiB (LOGIN_KDF), which every app derives with, and the first login from a new one moves
    // it to DEFAULT_KDF (VlX9EYBc).
    let (for_email, for_password) = (email.to_owned(), password.to_owned());
    let keys = tokio::task::spawn_blocking(move || {
        derive_login_keys(&for_email, &for_password, &LOGIN_KDF)
    })
    .await
    .map_err(|e| format!("key derivation: {e}"))?
    .map_err(msg)?;
    let hash = hash_password(&keys.auth_key).await.map_err(msg)?;
    if let Some(user) = find_password_user(&***client, key, email)
        .await
        .map_err(msg)?
    {
        set_password(client, user.id, None, &hash, None, None, None)
            .await
            .map_err(msg)?;
        // Passkeys stay: the admin vouches for the person, and with the data not opened here a
        // passkey may be their only way to it besides the recovery key.
        let revoked = revoke_ways_in_but_passkeys(&***client, user.id)
            .await
            .map_err(msg)?;
        mark_email_verified(&***client, user.id)
            .await
            .map_err(msg)?;
        let mut went = Vec::new();
        if revoked.api_keys > 0 {
            went.push(format!("{} API key(s) revoked", revoked.api_keys));
        }
        if revoked.agents > 0 {
            went.push(format!("{} agent(s) signed out", revoked.agents));
        }
        io.out(&format!(
            "Password set for {email}; their sessions were ended{}. They unlock their data once with their recovery key.",
            if went.is_empty() {
                String::new()
            } else {
                format!(", {}", went.join(", "))
            }
        ));
    } else {
        create_password_user(&***client, key, email, &hash, None, true, None)
            .await
            .map_err(msg)?;
        io.out(&format!("Created the account {email}."));
    }
    Ok(())
}
