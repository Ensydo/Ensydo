//! The reminder scheduler and reminder emails against a real database: the scheduler, email,
//! burst, concurrency, lateness and stop cases (the HTTP routes are in tests/account.rs).
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use deadpool_postgres::Pool;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::db;
use ensydo_server::http::AppState;
use ensydo_server::mail::{MailSender, Outbox, SentMail};
use ensydo_server::push::reminder_mail::{
    EMAIL_CONCURRENCY, REMINDER_EMAILS_PER_DAY, REMINDER_EMAILS_PER_HOUR, ReminderEmails,
};
use ensydo_server::push::reminders::{
    CLAIM_BATCH, DueReminder, ReminderMail, SEND_CONCURRENCY, Scheduler, USER_CONCURRENCY,
    send_due_reminders,
};
use ensydo_server::push::{BoxFuture, PushError, PushSend, Sent, Subscription};
use uuid::Uuid;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
const LONG: Duration = Duration::from_secs(10);

#[expect(
    clippy::disallowed_methods,
    reason = "tests read where their database is"
)]
fn admin_url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL").ok();
    // On CI they must run: without a database they'd pass there doing nothing.
    assert!(
        url.is_some() || std::env::var("CI").as_deref() != Ok("true"),
        "TEST_DATABASE_URL is unset on CI (CI=true): the database tests would be skipped"
    );
    url
}

async fn admin_exec(admin: &str, sql: &str) {
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client.batch_execute(sql).await.unwrap();
}

async fn fresh_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_reminders_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    admin_exec(admin, &format!("create database {name}")).await;
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    (url, name)
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (url, name) = fresh_db(&admin).await;
            let run: &dyn Fn(String) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()>>> =
                &|url| Box::pin($body(url));
            run(url).await;
            admin_exec(
                &admin,
                &format!("drop database if exists {name} with (force)"),
            )
            .await;
        }
    };
}

struct World {
    pool: Pool,
    state: Arc<AppState>,
    outbox: Outbox,
    emails: Arc<ReminderEmails>,
}

fn world(url: &str) -> World {
    let env: Env = [
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(url).unwrap();
    // The app's own pool, as small as it goes: a request that asks for a second one hangs.
    let app_pool = db::connect(&format!("{url}?max=1")).unwrap();
    let state = Arc::new(AppState::new(config, app_pool, "test".into(), 7).unwrap());
    let (sender, outbox) = MailSender::capture().unwrap();
    let emails = Arc::new(ReminderEmails::new(
        pool.clone(),
        sender,
        state.config.app_url.clone(),
        state.counter.clone(),
        Arc::clone(&state.data_key),
    ));
    World {
        pool,
        state,
        outbox,
        emails,
    }
}

impl World {
    /// A person with a confirmed address and a session: its id and the session's.
    async fn person(&self, email: &str) -> (Uuid, Uuid) {
        let db = self.pool.get().await.unwrap();
        let id = create_password_user(
            &**db,
            &self.state.data_key,
            email,
            "not-a-hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        create_session(&**db, id, None, false, None, true)
            .await
            .unwrap();
        let row = db
            .query_one("select id from sessions where user_id = $1", &[&id])
            .await
            .unwrap();
        (id, row.get("id"))
    }

    async fn subscribe(&self, user: Uuid, session: Uuid) -> String {
        let endpoint = format!("https://push.example.test/{}", new_token());
        let db = self.pool.get().await.unwrap();
        db.execute(
            "insert into push_subscriptions (endpoint, session_id, user_id, p256dh, auth)
             values ($1, $2, $3, 'BPpublic', 'secret')",
            &[&endpoint, &session, &user],
        )
        .await
        .unwrap();
        endpoint
    }

    /// A reminder `minutes` from now (negative: due that long ago).
    async fn reminder(&self, user: Uuid, token: &str, minutes: i32) {
        let db = self.pool.get().await.unwrap();
        db.execute(
            "insert into reminders (user_id, token, fire_at)
             values ($1, $2, now() + $3::int * interval '1 minute')",
            &[&user, &token, &minutes],
        )
        .await
        .unwrap();
    }

    /// `n` due reminders straight in the table (push.test.ts `dueRows`).
    async fn due_rows(&self, user: Uuid, n: i32) {
        let db = self.pool.get().await.unwrap();
        db.execute(
            "insert into reminders (user_id, token, fire_at)
             select $1, 'bulk-' || i, now() - interval '1 minute' from generate_series(1, $2) i",
            &[&user, &n],
        )
        .await
        .unwrap();
    }

    async fn unsent(&self, user: Uuid) -> i64 {
        let db = self.pool.get().await.unwrap();
        db.query_one(
            "select count(*) as n from reminders where user_id = $1 and sent_at is null",
            &[&user],
        )
        .await
        .unwrap()
        .get("n")
    }

    async fn reminders_of(&self, user: Uuid) -> i64 {
        let db = self.pool.get().await.unwrap();
        db.query_one(
            "select count(*) as n from reminders where user_id = $1",
            &[&user],
        )
        .await
        .unwrap()
        .get("n")
    }

    async fn has_subscription(&self, endpoint: &str) -> bool {
        let db = self.pool.get().await.unwrap();
        db.query_opt(
            "select 1 from push_subscriptions where endpoint = $1",
            &[&endpoint],
        )
        .await
        .unwrap()
        .is_some()
    }

    /// Turns reminder emails on for `user` in `locale`.
    async fn email_on(&self, user: Uuid, locale: &str) {
        let db = self.pool.get().await.unwrap();
        db.execute(
            "update users set email_reminders = true, locale = $2 where id = $1",
            &[&user, &locale],
        )
        .await
        .unwrap();
    }

    fn mail(&self) -> Arc<dyn ReminderMail> {
        self.emails.clone()
    }

    fn mails_to(&self, to: &str) -> Vec<SentMail> {
        self.outbox
            .sent()
            .into_iter()
            .filter(|m| m.to == to)
            .collect()
    }
}

/// What the fake push service does with an endpoint.
#[derive(Default)]
struct FakePush {
    sent: Mutex<Vec<(String, String)>>,
    gone: Mutex<BTreeSet<String>>,
    hang: Mutex<BTreeSet<String>>,
    /// Each send takes this long (a send that holds a slot).
    delay: Duration,
    in_flight: AtomicUsize,
    max: AtomicUsize,
    /// Sends wait for this, when set.
    gate: Option<Arc<tokio::sync::Semaphore>>,
    started: Arc<tokio::sync::Notify>,
}

impl FakePush {
    fn sent(&self) -> Vec<(String, String)> {
        self.sent
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
    fn count(&self) -> usize {
        self.sent().len()
    }
}

impl PushSend for FakePush {
    fn send<'a>(
        &'a self,
        subscription: &'a Subscription,
        payload: &'a str,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        Box::pin(async move {
            let now = self.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
            self.max.fetch_max(now, Ordering::SeqCst);
            self.started.notify_one();
            let hangs = self
                .hang
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .contains(&subscription.endpoint);
            if hangs {
                std::future::pending::<()>().await;
            }
            if let Some(gate) = &self.gate {
                gate.acquire().await.unwrap().forget();
            }
            if !self.delay.is_zero() {
                tokio::time::sleep(self.delay).await;
            }
            self.in_flight.fetch_sub(1, Ordering::SeqCst);
            self.sent
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push((subscription.endpoint.clone(), payload.to_owned()));
            let gone = self
                .gone
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .contains(&subscription.endpoint);
            Ok(if gone { Sent::Gone } else { Sent::Ok })
        })
    }
}

#[expect(clippy::disallowed_methods, reason = "tests claim what is due now")]
fn now() -> SystemTime {
    SystemTime::now()
}

async fn tick(w: &World, push: &Arc<FakePush>, mail: Option<Arc<dyn ReminderMail>>) -> usize {
    send_due_reminders(&w.pool, 1, push.clone(), now(), mail, LONG)
        .await
        .unwrap()
}

async fn wait_until(mut f: impl FnMut() -> bool) {
    for _ in 0..1000 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("timed out waiting");
}

fn due_for(user: Uuid, token: &str, at: SystemTime) -> DueReminder {
    let ms = at.duration_since(UNIX_EPOCH).unwrap().as_millis();
    DueReminder {
        user_id: user,
        token: token.to_owned(),
        fire_at: at,
        fire_at_ms: i64::try_from(ms).unwrap(),
        fire_at_iso: String::new(),
        again: false,
    }
}

with_db!(sends_due_ones_once_to_every_device, async |url: String| {
    let w = world(&url);
    let (me, s1) = w.person("me@example.com").await;
    let (other, so) = w.person("other@example.com").await;
    // A second device of mine (a session of my own).
    let db = w.pool.get().await.unwrap();
    create_session(&**db, me, None, false, None, true)
        .await
        .unwrap();
    let second: Uuid = db
        .query_one(
            "select id from sessions where user_id = $1 and id <> $2",
            &[&me, &s1],
        )
        .await
        .unwrap()
        .get("id");
    drop(db);
    let a = w.subscribe(me, s1).await;
    let b = w.subscribe(me, second).await;
    let c = w.subscribe(other, so).await;
    let due = "a".repeat(32);
    w.reminder(me, &due, -1).await;
    w.reminder(me, "later", 60).await;
    let push = Arc::new(FakePush::default());
    push.gone.lock().unwrap().insert(b.clone());

    assert_eq!(tick(&w, &push, None).await, 1);
    let sent = push.sent();
    let endpoints: BTreeSet<_> = sent.iter().map(|(e, _)| e.clone()).collect();
    assert_eq!(endpoints, BTreeSet::from([a.clone(), b.clone()]));
    assert!(!endpoints.contains(&c));
    // The payload, key order and all (fireAt as toISOString).
    let db = w.pool.get().await.unwrap();
    let iso: String = db
        .query_one(
            "select to_char(fire_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as iso
             from reminders where user_id = $1 and token = $2",
            &[&me, &due],
        )
        .await
        .unwrap()
        .get("iso");
    drop(db);
    let expected = format!(
        "{{\"type\":\"reminder\",\"userId\":\"{me}\",\"fireAt\":\"{iso}\",\"token\":\"{due}\"}}"
    );
    for (_, payload) in &sent {
        assert_eq!(payload, &expected);
    }
    // B's gone subscription was removed, A's stays.
    assert!(!w.has_subscription(&b).await);
    assert!(w.has_subscription(&a).await);
    assert!(w.has_subscription(&c).await);
    // The one in the future waits; sent once.
    assert_eq!(w.unsent(me).await, 1);
    let again = Arc::new(FakePush::default());
    assert_eq!(tick(&w, &again, None).await, 0);
    assert_eq!(again.count(), 0);
});

with_db!(drops_reminders_over_an_hour_late, async |url: String| {
    let w = world(&url);
    let (me, s) = w.person("me@example.com").await;
    w.subscribe(me, s).await;
    w.reminder(me, "late", -90).await;
    w.reminder(me, "fine", -59).await;
    let push = Arc::new(FakePush::default());
    // Both are claimed (the late one is dropped, not kept for later)...
    assert_eq!(tick(&w, &push, None).await, 2);
    let sent = push.sent();
    assert_eq!(sent.len(), 1);
    assert!(sent.first().unwrap().1.contains("\"token\":\"fine\""));
    assert_eq!(w.unsent(me).await, 0);
});

with_db!(a_gone_subscription_is_deleted, async |url: String| {
    let w = world(&url);
    let (me, s) = w.person("me@example.com").await;
    let a = w.subscribe(me, s).await;
    w.reminder(me, "t", -1).await;
    let push = Arc::new(FakePush::default());
    push.gone.lock().unwrap().insert(a.clone());
    tick(&w, &push, None).await;
    assert!(!w.has_subscription(&a).await);
});

with_db!(
    sends_past_a_push_service_that_never_answers,
    async |url: String| {
        let w = world(&url);
        let (a, sa) = w.person("a@example.com").await;
        let (b, sb) = w.person("b@example.com").await;
        let stuck = w.subscribe(a, sa).await;
        let fine = w.subscribe(b, sb).await;
        w.reminder(a, "ta", -1).await;
        w.reminder(b, "tb", -1).await;
        let push = Arc::new(FakePush::default());
        push.hang.lock().unwrap().insert(stuck.clone());

        struct Held(Arc<tokio::sync::Notify>);
        impl ReminderMail for Held {
            fn send<'a>(&'a self, _: &'a [DueReminder]) -> BoxFuture<'a, Result<(), String>> {
                Box::pin(async move {
                    self.0.notified().await;
                    Ok(())
                })
            }
        }
        let release = Arc::new(tokio::sync::Notify::new());
        let mail: Arc<dyn ReminderMail> = Arc::new(Held(release.clone()));
        let run = tokio::spawn({
            let (pool, push) = (w.pool.clone(), push.clone());
            async move {
                send_due_reminders(
                    &pool,
                    1,
                    push,
                    now(),
                    Some(mail),
                    Duration::from_millis(100),
                )
                .await
                .unwrap()
            }
        });
        // Out while the email still hangs and the other push service never answers.
        wait_until(|| push.sent().iter().any(|(e, _)| e == &fine)).await;
        release.notify_one();
        assert_eq!(run.await.unwrap(), 2);
        // The one that timed out keeps its subscription.
        assert!(w.has_subscription(&stuck).await);
    }
);

with_db!(
    sends_what_it_claimed_when_a_later_batch_fails,
    async |url: String| {
        let w = world(&url);
        let (user, session) = w.person("ann@example.com").await;
        w.subscribe(user, session).await;
        w.due_rows(user, i32::try_from(CLAIM_BATCH).unwrap()).await;
        // In the second batch (the newest), one the database refuses to claim.
        w.reminder(user, "bad", 0).await;
        w.pool
            .get()
            .await
            .unwrap()
            .batch_execute(
                "create function refuse() returns trigger language plpgsql as
                   $$ begin raise exception 'refused'; end $$;
                 create trigger refuse before update on reminders for each row
                   when (new.token = 'bad') execute function refuse()",
            )
            .await
            .unwrap();
        let push = Arc::new(FakePush::default());
        let claimed = usize::try_from(CLAIM_BATCH).unwrap();
        assert_eq!(tick(&w, &push, None).await, claimed);
        assert_eq!(push.count(), claimed);
        assert_eq!(w.unsent(user).await, 1);
    }
);

with_db!(claims_a_whole_burst_in_one_tick, async |url: String| {
    let w = world(&url);
    let (me, s) = w.person("me@example.com").await;
    w.subscribe(me, s).await;
    let n = 2 * i32::try_from(CLAIM_BATCH).unwrap() + 200;
    w.due_rows(me, n).await;
    let push = Arc::new(FakePush::default());
    assert!(tick(&w, &push, None).await >= usize::try_from(n).unwrap());
    assert_eq!(w.unsent(me).await, 0);
    assert!(push.count() >= usize::try_from(n).unwrap());
});

with_db!(
    sends_at_most_the_concurrency_at_once,
    async |url: String| {
        let w = world(&url);
        // Twice the people it takes to fill it, a person having only a few at once.
        for i in 0..SEND_CONCURRENCY / USER_CONCURRENCY * 2 {
            let (id, s) = w.person(&format!("p{i}@example.com")).await;
            w.subscribe(id, s).await;
            w.due_rows(id, i32::try_from(USER_CONCURRENCY * 2).unwrap())
                .await;
        }
        let push = Arc::new(FakePush {
            delay: Duration::from_millis(20),
            ..FakePush::default()
        });
        tick(&w, &push, None).await;
        assert_eq!(push.max.load(Ordering::SeqCst), SEND_CONCURRENCY);
        assert!(push.count() >= SEND_CONCURRENCY * 3);
    }
);

with_db!(
    emails_in_the_users_language_one_per_run,
    async |url: String| {
        let w = world(&url);
        let (me, s) = w.person("me@example.com").await;
        w.subscribe(me, s).await;
        let push = Arc::new(FakePush::default());
        let fire = "b".repeat(32);

        // Off: nothing.
        w.reminder(me, &"c".repeat(32), -1).await;
        tick(&w, &push, Some(w.mail())).await;
        assert!(w.mails_to("me@example.com").is_empty());

        // On (German): one email for one reminder, linking to the task.
        w.email_on(me, "de").await;
        w.reminder(me, &fire, -1).await;
        let db = w.pool.get().await.unwrap();
        let ms: i64 = db
            .query_one(
                "select floor(extract(epoch from fire_at) * 1000)::bigint as ms
             from reminders where token = $1",
                &[&fire],
            )
            .await
            .unwrap()
            .get("ms");
        drop(db);
        tick(&w, &push, Some(w.mail())).await;
        let got = w.mails_to("me@example.com");
        assert_eq!(got.len(), 1);
        let m = got.first().unwrap();
        assert_eq!(m.subject, "Du hast eine Erinnerung");
        let link = format!("http://app.test/?reminder={fire}&at={ms}");
        assert!(m.text.contains(&format!("Öffnen: {link}\n")), "{}", m.text);
        let html = m.html.as_deref().unwrap();
        assert!(html.contains("Aufgabe öffnen"));
        assert!(html.contains(&format!("href=\"{}\"", link.replace('&', "&amp;"))));

        // Two at once: one email, linking to the app.
        w.reminder(me, "two-a", -1).await;
        w.reminder(me, "two-b", -1).await;
        tick(&w, &push, Some(w.mail())).await;
        let got = w.mails_to("me@example.com");
        let last = got.last().unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(last.subject, "Du hast 2 Erinnerungen");
        assert!(last.text.contains("http://app.test/\n"));
        assert!(last.html.as_deref().unwrap().contains("Ensydo öffnen"));

        // English is the default for other locales.
        w.email_on(me, "fr").await;
        w.reminder(me, "en-1", -1).await;
        tick(&w, &push, Some(w.mail())).await;
        assert_eq!(
            w.mails_to("me@example.com").last().unwrap().subject,
            "You have a reminder"
        );
    }
);

with_db!(
    a_reminder_asking_again_is_pushed_but_not_emailed,
    async |url: String| {
        let w = world(&url);
        let (me, session) = w.person("me@example.com").await;
        w.subscribe(me, session).await;
        w.email_on(me, "en").await;
        w.reminder(me, "first", -2).await;
        w.reminder(me, "again", -1).await;
        let db = w.pool.get().await.unwrap();
        db.execute(
            "update reminders set again = true where token = 'again'",
            &[],
        )
        .await
        .unwrap();
        let push = Arc::new(FakePush::default());
        assert_eq!(tick(&w, &push, Some(w.mail())).await, 2);
        assert_eq!(push.count(), 2);
        // One reminder's email, which links to its task: the repeat isn't counted in.
        let mails = w.mails_to("me@example.com");
        assert_eq!(mails.len(), 1);
        let mail = mails.first().unwrap();
        assert_eq!(mail.subject, "You have a reminder");
        assert!(mail.text.contains("?reminder=first&"), "{}", mail.text);
        // Only repeats due: no email at all.
        w.reminder(me, "third", -1).await;
        db.execute(
            "update reminders set again = true where token = 'third'",
            &[],
        )
        .await
        .unwrap();
        assert_eq!(tick(&w, &push, Some(w.mail())).await, 1);
        assert_eq!(push.count(), 3);
        assert_eq!(w.mails_to("me@example.com").len(), 1);
    }
);

with_db!(emails_only_a_confirmed_address, async |url: String| {
    let w = world(&url);
    let (me, _) = w.person("me@example.com").await;
    w.email_on(me, "en").await;
    let db = w.pool.get().await.unwrap();
    db.execute(
        "update users set email_verified = false where id = $1",
        &[&me],
    )
    .await
    .unwrap();
    drop(db);
    let now = now();
    let due = [due_for(me, "t1", now)];
    w.emails.email_reminders(&due, now).await.unwrap();
    assert!(w.outbox.sent().is_empty());
    // Confirmed: it goes out.
    let db = w.pool.get().await.unwrap();
    db.execute(
        "update users set email_verified = true where id = $1",
        &[&me],
    )
    .await
    .unwrap();
    drop(db);
    w.emails.email_reminders(&due, now).await.unwrap();
    assert_eq!(w.outbox.sent().len(), 1);
});

with_db!(at_most_the_hourly_limit_of_emails, async |url: String| {
    let w = world(&url);
    let (me, _) = w.person("me@example.com").await;
    w.email_on(me, "en").await;
    let now = now();
    for i in 0..REMINDER_EMAILS_PER_HOUR + 5 {
        let due = [due_for(me, &format!("t{i}"), now)];
        w.emails.email_reminders(&due, now).await.unwrap();
    }
    assert_eq!(
        w.outbox.sent().len(),
        usize::try_from(REMINDER_EMAILS_PER_HOUR).unwrap()
    );
});

with_db!(
    at_most_the_daily_limit_of_emails_per_utc_day,
    async |url: String| {
        let w = world(&url);
        let (me, _) = w.person("me@example.com").await;
        w.email_on(me, "en").await;
        // 2026-11-09T00:00:00Z: a reminder every call, the hour's count cleared in between (the
        // TS test spaced them 20 minutes apart).
        let day1 = UNIX_EPOCH + Duration::from_secs(1_794_182_400);
        let day2 = day1 + Duration::from_secs(24 * 60 * 60);
        for i in 0..REMINDER_EMAILS_PER_DAY + 22 {
            w.state
                .counter
                .reset(&format!("reminder-mail:{me}"))
                .await
                .unwrap();
            let due = [due_for(me, &format!("t{i}"), day1)];
            w.emails.email_reminders(&due, day1).await.unwrap();
        }
        assert_eq!(
            w.outbox.sent().len(),
            usize::try_from(REMINDER_EMAILS_PER_DAY).unwrap()
        );
        // The next UTC day starts over, and nothing from the day before comes along.
        w.state
            .counter
            .reset(&format!("reminder-mail:{me}"))
            .await
            .unwrap();
        w.emails
            .email_reminders(&[due_for(me, "next", day2)], day2)
            .await
            .unwrap();
        assert_eq!(
            w.outbox.sent().len(),
            usize::try_from(REMINDER_EMAILS_PER_DAY).unwrap() + 1
        );
    }
);

with_db!(emails_many_users_and_each_gets_one, async |url: String| {
    let w = world(&url);
    let now = now();
    let mut due = Vec::new();
    for i in 0..EMAIL_CONCURRENCY + 4 {
        let (id, _) = w.person(&format!("user{i}@example.com")).await;
        w.email_on(id, "en").await;
        due.push(due_for(id, "tok", now));
    }
    w.emails.email_reminders(&due, now).await.unwrap();
    let to: BTreeSet<_> = w.outbox.sent().into_iter().map(|m| m.to).collect();
    assert_eq!(to.len(), EMAIL_CONCURRENCY + 4);
    assert_eq!(w.outbox.sent().len(), EMAIL_CONCURRENCY + 4);
});

with_db!(
    the_scheduler_sends_after_its_interval,
    async |url: String| {
        let w = world(&url);
        let (me, s) = w.person("me@example.com").await;
        w.subscribe(me, s).await;
        w.reminder(me, "t", -1).await;
        let push = Arc::new(FakePush::default());
        let scheduler = Scheduler::start(
            w.pool.clone(),
            1,
            push.clone(),
            Duration::from_millis(50),
            None,
            LONG,
        );
        wait_until(|| push.count() == 1).await;
        scheduler.stop().await;
        assert_eq!(w.unsent(me).await, 0);
    }
);

with_db!(
    stopping_the_scheduler_waits_for_the_tick_in_flight,
    async |url: String| {
        let w = world(&url);
        let (me, s) = w.person("me@example.com").await;
        w.subscribe(me, s).await;
        w.reminder(me, "t", -1).await;
        let gate = Arc::new(tokio::sync::Semaphore::new(0));
        let push = Arc::new(FakePush {
            gate: Some(gate.clone()),
            ..FakePush::default()
        });
        let started = push.started.clone();
        let scheduler = Scheduler::start(
            w.pool.clone(),
            1,
            push.clone(),
            Duration::from_millis(10),
            None,
            LONG,
        );
        started.notified().await;
        let stopped = Arc::new(AtomicUsize::new(0));
        let stopping = tokio::spawn({
            let stopped = stopped.clone();
            async move {
                scheduler.stop().await;
                stopped.store(1, Ordering::SeqCst);
            }
        });
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(stopped.load(Ordering::SeqCst), 0);
        gate.add_permits(10);
        stopping.await.unwrap();
        assert_eq!(stopped.load(Ordering::SeqCst), 1);
        assert_eq!(push.count(), 1);
    }
);

with_db!(
    stopping_waits_for_a_multi_batch_tick_to_send_everything,
    async |url: String| {
        let w = world(&url);
        let (me, s) = w.person("me@example.com").await;
        w.subscribe(me, s).await;
        let n = i32::try_from(CLAIM_BATCH).unwrap() + 100;
        w.due_rows(me, n).await;
        let gate = Arc::new(tokio::sync::Semaphore::new(0));
        let push = Arc::new(FakePush {
            gate: Some(gate.clone()),
            ..FakePush::default()
        });
        let started = push.started.clone();
        let scheduler = Scheduler::start(
            w.pool.clone(),
            1,
            push.clone(),
            Duration::from_millis(10),
            None,
            LONG,
        );
        started.notified().await;
        let stopped = Arc::new(AtomicUsize::new(0));
        let stopping = tokio::spawn({
            let stopped = stopped.clone();
            async move {
                scheduler.stop().await;
                stopped.store(1, Ordering::SeqCst);
            }
        });
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(stopped.load(Ordering::SeqCst), 0);
        gate.add_permits(100_000);
        stopping.await.unwrap();
        assert!(push.count() >= usize::try_from(n).unwrap());
        assert_eq!(w.unsent(me).await, 0);
        assert_eq!(w.reminders_of(me).await, i64::from(n));
    }
);

with_db!(
    no_tick_runs_after_a_stop_even_when_one_is_overdue,
    async |url: String| {
        let w = world(&url);
        let (me, s) = w.person("me@example.com").await;
        w.subscribe(me, s).await;
        w.reminder(me, "t", -1).await;
        let gate = Arc::new(tokio::sync::Semaphore::new(0));
        let push = Arc::new(FakePush {
            gate: Some(gate.clone()),
            ..FakePush::default()
        });
        let started = push.started.clone();
        let scheduler = Scheduler::start(
            w.pool.clone(),
            1,
            push.clone(),
            Duration::from_millis(10),
            None,
            LONG,
        );
        started.notified().await;
        // Due while the tick runs: only a tick after the stop would claim it.
        w.reminder(me, "u", -1).await;
        let stopping = tokio::spawn(scheduler.stop());
        // The tick outlives several intervals, so the next one is overdue when it ends.
        tokio::time::sleep(Duration::from_millis(100)).await;
        gate.add_permits(100);
        stopping.await.unwrap();
        assert_eq!(push.count(), 1);
        assert_eq!(w.unsent(me).await, 1);
    }
);

with_db!(
    one_person_s_stuck_pushes_don_t_hold_up_the_others,
    async |url: String| {
        let w = world(&url);
        let (a, sa) = w.person("a@example.com").await;
        let (b, sb) = w.person("b@example.com").await;
        let stuck = w.subscribe(a, sa).await;
        let fine = w.subscribe(b, sb).await;
        // A whole batch due before b's, so b's is claimed after them.
        w.due_rows(a, i32::try_from(CLAIM_BATCH).unwrap()).await;
        w.reminder(b, "tb", 0).await;
        let push = Arc::new(FakePush::default());
        push.hang.lock().unwrap().insert(stuck);
        let run = tokio::spawn({
            let (pool, push) = (w.pool.clone(), push.clone());
            async move { send_due_reminders(&pool, 1, push, now(), None, Duration::from_secs(1)).await }
        });
        // With every slot taken by a's (500 sends, 32 at a time, 1 s each), b's would wait 15 s.
        let sent = tokio::time::timeout(Duration::from_secs(5), async {
            while !push.sent().iter().any(|(e, _)| e == &fine) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await;
        run.abort();
        assert!(sent.is_ok(), "b's reminder waits for a's stuck pushes");
    }
);
