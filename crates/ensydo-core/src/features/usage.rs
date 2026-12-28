//! Anonymous usage statistics on this device (pYYOGHqD), the native apps' (the web's
//! `lib/usage-stats.ts`, its device's part, and `usage-stats.svelte.ts`, when to ask and send):
//! per device, the person says yes or no once. A yes makes a random ID of this device; a no
//! forgets it and every day not sent yet. After a yes each day the app syncs counts as `active`,
//! and the days of the last week go to the server's `POST /api/usage` at most hourly, without
//! the session ([`Api::post_anonymous`]): the device's random ID, `android` or `ios` and the named
//! events of each day, never content, never the account.
//!
//! The question comes once it's due ([`ask_due`]): never answered here, on a server that takes
//! them (`/api/me`'s `usageStats`), and not before the app was used on an earlier day. Kept in
//! the store's meta ([`KEY`]), which a sign-out clears, so the next person is asked again.
//!
//! Each event ends in one [`SyncOp::Done`] for [`Call::Usage`]: whether to ask now, and the
//! choice (the Settings switch).

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use ensydo_kernel::ids::new_id;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::Method;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::api::Api;
use crate::features::sync::turns::Turns;
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;

/// The meta key of what this device chose, its ID, the unsent days and its first day.
pub const KEY: &str = "usageStats";
/// Days kept unsent at most (`KEEP_DAYS`: the server takes a week back).
pub const KEEP_DAYS: i64 = 7;
/// What's unsent goes at most this often, in ms (`FLUSH_MS`).
pub const FLUSH_MS: i64 = 60 * 60_000;
/// The platform the reports name.
const PLATFORM: &str = if cfg!(target_os = "ios") {
    "ios"
} else {
    "android"
};
/// A day in ms.
const DAY_MS: i64 = 86_400_000;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// A sync with the server went through (the web's `afterSync`; not in local mode): today
    /// counts as active and what's unsent goes after a yes, else the question once it's due.
    Synced {
        /// The time (ms).
        now: i64,
    },
    /// Yes or no, from the question or the Settings switch (`usage.set`): a yes notes today
    /// and sends at once, a no forgets the ID and the unsent days.
    Choose {
        /// The time (ms).
        now: i64,
        /// Share them.
        yes: bool,
    },
    /// What this device chose, for the Settings switch.
    Read {
        /// The time (ms).
        now: i64,
    },
}

/// What's kept in [`KEY`] (the web's `ensydo:usage-*` keys).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stored {
    /// Yes or no; none: not asked yet (`ensydo:usage-share`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choice: Option<bool>,
    /// The random ID made with the yes (`ensydo:usage-device`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// The unsent days (`YYYY-MM-DD`), each with the events used on it (`ensydo:usage-days`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub days: BTreeMap<String, Vec<String>>,
    /// The first day the app synced with a server that takes them (`ensydo:usage-since`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<String>,
}

impl Stored {
    /// Read from the meta value; anything unreadable is a device never asked.
    #[must_use]
    pub fn parse(value: Option<&str>) -> Self {
        value
            .and_then(|v| serde_json::from_str(v).ok())
            .unwrap_or_default()
    }

    /// `choose`: a yes keeps the ID there is or takes `new_id`; a no forgets it and the days.
    pub fn choose(&mut self, yes: bool, new_id: impl FnOnce() -> String) {
        self.choice = Some(yes);
        if yes {
            if self.device.is_none() {
                self.device = Some(new_id());
            }
        } else {
            self.device = None;
            self.days.clear();
        }
    }

    /// `note`: this device used `event` on `day`, only after a yes; days older than
    /// [`KEEP_DAYS`] before `oldest` go (they'd never be sent). Whether anything changed.
    pub fn note(&mut self, event: &str, day: &str, oldest: &str) -> bool {
        if self.choice != Some(true) {
            return false;
        }
        let before = self.days.len();
        self.days.retain(|d, _| d.as_str() >= oldest);
        let events = self.days.entry(day.to_owned()).or_default();
        if events.iter().any(|e| e == event) {
            return self.days.len() != before;
        }
        events.push(event.to_owned());
        true
    }

    /// `pending`: the report of the unsent days from `oldest` on, oldest first; none when
    /// there's nothing, or no yes. Exactly `UsageReport`'s fields: the ID, the platform, the days.
    #[must_use]
    pub fn pending(&self, oldest: &str) -> Option<Value> {
        let device = self.device.as_ref().filter(|_| self.choice == Some(true))?;
        let days: Vec<Value> = self
            .days
            .iter()
            .filter(|(day, events)| day.as_str() >= oldest && !events.is_empty())
            .map(|(day, events)| json!({ "day": day, "events": events }))
            .collect();
        (!days.is_empty()).then(|| json!({ "device": device, "platform": PLATFORM, "days": days }))
    }

    /// `sent`: the report's days are done, except `today`'s events, which stay so that later
    /// ones today don't send the earlier ones twice.
    pub fn sent(&mut self, report: &Value, today: &str) {
        let days = report.get("days").and_then(Value::as_array);
        for day in days.into_iter().flatten() {
            if let Some(day) = day.get("day").and_then(Value::as_str)
                && day != today
            {
                self.days.remove(day);
            }
        }
    }
}

/// `askDue`: never answered here, and the app was used on an earlier day; the first day is
/// noted (`since`) when there is none. Whether to ask, and whether `s` changed.
pub fn ask_due(s: &mut Stored, today: &str) -> (bool, bool) {
    if s.choice.is_some() {
        return (false, false);
    }
    match &s.since {
        None => {
            s.since = Some(today.to_owned());
            (false, true)
        }
        Some(since) => (since.as_str() < today, false),
    }
}

/// What this start knows besides the store (the web's `UsageStats` fields): when it last sent,
/// whether it asked, and whether the server takes them (asked once a start).
#[derive(Debug, Clone, Default)]
pub struct Usage {
    /// What this start knows.
    started: Rc<RefCell<Started>>,
    /// The flows' reads and writes of [`KEY`], one after another; never across a wait for the
    /// server, so a choice made meanwhile isn't overwritten with what was read before it.
    turns: Rc<Turns>,
}

/// [`Usage`]'s fields.
#[derive(Debug, Default)]
struct Started {
    /// When it last tried to send (`#flushed`).
    flushed: Option<i64>,
    /// The question was asked or answered in this start (`#asked`).
    asked: bool,
    /// The server takes them (`me.usageStats`), once it said.
    takes: Option<bool>,
}

/// Handles an [`Event`]: runs its flow on the engine (its store).
pub fn update(
    usage: &Usage,
    screens: &Screens,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    let now = match event {
        Event::Synced { now } | Event::Choose { now, .. } | Event::Read { now } => now,
    };
    let cx = screens.cx_at(now);
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let (today, oldest) = (
        cx.tz.local_date(now as f64),
        cx.tz
            .local_date(now.saturating_sub((KEEP_DAYS - 1) * DAY_MS) as f64),
    );
    let api = Api::new(host.bridge());
    let usage = usage.clone();
    let (_, slot) = host.engine_handle();
    host.run_task(now, fx, move |engine| async move {
        let ran = match engine {
            Some(engine) => {
                let days = Days { today, oldest };
                let store = Store {
                    engine: &engine,
                    slot,
                    turns: &usage.turns,
                };
                run(&store, &api, &usage, &event, now, &days).await
            }
            None => Err(CLOSED.to_owned()),
        };
        let (call, error) = match ran {
            Ok((ask, choice)) => (Call::Usage { ask, choice }, None),
            Err(e) => (
                Call::Usage {
                    ask: false,
                    choice: None,
                },
                Some(e),
            ),
        };
        vec![Effect::Sync(SyncOp::Done { call, error })]
    });
}

/// The error of a flow without an open engine (never opened, or stopped by a sign-out).
const CLOSED: &str = "the engine isn't open";

/// Today and the oldest day still sent, in the user's zone.
struct Days {
    today: String,
    oldest: String,
}

/// [`KEY`] in the store of the engine a flow started on.
struct Store<'a> {
    engine: &'a Rc<Engine>,
    /// The host's engine slot: a sign-out empties it (and then clears the meta), signing in
    /// again puts another engine there.
    slot: Rc<RefCell<Option<Rc<Engine>>>>,
    turns: &'a Turns,
}

impl Store<'_> {
    /// Reads [`KEY`] in its turn, lets `change` change it and writes it back when it changed:
    /// what `change` returned and what's stored now. Nothing is written once the engine was
    /// stopped (a sign-out): then it's an error.
    async fn change<T>(
        &self,
        change: impl FnOnce(&mut Stored) -> T,
    ) -> Result<(T, Stored), String> {
        let turn = self.turns.turn();
        turn.wait().await;
        let storage = &self.engine.storage;
        let value = storage.get_meta(KEY).await.map_err(|e| e.to_string())?;
        // Checked after the last wait before the write: the write then goes to the store
        // before a sign-out's clear.
        let open = self
            .slot
            .borrow()
            .as_ref()
            .is_some_and(|e| Rc::ptr_eq(e, self.engine));
        if !open {
            return Err(CLOSED.to_owned());
        }
        let mut s = Stored::parse(value.as_deref());
        let before = s.clone();
        let out = change(&mut s);
        if s != before {
            let value = serde_json::to_string(&s).map_err(|e| e.to_string())?;
            storage
                .set_meta(KEY, &value)
                .await
                .map_err(|e| e.to_string())?;
        }
        Ok((out, s))
    }
}

/// The flow: whether to ask now, and the choice. What it changes before asking the server is
/// written first; what the answer changes is applied to the store as it is then, and only while
/// it still holds the same choice and ID: a no said meanwhile stays a no.
async fn run(
    store: &Store<'_>,
    api: &Api,
    usage: &Usage,
    event: &Event,
    now: i64,
    days: &Days,
) -> Result<(bool, Option<bool>), String> {
    match event {
        Event::Read { .. } => Ok((false, chosen(store).await?)),
        Event::Choose { yes, .. } => {
            usage.started.borrow_mut().asked = true;
            let engine = store.engine;
            let ((), s) = store
                .change(|s| {
                    s.choose(*yes, || new_id(&mut ShellRandom(&engine.shell)));
                    if *yes {
                        s.note("active", &days.today, &days.oldest);
                    }
                })
                .await?;
            if *yes {
                flush(store, api, usage, s, now, days, true).await?;
                return Ok((false, chosen(store).await?));
            }
            Ok((false, s.choice))
        }
        Event::Synced { .. } => {
            let ((), s) = store
                .change(|s| {
                    s.note("active", &days.today, &days.oldest);
                })
                .await?;
            match s.choice {
                Some(true) => {
                    flush(store, api, usage, s, now, days, false).await?;
                    Ok((false, chosen(store).await?))
                }
                Some(false) => Ok((false, s.choice)),
                None => {
                    let early = s.since.as_ref().is_some_and(|d| *d >= days.today);
                    if usage.started.borrow().asked || early || !takes(api, usage).await {
                        return Ok((false, None));
                    }
                    // Read again after the wait: answered meanwhile, it's not asked again.
                    let (ask, s) = store
                        .change(|s| {
                            let mut started = usage.started.borrow_mut();
                            if started.asked {
                                return false;
                            }
                            let (due, _) = ask_due(s, &days.today);
                            started.asked |= due;
                            due
                        })
                        .await?;
                    Ok((ask, s.choice))
                }
            }
        }
    }
}

/// Whether the server takes them (`me.usageStats`), asked once a start; false while it can't
/// say (offline: asked again at the next sync).
async fn takes(api: &Api, usage: &Usage) -> bool {
    if let Some(known) = usage.started.borrow().takes {
        return known;
    }
    match api.fetch(Method::Get, "/me", None).await {
        Ok((200, me)) => {
            let known = me
                .get("usageStats")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            usage.started.borrow_mut().takes = Some(known);
            known
        }
        _ => false,
    }
}

/// What's chosen now: a no may have been said while the server was asked.
async fn chosen(store: &Store<'_>) -> Result<Option<bool>, String> {
    Ok(store.change(|_| ()).await?.1.choice)
}

/// `flush`: what's unsent in `s` goes to `/api/usage` without the session, at most hourly
/// unless `at_once`, and only to a server that takes them. Sent, or refused for good (a server
/// that stopped taking them, a bad day): done either way, in the store as it is then, while it
/// still holds this yes and this ID; offline or too many: the next try.
async fn flush(
    store: &Store<'_>,
    api: &Api,
    usage: &Usage,
    s: Stored,
    now: i64,
    days: &Days,
    at_once: bool,
) -> Result<(), String> {
    let last = usage.started.borrow().flushed;
    if !at_once && last.is_some_and(|t| now.saturating_sub(t) < FLUSH_MS) {
        return Ok(());
    }
    let Some(report) = s.pending(&days.oldest) else {
        return Ok(());
    };
    usage.started.borrow_mut().flushed = Some(now);
    if !takes(api, usage).await {
        return Ok(());
    }
    let status = api.post_anonymous(None, "/usage", &report).await;
    let done = status
        .is_some_and(|st| (200..300).contains(&st) || ((400..500).contains(&st) && st != 429));
    if !done {
        return Ok(());
    }
    store
        .change(|now_stored| {
            if now_stored.choice == s.choice && now_stored.device == s.device {
                now_stored.sent(&report, &days.today);
            }
        })
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn yes() -> Stored {
        let mut s = Stored::default();
        s.choose(true, || "id-1".into());
        s
    }

    #[test]
    fn a_yes_makes_an_id_once_and_a_no_forgets_it_and_the_days() {
        let mut s = yes();
        s.choose(true, || "id-2".into());
        assert_eq!(s.device.as_deref(), Some("id-1"));
        assert!(s.note("active", "2026-12-20", "2026-12-14"));
        s.choose(false, || "id-3".into());
        assert_eq!(s.choice, Some(false));
        assert_eq!(s.device, None);
        assert!(s.days.is_empty());
        assert!(!s.note("active", "2026-12-20", "2026-12-14"));
    }

    #[test]
    fn notes_each_event_once_a_day_and_drops_days_older_than_a_week() {
        let mut s = yes();
        assert!(s.note("active", "2026-12-01", "2026-11-25"));
        assert!(!s.note("active", "2026-12-01", "2026-11-25"));
        assert!(s.note("calendar", "2026-12-01", "2026-11-25"));
        assert!(s.note("active", "2026-12-20", "2026-12-14"));
        assert_eq!(s.days.keys().collect::<Vec<_>>(), ["2026-12-20"]);
    }

    #[test]
    fn pending_is_the_last_week_oldest_first_and_sent_keeps_today() {
        let mut s = yes();
        s.days.insert("2026-12-10".into(), vec!["active".into()]);
        s.days.insert("2026-12-19".into(), vec!["active".into()]);
        s.days.insert("2026-12-15".into(), vec!["active".into()]);
        s.days.insert("2026-12-20".into(), vec!["active".into()]);
        let report = s.pending("2026-12-14").unwrap();
        assert_eq!(
            report,
            json!({"device": "id-1", "platform": PLATFORM, "days": [
                {"day": "2026-12-15", "events": ["active"]},
                {"day": "2026-12-19", "events": ["active"]},
                {"day": "2026-12-20", "events": ["active"]},
            ]})
        );
        s.sent(&report, "2026-12-20");
        assert_eq!(
            s.days.keys().collect::<Vec<_>>(),
            ["2026-12-10", "2026-12-20"]
        );
        assert_eq!(Stored::default().pending("2026-12-14"), None);
    }

    #[test]
    fn asks_from_the_day_after_the_first_and_never_once_answered() {
        let mut s = Stored::default();
        assert_eq!(ask_due(&mut s, "2026-12-20"), (false, true));
        assert_eq!(ask_due(&mut s, "2026-12-20"), (false, false));
        assert_eq!(ask_due(&mut s, "2026-12-21"), (true, false));
        s.choose(false, || "x".into());
        assert_eq!(ask_due(&mut s, "2026-12-22"), (false, false));
    }

    #[test]
    fn reads_what_it_wrote_and_anything_else_as_never_asked() {
        let s = yes();
        let text = serde_json::to_string(&s).unwrap();
        assert_eq!(Stored::parse(Some(&text)), s);
        assert_eq!(Stored::parse(Some("nonsense")), Stored::default());
        assert_eq!(Stored::parse(None), Stored::default());
    }
}
