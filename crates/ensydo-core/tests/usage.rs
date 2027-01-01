//! Anonymous usage statistics (`features::usage`, pYYOGHqD; VGdZPQAR) on a core whose engine a
//! [`World`] answers like a store and a server: asked once, from the day after the first sync, on
//! a server that takes them; a yes makes a random ID and sends the days without the session,
//! exactly the web's `UsageReport`; a no forgets them.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::account::Event as AccountEvent;
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::features::usage::{Event as UsageEvent, KEY};
use ensydo_core::screens::{Event as ScreensEvent, Language};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// 2026-12-16 12:00 in Berlin.
const NOON: i64 = 1_797_418_800_000;
const DAY: i64 = 86_400_000;
const HOUR: i64 = 3_600_000;

/// One request to the server: method, path, body, sent without the session.
#[derive(Debug, Clone)]
struct Sent {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Value,
    anonymous: bool,
}

/// The shell: a store answering at once, a server that says `takes` on `/me` and answers
/// `/usage` with `status`.
struct World {
    core: Core,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    now: i64,
    takes: bool,
    status: u16,
    offline: bool,
    sent: Vec<Sent>,
    /// Paths whose requests wait, unanswered, until [`World::release`].
    hold: Vec<&'static str>,
    held: Vec<Request>,
    signing_out: bool,
}

impl World {
    fn new(takes: bool) -> Self {
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new([0xa5; 32]),
                master_key: Some(Zeroizing::new([0x5c; 32])),
            }),
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            notes: Vec::new(),
            now: NOON,
            takes,
            status: 204,
            offline: false,
            sent: Vec::new(),
            hold: Vec::new(),
            held: Vec::new(),
            signing_out: false,
        };
        w.event(Event::Sync(SyncEvent::Open {
            now: NOON,
            user_id: "u1".into(),
            before_merge: false,
        }));
        w.settle();
        w.event(Event::Screens(ScreensEvent::Start {
            now: NOON,
            zone: "Europe/Berlin".into(),
            me: Some("u1".into()),
            inbox_name: "Inbox".into(),
            language: serde_json::from_value::<Language>(
                json!({"language": "en", "dayFirst": true}),
            )
            .unwrap(),
            week_starts_on: None,
            server: None,
            email: None,
        }));
        w.settle();
        w.notes.clear();
        w
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, _) => {}
            }
        }
    }

    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
    }

    fn settle(&mut self) {
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            if let Effect::Server(ServerOp::Fetch { path, .. }) = &r.effect
                && self.hold.contains(&path.as_str())
            {
                self.held.push(r);
                continue;
            }
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Server(op) => self.serve(op),
                other => panic!("not a storage or server request: {other:?}"),
            };
            let requests = self
                .core
                .resolve_at(r.id.unwrap(), self.now, answer)
                .unwrap();
            self.take(requests);
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        let ServerOp::Fetch {
            method,
            path,
            headers,
            body,
            anonymous,
            ..
        } = op
        else {
            panic!("not a fetch: {op:?}")
        };
        self.sent.push(Sent {
            method: serde_json::to_value(method)
                .unwrap()
                .as_str()
                .unwrap()
                .to_owned(),
            path: path.clone(),
            headers: headers.clone(),
            body: serde_json::from_slice(body).unwrap_or(Value::Null),
            anonymous: *anonymous,
        });
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        match path.as_str() {
            "/me" => Answer::Response {
                status: 200,
                body: serde_json::to_vec(&json!({"id": "u1", "usageStats": self.takes})).unwrap(),
            },
            "/usage" => Answer::Response {
                status: self.status,
                body: Vec::new(),
            },
            // A sign-out's sync and logout: the server can't be reached, which doesn't stop it.
            _ if self.signing_out => Answer::Failed {
                message: "offline".into(),
            },
            other => panic!("not asked here: {other}"),
        }
    }

    fn store(&mut self, op: &StorageOp) -> Answer {
        match op {
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf {
                key,
                expected,
                value,
            } => {
                assert_eq!(self.meta.get(key), expected.as_ref());
                self.meta.insert(key.clone(), value.clone());
                Answer::Put {
                    conflicts: Vec::new(),
                }
            }
            StorageOp::Clear => {
                self.meta.clear();
                Answer::Done
            }
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|_| None).collect(),
            },
            StorageOp::Versions => Answer::Versions {
                versions: Vec::new(),
            },
            StorageOp::BySpace { .. }
            | StorageOp::All
            | StorageOp::Tagged { .. }
            | StorageOp::HabitLogs { .. }
            | StorageOp::ListRecords
            | StorageOp::ChildrenOf { .. }
            | StorageOp::Dirty
            | StorageOp::Pending => Answer::Records {
                records: Vec::new(),
            },
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Runs `e` at `now`; whether to ask and the choice.
    fn usage(&mut self, e: UsageEvent) -> (bool, Option<bool>) {
        self.notes.clear();
        self.event(Event::Usage(e));
        self.settle();
        self.note()
    }

    /// Answers what was held, holding nothing from now on.
    fn release(&mut self) {
        self.hold.clear();
        self.open.append(&mut self.held);
        self.settle();
    }

    /// The usage note since the last one: whether to ask and the choice.
    fn note(&mut self) -> (bool, Option<bool>) {
        let notes = std::mem::take(&mut self.notes);
        notes
            .iter()
            .find_map(|n| match n {
                SyncOp::Done {
                    call: Call::Usage { ask, choice },
                    error: None,
                } => Some((*ask, *choice)),
                _ => None,
            })
            .unwrap_or_else(|| panic!("no usage note: {notes:?}"))
    }

    fn synced(&mut self, now: i64) -> (bool, Option<bool>) {
        self.now = now;
        self.usage(UsageEvent::Synced { now })
    }

    fn choose(&mut self, now: i64, yes: bool) -> (bool, Option<bool>) {
        self.now = now;
        self.usage(UsageEvent::Choose { now, yes })
    }

    fn stored(&self) -> Value {
        self.meta
            .get(KEY)
            .map_or(Value::Null, |v| serde_json::from_str(v).unwrap())
    }

    fn reports(&self) -> Vec<&Sent> {
        self.sent.iter().filter(|s| s.path == "/usage").collect()
    }
}

#[test]
fn asks_once_from_the_day_after_the_first_sync() {
    let mut w = World::new(true);
    // The first day: noted, not asked.
    assert_eq!(w.synced(NOON), (false, None));
    assert_eq!(w.stored(), json!({"since": "2026-12-16"}));
    assert_eq!(w.synced(NOON + HOUR), (false, None));
    // The next day: asked, once a start.
    assert_eq!(w.synced(NOON + DAY), (true, None));
    assert_eq!(w.synced(NOON + DAY + HOUR), (false, None));
    // Nothing was sent but the question whether the server takes them.
    assert!(w.reports().is_empty());
}

#[test]
fn never_asks_on_a_server_that_doesnt_take_them() {
    let mut w = World::new(false);
    assert_eq!(w.synced(NOON), (false, None));
    assert_eq!(w.synced(NOON + DAY), (false, None));
    assert_eq!(w.stored(), Value::Null);
    // `/me` once a start, not at every sync.
    let me = w.sent.iter().filter(|s| s.path == "/me").count();
    assert_eq!(me, 1);
}

#[test]
fn a_yes_sends_the_web_s_report_without_the_session() {
    let mut w = World::new(true);
    assert_eq!(w.choose(NOON, true), (false, Some(true)));
    let [report] = w.reports()[..] else {
        panic!("one report: {:?}", w.sent)
    };
    assert_eq!(report.method, "POST");
    assert!(report.anonymous, "sent with the session");
    assert_eq!(
        report.headers,
        [("content-type".to_owned(), "application/json".to_owned())]
    );
    let device = w.stored()["device"].as_str().unwrap().to_owned();
    assert_eq!(device.len(), 36);
    // Exactly `UsageReport`'s fields: the random ID, the platform, the days.
    assert_eq!(
        report.body,
        json!({"device": device, "platform": "android",
               "days": [{"day": "2026-12-16", "events": ["active"]}]})
    );
    // `/me` (with the session) only to learn that the server takes them.
    assert!(
        w.sent
            .iter()
            .all(|s| s.path == "/usage" || (s.path == "/me" && !s.anonymous))
    );
    // Today's events stay, so later ones today don't send them again.
    assert_eq!(w.stored()["days"], json!({"2026-12-16": ["active"]}));
}

#[test]
fn after_a_yes_each_day_counts_and_goes_at_most_hourly() {
    let mut w = World::new(true);
    w.choose(NOON, true);
    let device = w.stored()["device"].clone();
    // Later the same hour: nothing new goes.
    assert_eq!(w.synced(NOON + 10 * 60_000), (false, Some(true)));
    assert_eq!(w.reports().len(), 1);
    // The next day: yesterday and today, and yesterday is done.
    w.synced(NOON + DAY);
    assert_eq!(w.reports().len(), 2);
    assert_eq!(
        w.reports()[1].body,
        json!({"device": device, "platform": "android", "days": [
            {"day": "2026-12-16", "events": ["active"]},
            {"day": "2026-12-17", "events": ["active"]},
        ]})
    );
    assert_eq!(w.stored()["days"], json!({"2026-12-17": ["active"]}));
    // The same ID every time.
    assert_eq!(w.stored()["device"], device);
}

#[test]
fn unsent_days_wait_while_offline_or_too_many() {
    let mut w = World::new(true);
    w.choose(NOON, true);
    w.offline = true;
    w.synced(NOON + DAY);
    assert_eq!(
        w.stored()["days"],
        json!({"2026-12-16": ["active"], "2026-12-17": ["active"]})
    );
    w.offline = false;
    w.status = 429;
    w.synced(NOON + DAY + HOUR);
    assert_eq!(w.stored()["days"].as_object().unwrap().len(), 2);
    w.status = 204;
    w.synced(NOON + DAY + 2 * HOUR);
    assert_eq!(w.stored()["days"], json!({"2026-12-17": ["active"]}));
}

#[test]
fn a_no_forgets_the_id_and_the_days_and_is_never_asked_again() {
    let mut w = World::new(true);
    w.choose(NOON, true);
    w.offline = true;
    w.synced(NOON + DAY);
    w.offline = false;
    let before = w.reports().len();
    assert_eq!(w.choose(NOON + DAY, false), (false, Some(false)));
    assert_eq!(w.stored(), json!({"choice": false}));
    assert_eq!(w.synced(NOON + 3 * DAY), (false, Some(false)));
    assert_eq!(w.reports().len(), before);
}

#[test]
fn a_no_while_a_report_is_on_its_way_stays_a_no() {
    // Whether the report then gets there or not.
    for status in [204, 503] {
        no_while_reporting(status);
    }
}

fn no_while_reporting(status: u16) {
    let mut w = World::new(true);
    w.choose(NOON, true);
    w.status = status;
    // The next day's report waits for the server's answer.
    w.hold = vec!["/usage"];
    w.now = NOON + DAY;
    w.event(Event::Usage(UsageEvent::Synced { now: NOON + DAY }));
    w.settle();
    assert_eq!(w.held.len(), 1);
    // Meanwhile: no.
    assert_eq!(w.choose(NOON + DAY, false), (false, Some(false)));
    w.release();
    assert_eq!(w.note(), (false, Some(false)));
    assert_eq!(w.stored(), json!({"choice": false}));
}

#[test]
fn a_report_answered_after_a_sign_out_brings_nothing_back() {
    let mut w = World::new(true);
    w.choose(NOON, true);
    w.hold = vec!["/usage"];
    w.now = NOON + DAY;
    w.event(Event::Usage(UsageEvent::Synced { now: NOON + DAY }));
    w.settle();
    assert_eq!(w.held.len(), 1);
    w.signing_out = true;
    w.event(Event::Account(AccountEvent::SignOut {
        now: NOON + DAY,
        force: true,
    }));
    w.settle();
    assert_eq!(w.meta.get(KEY), None, "the sign-out clears it");
    w.release();
    assert_eq!(w.meta.get(KEY), None);
}

/// Answers the pulls that wait with a page whose cursor a sync keeps, and holds nothing from now on.
fn answer_pulls(w: &mut World) {
    w.hold.clear();
    for r in std::mem::take(&mut w.held) {
        let page = json!({"spaces": [{"id": "u1", "kind": "personal", "role": "owner", "members": 1}], "records": [], "purged": [],
            "cursors": {"u1": 5}, "more": false, "epoch": "e1"});
        let answer = Answer::Response {
            status: 200,
            body: ensydo_types::wire::encode_wire(&page).unwrap(),
        };
        let more = w.core.resolve_at(r.id.unwrap(), NOON, answer).unwrap();
        w.take(more);
    }
    w.settle();
}

/// A sync that begins while a sign-out is on, at each of its steps: the sign-out waits for it, or
/// it's turned away before it asks for anything. Nothing of the account is left, and the server
/// isn't asked for more once the session is over.
#[test]
fn a_sync_begun_during_a_sign_out_leaves_nothing_behind() {
    for (force, hold) in [(false, false), (true, false), (false, true), (true, true)] {
        for steps in 0..60 {
            let at = format!("after {steps} steps, force {force}, hold {hold}");
            let mut w = World::new(true);
            w.signing_out = true;
            w.event(Event::Account(AccountEvent::SignOut { now: NOON, force }));
            for _ in 0..steps {
                if w.open.is_empty() {
                    break;
                }
                let r = w.open.remove(0);
                let answer = match &r.effect {
                    Effect::Storage(op) => w.store(op),
                    Effect::Server(op) => w.serve(op),
                    other => panic!("not a storage or server request: {other:?}"),
                };
                let more = w.core.resolve_at(r.id.unwrap(), NOON, answer).unwrap();
                w.take(more);
            }
            if hold {
                w.hold = vec!["/sync/pull"];
            }
            // The sync gets as far as it can while the sign-out's own next steps still wait,
            // however much either of them reads.
            let mut signing_out = std::mem::take(&mut w.open);
            w.event(Event::Sync(SyncEvent::Sync { now: NOON }));
            w.settle();
            w.open.append(&mut signing_out);
            w.settle();
            if !w.held.is_empty() {
                assert!(!w.meta.is_empty(), "cleared under a running sync, {at}");
                answer_pulls(&mut w);
            }
            assert_eq!(w.meta, BTreeMap::new(), "{at}");
            let over = w.sent.iter().position(|s| s.path == "/auth/logout");
            let over = over.unwrap_or_else(|| panic!("no logout, {at}"));
            let later: Vec<_> = w.sent[over + 1..].iter().map(|s| &s.path).collect();
            assert!(later.is_empty(), "asked after the logout: {later:?}, {at}");
        }
    }
}

/// A sync whose page comes only after the store was cleared writes nothing of the account again.
/// Deleting the data on this device doesn't wait for a running sync, as a sign-out does.
#[test]
fn a_sync_answered_after_the_store_was_cleared_writes_nothing() {
    let mut w = World::new(true);
    w.hold = vec!["/sync/pull"];
    w.event(Event::Sync(SyncEvent::Sync { now: NOON }));
    w.settle();
    assert_eq!(w.held.len(), 1, "the sync waits for its page");
    assert!(!w.meta.is_empty());
    // Whatever else would be asked from here on gets no answer.
    w.signing_out = true;
    w.event(Event::Account(AccountEvent::DeleteLocal { now: NOON }));
    w.settle();
    assert_eq!(w.meta, BTreeMap::new(), "the store is cleared");
    assert_eq!(w.held.len(), 1, "and the page still on its way");
    answer_pulls(&mut w);
    assert_eq!(w.meta, BTreeMap::new());
}

#[test]
fn answered_while_the_first_me_is_on_its_way_it_isn_t_asked_again() {
    let mut w = World::new(true);
    w.meta
        .insert(KEY.into(), json!({"since": "2026-12-15"}).to_string());
    // The first `/me` of this start waits.
    w.hold = vec!["/me"];
    w.event(Event::Usage(UsageEvent::Synced { now: NOON }));
    w.settle();
    assert_eq!(w.held.len(), 1);
    // Meanwhile the Settings switch says no.
    assert_eq!(w.choose(NOON, false), (false, Some(false)));
    w.release();
    assert_eq!(w.note(), (false, Some(false)));
    assert_eq!(w.stored(), json!({"choice": false, "since": "2026-12-15"}));
}

#[test]
fn read_tells_the_choice_and_sends_nothing() {
    let mut w = World::new(true);
    assert_eq!(w.usage(UsageEvent::Read { now: NOON }), (false, None));
    assert!(w.sent.is_empty());
}

#[test]
fn the_events_as_json() {
    for (json, event) in [
        (
            json!({"feature": "usage", "event": "synced", "now": NOON}),
            UsageEvent::Synced { now: NOON },
        ),
        (
            json!({"feature": "usage", "event": "choose", "now": NOON, "yes": true}),
            UsageEvent::Choose {
                now: NOON,
                yes: true,
            },
        ),
        (
            json!({"feature": "usage", "event": "read", "now": NOON}),
            UsageEvent::Read { now: NOON },
        ),
    ] {
        assert_eq!(
            serde_json::from_value::<Event>(json).unwrap(),
            Event::Usage(event)
        );
    }
    let done = SyncOp::Done {
        call: Call::Usage {
            ask: true,
            choice: None,
        },
        error: None,
    };
    let text = serde_json::to_value(&done).unwrap();
    assert_eq!(
        text["call"],
        json!({"call": "usage", "ask": true, "choice": null})
    );
}
