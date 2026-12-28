//! The free trial of Ensydo Sync (docs/decisions/the-sync-trial.md). A new account that starts syncing through the sync flow
//! gets `TRIAL_DAYS` of free sync (a `trial` grant), once per email address. Its mails (welcome,
//! three days before the end, the last day, the day before the server copy goes) and the
//! deletion of the server copy `TRIAL_KEEP_DAYS` after a trial that ended without a plan are the
//! hourly trial sweep's ([`start_trial_sweep`]).
//!
//! The funnel is counted as TS counts it (`ensydo.trial.*` metrics, otel.rs `count_trial`).

use std::collections::{BTreeMap, BTreeSet};
use std::time::Duration;

use deadpool_postgres::Pool;
use opentelemetry::KeyValue;
use tokio_postgres::GenericClient;
use url::Url;
use uuid::Uuid;

use crate::billing::{self, ts};
use crate::config::{BillingConfig, TrialConfig, js};
use crate::data_key::DataKey;
use crate::error::ApiError;
use crate::files::Files;
use crate::mail::MailSender;
use crate::mail::trial::{TrialFacts, TrialMail, send_trial};
use crate::otel::count_trial;

const DAY_MS: i64 = 24 * 60 * 60_000;
/// The mail before the end goes this long before it (day 11 of 14): `ENDING_MAIL_MS`.
pub const ENDING_MAIL_MS: i64 = 3 * DAY_MS;
/// The last reminder goes this long before the server copy is deleted: `DELETING_MAIL_MS`.
pub const DELETING_MAIL_MS: i64 = DAY_MS;

/// Throwaway mail services (temporary inboxes anyone can read): no trial for them, they can
/// still pay. The best known, not a complete list: `THROWAWAY`.
const THROWAWAY: [&str; 57] = [
    "10minutemail.com",
    "10minutemail.net",
    "20minutemail.com",
    "anonbox.net",
    "burnermail.io",
    "byom.de",
    "discard.email",
    "dispostable.com",
    "dropmail.me",
    "einrot.com",
    "emailondeck.com",
    "fakeinbox.com",
    "fakemail.net",
    "getairmail.com",
    "getnada.com",
    "guerrillamail.biz",
    "guerrillamail.com",
    "guerrillamail.de",
    "guerrillamail.info",
    "guerrillamail.net",
    "guerrillamail.org",
    "guerrillamailblock.com",
    "harakirimail.com",
    "inboxkitten.com",
    "jetable.org",
    "mail-temp.com",
    "mailcatch.com",
    "maildrop.cc",
    "mailinator.com",
    "mailinator.net",
    "mailnesia.com",
    "mailpoof.com",
    "mintemail.com",
    "mohmal.com",
    "moakt.com",
    "mytemp.email",
    "nada.email",
    "sharklasers.com",
    "spam4.me",
    "spambog.com",
    "spamgourmet.com",
    "temp-mail.io",
    "temp-mail.org",
    "tempail.com",
    "tempmail.com",
    "tempmail.net",
    "tempmailo.com",
    "tempr.email",
    "throwawaymail.com",
    "trashmail.com",
    "trashmail.de",
    "trashmail.net",
    "wegwerfmail.de",
    "wegwerfmail.net",
    "yopmail.com",
    "yopmail.fr",
    "yopmail.net",
];

pub(crate) fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::new(), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "called as `map_err(key_error)`"
)]
fn key_error(err: crate::data_key::DataKeyError) -> ApiError {
    ApiError::Internal(format!("data key: {}", err.0))
}

/// The address as one person's: lower case, without a `+tag`, and without Gmail's dots:
/// `normalEmail`.
#[must_use]
pub fn normal_email(email: &str) -> String {
    let lower = js::trim(email).to_lowercase();
    let Some(at) = lower.rfind('@').filter(|at| *at >= 1) else {
        return lower;
    };
    let (local, domain) = (
        lower.get(..at).unwrap_or(""),
        lower.get(at + 1..).unwrap_or(""),
    );
    let mut local = local.split('+').next().unwrap_or("").to_owned();
    let domain = if domain == "googlemail.com" {
        "gmail.com"
    } else {
        domain
    };
    if domain == "gmail.com" {
        local.retain(|c| c != '.');
    }
    format!("{local}@{domain}")
}

/// What `trial_emails` keeps of an address: its HMAC with the data key (hex, the key's ID
/// first): `trialEmailHash`.
///
/// # Errors
/// The data key fails (never in practice).
pub fn trial_email_hash(key: &DataKey, email: &str) -> Result<String, ApiError> {
    Ok(hex(&key
        .lookup("trial", &normal_email(email))
        .map_err(key_error)?))
}

/// What `trial_emails` kept before the data key: an unkeyed SHA-256 (hex):
/// `legacyTrialEmailHash`.
#[must_use]
pub fn legacy_trial_email_hash(email: &str) -> String {
    use sha2::{Digest, Sha256};
    hex(&Sha256::digest(
        format!("ensydo-trial:{}", normal_email(email)).as_bytes(),
    ))
}

/// A row from before the data key whose address isn't any account's now: the HMAC of its old
/// hash: `keyedLegacyHash`.
fn keyed_legacy_hash(key: &DataKey, legacy: &str) -> Result<String, ApiError> {
    Ok(hex(&key
        .lookup("trial-sha256", legacy)
        .map_err(key_error)?))
}

/// Every form an address's trial row can have, those of keys used before too: `trialHashes`.
fn trial_hashes(key: &DataKey, email: &str) -> Result<Vec<String>, ApiError> {
    let mut all = key
        .lookup_all("trial", &normal_email(email))
        .map_err(key_error)?;
    all.extend(
        key.lookup_all("trial-sha256", &legacy_trial_email_hash(email))
            .map_err(key_error)?,
    );
    Ok(all.iter().map(|hash| hex(hash)).collect())
}

/// Turns `trial_emails` rows from before the data key (unkeyed, 64 hex digits) into keyed ones,
/// at start, so a dump holds no hash anyone could work out from an address. An address that is
/// an account's now gets the row this release writes for it; the others (deleted accounts) get
/// the keyed legacy hash. How many: `keyLegacyTrialHashes`.
///
/// # Errors
/// The database or an email's seal fails.
pub async fn key_legacy_trial_hashes(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<usize, ApiError> {
    let legacy = db
        .query(
            "select email_hash from trial_emails where length(email_hash) = 64",
            &[],
        )
        .await?;
    if legacy.is_empty() {
        return Ok(0);
    }
    let mut left = BTreeSet::new();
    for row in &legacy {
        left.insert(row.try_get::<_, String>("email_hash")?);
    }
    let mut known = BTreeMap::<String, String>::new();
    let users = db
        .query(
            "select email_enc from users where email_enc is not null",
            &[],
        )
        .await?;
    for row in users {
        let sealed: Vec<u8> = row.try_get("email_enc")?;
        let email = key.open_email(&sealed).map_err(key_error)?;
        let old = legacy_trial_email_hash(&email);
        if left.contains(&old) {
            known.insert(old, trial_email_hash(key, &email)?);
        }
    }
    let mut keyed = 0;
    for old in &left {
        let hash = match known.get(old) {
            Some(hash) => hash.clone(),
            None => keyed_legacy_hash(key, old)?,
        };
        // The address has a keyed row already: the old one goes. An instance of the release
        // before inserting it just now fails the update: the next start tries again.
        let done = async {
            db.execute(
                "update trial_emails set email_hash = $1
                 where email_hash = $2
                   and not exists (select 1 from trial_emails where email_hash = $1)",
                &[&hash, old],
            )
            .await?;
            db.execute("delete from trial_emails where email_hash = $1", &[old])
                .await
        };
        match done.await {
            Ok(_) => keyed += 1,
            Err(err) => tracing::error!("data key: a trial row stays unkeyed: {err}"),
        }
    }
    Ok(keyed)
}

/// A throwaway mail service's address (subdomains too): `isThrowaway`.
#[must_use]
pub fn is_throwaway(email: &str) -> bool {
    let lower = js::trim(email).to_lowercase();
    let domain = lower.rsplit('@').next().unwrap_or("");
    let parts: Vec<&str> = domain.split('.').collect();
    (0..parts.len().saturating_sub(1)).any(|i| {
        parts
            .get(i..)
            .is_some_and(|rest| THROWAWAY.contains(&rest.join(".").as_str()))
    })
}

/// Why no trial: `NoTrial`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoTrial {
    /// This server gives none (`TRIAL_DAYS` 0).
    Off,
    /// The account has or had a plan, free sync or a trial.
    HasPlan,
    /// A trial was started with this address before.
    Used,
    /// The address isn't confirmed (or there's none).
    Unverified,
    /// A throwaway mail service.
    Throwaway,
    /// The server's new trials for today are used up (`TRIAL_DAILY_CAP`).
    Cap,
    /// An agent, or no such user.
    NoAccount,
}

impl NoTrial {
    /// Its name in the protocol.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::HasPlan => "has_plan",
            Self::Used => "used",
            Self::Unverified => "unverified",
            Self::Throwaway => "throwaway",
            Self::Cap => "cap",
            Self::NoAccount => "no_account",
        }
    }
}

/// Where a trial was started from, for the funnel's counts (`TRIAL_PLATFORMS`, `TRIAL_ENTRIES`;
/// one this server doesn't know is counted as `unknown`, never refused).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TrialFrom {
    /// `web`, `android`, `ios`, `desktop` or `extension`
    pub platform: Option<&'static str>,
    /// Which way into the sync flow
    pub entry: Option<&'static str>,
}

/// `TRIAL_PLATFORMS`
pub const TRIAL_PLATFORMS: [&str; 5] = ["web", "android", "ios", "desktop", "extension"];
/// `TRIAL_ENTRIES`
pub const TRIAL_ENTRIES: [&str; 13] = [
    "settings",
    "start",
    "get-started",
    "share",
    "calendars",
    "agents",
    "extension",
    "restore",
    "site",
    "offer",
    "banner",
    "menu",
    "signup",
];

impl TrialFrom {
    /// From the request's values: `v.fallback(v.optional(v.picklist(…)), undefined)`.
    #[must_use]
    pub fn of(platform: Option<&serde_json::Value>, entry: Option<&serde_json::Value>) -> Self {
        let pick = |value: Option<&serde_json::Value>, list: &[&'static str]| {
            let value = value?.as_str()?;
            list.iter().copied().find(|known| *known == value)
        };
        Self {
            platform: pick(platform, &TRIAL_PLATFORMS),
            entry: pick(entry, &TRIAL_ENTRIES),
        }
    }
}

/// A trial that started: `Started`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Started {
    /// Its end (ms).
    pub until: i64,
    /// Its grant.
    pub grant_id: Uuid,
}

/// Had anything that synced, or a trial: no (second) trial then: `hadPlan`.
fn had_plan(b: &billing::Billing) -> bool {
    !b.subscriptions.is_empty() || !b.grants.is_empty()
}

struct TrialUser {
    email: Option<String>,
    email_verified: bool,
    owner_id: Option<Uuid>,
}

async fn trial_user(
    db: &impl GenericClient,
    key: &DataKey,
    user: Uuid,
) -> Result<Option<TrialUser>, ApiError> {
    let Some(row) = db
        .query_opt(
            "select email_enc, email_verified, owner_id from users where id = $1",
            &[&user],
        )
        .await?
    else {
        return Ok(None);
    };
    let sealed: Option<Vec<u8>> = row.try_get("email_enc")?;
    Ok(Some(TrialUser {
        email: sealed
            .map(|s| key.open_email(&s))
            .transpose()
            .map_err(key_error)?,
        email_verified: row.try_get("email_verified")?,
        owner_id: row.try_get("owner_id")?,
    }))
}

/// Whether the account could start its free trial now (GET /api/me's `trialOpen`): the checks
/// [`start_trial`] makes, read-only, without the daily cap: `trialOpen`.
///
/// # Errors
/// The database fails.
pub async fn trial_open(
    db: &impl GenericClient,
    key: &DataKey,
    trial: &TrialConfig,
    user: Uuid,
) -> Result<bool, ApiError> {
    if trial.days == 0 {
        return Ok(false);
    }
    let Some(u) = trial_user(db, key, user).await? else {
        return Ok(false);
    };
    let Some(email) = u.email.filter(|e| !e.is_empty()) else {
        return Ok(false);
    };
    if u.owner_id.is_some() || !u.email_verified || is_throwaway(&email) {
        return Ok(false);
    }
    if had_plan(&billing::plan_of(db, user).await?) {
        return Ok(false);
    }
    let used = db
        .query_opt(
            "select 1 from trial_emails where email_hash = any($1)",
            &[&trial_hashes(key, &email)?],
        )
        .await?;
    Ok(used.is_none())
}

/// Starts a person's trial: a `trial` grant until `TRIAL_DAYS` from `now`, and the address's
/// hash so it gets no second one. Everything checked under one lock, so the daily cap and the
/// address hold against two starts at once: `startTrial`.
///
/// # Errors
/// The database fails.
pub async fn start_trial(
    db: &mut deadpool_postgres::Client,
    key: &DataKey,
    trial: &TrialConfig,
    user: Uuid,
    from: TrialFrom,
    now: i64,
) -> Result<Result<Started, NoTrial>, ApiError> {
    if trial.days == 0 {
        return Ok(Err(NoTrial::Off));
    }
    let Some(u) = trial_user(&***db, key, user).await? else {
        return Ok(Err(NoTrial::NoAccount));
    };
    if u.owner_id.is_some() {
        return Ok(Err(NoTrial::NoAccount));
    }
    let Some(email) = u.email.filter(|e| !e.is_empty() && u.email_verified) else {
        return Ok(Err(NoTrial::Unverified));
    };
    if is_throwaway(&email) {
        return Ok(Err(NoTrial::Throwaway));
    }
    let Some(account) = billing::person_account(&***db, user).await? else {
        return Ok(Err(NoTrial::NoAccount));
    };
    let result = start_locked(db, key, trial, user, account, &email, now).await?;
    match result {
        Err(reason) => count_trial("refused", &[KeyValue::new("reason", reason.as_str())]),
        Ok(_) => count_trial(
            "started",
            &[
                KeyValue::new("platform", from.platform.unwrap_or("unknown")),
                KeyValue::new("entry", from.entry.unwrap_or("unknown")),
            ],
        ),
    }
    Ok(result)
}

/// `startTrial`'s transaction: the checks under the lock, and the trial.
async fn start_locked(
    db: &mut deadpool_postgres::Client,
    key: &DataKey,
    trial: &TrialConfig,
    user: Uuid,
    account: Uuid,
    email: &str,
    now: i64,
) -> Result<Result<Started, NoTrial>, ApiError> {
    let hash = trial_email_hash(key, email)?;
    let hashes = trial_hashes(key, email)?;
    let tx = db.transaction().await?;
    tx.execute(
        "select pg_advisory_xact_lock($1)",
        &[&crate::db::locks::TRIAL_START],
    )
    .await?;
    if had_plan(&billing::plan_of(&*tx, user).await?) {
        return Ok(Err(NoTrial::HasPlan));
    }
    if tx
        .query_opt(
            "select 1 from trial_emails where email_hash = any($1)",
            &[&hashes],
        )
        .await?
        .is_some()
    {
        return Ok(Err(NoTrial::Used));
    }
    if trial.daily_cap > 0 {
        let today: i64 = tx
            .query_one(
                &format!(
                    "select count(*)::int8 as n from trial_emails
                     where started_at > {} - interval '1 day'",
                    ts("$1")
                ),
                &[&now],
            )
            .await?
            .try_get("n")?;
        if u64::try_from(today).unwrap_or(0) >= trial.daily_cap {
            return Ok(Err(NoTrial::Cap));
        }
    }
    let fresh = tx
        .query_opt(
            &format!(
                "insert into trial_emails (email_hash, started_at) values ($1, {})
                 on conflict do nothing returning email_hash",
                ts("$2")
            ),
            &[&hash, &now],
        )
        .await?;
    if fresh.is_none() {
        return Ok(Err(NoTrial::Used));
    }
    let days = i64::try_from(trial.days).unwrap_or(i64::MAX / DAY_MS);
    let until = now.saturating_add(days.saturating_mul(DAY_MS));
    let grant: Uuid = tx
        .query_one(
            &format!(
                "insert into grants (account_id, kind, until, created_at)
                 values ($1, 'trial', {}, {}) returning id",
                ts("$2"),
                ts("$3")
            ),
            &[&account, &until, &now],
        )
        .await?
        .try_get("id")?;
    tx.commit().await?;
    Ok(Ok(Started {
        until,
        grant_id: grant,
    }))
}

/// When the server copy of a trial that ended without a plan is deleted: `copyDeletedAt`.
#[must_use]
pub fn copy_deleted_at(until: i64, trial: &TrialConfig) -> i64 {
    let keep = i64::try_from(trial.keep_days).unwrap_or(i64::MAX / DAY_MS);
    until.saturating_add(keep.saturating_mul(DAY_MS))
}

/// Deletes the server copy of a person's lists (a trial that ended without a plan): the records
/// and attachments of the lists they own that nobody else is in (their own agents don't count).
/// The lists stay, empty, with `reset_seq`: their devices start over and push again once there's
/// a plan. How many lists were emptied: `deleteServerCopy`.
///
/// # Errors
/// The database or the file store fails.
pub async fn delete_server_copy(
    db: &mut deadpool_postgres::Client,
    files: Option<&Files>,
    user: Uuid,
) -> Result<usize, ApiError> {
    let spaces = db
        .query(
            "select s.id from spaces s
             join space_members m on m.space_id = s.id and m.role = 'owner' and m.user_id = $1
             where s.kind = 'list' and not exists (
               select 1 from space_members o join users u on u.id = o.user_id
               where o.space_id = s.id and coalesce(u.owner_id, u.id) <> $1)",
            &[&user],
        )
        .await?;
    let mut emptied = 0;
    for row in spaces {
        let id: Uuid = row.try_get("id")?;
        let tx = db.transaction().await?;
        // A plan that arrived meanwhile wins: checked under the billing account's lock, which
        // payments (apply_subscription) and free sync (set_free_plan) take too.
        tx.execute(
            "select id from billing_accounts where person_id = $1 for update",
            &[&user],
        )
        .await?;
        let now = jiff::Timestamp::now().as_millisecond();
        if !billing::trial_only(&billing::plan_of(&*tx, user).await?, now) {
            break;
        }
        // The space's row next, as pushes lock it: no push lands between the mark and the
        // delete. Emptied before and nothing pushed since: no new mark.
        let space = tx
            .query_opt(
                "select seq, reset_seq from spaces where id = $1 for update",
                &[&id],
            )
            .await?;
        let remark = match &space {
            None => true,
            Some(row) => {
                let seq: i64 = row.try_get("seq")?;
                let reset: Option<i64> = row.try_get("reset_seq")?;
                reset.is_none_or(|reset| seq > reset)
            }
        };
        if remark {
            tx.execute(
                "update spaces set seq = seq + 1, reset_seq = seq + 1 where id = $1",
                &[&id],
            )
            .await?;
        }
        // Tombstones stay: a device that missed a purge mustn't bring the record back.
        tx.execute(
            "delete from records where space_id = $1 and ciphertext is not null",
            &[&id],
        )
        .await?;
        let gone = tx
            .query("delete from files where space_id = $1 returning id", &[&id])
            .await?
            .iter()
            .map(|r| r.try_get("id"))
            .collect::<Result<Vec<Uuid>, _>>()?;
        tx.commit().await?;
        if let Some(files) = files
            && !gone.is_empty()
        {
            crate::files::delete_stored_files(files, id, &gone).await;
        }
        emptied += 1;
    }
    Ok(emptied)
}

/// What one round of the sweep did: `{ mails, deleted }`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Swept {
    /// Mails sent.
    pub mails: usize,
    /// Server copies deleted.
    pub deleted: usize,
}

/// Where the sweep's mails and deletions go.
#[derive(Clone, Copy)]
pub struct SweepTo<'a> {
    /// The instance's mail, if any.
    pub mail: Option<&'a MailSender>,
    /// `APP_URL`
    pub app_url: &'a Url,
    /// The attachments' store, if any.
    pub files: Option<&'a Files>,
    /// The data key (the addresses are sealed).
    pub key: &'a DataKey,
}

struct TrialRow {
    grant_id: Uuid,
    user_id: Uuid,
    until: i64,
    email: Option<String>,
    email_verified: bool,
    locale: String,
    steps: Vec<String>,
}

/// One round of the trial sweep: the mails that are due and the server copies to delete. A step
/// is marked before it's done, so it happens at most once. No mail after a plan was chosen:
/// `sweepTrials`.
///
/// # Errors
/// The database fails on the first query (a single trial's failure is logged and skipped).
pub async fn sweep_trials(
    pool: &Pool,
    billing: &BillingConfig,
    to: SweepTo<'_>,
    now: i64,
) -> Result<Swept, ApiError> {
    let db = pool.get().await?;
    let rows = db
        .query(
            &format!(
                "select g.id as grant_id, u.id as user_id, {until} as until,
                   u.email_enc as email, u.email_verified, u.locale,
                   coalesce((select array_agg(step) from trial_steps t where t.grant_id = g.id),
                     '{{}}') as steps
                 from grants g
                 join billing_accounts a on a.id = g.account_id
                 join users u on u.id = a.person_id
                 where g.kind = 'trial' and g.until is not null
                   and g.until < {now} + $2::int8 * interval '1 millisecond'
                   and not exists (
                     select 1 from trial_steps t
                     where t.grant_id = g.id and t.step in ('deleted', 'chosen'))",
                until = billing::ms("g.until"),
                now = ts("$1"),
            ),
            &[&now, &ENDING_MAIL_MS],
        )
        .await?;
    drop(db);
    let mut out = Swept::default();
    for row in rows {
        let sealed: Option<Vec<u8>> = row.try_get("email")?;
        let r = TrialRow {
            grant_id: row.try_get("grant_id")?,
            user_id: row.try_get("user_id")?,
            until: row.try_get("until")?,
            email: sealed
                .map(|s| to.key.open_email(&s))
                .transpose()
                .map_err(key_error)?,
            email_verified: row.try_get("email_verified")?,
            locale: row.try_get("locale")?,
            steps: row.try_get("steps")?,
        };
        // One person's failure (a store error) doesn't hold up everyone after them.
        match sweep_one(pool, billing, to, &r, now).await {
            Ok(done) => {
                out.mails += done.mails;
                out.deleted += done.deleted;
            }
            Err(err) => tracing::error!("trial sweep: one trial failed: {err}"),
        }
    }
    Ok(out)
}

async fn mark(
    db: &impl GenericClient,
    grant: Uuid,
    step: &str,
    now: i64,
) -> Result<bool, ApiError> {
    Ok(db
        .query_opt(
            &format!(
                "insert into trial_steps (grant_id, step, done_at) values ($1, $2, {})
                 on conflict do nothing returning step",
                ts("$3")
            ),
            &[&grant, &step, &now],
        )
        .await?
        .is_some())
}

async fn sweep_one(
    pool: &Pool,
    billing: &BillingConfig,
    to: SweepTo<'_>,
    r: &TrialRow,
    now: i64,
) -> Result<Swept, ApiError> {
    let mut done = Swept::default();
    let mut db = pool.get().await?;
    // A plan chosen (paid, or free sync given): no more mails, no deletion, for good.
    if !billing::trial_only(&billing::plan_of(&**db, r.user_id).await?, now) {
        mark(&**db, r.grant_id, "chosen", now).await?;
        return Ok(done);
    }
    let keep = copy_deleted_at(0, &billing.trial);
    let end = r.until;
    let deletes = end.saturating_add(keep);
    let has = |step: &str| r.steps.iter().any(|s| s == step);
    let send = async |kind: TrialMail| -> Result<usize, ApiError> {
        if !mark(&**db, r.grant_id, kind.as_str(), now).await? {
            return Ok(0);
        }
        if kind == TrialMail::Ended {
            count_trial("lapsed", &[]);
        }
        let (Some(mail), Some(email), true) = (to.mail, r.email.as_deref(), r.email_verified)
        else {
            return Ok(0);
        };
        let facts = TrialFacts {
            until: r.until,
            deletes,
            prices: &billing.prices,
        };
        match send_trial(mail, to.app_url, email, &r.locale, kind, &facts).await {
            Ok(()) => Ok(1),
            Err(err) => {
                tracing::error!("trial mail ({}) failed: {err}", kind.as_str());
                Ok(0)
            }
        }
    };
    if now >= deletes {
        if !has("ended") && mark(&**db, r.grant_id, "ended", now).await? {
            count_trial("lapsed", &[]);
        }
        delete_server_copy(&mut db, to.files, r.user_id).await?;
        // A plan that came while it ran stopped it: nothing more to do then.
        let later = jiff::Timestamp::now().as_millisecond();
        if !billing::trial_only(&billing::plan_of(&**db, r.user_id).await?, later) {
            mark(&**db, r.grant_id, "chosen", now).await?;
            return Ok(done);
        }
        mark(&**db, r.grant_id, "deleted", now).await?;
        count_trial("copy_deleted", &[]);
        done.deleted += 1;
    } else if now >= deletes - DELETING_MAIL_MS && keep > DELETING_MAIL_MS {
        if !has("deleting") {
            done.mails += send(TrialMail::Deleting).await?;
        }
    } else if now >= end {
        if !has("ended") {
            done.mails += send(TrialMail::Ended).await?;
        }
    } else if now >= end - ENDING_MAIL_MS && !has("ending") {
        done.mails += send(TrialMail::Ending).await?;
    }
    Ok(done)
}

/// The trial's welcome mail, once (the trial route): `welcomeMail`.
///
/// # Errors
/// The database or the mail fails.
pub async fn welcome_mail(
    pool: &Pool,
    billing: &BillingConfig,
    to: SweepTo<'_>,
    user: Uuid,
    started: Started,
) -> Result<(), ApiError> {
    let db = pool.get().await?;
    let fresh = db
        .query_opt(
            "insert into trial_steps (grant_id, step) values ($1, 'welcome')
             on conflict do nothing returning step",
            &[&started.grant_id],
        )
        .await?;
    let (Some(_), Some(mail)) = (fresh, to.mail) else {
        return Ok(());
    };
    let Some(row) = db
        .query_opt(
            "select email_enc, locale from users where id = $1",
            &[&user],
        )
        .await?
    else {
        return Ok(());
    };
    // The mail server may take its time.
    drop(db);
    let sealed: Option<Vec<u8>> = row.try_get("email_enc")?;
    let Some(email) = sealed
        .map(|s| to.key.open_email(&s))
        .transpose()
        .map_err(key_error)?
        .filter(|e| !e.is_empty())
    else {
        return Ok(());
    };
    let locale: String = row.try_get("locale")?;
    let facts = TrialFacts {
        until: started.until,
        deletes: copy_deleted_at(started.until, &billing.trial),
        prices: &billing.prices,
    };
    send_trial(
        mail,
        to.app_url,
        &email,
        &locale,
        TrialMail::Welcome,
        &facts,
    )
    .await
    .map_err(|e| ApiError::Internal(format!("trial welcome mail: {e}")))
}

/// Runs the sweep every hour (one process at a time): `startTrialSweep`.
pub fn start_trial_sweep(pool: Pool, state: crate::http::AppRef) {
    tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            every.tick().await;
            let Some(billing) = state.config.billing.as_ref() else {
                return;
            };
            let to = SweepTo {
                mail: state.mail.as_ref(),
                app_url: &state.config.app_url,
                files: state.files.as_deref(),
                key: &state.data_key,
            };
            let run = crate::db::exclusive(&pool, crate::db::locks::TRIAL_SWEEP, || {
                sweep_trials(&pool, billing, to, jiff::Timestamp::now().as_millisecond())
            })
            .await;
            match run {
                Ok(Some(Ok(r))) if r.deleted > 0 => {
                    tracing::info!("deleted the server copy of {} trial(s)", r.deleted);
                }
                Ok(Some(Err(err))) => tracing::error!("trial sweep failed: {err}"),
                Err(err) => tracing::error!("trial sweep failed: {err}"),
                _ => {}
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_are_one_persons() {
        assert_eq!(normal_email(" Anna.B+1@GMail.com "), "annab@gmail.com");
        assert_eq!(normal_email("a.b@googlemail.com"), "ab@gmail.com");
        assert_eq!(normal_email("a.b+x@example.com"), "a.b@example.com");
        assert_eq!(normal_email("@example.com"), "@example.com");
        assert_eq!(normal_email("nobody"), "nobody");
        assert_eq!(normal_email("a@b@c.de"), "a@b@c.de");
    }

    #[test]
    fn throwaway_services_and_their_subdomains() {
        assert!(is_throwaway("x@mailinator.com"));
        assert!(is_throwaway("x@sub.YOPMAIL.com"));
        assert!(!is_throwaway("x@example.com"));
        // No `@`: the whole string is the domain, as in TS.
        assert!(is_throwaway("mailinator.com"));
        assert!(!is_throwaway("x@com"));
    }

    #[test]
    fn hashes_as_trial_ts() {
        // node -e "require('crypto').createHash('sha256').update('ensydo-trial:annab@gmail.com').digest('hex')"
        assert_eq!(
            legacy_trial_email_hash("Anna.B+1@gmail.com"),
            legacy_trial_email_hash("annab@gmail.com")
        );
        assert_eq!(legacy_trial_email_hash("x@y.z").len(), 64);
    }
}
