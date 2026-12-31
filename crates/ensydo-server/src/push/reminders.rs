//! The reminder scheduler, with bounded concurrency. Due reminders are claimed
//! once, pushed to every device of their user and handed to the email sender.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use deadpool_postgres::Pool;
use futures_util::StreamExt;
use tokio::sync::{Semaphore, watch};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::MissedTickBehavior;
use uuid::Uuid;

use super::{
    BoxFuture, Delivery, PushError, PushSend, Sent, Subscription, Urgency, reminder_mail, web_push,
};
use crate::error::ApiError;

/// push.ts `MAX_LATENESS_MS`: reminders older than this when the scheduler sees them are
/// dropped, not sent late.
pub const MAX_LATENESS: Duration = Duration::from_secs(60 * 60);
/// push.ts `SEND_CONCURRENCY`: pushes in flight at once within a tick.
pub const SEND_CONCURRENCY: usize = 32;
/// Of those, the most for one person's devices.
pub const USER_CONCURRENCY: usize = 4;
/// The sending time a tick spends on one person's pushes, all of them added up (waiting for a slot
/// doesn't count), so one with thousands of them to a push service that never answers doesn't
/// hold back the next tick.
pub const USER_BUDGET: Duration = Duration::from_secs(240);
/// push.ts `CLAIM_BATCH`: reminders claimed per query; a tick claims batches until one comes
/// back short.
pub const CLAIM_BATCH: i64 = 500;
/// How often a tick asks for the devices of the reminders it claimed before it gives up.
const SUBSCRIPTION_TRIES: u32 = 3;
/// main.ts' scheduler interval (`startReminderScheduler`'s default `intervalMs`, 15 s).
pub const TICK: Duration = Duration::from_secs(15);

/// A reminder keeps an hour and goes out at high urgency.
const DELIVERY: Delivery<'static> = Delivery {
    ttl: 60 * 60,
    urgency: Urgency::High,
    topic: None,
};

/// A due reminder (push.ts `DueReminder`): its token, with the fire time as the claim read it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DueReminder {
    /// `user_id`
    pub user_id: Uuid,
    /// `token`: opaque, the server knows nothing else about the task.
    pub token: String,
    /// `fire_at`
    pub fire_at: SystemTime,
    /// `+fire_at`: the fire time in whole milliseconds since the epoch (the email link's `at`).
    pub fire_at_ms: i64,
    /// `fire_at.toISOString()`: milliseconds and a `Z`.
    pub fire_at_iso: String,
}

/// Emails the users of the due reminders (push.ts' `email` callback: mail.ts `emailReminders`).
pub trait ReminderMail: Send + Sync {
    /// One email per user who wants it, for these (fresh) reminders.
    fn send<'a>(&'a self, due: &'a [DueReminder]) -> BoxFuture<'a, Result<(), String>>;
}

/// The wall clock, for the scheduler's `new Date()`.
#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: due reminders are those before the wall clock"
)]
pub(crate) fn wall_now() -> SystemTime {
    SystemTime::now()
}

/// The push payload (`ReminderPushData`, `JSON.stringify` of `{ type, userId, fireAt, token }`):
/// the keys in that order, each value escaped by serde_json.
fn payload(r: &DueReminder) -> String {
    let s = |v: &str| serde_json::to_string(v).unwrap_or_else(|_| "\"\"".to_owned());
    format!(
        "{{\"type\":\"reminder\",\"userId\":{},\"fireAt\":{},\"token\":{}}}",
        s(&r.user_id.to_string()),
        s(&r.fire_at_iso),
        s(&r.token)
    )
}

/// push.ts `within`: the push, or `PushError::Timeout` when it takes longer than `timeout`.
async fn within(
    send: &dyn PushSend,
    subscription: &Subscription,
    payload: &str,
    delivery: Delivery<'_>,
    timeout: Duration,
) -> Result<Sent, PushError> {
    match tokio::time::timeout(timeout, send.send(subscription, payload, delivery)).await {
        Ok(result) => result,
        Err(_) => Err(PushError::Timeout(timeout)),
    }
}

/// One push; a subscription its push service no longer knows is deleted.
pub(super) async fn push_one(
    send: &dyn PushSend,
    pool: &Pool,
    subscription: &Subscription,
    body: &str,
    delivery: Delivery<'_>,
    timeout: Duration,
) {
    match within(send, subscription, body, delivery, timeout).await {
        Ok(Sent::Gone) => {
            let deleted = async {
                let db = pool.get().await?;
                db.execute(
                    "delete from push_subscriptions where endpoint = $1",
                    &[&subscription.endpoint],
                )
                .await?;
                Ok::<(), ApiError>(())
            }
            .await;
            if let Err(err) = deleted {
                tracing::warn!("push failed: {err}");
            }
        }
        Ok(Sent::Ok | Sent::Skipped) => {}
        // Don't log the endpoint: it's a capability URL (the errors never name it).
        Err(err) => tracing::warn!("push failed: {err}"),
    }
}

/// The claim: push.ts `sendDueReminders`' `update reminders set sent_at`, all that are due in
/// batches of [`CLAIM_BATCH`]. When a later batch fails, those claimed so far are returned to be
/// sent (marked sent, nothing would claim them again); the rest wait for the next tick.
async fn claim(pool: &Pool, key_id: u8, now: SystemTime) -> Result<Vec<DueReminder>, ApiError> {
    let mut due = Vec::new();
    loop {
        match claim_batch(pool, key_id, now, &mut due).await {
            Ok(n) if n < CLAIM_BATCH => return Ok(due),
            Ok(_) => {}
            Err(err) if due.is_empty() => return Err(err),
            Err(err) => {
                tracing::error!("claiming more due reminders failed: {err}");
                return Ok(due);
            }
        }
    }
}

/// One batch of [`claim`], added to `due`. How many: none once the data key was changed for
/// another one, as the emails' addresses don't open any more. The server with the new key claims
/// them then. While the key is being changed this waits (the change locks `data_key_check` first).
async fn claim_batch(
    pool: &Pool,
    key_id: u8,
    now: SystemTime,
    due: &mut Vec<DueReminder>,
) -> Result<i64, ApiError> {
    let db = pool.get().await?;
    let rows = db
        .query(
            "update reminders set sent_at = $1
             where (user_id, token, fire_at) in (
               select user_id, token, fire_at from reminders
               where sent_at is null and fire_at <= $1
                 and not exists (
                   select 1 from data_key_check where key_id = $3 and retired_check is not null)
               order by fire_at limit $2 for update skip locked)
             returning user_id, token, fire_at,
               to_char(fire_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')
                 as fire_at_iso,
               floor(extract(epoch from fire_at) * 1000)::bigint as fire_at_ms",
            &[&now, &CLAIM_BATCH, &i16::from(key_id)],
        )
        .await?;
    for row in &rows {
        due.push(DueReminder {
            user_id: row.try_get("user_id")?,
            token: row.try_get("token")?,
            fire_at: row.try_get("fire_at")?,
            fire_at_ms: row.try_get("fire_at_ms")?,
            fire_at_iso: row.try_get("fire_at_iso")?,
        });
    }
    Ok(i64::try_from(rows.len()).unwrap_or(i64::MAX))
}

/// Sends reminders that are due: push.ts `sendDueReminders`; fixtures: `tests/push_reminders.rs`.
/// Each is claimed once: a crash between claiming and sending loses that reminder rather than
/// sending it twice. Only a push whose connection closed unanswered is sent again, at once
/// ([`crate::outbound::Client::send_or_resend`]). All that are due are claimed in batches of
/// [`CLAIM_BATCH`], so a burst goes out in one tick. Pushes go out [`SEND_CONCURRENCY`] at a
/// time ([`USER_CONCURRENCY`] per person, for at most [`USER_BUDGET`] of sending), each limited to
/// `timeout`, alongside the emails, so one slow push service or SMTP server doesn't hold up the
/// others. `key_id` is the data key's this server runs with. Returns how many reminders were claimed.
///
/// # Errors
/// The database fails while claiming or reading the subscriptions.
pub async fn send_due_reminders(
    pool: &Pool,
    key_id: u8,
    send: Arc<dyn PushSend>,
    now: SystemTime,
    email: Option<Arc<dyn ReminderMail>>,
    timeout: Duration,
) -> Result<usize, ApiError> {
    let due = claim(pool, key_id, now).await?;
    let fresh: Vec<DueReminder> = due
        .iter()
        .filter(|r| {
            now.duration_since(r.fire_at)
                .map_or(true, |late| late <= MAX_LATENESS)
        })
        .cloned()
        .collect();
    if fresh.len() < due.len() {
        tracing::warn!(
            "reminders: dropped {} more than an hour late",
            due.len() - fresh.len()
        );
    }
    let users: Vec<Uuid> = fresh
        .iter()
        .map(|r| r.user_id)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    if users.is_empty() {
        return Ok(due.len());
    }
    // The reminders are claimed, so no later tick sends them: a database that fails for a moment
    // is asked again, and the emails go out even if it stays away.
    let mut tries = 1;
    let subs = loop {
        match subscriptions(pool, &users).await {
            Ok(subs) => break subs,
            Err(err) if tries < SUBSCRIPTION_TRIES => {
                tracing::warn!("reminders: reading the devices failed, trying again: {err}");
                tries += 1;
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            Err(err) => {
                tracing::error!("reminders: {} not pushed: {err}", fresh.len());
                break BTreeMap::new();
            }
        }
    };
    let pushes = async {
        let limit = Arc::new(Semaphore::new(SEND_CONCURRENCY));
        let mut each: BTreeMap<Uuid, Vec<(Subscription, Arc<String>)>> = BTreeMap::new();
        for r in &fresh {
            let body = Arc::new(payload(r));
            for subscription in subs.get(&r.user_id).into_iter().flatten() {
                each.entry(r.user_id)
                    .or_default()
                    .push((subscription.clone(), Arc::clone(&body)));
            }
        }
        // Each person's on their own, so one whose push service hangs holds up nobody else.
        let mut people = JoinSet::new();
        for pushes in each.into_values() {
            let (send, pool, limit) = (Arc::clone(&send), pool.clone(), Arc::clone(&limit));
            people.spawn(async move {
                let spent = Mutex::new(Duration::ZERO);
                let used = || *spent.lock().unwrap_or_else(PoisonError::into_inner);
                futures_util::stream::iter(pushes)
                    .for_each_concurrent(USER_CONCURRENCY, |(subscription, body)| {
                        let (send, pool, limit) = (&send, &pool, &limit);
                        let (spent, used) = (&spent, &used);
                        async move {
                            if used() >= USER_BUDGET {
                                return;
                            }
                            let Ok(_permit) = limit.acquire().await else {
                                return;
                            };
                            let start = tokio::time::Instant::now();
                            push_one(send.as_ref(), pool, &subscription, &body, DELIVERY, timeout)
                                .await;
                            *spent.lock().unwrap_or_else(PoisonError::into_inner) +=
                                start.elapsed();
                        }
                    })
                    .await;
                if used() >= USER_BUDGET {
                    tracing::warn!("reminders: gave up on the rest of one account's pushes");
                }
            });
        }
        while people.join_next().await.is_some() {}
    };
    let emails = async {
        if let Some(email) = &email
            && let Err(err) = email.send(&fresh).await
        {
            tracing::warn!("reminder email failed: {err}");
        }
    };
    tokio::join!(pushes, emails);
    Ok(due.len())
}

/// The devices of these users that take pushes.
pub(super) async fn subscriptions(
    pool: &Pool,
    users: &[Uuid],
) -> Result<BTreeMap<Uuid, Vec<Subscription>>, ApiError> {
    let rows = pool
        .get()
        .await?
        .query(
            "select endpoint, user_id, p256dh, auth from push_subscriptions
             where user_id = any($1)",
            &[&users],
        )
        .await?;
    let mut subs: BTreeMap<Uuid, Vec<Subscription>> = BTreeMap::new();
    for row in &rows {
        subs.entry(row.try_get("user_id")?)
            .or_default()
            .push(Subscription {
                endpoint: row.try_get("endpoint")?,
                p256dh: row.try_get("p256dh")?,
                auth: row.try_get("auth")?,
            });
    }
    Ok(subs)
}

/// Checks for due reminders every interval: push.ts `startReminderScheduler`.
pub struct Scheduler {
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

impl Scheduler {
    /// Starts checking every `interval` (the first check after one `interval`, as
    /// `setInterval`): `startReminderScheduler(sql, send, intervalMs, email, timeoutMs)`. A
    /// tick runs to completion; ticks that fall due meanwhile are skipped, not queued.
    #[must_use]
    pub fn start(
        pool: Pool,
        key_id: u8,
        send: Arc<dyn PushSend>,
        interval: Duration,
        email: Option<Arc<dyn ReminderMail>>,
        timeout: Duration,
    ) -> Self {
        let (stop, mut stopped) = watch::channel(false);
        let task = tokio::spawn(async move {
            let mut ticker =
                tokio::time::interval_at(tokio::time::Instant::now() + interval, interval);
            ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
            loop {
                // A stop wins over a tick that's due (one overdue after a long tick is due at
                // once): clearInterval never runs another.
                tokio::select! {
                    biased;
                    _ = stopped.changed() => break,
                    _ = ticker.tick() => {
                        if let Err(err) = send_due_reminders(
                            &pool,
                            key_id,
                            Arc::clone(&send),
                            wall_now(),
                            email.clone(),
                            timeout,
                        )
                        .await
                        {
                            tracing::error!("reminder scheduler: {err}");
                        }
                    }
                }
            }
        });
        Self { stop, task }
    }

    /// Stops future ticks and resolves once a tick in flight has finished, so a shutdown
    /// doesn't drop reminders it already claimed: the function `startReminderScheduler` returns.
    pub async fn stop(self) {
        // Nobody listening means the loop has ended already.
        self.stop.send_replace(true);
        if let Err(err) = self.task.await {
            tracing::error!("reminder scheduler: {err}");
        }
    }
}

/// What main.ts does at start: the scheduler over the state's Web Push sender, with emails
/// when the instance has mail.
#[must_use]
pub fn start_for(state: &crate::http::AppRef) -> Scheduler {
    let email = state.mail.as_ref().map(|mail| {
        Arc::new(reminder_mail::ReminderEmails::new(
            state.pool.clone(),
            mail.clone(),
            state.config.app_url.clone(),
            state.counter.clone(),
            Arc::clone(&state.data_key),
        )) as Arc<dyn ReminderMail>
    });
    Scheduler::start(
        state.pool.clone(),
        state.data_key.id(),
        Arc::clone(&state.push.web),
        TICK,
        email,
        web_push::SEND_TIMEOUT,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn due(token: &str) -> DueReminder {
        DueReminder {
            user_id: Uuid::nil(),
            token: token.into(),
            fire_at: SystemTime::UNIX_EPOCH,
            fire_at_ms: 0,
            fire_at_iso: "1970-01-01T00:00:00.000Z".into(),
        }
    }

    #[test]
    fn the_payload_has_ts_key_order() {
        assert_eq!(
            payload(&due("abc")),
            "{\"type\":\"reminder\",\"userId\":\"00000000-0000-0000-0000-000000000000\",\
             \"fireAt\":\"1970-01-01T00:00:00.000Z\",\"token\":\"abc\"}"
        );
    }

    #[test]
    fn the_payload_escapes_the_token() {
        let p = payload(&due("a\"b\\c"));
        assert!(p.ends_with("\"token\":\"a\\\"b\\\\c\"}"), "{p}");
        let v: serde_json::Value = serde_json::from_str(&p).unwrap();
        assert_eq!(v.get("token").and_then(|t| t.as_str()), Some("a\"b\\c"));
    }
}
