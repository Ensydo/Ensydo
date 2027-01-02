//! The server's periodic jobs that the TypeScript server ran (main.ts) and that were missing here
//! (Sv7ZqwDn): the trash purge (trash.ts), the usage sweep (usage.ts), the daily stats report
//! (funnel.ts), the handshake sweep (handshakes.ts), the rate limit sweep (limits.rs), plus the feedback purge on a timer (it runs
//! after each new thread too, routes/feedback.rs) and the reconcile of the usage counters
//! (migration 065). The trial sweep, billing recheck, file cleanup and reminders have their own
//! modules.
//!
//! Each tick runs under its advisory lock ([`db::exclusive`], [`locks`]): with several instances,
//! each one's timer fires and one does the work. A tick that fails is logged and tried again at the
//! next one. The first tick is right at start, as the TS `run(); setInterval(run, …)`.

use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use deadpool_postgres::Pool;
use serde_json::{Value, json};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::db::{self, locks};
use crate::error::ApiError;
use crate::http::AppState;

const HOUR: Duration = Duration::from_secs(60 * 60);
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// core `TRASH_DAYS`: how long the apps show a task in the trash. What's been there longer goes on
/// the server too; what a device restored offline before that it keeps itself (KtONo5vH).
pub const TRASH_DAYS: i64 = 30;
/// How long the trash isn't emptied after the sync epoch began (a restored dump, a new server):
/// the time devices have to sync first ([`empty_trash`]).
pub const RESTORED_DAYS: i32 = 3;
/// usage.ts `USAGE_KEEP_DAYS`: the anonymous usage statistics are kept 30 days (privacy policy).
pub const USAGE_KEEP_DAYS: i32 = 30;

/// Starts every job here, as main.ts did: the usage sweep only with `USAGE_STATS`.
pub fn start(state: &Arc<AppState>) {
    let pool = &state.pool;
    let app = Arc::downgrade(state);
    every(pool, "trash purge", locks::TRASH_PURGE, HOUR, move |pool| {
        let app = app.clone();
        async move {
            let n = empty_trash(&pool).await?;
            if let Some(app) = app.upgrade().filter(|_| !n.raised.is_empty()) {
                let members = crate::sync::members_of(&**pool.get().await?, &n.raised).await?;
                let users: Vec<Uuid> = members.iter().filter_map(|u| u.parse().ok()).collect();
                crate::routes::changes::notify_by(&app, &users, None, None);
            }
            Ok((n.lists > 0 || n.records > 0).then(|| {
                format!(
                    "trash purge: {} list(s), {} record(s) trashed over {TRASH_DAYS} days ago",
                    n.lists, n.records
                )
            }))
        }
    });
    every(
        pool,
        "handshake sweep",
        locks::HANDSHAKE_SWEEP,
        HOUR,
        |pool| async move {
            let n = sweep_handshakes(&**pool.get().await?).await?;
            Ok((n > 0).then(|| format!("handshake sweep: {n} expired handshake(s)")))
        },
    );
    every(
        pool,
        "rate limit sweep",
        locks::RATE_LIMIT_SWEEP,
        HOUR,
        |pool| async move {
            crate::limits::sweep_rate_limits(&**pool.get().await?).await?;
            Ok(None)
        },
    );
    every(
        pool,
        "last push sweep",
        locks::LAST_PUSH_SWEEP,
        HOUR,
        |pool| async move {
            crate::sync::sweep_last_pushes(&**pool.get().await?).await?;
            Ok(None)
        },
    );
    if state.config.usage_stats {
        every(
            pool,
            "usage sweep",
            locks::USAGE_SWEEP,
            HOUR,
            |pool| async move {
                sweep_usage(&**pool.get().await?).await?;
                Ok(None)
            },
        );
    }
    every(
        pool,
        "feedback purge",
        locks::FEEDBACK_PURGE,
        HOUR,
        |pool| async move {
            crate::feedback::purge(&pool.get().await?).await?;
            Ok(None)
        },
    );
    // funnel.ts `startStatsReport`: checked hourly, written once a day per instance; a failed
    // report is tried again at the next tick.
    let usage = state.config.usage_stats;
    let last = Arc::new(Mutex::new(String::new()));
    every(
        pool,
        "stats report",
        locks::STATS_REPORT,
        HOUR,
        move |pool| {
            let last = Arc::clone(&last);
            async move {
                let today = jiff::Timestamp::now().strftime("%Y-%m-%d").to_string();
                if *last.lock().unwrap_or_else(PoisonError::into_inner) == today {
                    return Ok(None);
                }
                let report = stats_report(&**pool.get().await?, usage).await?;
                *last.lock().unwrap_or_else(PoisonError::into_inner) = today;
                Ok(Some(format!("stats report: {report}")))
            }
        },
    );
    // Rare: the counters are kept by the trigger; this only repairs what something outside the
    // server (a restore, a hand edit) left behind.
    every(
        pool,
        "usage reconcile",
        locks::USAGE_RECONCILE,
        24 * HOUR,
        |pool| async move {
            let n = reconcile_usage(&pool).await?;
            Ok((n > 0).then(|| format!("usage reconcile: recounted {n} space(s) that were off")))
        },
    );
}

/// One tick of the jobs here at a time (see [`every`]).
static TURN: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// Runs `job` now and every `period` under the advisory lock `key`; logs what it returns.
fn every<F, Fut>(pool: &Pool, name: &'static str, key: i64, period: Duration, job: F)
where
    F: Fn(Pool) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = Result<Option<String>, ApiError>> + Send,
{
    let pool = pool.clone();
    tokio::spawn(async move {
        let mut timer = tokio::time::interval(period);
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            timer.tick().await;
            // A tick holds two pooled connections (the lock's and the job's): one tick of these
            // jobs at a time, so their first ticks at start can't take the whole pool.
            let Ok(_turn) = TURN.acquire().await else {
                return;
            };
            match db::exclusive(&pool, key, || job(pool.clone())).await {
                Ok(Some(Ok(Some(line)))) => tracing::info!("{line}"),
                Ok(Some(Err(err))) => tracing::error!("{name} failed: {err}"),
                Err(err) => tracing::error!("{name} failed: {err}"),
                Ok(None | Some(Ok(None))) => {}
            }
        }
    });
}

/// What [`purge_trash`] removed.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TrashPurged {
    /// Lists deleted whole (their own record was trashed).
    pub lists: u64,
    /// Other records made tombstones.
    pub records: u64,
    /// Lists where copies came in the place of what went ([`crate::sync::send_copies`]): their
    /// members are to be told.
    pub raised: Vec<Uuid>,
}

/// The trash purge's tick: [`purge_trash`] by the database's clock, which wrote `trashed_at` (this
/// process's own may be off). Nothing goes in the first [`RESTORED_DAYS`] of a sync epoch: after a
/// restored dump, what people took out of the trash since is marked trashed again here until
/// their devices have pushed it.
///
/// # Errors
/// The database fails.
pub async fn empty_trash(pool: &Pool) -> Result<TrashPurged, ApiError> {
    let now: i64 = {
        let db = pool.get().await?;
        // A dump leaves the epoch out: made here when no device has pulled yet.
        crate::sync::sync_epoch(&**db).await?;
        let row = db
            .query_opt(
                "select floor(extract(epoch from now()) * 1000)::int8 as now from sync_epoch
                 where created_at <= now() - $1::int * interval '1 day'",
                &[&RESTORED_DAYS],
            )
            .await?;
        match row {
            Some(row) => row.try_get("now")?,
            None => return Ok(TrashPurged::default()),
        }
    };
    purge_trash(pool, now, 500).await
}

/// `$1` as a time: milliseconds since the epoch.
const CUTOFF: &str = "(to_timestamp(0) + $1::int8 * interval '1 millisecond')";

/// trash.ts `purgeTrash` (5iguuKMi): what was marked trashed (`records.trashed_at`, the server's
/// time of the first push that trashed it, migration 056) more than [`TRASH_DAYS`] before
/// `now_ms` goes, as a client's purge would do it. A list whose own record is trashed is deleted
/// whole ([`crate::sync::delete_list_space`]); any other record becomes a tombstone with the next
/// seq of its space, so devices drop it on their next pull. At most `batch` per transaction; the
/// lookups read the partial index `records_trashed_at`.
///
/// # Errors
/// The database fails.
pub async fn purge_trash(pool: &Pool, now_ms: i64, batch: i64) -> Result<TrashPurged, ApiError> {
    let cutoff = now_ms - TRASH_DAYS * DAY_MS;
    let mut out = TrashPurged::default();
    let mut db = pool.get().await?;
    // Lists first: their records go with them.
    loop {
        let due: Vec<Uuid> = db
            .query(
                &format!(
                    "select r.space_id as id from records r
                     join spaces s on s.id = r.space_id and s.kind = 'list' and s.deleted_at is null
                     where r.trashed_at < {CUTOFF} and r.id = r.space_id
                       and r.ciphertext is not null
                     limit $2"
                ),
                &[&cutoff, &batch],
            )
            .await?
            .iter()
            .map(|r| r.try_get("id"))
            .collect::<Result<_, _>>()?;
        let mut done = 0;
        for id in &due {
            let tx = db.transaction().await?;
            // The space's row first, as pushes lock it, with those of the copies that come in
            // its records' place; then looked at again: a restore pushed meanwhile cleared the
            // mark.
            let copies =
                crate::sync::copies_of(&*tx, &[*id], &[], crate::sync::Going::ForAll).await?;
            crate::sync::lock_with(&*tx, &[*id], &copies).await?;
            let space = tx
                .query_opt(
                    "select 1 from spaces where id = $1 and deleted_at is null for update",
                    &[id],
                )
                .await?;
            let still = match space {
                None => None,
                Some(_) => {
                    tx.query_opt(
                        &format!(
                            "select 1 from records where space_id = $2 and id = $2
                               and trashed_at < {CUTOFF} and ciphertext is not null"
                        ),
                        &[&cutoff, id],
                    )
                    .await?
                }
            };
            if still.is_some() {
                crate::sync::delete_list_space(&*tx, *id).await?;
                crate::sync::send_copies(&*tx, &copies).await?;
                done += 1;
            }
            tx.commit().await?;
            if still.is_some() {
                out.raised.extend(crate::sync::lists_of(&copies));
            }
        }
        out.lists += done;
        if due.len() < usize::try_from(batch).unwrap_or(usize::MAX) || done == 0 {
            break;
        }
    }
    // Everything else: tombstones, space by space (each space's seqs in order, under its lock).
    loop {
        let spaces: Vec<Uuid> = db
            .query(
                &format!(
                    "select distinct r.space_id from records r
                     join spaces s on s.id = r.space_id and s.deleted_at is null
                     where r.trashed_at < {CUTOFF} and r.id <> r.space_id
                       and r.ciphertext is not null
                     limit 100"
                ),
                &[&cutoff],
            )
            .await?
            .iter()
            .map(|r| r.try_get("space_id"))
            .collect::<Result<_, _>>()?;
        let mut done = 0;
        for space in &spaces {
            loop {
                let tx = db.transaction().await?;
                let due: Vec<(Uuid, Uuid)> = tx
                    .query(
                        &format!(
                            "select id from records
                             where space_id = $2 and trashed_at < {CUTOFF} and id <> space_id
                               and ciphertext is not null
                             order by id limit $3"
                        ),
                        &[&cutoff, space, &batch],
                    )
                    .await?
                    .iter()
                    .map(|r| Ok((*space, r.try_get("id")?)))
                    .collect::<Result<_, tokio_postgres::Error>>()?;
                let copies =
                    crate::sync::copies_of(&*tx, &[], &due, crate::sync::Going::ForAll).await?;
                crate::sync::lock_with(&*tx, &[*space], &copies).await?;
                let Some(row) = tx
                    .query_opt(
                        "select seq from spaces where id = $1 and deleted_at is null for update",
                        &[space],
                    )
                    .await?
                else {
                    tx.commit().await?;
                    break;
                };
                let seq: i64 = row.try_get("seq")?;
                let n = tx
                    .execute(
                        &format!(
                            "with due as (
                               select id, row_number() over (order by id) as n from records
                               where space_id = $2 and trashed_at < {CUTOFF} and id <> space_id
                                 and ciphertext is not null
                               order by id limit $3)
                             update records r
                             set key_id = null, ciphertext = null, trashed_at = null,
                               seq = $4 + due.n
                             from due where r.space_id = $2 and r.id = due.id"
                        ),
                        &[&cutoff, space, &batch, &seq],
                    )
                    .await?;
                if n > 0 {
                    let top = seq + i64::try_from(n).unwrap_or(i64::MAX);
                    tx.execute("update spaces set seq = $2 where id = $1", &[space, &top])
                        .await?;
                    crate::sync::send_copies(&*tx, &copies).await?;
                }
                tx.commit().await?;
                if n > 0 {
                    out.raised.extend(crate::sync::lists_of(&copies));
                }
                done += n;
                if n < u64::try_from(batch).unwrap_or(0) {
                    break;
                }
            }
        }
        out.records += done;
        if spaces.len() < 100 || done == 0 {
            break;
        }
    }
    Ok(out)
}

/// usage.ts `sweepUsage`: deletes the usage statistics older than [`USAGE_KEEP_DAYS`]. Returns
/// how many rows went.
///
/// # Errors
/// The database fails.
pub async fn sweep_usage(db: &impl GenericClient) -> Result<u64, ApiError> {
    Ok(db
        .execute(
            "delete from usage_events where day < current_date - $1::int",
            &[&USAGE_KEEP_DAYS],
        )
        .await?)
}

/// handshakes.ts `sweepHandshakes` (dpTOg0QI): deletes expired handshakes (passkey ceremonies,
/// device links, agent pairings), which each flow otherwise deletes only when it starts again, so
/// a device link holding a sealed master key doesn't stay in every backup. Returns how many went.
///
/// # Errors
/// The database fails.
pub async fn sweep_handshakes(db: &impl GenericClient) -> Result<u64, ApiError> {
    Ok(db
        .execute("delete from handshakes where expires_at < now()", &[])
        .await?)
}

/// funnel.ts: the funnel from data the server already has (pYYOGHqD), counts only, never a
/// person, and (with `usage`) the last week's usage statistics: what the daily `stats report:`
/// log line holds. Sign-ups per week and campaign of the last 12 weeks, with how many started a
/// trial, are signed in on a second device and paid; people seen in the last 7 days; of those who
/// signed up 4 to 8 weeks ago, how many were seen in the last 7 days. People only, never agents.
///
/// # Errors
/// The database fails.
pub async fn stats_report(db: &impl GenericClient, usage: bool) -> Result<Value, ApiError> {
    let cohorts = db
        .query(
            "with people as (
               select u.id, u.created_at, coalesce(u.signup_ref, '') as ref
               from users u
               where u.owner_id is null
                 and u.created_at > date_trunc('week', now()) - interval '11 weeks'
             ),
             devices as (
               select user_id, count(*) as n from sessions where api_key_id is null
               group by user_id
             ),
             billing as (
               select a.person_id,
                 bool_or(exists (select 1 from grants g
                   where g.account_id = a.id and g.kind = 'trial')) as trial,
                 bool_or(exists (select 1 from subscriptions s
                   where s.account_id = a.id and s.status <> 'trialing')) as paid
               from billing_accounts a where a.person_id is not null group by a.person_id
             )
             select to_char(date_trunc('week', p.created_at), 'YYYY-MM-DD') as week, p.ref,
               count(*)::int as signups,
               count(*) filter (where b.trial)::int as trials,
               count(*) filter (where d.n >= 2)::int as second_device,
               count(*) filter (where b.paid)::int as paid
             from people p
             left join devices d on d.user_id = p.id
             left join billing b on b.person_id = p.id
             group by 1, 2 order by 1 desc, 2",
            &[],
        )
        .await?
        .iter()
        .map(|r| {
            Ok(json!({
                "week": r.try_get::<_, String>("week")?,
                "ref": r.try_get::<_, String>("ref")?,
                "signups": r.try_get::<_, i32>("signups")?,
                "trials": r.try_get::<_, i32>("trials")?,
                "secondDevice": r.try_get::<_, i32>("second_device")?,
                "paid": r.try_get::<_, i32>("paid")?,
            }))
        })
        .collect::<Result<Vec<_>, tokio_postgres::Error>>()?;
    let active = db
        .query_one(
            "with seen as (
               select u.id, u.created_at, max(s.last_seen_at) as last_seen
               from users u left join sessions s on s.user_id = u.id
               where u.owner_id is null group by u.id
             )
             select
               count(*) filter (where last_seen > now() - interval '7 days')::int as weekly,
               count(*) filter (where created_at between now() - interval '8 weeks'
                 and now() - interval '4 weeks')::int as signed_up,
               count(*) filter (where created_at between now() - interval '8 weeks'
                 and now() - interval '4 weeks'
                 and last_seen > now() - interval '7 days')::int as retained
             from seen",
            &[],
        )
        .await?;
    let mut report = serde_json::Map::new();
    report.insert(
        "funnel".into(),
        json!({
                "cohorts": cohorts,
                "weeklyActive": active.try_get::<_, i32>("weekly")?,
                "retained": {
                    "signedUp": active.try_get::<_, i32>("signed_up")?,
                    "active": active.try_get::<_, i32>("retained")?,
                },
        }),
    );
    if usage {
        // usage.ts `usageCounts`, the days from a week ago (UTC) on.
        let rows = db
            .query(
                "select to_char(day, 'YYYY-MM-DD') as day, event, platform,
                   count(*)::int as devices
                 from usage_events
                 where day >= ((now() - interval '7 days') at time zone 'UTC')::date
                 group by day, event, platform order by day desc, event, platform",
                &[],
            )
            .await?
            .iter()
            .map(|r| {
                Ok(json!({
                    "day": r.try_get::<_, String>("day")?,
                    "event": r.try_get::<_, String>("event")?,
                    "platform": r.try_get::<_, String>("platform")?,
                    "devices": r.try_get::<_, i32>("devices")?,
                }))
            })
            .collect::<Result<Vec<_>, tokio_postgres::Error>>()?;
        report.insert("usage".into(), Value::Array(rows));
    }
    Ok(Value::Object(report))
}

/// Recounts the usage counters (`space_usage`, migrations 065 and 066) where they differ from the
/// records: one scan finds the spaces that look off, then each is recounted under its counter's
/// row lock, which every write to its records takes too (the trigger), so a push in flight is
/// neither missed nor counted twice. Returns how many spaces were off.
///
/// # Errors
/// The database fails.
pub async fn reconcile_usage(pool: &Pool) -> Result<u64, ApiError> {
    let mut db = pool.get().await?;
    let suspects: Vec<Uuid> = db
        .query(
            "with counted as (
               select space_id, count(ciphertext) as records,
                 coalesce(sum(octet_length(ciphertext)), 0) as bytes,
                 count(*) - count(ciphertext) as markers
               from records group by space_id
             )
             select coalesce(c.space_id, u.space_id) as space_id
             from counted c full join space_usage u on u.space_id = c.space_id
             where c.space_id is null and (u.records <> 0 or u.bytes <> 0 or u.markers <> 0)
               or u.space_id is null
               or c.records <> u.records or c.bytes <> u.bytes or c.markers <> u.markers",
            &[],
        )
        .await?
        .iter()
        .map(|r| r.try_get("space_id"))
        .collect::<Result<_, _>>()?;
    let mut fixed = 0;
    for space in &suspects {
        let tx = db.transaction().await?;
        tx.execute(
            "insert into space_usage (space_id) select id from spaces where id = $1
             on conflict do nothing",
            &[space],
        )
        .await?;
        tx.execute(
            "select 1 from space_usage where space_id = $1 for update",
            &[space],
        )
        .await?;
        fixed += tx
            .execute(
                "update space_usage u set records = c.records, bytes = c.bytes, markers = c.markers
                 from (select count(ciphertext) as records,
                         coalesce(sum(octet_length(ciphertext)), 0) as bytes,
                         count(*) - count(ciphertext) as markers
                       from records where space_id = $1) c
                 where u.space_id = $1 and (u.records <> c.records or u.bytes <> c.bytes
                   or u.markers <> c.markers)",
                &[space],
            )
            .await?;
        tx.commit().await?;
    }
    Ok(fixed)
}
