//! The reminder scheduler: push.ts' `sendDueReminders` and `startReminderScheduler`. Every 15
//! seconds it claims the reminders that are due and pushes each to its user's Web Push
//! subscriptions. Reminder emails (mail.ts `emailReminders`) aren't ported yet.

use std::sync::Arc;
use std::time::Duration;

use deadpool_postgres::Pool;
use serde::Serialize;
use tokio::sync::{Semaphore, oneshot};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{Instant, MissedTickBehavior};

use crate::clock;
use crate::web_push::{PushError, PushSender, Sent, Subscription};

/// How often the scheduler looks for due reminders.
pub const TICK: Duration = Duration::from_secs(15);

/// Reminders older than this when the scheduler sees them are dropped, not sent late.
const MAX_LATENESS_MS: i64 = 60 * 60 * 1000;

/// Pushes in flight at once within a tick.
pub const SEND_CONCURRENCY: usize = 32;

/// Reminders claimed per query; a tick claims batches until one comes back short.
pub const CLAIM_BATCH: i64 = 500;

/// A claimed reminder.
struct Due {
    user_id: String,
    token: String,
    /// Its fire time in milliseconds since the epoch.
    fire_at_ms: i64,
    /// Its fire time as `Date.toISOString()` writes it.
    fire_at: String,
}

/// protocol.ts `ReminderPushData`: what the service worker gets, in that key order.
#[derive(Serialize)]
struct ReminderPush<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    #[serde(rename = "userId")]
    user_id: &'a str,
    #[serde(rename = "fireAt")]
    fire_at: &'a str,
    token: &'a str,
}

/// Sends the reminders due at `now_ms` (push.ts `sendDueReminders`). Each is claimed once (at
/// most once delivery): a crash between claiming and sending loses that reminder rather than
/// sending it twice. All that are due are claimed in batches of [`CLAIM_BATCH`], so a burst
/// (everyone at 09:00, the backlog after a restart) goes out in one tick. Pushes go out
/// [`SEND_CONCURRENCY`] at a time, each limited to `timeout`, so one slow push service doesn't
/// hold up the others; a subscription its push service says is gone is deleted. Returns how many
/// reminders were claimed.
///
/// # Errors
/// The database. A push that fails is logged, not returned.
pub async fn send_due_reminders<S: PushSender>(
    pool: &Pool,
    sender: &Arc<S>,
    now_ms: i64,
    timeout: Duration,
) -> Result<usize, PushError> {
    let db = pool.get().await?;
    let mut due = Vec::new();
    loop {
        let batch = db
            .query(
                "update reminders set sent_at = to_timestamp($1::bigint / 1000.0)
                 where (user_id, token, fire_at) in (
                   select user_id, token, fire_at from reminders
                   where sent_at is null and fire_at <= to_timestamp($1::bigint / 1000.0)
                   order by fire_at limit $2 for update skip locked)
                 returning user_id::text, token,
                   floor(extract(epoch from fire_at) * 1000)::bigint,
                   to_char(fire_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')",
                &[&now_ms, &CLAIM_BATCH],
            )
            .await?;
        let short = i64::try_from(batch.len()).unwrap_or(i64::MAX) < CLAIM_BATCH;
        for row in batch {
            due.push(Due {
                user_id: row.try_get(0)?,
                token: row.try_get(1)?,
                fire_at_ms: row.try_get(2)?,
                fire_at: row.try_get(3)?,
            });
        }
        if short {
            break;
        }
    }
    let claimed = due.len();
    let fresh: Vec<Due> = due
        .into_iter()
        .filter(|r| now_ms - r.fire_at_ms <= MAX_LATENESS_MS)
        .collect();
    if fresh.len() < claimed {
        tracing::warn!(
            "reminders: dropped {} more than an hour late",
            claimed - fresh.len()
        );
    }
    let mut users: Vec<&str> = fresh.iter().map(|r| r.user_id.as_str()).collect();
    users.sort_unstable();
    users.dedup();
    if users.is_empty() {
        return Ok(claimed);
    }
    let rows = db
        .query(
            "select endpoint, user_id::text, p256dh, auth from push_subscriptions
             where user_id = any($1::text[]::uuid[])",
            &[&users],
        )
        .await?;
    let mut subs = Vec::with_capacity(rows.len());
    for row in rows {
        let user_id: String = row.try_get(1)?;
        let sub = Subscription {
            endpoint: row.try_get(0)?,
            p256dh: row.try_get(2)?,
            auth: row.try_get(3)?,
        };
        subs.push((user_id, sub));
    }
    drop(db);

    let permits = Arc::new(Semaphore::new(SEND_CONCURRENCY));
    let mut pushes = JoinSet::new();
    for r in &fresh {
        let payload = serde_json::to_string(&ReminderPush {
            kind: "reminder",
            user_id: &r.user_id,
            fire_at: &r.fire_at,
            token: &r.token,
        })
        .map_err(|_| PushError::Keys("the reminder's payload"))?;
        for (_, sub) in subs.iter().filter(|(user, _)| *user == r.user_id) {
            let (sender, pool, permits) = (sender.clone(), pool.clone(), permits.clone());
            let (sub, payload) = (sub.clone(), payload.clone());
            pushes.spawn(async move {
                let Ok(_permit) = permits.acquire_owned().await else {
                    return;
                };
                push_one(&*sender, &pool, &sub, &payload, timeout).await;
            });
        }
    }
    while pushes.join_next().await.is_some() {}
    Ok(claimed)
}

/// One push, limited to `timeout`; a gone subscription is deleted, a failure logged.
async fn push_one<S: PushSender>(
    sender: &S,
    pool: &Pool,
    sub: &Subscription,
    payload: &str,
    timeout: Duration,
) {
    let Ok(result) = tokio::time::timeout(timeout, sender.send(sub, payload)).await else {
        tracing::warn!("push failed: timed out after {} ms", timeout.as_millis());
        return;
    };
    match result {
        Ok(Sent::Ok) => {}
        Ok(Sent::Gone) => {
            let deleted = match pool.get().await {
                Ok(db) => db
                    .execute(
                        "delete from push_subscriptions where endpoint = $1",
                        &[&sub.endpoint],
                    )
                    .await
                    .map(|_| ())
                    .map_err(|e| e.to_string()),
                Err(e) => Err(e.to_string()),
            };
            if let Err(e) = deleted {
                tracing::warn!("push failed: {e}");
            }
        }
        // Don't log the endpoint: it's a capability URL.
        Err(err) => tracing::warn!("push failed: {err}"),
    }
}

/// A running reminder scheduler (push.ts `startReminderScheduler`).
#[derive(Debug)]
pub struct Scheduler {
    stop: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

impl Scheduler {
    /// Checks for due reminders every `interval`, the first time one `interval` from now. A tick
    /// still running when the next is due makes that one skip.
    #[must_use]
    pub fn start<S: PushSender>(pool: Pool, sender: Arc<S>, interval: Duration) -> Self {
        let (stop, mut stopped) = oneshot::channel();
        let task = tokio::spawn(async move {
            let mut ticks = tokio::time::interval_at(Instant::now() + interval, interval);
            ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    _ = &mut stopped => break,
                    _ = ticks.tick() => {
                        let tick =
                            send_due_reminders(&pool, &sender, clock::now_ms(), crate::web_push::SEND_TIMEOUT);
                        if let Err(err) = tick.await {
                            tracing::error!("reminder scheduler: {err}");
                        }
                    }
                }
            }
        });
        Self { stop, task }
    }

    /// Stops the scheduler, once a tick in flight has finished: a shutdown doesn't drop
    /// reminders it already claimed.
    pub async fn stop(self) {
        // Already ended when the send fails: nothing to stop.
        let _ = self.stop.send(());
        if let Err(err) = self.task.await {
            tracing::error!("reminder scheduler: {err}");
        }
    }
}
