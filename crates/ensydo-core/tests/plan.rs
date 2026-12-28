//! Paid sync's plan on a native app (`features::plan`, VGdZPQAR) on a core whose engine a
//! [`World`] answers like a store and a server: nothing without billing; with it, the banners of
//! the web's `plan-notices.ts` after a sync, a ✕ kept on this device, Settings › Plan,
//! and the free trial started with the web's `POST /api/billing/trial`.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::plan::{Event as PlanEvent, KEY, PlanView, TrialStart};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// 2026-12-16 12:00 in Berlin.
const NOON: i64 = 1_797_418_800_000;
const DAY: i64 = 86_400_000;
const MINUTE: i64 = 60_000;

/// One request to the server.
#[derive(Debug, Clone)]
struct Sent {
    method: String,
    path: String,
    body: Value,
}

/// The shell: a store answering at once, a server answering `/me`, `/instance` and
/// `/billing/trial` with what the test sets.
struct World {
    core: Core,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    now: i64,
    me: Value,
    instance: Value,
    trial: Value,
    offline: bool,
    sent: Vec<Sent>,
}

impl World {
    /// A server whose `/me` is `me` and `/instance` is `instance`.
    fn new(me: Value, instance: Value) -> Self {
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
            me,
            instance,
            trial: json!({"started": true}),
            offline: false,
            sent: Vec::new(),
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
        w.sent.clear();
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
            method, path, body, ..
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
            body: serde_json::from_slice(body).unwrap_or(Value::Null),
        });
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        let body = match path.as_str() {
            "/me" => &self.me,
            "/instance" => &self.instance,
            "/billing/trial" => &self.trial,
            other => panic!("not asked here: {other}"),
        };
        Answer::Response {
            status: 200,
            body: serde_json::to_vec(body).unwrap(),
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

    /// Runs `e` at `now`; the view it ends with.
    fn plan(&mut self, now: i64, e: PlanEvent) -> PlanView {
        self.now = now;
        self.notes.clear();
        self.event(Event::Plan(e));
        self.settle();
        let notes = std::mem::take(&mut self.notes);
        notes
            .iter()
            .find_map(|n| match n {
                SyncOp::Done {
                    call: Call::Plan { view },
                    error: None,
                } => Some((**view).clone()),
                _ => None,
            })
            .unwrap_or_else(|| panic!("no plan note: {notes:?}"))
    }

    fn synced(&mut self, now: i64) -> PlanView {
        self.plan(now, PlanEvent::Synced { now })
    }

    fn keys(view: &PlanView) -> Vec<&str> {
        view.notices.iter().map(|n| n.key.as_str()).collect()
    }

    fn stored(&self) -> Value {
        self.meta
            .get(KEY)
            .map_or(Value::Null, |v| serde_json::from_str(v).unwrap())
    }

    fn asked(&self, path: &str) -> usize {
        self.sent.iter().filter(|s| s.path == path).count()
    }
}

/// A server with billing and a 14-day trial.
fn billing() -> Value {
    json!({"billing": {"prices": [], "sandbox": false, "trialDays": 14, "trialKeepDays": 30}})
}

/// A new account on it: no plan, the trial open.
fn new_account() -> Value {
    json!({"id": "u1", "plan": null, "trialOpen": true})
}

/// On the trial, until `until`.
fn on_trial(until: &str) -> Value {
    json!({"id": "u1", "plan": {"plan": "free", "status": "active", "until": until,
        "syncs": true, "given": true, "trial": true}})
}

// @feature:billing.plan
#[test]
fn a_server_without_billing_shows_nothing_and_isnt_asked_at_every_sync() {
    let mut w = World::new(json!({"id": "u1"}), json!({"billing": null}));
    let view = w.synced(NOON);
    assert_eq!(view, PlanView::default());
    // Not even a server that has billing but hasn't said so in `/me`.
    let view = w.synced(NOON + DAY);
    assert_eq!(view, PlanView::default());
    assert_eq!(w.asked("/me"), 1, "{:?}", w.sent);
    assert_eq!(w.asked("/instance"), 1);
    // Settings › Plan doesn't exist there.
    let view = w.plan(NOON + DAY, PlanEvent::Read { now: NOON + DAY });
    assert!(view.page.is_none());
}

// @feature:billing.plan
#[test]
fn a_plan_without_billing_on_the_server_shows_nothing() {
    let mut w = World::new(new_account(), json!({}));
    assert_eq!(w.synced(NOON), PlanView::default());
}

// @feature:billing.plan-notices
#[test]
fn offers_the_trial_and_a_close_keeps_it_away_for_a_week() {
    let mut w = World::new(new_account(), billing());
    let view = w.synced(NOON);
    assert_eq!(World::keys(&view), ["plan-sync"]);
    let offer = &view.notices[0];
    assert!(offer.offer);
    assert_eq!(offer.action.as_deref(), Some("trial"));
    assert_eq!(offer.message.message, "notice_sync_offer");
    assert_eq!(offer.detail.days, Some(14));
    // The page offers it too.
    assert!(view.page.unwrap().offer.is_some());

    let view = w.plan(
        NOON,
        PlanEvent::Close {
            now: NOON,
            key: "plan-sync".into(),
        },
    );
    assert!(view.notices.is_empty());
    assert_eq!(w.stored(), json!({"offer": NOON}));
    // Away for this start, and on this device for a week.
    assert!(w.synced(NOON + MINUTE).notices.is_empty());
    let mut again = World::new(new_account(), billing());
    again.meta = w.meta.clone();
    assert!(again.synced(NOON + 6 * DAY).notices.is_empty());
    assert_eq!(World::keys(&again.synced(NOON + 8 * DAY)), ["plan-sync"]);
}

// @feature:billing.plan-notices
#[test]
fn a_close_puts_the_trials_end_off_until_its_last_day() {
    // Two days left.
    let mut w = World::new(on_trial("2026-12-18T11:00:00Z"), billing());
    let view = w.synced(NOON);
    assert_eq!(World::keys(&view), ["plan-trial-ends"]);
    let view = w.plan(
        NOON,
        PlanEvent::Close {
            now: NOON,
            key: "plan-trial-ends".into(),
        },
    );
    assert!(view.notices.is_empty());
    assert_eq!(
        w.stored(),
        json!({"trial": ["2026-12-18T11:00:00Z", "soon"]})
    );
    // Back on its last day, once (a new start: closed this start, it stays away in this one).
    let mut w = World {
        meta: w.meta.clone(),
        ..World::new(on_trial("2026-12-18T11:00:00Z"), billing())
    };
    let at = NOON + DAY + MINUTE;
    let view = w.plan(at, PlanEvent::Read { now: at });
    assert_eq!(World::keys(&view), ["plan-trial-ends"]);
}

// @feature:billing.plan-notices
#[test]
fn the_plan_is_asked_again_when_its_ten_minutes_old() {
    let mut w = World::new(new_account(), billing());
    w.synced(NOON);
    w.synced(NOON + 5 * MINUTE);
    assert_eq!(w.asked("/me"), 1);
    // The trial started elsewhere: the next sync after ten minutes says so.
    w.me = on_trial("2026-12-30T11:00:00Z");
    let view = w.synced(NOON + 11 * MINUTE);
    assert_eq!(w.asked("/me"), 2);
    assert!(view.notices.is_empty());
    assert!(view.page.unwrap().trial.is_some());
    // The offer, once a start.
    assert_eq!(w.asked("/instance"), 1);
}

// zrVb0iBW: the native app never heard when, and left the files there.
// @feature:billing.trial
#[test]
fn an_ended_trial_says_when_its_server_copy_goes_until_it_has() {
    let ended = |deletes: Value| {
        json!({"id": "u1", "plan": {"plan": "free", "status": "paused", "until": "2026-12-10T11:00:00Z",
            "syncs": false, "given": true, "trial": true, "deletes": deletes}})
    };
    let mut w = World::new(on_trial("2026-12-30T11:00:00Z"), billing());
    assert_eq!(w.synced(NOON).deletes, None);
    w.me = ended(json!("2026-12-17T11:00:00.000Z"));
    let day = "2026-12-17T11:00:00.000Z";
    assert_eq!(w.synced(NOON + 11 * MINUTE).deletes.as_deref(), Some(day));
    // Past it there's nothing left to fetch.
    assert_eq!(w.synced(NOON + 2 * DAY).deletes, None);
    w.me = ended(Value::Null);
    assert_eq!(w.synced(NOON + 3 * DAY).deletes, None);
}

// @feature:billing.plan-notices
#[test]
fn offline_keeps_what_was_known() {
    let mut w = World::new(new_account(), billing());
    assert_eq!(World::keys(&w.synced(NOON)), ["plan-sync"]);
    w.offline = true;
    assert_eq!(World::keys(&w.synced(NOON + DAY)), ["plan-sync"]);
}

// @feature:billing.trial
#[test]
fn starting_the_trial_posts_the_webs_request_and_reads_the_plan_again() {
    let mut w = World::new(new_account(), billing());
    w.synced(NOON);
    w.me = on_trial("2026-12-30T11:00:00Z");
    let view = w.plan(
        NOON,
        PlanEvent::StartTrial {
            now: NOON,
            entry: "settings".into(),
            locale: Some("de".into()),
        },
    );
    assert_eq!(view.trial, Some(TrialStart::Started));
    let post = w.sent.iter().find(|s| s.path == "/billing/trial").unwrap();
    assert_eq!(post.method, "POST");
    assert_eq!(
        post.body,
        json!({"platform": "android", "entry": "settings", "locale": "de"})
    );
    let page = view.page.unwrap();
    assert_eq!(page.trial.unwrap().left, 14);
    assert!(page.offer.is_none());
    assert!(view.notices.is_empty());
}

// @feature:billing.trial
#[test]
fn a_trial_the_server_refuses_or_that_fails_says_so() {
    let mut w = World::new(new_account(), billing());
    w.synced(NOON);
    w.trial = json!({"started": false, "reason": "used", "plan": null});
    let start = |w: &mut World| {
        w.plan(
            NOON,
            PlanEvent::StartTrial {
                now: NOON,
                entry: "banner".into(),
                locale: Some("fr".into()),
            },
        )
    };
    assert_eq!(start(&mut w).trial, Some(TrialStart::Refused));
    // A language it doesn't write in isn't sent.
    assert_eq!(
        w.sent.last().map(|s| s.path.as_str()),
        Some("/me"),
        "the plan again after it"
    );
    let post = w.sent.iter().find(|s| s.path == "/billing/trial").unwrap();
    assert_eq!(post.body, json!({"platform": "android", "entry": "banner"}));
    w.offline = true;
    assert_eq!(start(&mut w).trial, Some(TrialStart::Failed));
}

#[test]
fn the_events_as_json() {
    for (json, event) in [
        (
            json!({"feature": "plan", "event": "synced", "now": NOON}),
            PlanEvent::Synced { now: NOON },
        ),
        (
            json!({"feature": "plan", "event": "read", "now": NOON}),
            PlanEvent::Read { now: NOON },
        ),
        (
            json!({"feature": "plan", "event": "close", "now": NOON, "key": "plan-sync"}),
            PlanEvent::Close {
                now: NOON,
                key: "plan-sync".into(),
            },
        ),
        (
            json!({"feature": "plan", "event": "startTrial", "now": NOON, "entry": "banner"}),
            PlanEvent::StartTrial {
                now: NOON,
                entry: "banner".into(),
                locale: None,
            },
        ),
    ] {
        assert_eq!(
            serde_json::from_value::<Event>(json).unwrap(),
            Event::Plan(event)
        );
    }
    let mut w = World::new(new_account(), billing());
    let view = w.synced(NOON);
    let done = SyncOp::Done {
        call: Call::Plan {
            view: Box::new(view),
        },
        error: None,
    };
    let text = serde_json::to_value(&done).unwrap();
    assert_eq!(
        text["call"],
        json!({"call": "plan", "view": {
            "notices": [{"key": "plan-sync",
                "message": {"message": "notice_sync_offer"},
                "detail": {"message": "notice_sync_offer_detail", "days": 14},
                "offer": true, "action": "trial"}],
            "page": {"status": [{"message": "plan_none"}],
                "desc": {"message": "plan_none_desc"},
                "offer": {"go": {"message": "sync_trial_go", "days": 14},
                    "note": {"message": "sync_trial_note_play", "date": NOON + 14 * DAY}}}
        }})
    );
}
