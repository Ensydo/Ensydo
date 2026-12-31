//! Checking a routine in (`features::routine`): each tap runs on a fresh core whose engine and
//! screens a [`World`] answers like a store; what's written is the user's habitLog day, as the
//! web's `setHabitDay` writes it, and what the shell is told is how it ended (its toast and Undo,
//! or what it asks first). The changes themselves are checked against the web in
//! `routine_taps.rs`.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::BTreeMap;

use ensydo_core::features::lists::Event as ListsEvent;
use ensydo_core::features::reminder::Event as ReminderEvent;
use ensydo_core::features::routine::{
    Ask, CategoryAct, Event as RoutineEvent, Invitee, Outcome, Set, ShareAsk, ShareToast, Tap,
    ToastKind,
};
use ensydo_core::features::sharing::{InviteMode, Outcome as SharingOutcome, Role};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::routine_editor::{
    self, Change as EditorChange, Draft, DraftAmount, DraftOften, Editor, EditorInput, Kind, Mode,
    Per, Setting, Shape, WhoMode,
};
use ensydo_core::screens::routine_month::{Hint, MonthTap, Of};
use ensydo_core::screens::routine_move::{MoveAction, MoveList, MovePick, RoutineMove};
use ensydo_core::screens::routine_share::{
    Action as ShareAction, NotePart, Pick, RoutineShare, SharePlan, Way, WidenOffer,
};
use ensydo_core::screens::routine_taps::Change;
use ensydo_core::screens::routines_page::{GroupKind, RoutinesLook};
use ensydo_core::screens::{Event as ScreensEvent, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::sync::transport::Method;
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
const ME: &str = "me";
/// 2026-10-29 12:00 UTC, a Thursday.
const NOW: i64 = 1_793_275_200_000;
const TODAY: &str = "2026-10-29";

/// The shell: a store answering every storage request at once, and the notifications.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    /// The sharing feature's notes (its flows' ends).
    sharing: Vec<Effect>,
    /// What the server answers for a list's people (`GET …/spaces/<list>/members`); others 503.
    members: BTreeMap<String, Value>,
    /// Records whose writes fail.
    failing: Vec<String>,
    /// How often a whole space or the whole store was read.
    whole_reads: usize,
    /// The whole server, for a routine's Share; none: only `members`.
    server: Option<Server>,
    /// Reading the stored spaces fails (the disk).
    spaces_failing: bool,
    /// What the last start told, as `notes`.
    start_notes: Vec<SyncOp>,
    /// Who the engine opens and the screens start as ([`ME`] but for a user switch).
    user: &'static str,
}

/// A record of `kind` in `space`.
fn stored(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: if space == ME { "master" } else { "k" }.into(),
        payload: json!({
            "type": kind, "schema": 4, "t": "00000000100aadev1", "fields": fields,
        })
        .as_object()
        .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

impl World {
    /// A core over these habits (fields), the engine open as the user and the screens started.
    fn new(habits: &[(&str, Value)]) -> Self {
        let records = habits
            .iter()
            .map(|(id, fields)| stored(id, ME, "habit", fields))
            .collect();
        Self::over(records)
    }

    /// A core over these records (a list's with its key), the engine open as the user and the
    /// screens started.
    fn over(records: Vec<LocalRecord>) -> Self {
        let key = derive_id_key(&MASTER).unwrap();
        let mut keys = Vec::new();
        for r in &records {
            if r.payload.as_ref().is_some_and(|p| p["type"] == "list") && r.space_id != ME {
                let id = record_ids::key(key.as_slice(), &r.id, 1).unwrap();
                let mut k = stored(&id, ME, "key", &json!({}));
                k.payload = json!({
                    "type": "key", "schema": 4, "spaceId": r.id, "version": 1,
                    "key": ensydo_kernel::encoding::to_base64(&[7; 32]), "t": "00000000100aadev1",
                })
                .as_object()
                .cloned();
                keys.push(k);
            }
        }
        let records = records
            .into_iter()
            .chain(keys)
            .map(|r| (r.id.clone(), r))
            .collect();
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(SEED),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            records,
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            notes: Vec::new(),
            sharing: Vec::new(),
            members: BTreeMap::new(),
            failing: Vec::new(),
            whole_reads: 0,
            server: None,
            spaces_failing: false,
            start_notes: Vec::new(),
            user: ME,
        };
        w.boot();
        w
    }

    /// The engine opened as the user and the screens started, over the store as it is.
    fn boot(&mut self) {
        let w = self;
        w.event(Event::Sync(SyncEvent::Open {
            now: NOW,
            user_id: w.user.into(),
            before_merge: false,
        }));
        w.settle();
        w.event(Event::Screens(ScreensEvent::Start {
            now: NOW,
            zone: "UTC".into(),
            me: Some(w.user.into()),
            email: None,
            inbox_name: "Inbox".into(),
            language: Language::default(),
            week_starts_on: None,
            server: None,
        }));
        w.settle();
        w.start_notes = std::mem::take(&mut w.notes);
    }

    /// The app opened again from cold: a new core over the same store (its records and meta).
    fn cold_start(&mut self) {
        self.core = Core::with_secrets(Secrets {
            seed: Zeroizing::new(SEED),
            master_key: Some(Zeroizing::new(MASTER)),
        });
        self.open.clear();
        self.boot();
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, e @ Effect::Sharing(_)) => self.sharing.push(e.clone()),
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
                other => panic!("not a storage request: {other:?}"),
            };
            let requests = self.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
            self.take(requests);
        }
    }

    fn store(&mut self, op: &StorageOp) -> Answer {
        let records = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
        if matches!(op, StorageOp::All | StorageOp::BySpace { .. }) {
            self.whole_reads += 1;
        }
        match op {
            StorageOp::GetMany { ids } => Answer::Many {
                records: ids.iter().map(|id| self.records.get(id).cloned()).collect(),
            },
            StorageOp::BySpace { space_id } => records(&|r| r.space_id == *space_id),
            StorageOp::All | StorageOp::Tagged { .. } | StorageOp::HabitLogs { .. } => {
                records(&|_| true)
            }
            StorageOp::Versions => Answer::Versions {
                versions: self
                    .records
                    .values()
                    .map(|r| (r.id.clone(), r.rev, r.seq))
                    .collect(),
            },
            StorageOp::ListRecords => {
                records(&|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
            }
            StorageOp::ChildrenOf { parents } => records(&|r| {
                r.payload.as_ref().is_some_and(|p| {
                    p.get("fields")
                        .and_then(|f| f.get("parent"))
                        .and_then(Value::as_str)
                        .is_some_and(|parent| parents.iter().any(|x| x == parent))
                })
            }),
            StorageOp::RemoveUnchanged { revs } => {
                for r in revs {
                    self.records.remove(&r.id);
                }
                Answer::Ids { ids: vec![] }
            }
            StorageOp::Remove { ids } => {
                for id in ids {
                    self.records.remove(id);
                }
                Answer::Done
            }
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows }
                if rows.iter().any(|r| self.failing.contains(&r.record.id)) =>
            {
                Answer::Failed {
                    message: "the disk is full".into(),
                }
            }
            StorageOp::PutIfUnchanged { rows } => {
                for row in rows {
                    self.records
                        .insert(row.record.id.clone(), row.record.clone());
                }
                Answer::Put { conflicts: vec![] }
            }
            StorageOp::GetMeta { key } if self.spaces_failing && key == "spaces" => {
                Answer::Failed {
                    message: "disk".into(),
                }
            }
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf { key, value, .. } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Put { conflicts: vec![] }
            }
            // (A start with kept screens reads the calendars ahead: none here.)
            StorageOp::Calendars => Answer::Calendars { calendars: vec![] },
            other => panic!("not asked here: {other:?}"),
        }
    }

    fn serve(&mut self, op: &ServerOp) -> Answer {
        if let Some(server) = self.server.as_mut() {
            return server.serve(op);
        }
        let ServerOp::Fetch { path, .. } = op else {
            panic!("not a fetch: {op:?}")
        };
        let list = path
            .strip_suffix("/members")
            .and_then(|p| p.rsplit('/').next());
        match list.and_then(|l| self.members.get(l)) {
            Some(body) => Answer::Response {
                status: 200,
                body: serde_json::to_vec(body).unwrap(),
            },
            None => Answer::Response {
                status: 503,
                body: b"{}".to_vec(),
            },
        }
    }

    fn event_tap(&mut self, id: &str, date: &str, tap: Tap) {
        self.event(Event::Routine(RoutineEvent::Checkin {
            id: id.into(),
            date: date.into(),
            now: NOW,
            tap,
        }));
    }

    /// Taps `id` on `date`; how each check-in the core finished ended.
    fn tap(&mut self, id: &str, date: &str, tap: Tap) -> Vec<Outcome> {
        self.notes.clear();
        self.event_tap(id, date, tap);
        self.settle();
        self.outcomes()
    }

    /// Taps `id` on `date`; how each check-in the core finished ended, with its error.
    fn tap_ends(
        &mut self,
        id: &str,
        date: &str,
        tap: Tap,
    ) -> Vec<(Option<Outcome>, Option<String>)> {
        self.notes.clear();
        self.event_tap(id, date, tap);
        self.settle();
        std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done {
                    call: Call::Checkin { outcome, .. },
                    error,
                } => Some((outcome, error)),
                _ => None,
            })
            .collect()
    }

    fn outcomes(&mut self) -> Vec<Outcome> {
        std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done {
                    call: Call::Checkin { outcome, .. },
                    error,
                } => {
                    assert_eq!(error, None);
                    outcome
                }
                _ => None,
            })
            .collect()
    }

    /// The user's day of habit `id` as the log holds it (its fields), if written.
    fn logged(&self, id: &str, date: &str) -> Option<Value> {
        let key = derive_id_key(&MASTER).unwrap();
        let log = record_ids::habit_log(key.as_slice(), id, ME, 2026).unwrap();
        let fields = &self.records.get(&log)?.payload.as_ref()?["fields"];
        Some(fields["days"][date]["fields"].clone())
    }
}

fn plain() -> Value {
    json!({ "name": "Read", "goal": { "per": "day", "count": 1 }, "startDate": "2026-09-01" })
}

fn avoid() -> Value {
    json!({ "name": "Snacks", "goal": { "per": "day", "count": 1 }, "kind": "avoid",
            "often": { "type": "limit", "max": 2, "per": "day" }, "startDate": "2026-09-01" })
}

fn pages() -> Value {
    json!({ "name": "Pages", "goal": { "per": "day", "count": 1 },
            "amount": { "target": 20, "unit": "pages", "step": 5 }, "startDate": "2026-09-01" })
}

fn written() -> Outcome {
    Outcome::Written { toast: None }
}

#[test]
fn the_ring_checks_a_day_in_and_a_second_tap_out() {
    let mut w = World::new(&[("h", plain())]);
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);
    assert_eq!(
        w.logged("h", TODAY).unwrap(),
        json!({ "count": 1, "skipped": false })
    );
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);
    assert_eq!(w.logged("h", TODAY).unwrap()["count"], json!(0));
}

#[test]
fn a_check_in_reads_its_routine_not_the_whole_space() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    // The first write looks for records under old IDs, once per device.
    assert_eq!(w.tap("p", TODAY, Tap::Ring), [written()]);
    w.whole_reads = 0;
    assert_eq!(w.tap("p", TODAY, Tap::Ring), [written()]);
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(10));
    assert_eq!(w.whole_reads, 0);
}

#[test]
fn taps_in_a_row_each_see_the_one_before() {
    let mut w = World::new(&[("p", pages())]);
    // Three taps before any is answered: 5, 10, 15 pages, in order.
    for _ in 0..3 {
        w.event_tap("p", TODAY, Tap::Ring);
    }
    w.settle();
    assert_eq!(w.outcomes(), [written(), written(), written()]);
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(15));
}

#[test]
fn a_reminders_done_waits_its_turn_behind_the_taps() {
    let mut w = World::new(&[("p", pages())]);
    // A tap and the notification's Done before either is answered: both count, 5 pages each.
    w.event_tap("p", TODAY, Tap::Ring);
    w.event(Event::Reminder(ReminderEvent::Done {
        now: NOW,
        id: "p".into(),
        occ: TODAY.into(),
    }));
    w.settle();
    assert_eq!(w.logged("p", TODAY).unwrap()["count"].as_f64(), Some(10.0));
}

#[test]
fn the_screens_show_the_day_as_written() {
    let mut w = World::new(&[("p", pages())]);
    let key = ScreenKey::RoutineDay {
        id: "p".into(),
        date: TODAY.into(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    w.tap("p", TODAY, Tap::By { by: 10.0 });
    let Some(Screen::RoutineDay(day)) = w.core.screen(&key) else {
        panic!("no day");
    };
    assert_eq!((day.amount, day.need, day.step), (10.0, 20.0, 5.0));
    assert_eq!(day.steps, [5.0, 10.0, 20.0]);
    assert_eq!(day.unit, "pages");
}

#[test]
fn the_add_sheet_sets_moves_and_skips_the_day() {
    let mut w = World::new(&[("p", pages())]);
    w.tap("p", TODAY, Tap::Set { count: 12.4 });
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(12));
    w.tap("p", TODAY, Tap::By { by: -15.0 });
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(0));
    w.tap("p", TODAY, Tap::All);
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(20));
    w.tap("p", TODAY, Tap::Less);
    assert_eq!(w.logged("p", TODAY).unwrap()["count"], json!(15));
    w.tap("p", TODAY, Tap::Skip);
    assert_eq!(
        w.logged("p", TODAY).unwrap(),
        json!({ "count": 15, "skipped": true })
    );
    w.tap("p", TODAY, Tap::SkipDay);
    assert_eq!(
        w.logged("p", TODAY).unwrap(),
        json!({ "count": 0, "skipped": false })
    );
}

#[test]
fn avoid_asks_before_a_slip_and_its_toast_undoes_it() {
    let mut w = World::new(&[("a", avoid())]);
    assert_eq!(
        w.tap("a", TODAY, Tap::Ring),
        [Outcome::Asked { ask: Ask::Slip }]
    );
    assert_eq!(w.logged("a", TODAY), None);
    assert_eq!(
        w.tap("a", TODAY, Tap::TableDay),
        [Outcome::Asked { ask: Ask::Add }]
    );
    let [Outcome::Written { toast: Some(toast) }] = &w.tap("a", TODAY, Tap::Slip)[..] else {
        panic!("no toast");
    };
    assert_eq!(toast.kind, ToastKind::SlipLogged);
    assert_eq!(w.logged("a", TODAY).unwrap()["count"], json!(1));
    let undo = toast.undo.clone();
    assert_eq!(
        undo,
        Change {
            count: 0.0,
            skipped: false,
            for_user: None
        }
    );
    w.tap("a", TODAY, Tap::Undo { change: undo });
    assert_eq!(w.logged("a", TODAY).unwrap()["count"], json!(0));
}

#[test]
fn a_tables_plain_day_cycles_done_skipped_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let day = "2026-10-27";
    w.tap("h", day, Tap::TableDay);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 1, "skipped": false })
    );
    w.tap("h", day, Tap::TableDay);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 0, "skipped": true })
    );
    w.tap("h", day, Tap::TableDay);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 0, "skipped": false })
    );
}

#[test]
fn a_month_day_cycles_a_plain_day_and_opens_a_counts_add_sheet() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    let day = "2026-10-27";
    assert_eq!(w.tap("h", day, Tap::Day), [written()]);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 1, "skipped": false })
    );
    w.tap("h", day, Tap::Day);
    assert_eq!(
        w.logged("h", day).unwrap(),
        json!({ "count": 0, "skipped": true })
    );
    assert_eq!(
        w.tap("p", day, Tap::Day),
        [Outcome::Asked { ask: Ask::Add }]
    );
    assert_eq!(w.logged("p", day), None);
}

#[test]
fn the_month_shows_each_day_and_what_its_tap_does() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    w.tap("h", "2026-10-27", Tap::Day);
    w.tap("p", "2026-10-28", Tap::By { by: 10.0 });
    let key = |id: &str, month: Option<&str>| ScreenKey::RoutineMonth {
        id: id.into(),
        month: month.map(Into::into),
    };
    for k in [key("h", None), key("p", None), key("h", Some("2026-09"))] {
        w.event(Event::Screens(ScreensEvent::Show { key: k }));
    }
    w.settle();
    let Some(Screen::RoutineMonth(m)) = w.core.screen(&key("h", None)) else {
        panic!("no month");
    };
    assert_eq!(m.month, "2026-10");
    assert!(m.this_year && m.nav);
    assert_eq!((m.prev.as_str(), m.next.as_deref()), ("2026-09", None));
    // Weeks start on Monday; October 2026 starts on a Thursday.
    assert_eq!(m.weekdays, [1, 2, 3, 4, 5, 6, 0]);
    assert_eq!(m.pad, 3);
    assert_eq!(m.days.len(), 31);
    let d = |n: usize| &m.days[n - 1];
    assert_eq!((d(27).state.as_str(), d(27).on_fill), ("done", true));
    assert_eq!(d(27).tap, Some(MonthTap::Cycle));
    assert!(d(29).today && !d(29).ahead);
    assert_eq!((d(29).days, d(28).days, d(30).days), (0, -1, 1));
    assert!(d(30).ahead && d(30).tap.is_none());
    assert_eq!(m.hint, Some(Hint::Plain));
    let Some(Screen::RoutineMonth(p)) = w.core.screen(&key("p", None)) else {
        panic!("no month");
    };
    assert_eq!(p.days[0].tap, Some(MonthTap::Edit));
    assert_eq!(p.days[0].of, None);
    let half = &p.days[27];
    assert_eq!((half.state.as_str(), half.pie), ("partial", Some(180)));
    assert_eq!(
        half.of,
        Some(Of {
            amount: 10.0,
            need: 20.0
        })
    );
    assert_eq!(p.hint, Some(Hint::Count));
    let Some(Screen::RoutineMonth(sep)) = w.core.screen(&key("h", Some("2026-09"))) else {
        panic!("no month");
    };
    assert_eq!(sep.next.as_deref(), Some("2026-10"));
    assert_eq!((sep.days.len(), sep.pad), (30, 1));
}

#[test]
fn a_credit_changes_only_whom_its_for() {
    let mut w = World::new(&[("h", plain())]);
    w.tap("h", TODAY, Tap::Ring);
    w.tap(
        "h",
        TODAY,
        Tap::Credit {
            member: Some("sam".into()),
        },
    );
    assert_eq!(
        w.logged("h", TODAY).unwrap(),
        json!({ "count": 1, "skipped": false, "for": "sam" })
    );
    // The user's own id is their own: `null`.
    w.tap(
        "h",
        TODAY,
        Tap::Credit {
            member: Some(ME.into()),
        },
    );
    assert_eq!(w.logged("h", TODAY).unwrap()["for"], Value::Null);
}

#[test]
fn a_routine_that_isnt_there_fails_with_the_reason() {
    let mut w = World::new(&[]);
    w.event_tap("gone", TODAY, Tap::Ring);
    w.settle();
    let errors: Vec<_> = std::mem::take(&mut w.notes)
        .into_iter()
        .filter_map(|n| match n {
            SyncOp::Done {
                call: Call::Checkin { outcome: None, .. },
                error,
            } => error,
            _ => None,
        })
        .collect();
    assert_eq!(errors, ["No habit gone"]);
}

#[test]
fn the_event_as_json() {
    let e: Event = serde_json::from_value(json!({
        "feature": "routine", "event": "checkin", "id": "h", "date": TODAY, "now": NOW,
        "tap": { "tap": "who", "member": null },
    }))
    .unwrap();
    assert_eq!(
        e,
        Event::Routine(RoutineEvent::Checkin {
            id: "h".into(),
            date: TODAY.into(),
            now: NOW,
            tap: Tap::Who { member: None },
        })
    );
    let undo: Tap = serde_json::from_value(
        json!({ "tap": "undo", "change": { "count": 1, "skipped": false, "for": null } }),
    )
    .unwrap();
    assert_eq!(
        undo,
        Tap::Undo {
            change: Change {
                count: 1.0,
                skipped: false,
                for_user: Some(None)
            }
        }
    );
    let done = serde_json::to_value(Call::Checkin {
        id: "h".into(),
        date: TODAY.into(),
        outcome: Some(Outcome::Asked {
            ask: Ask::Who { turn: "sam".into() },
        }),
        written: Vec::new(),
    })
    .unwrap();
    assert_eq!(
        done,
        json!({ "call": "checkin", "id": "h", "date": TODAY,
                "outcome": { "outcome": "asked", "ask": { "ask": "who", "turn": "sam" } } })
    );
}

/// What the native app's tests parse (apps/android/native/app/src/test/resources/routine-day.json,
/// written anew with `UPDATE_FIXTURES=1`): a day of an amount after 10 pages, a slip's day, and how
/// check-ins end as the shell is told (one that can't be saved yet with its error), so the app is
/// tested on the core's JSON.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_sample_is_the_cores_day() {
    let mut w = World::new(&[("p", pages()), ("s", avoid())]);
    let day = |id: &str| ScreenKey::RoutineDay {
        id: id.into(),
        date: TODAY.into(),
    };
    for id in ["p", "s"] {
        w.event(Event::Screens(ScreensEvent::Show { key: day(id) }));
    }
    w.settle();
    let ended = |w: &mut World, id: &str, tap: Tap| -> Vec<Value> {
        w.tap(id, TODAY, tap)
            .into_iter()
            .map(|o| {
                serde_json::to_value(Call::Checkin {
                    id: id.into(),
                    date: TODAY.into(),
                    outcome: Some(o),
                    written: Vec::new(),
                })
                .unwrap()
            })
            .collect()
    };
    let mut calls = ended(&mut w, "p", Tap::By { by: 10.0 });
    calls.extend(ended(&mut w, "s", Tap::TableDay));
    calls.extend(ended(&mut w, "s", Tap::Ring));
    calls.extend(ended(&mut w, "s", Tap::Slip));
    // A check-in while whose list the routine is in isn't known: as the shell gets it, the
    // Done's error added to its call.
    let mut u = own_and_watched();
    cold_start_failing(&mut u);
    u.notes.clear();
    u.event_tap("h", TODAY, Tap::Ring);
    u.settle();
    let not_known = u
        .notes
        .iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: c @ Call::Checkin { .. },
                error,
            } => {
                let mut c = serde_json::to_value(c).unwrap();
                c["error"] = json!(error);
                Some(c)
            }
            _ => None,
        })
        .unwrap();
    let sample = json!({
        "pages": w.core.screen(&day("p")).unwrap(),
        "slip": w.core.screen(&day("s")).unwrap(),
        "calls": calls,
        "notKnown": not_known,
    });
    let json = serde_json::to_string_pretty(&sample).unwrap() + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-day.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

/// The native app's sample of the month (`src/test/resources/routine-month.json`): a plain
/// routine's (cycled, skipped) and a count's (part done), as the core sends them.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_month_is_the_cores() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    w.tap("h", "2026-10-27", Tap::Day);
    w.tap("h", "2026-10-26", Tap::Day);
    w.tap("h", "2026-10-26", Tap::Day);
    w.tap("p", "2026-10-28", Tap::By { by: 5.0 });
    let month = |id: &str| ScreenKey::RoutineMonth {
        id: id.into(),
        month: None,
    };
    for id in ["h", "p"] {
        w.event(Event::Screens(ScreensEvent::Show { key: month(id) }));
    }
    w.settle();
    let sample = json!({
        "plain": w.core.screen(&month("h")).unwrap(),
        "pages": w.core.screen(&month("p")).unwrap(),
    });
    let json = serde_json::to_string_pretty(&sample).unwrap() + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-month.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

impl World {
    /// Sets routine `id` as the ⋯ menu does; the call the shell is told.
    fn set(&mut self, id: &str, set: Set) -> Call {
        self.notes.clear();
        self.event(Event::Routine(RoutineEvent::Set {
            id: id.into(),
            now: NOW,
            set,
        }));
        self.settle();
        let mut calls = std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => {
                    assert_eq!(error, None);
                    Some(call)
                }
                _ => None,
            });
        let call = calls.next().unwrap();
        assert_eq!(calls.next(), None);
        call
    }

    /// The Routines page's routines: (shown, archived) ids.
    fn page(&mut self) -> (Vec<String>, Vec<String>) {
        let key = ScreenKey::Routines {
            look: Default::default(),
        };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        let Some(Screen::Routines(p)) = self.core.screen(&key) else {
            panic!("no page");
        };
        (
            p.groups
                .iter()
                .flat_map(|g| g.routines.iter().map(|r| r.id.clone()))
                .collect(),
            p.archived.iter().map(|a| a.id.clone()).collect(),
        )
    }

    /// Routine `id`'s details: none when it's gone; else whether it's archived.
    fn archived(&mut self, id: &str) -> Option<bool> {
        let key = ScreenKey::Routine { id: id.into() };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        match self.core.screen(&key) {
            Some(Screen::Routine(d)) => Some(d.archived),
            _ => None,
        }
    }
}

// @feature:habits.archive-delete
#[test]
fn archiving_a_routine_sets_the_users_archived_at_and_its_toast_restores_it() {
    let mut w = World::new(&[("h", plain())]);
    assert_eq!(w.archived("h"), Some(false));
    assert_eq!(w.page(), (vec!["h".to_owned()], vec![]));
    let call = w.set("h", Set::Archived { archived: true });
    let key = derive_id_key(&MASTER).unwrap();
    let prefs = record_ids::habit_prefs(key.as_slice(), "h").unwrap();
    assert_eq!(
        call,
        Call::RoutineSet {
            id: "h".into(),
            set: Set::Archived { archived: true },
            name: "Read".into(),
            undo: Some(Set::Archived { archived: false }),
            written: vec![prefs.clone()],
        }
    );
    assert_eq!(
        w.records[&prefs].payload.as_ref().unwrap()["fields"]["archivedAt"],
        json!("2026-10-29T12:00:00.000Z")
    );
    assert_eq!(w.archived("h"), Some(true));
    assert_eq!(w.page(), (vec![], vec!["h".to_owned()]));
    // The toast's Undo (and Restore): no toast of its own.
    let call = w.set("h", Set::Archived { archived: false });
    assert!(matches!(call, Call::RoutineSet { undo: None, .. }));
    assert_eq!(w.archived("h"), Some(false));
}

// @feature:habits.archive-delete
#[test]
fn deleting_a_routine_hides_it_and_its_toast_brings_it_back() {
    let mut w = World::new(&[("h", plain())]);
    let call = w.set("h", Set::Deleted { deleted: true });
    assert_eq!(
        call,
        Call::RoutineSet {
            id: "h".into(),
            set: Set::Deleted { deleted: true },
            name: "Read".into(),
            undo: Some(Set::Deleted { deleted: false }),
            written: vec!["h".into()],
        }
    );
    assert_eq!(
        w.records["h"].payload.as_ref().unwrap()["fields"]["deletedAt"],
        json!("2026-10-29T12:00:00.000Z")
    );
    assert_eq!(w.archived("h"), None);
    assert_eq!(w.page(), (vec![], vec![]));
    w.set("h", Set::Deleted { deleted: false });
    assert_eq!(w.archived("h"), Some(false));
    assert_eq!(w.page(), (vec!["h".to_owned()], vec![]));
}

#[test]
fn a_set_on_a_routine_that_isnt_there_writes_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let before = w.records.clone();
    w.notes.clear();
    w.event(Event::Routine(RoutineEvent::Set {
        id: "nope".into(),
        now: NOW,
        set: Set::Archived { archived: true },
    }));
    w.settle();
    let notes = std::mem::take(&mut w.notes);
    assert!(matches!(
        notes.as_slice(),
        [SyncOp::Done { call: Call::RoutineSet { undo: None, written, .. }, error: Some(_) }]
            if written.is_empty()
    ));
    assert_eq!(w.records.len(), before.len());
}

#[test]
fn the_shell_sends_a_set_as_json() {
    let e: RoutineEvent = serde_json::from_value(json!({
        "event": "set", "id": "h", "now": NOW, "set": { "set": "deleted", "deleted": true },
    }))
    .unwrap();
    assert_eq!(
        e,
        RoutineEvent::Set {
            id: "h".into(),
            now: NOW,
            set: Set::Deleted { deleted: true }
        }
    );
}

/// The native app's sample of the ⋯ menu's writes (`src/test/resources/routine-set.json`,
/// written anew with `UPDATE_FIXTURES=1`): the events it sends, and how they end as the shell is
/// told (Archive, Restore, Delete).
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_menu_sample_is_the_cores() {
    let mut w = World::new(&[("h", plain())]);
    let sets = [
        Set::Archived { archived: true },
        Set::Archived { archived: false },
        Set::Deleted { deleted: true },
    ];
    let events: Vec<Value> = sets
        .iter()
        .map(|&set| {
            serde_json::to_value(Event::Routine(RoutineEvent::Set {
                id: "h".into(),
                now: NOW,
                set,
            }))
            .unwrap()
        })
        .collect();
    let calls: Vec<Value> = sets
        .iter()
        .map(|&set| serde_json::to_value(w.set("h", set)).unwrap())
        .collect();
    let json =
        serde_json::to_string_pretty(&json!({ "events": events, "calls": calls })).unwrap() + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-set.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

// Moving a routine ---------------------------------------------------------------------------

impl World {
    /// Makes list `name` as New list does; its id.
    fn list(&mut self, name: &str) -> String {
        self.notes.clear();
        self.event(Event::Lists(ListsEvent::Create {
            now: NOW,
            name: name.into(),
            icon: None,
            color: None,
            board: false,
            template: None,
            into: None,
            for_routine: false,
        }));
        self.settle();
        std::mem::take(&mut self.notes)
            .into_iter()
            .find_map(|n| match n {
                SyncOp::Done {
                    call: Call::Lists { made: Some(id), .. },
                    error: None,
                } => Some(id),
                _ => None,
            })
            .unwrap()
    }

    /// Marks list `id` as made for a routine (as Share makes one); the screens start over.
    fn mark_for_routine(&mut self, id: &str) {
        let r = self.records.get_mut(id).unwrap();
        r.rev += 1;
        let p = r.payload.as_mut().unwrap();
        p.get_mut("fields").unwrap()["forRoutine"] = json!(true);
        self.restart();
    }

    /// The spaces the last pull stored (`id`, the user's role, how many are in it); the screens
    /// start over.
    fn pulled(&mut self, spaces: &[(&str, &str, u32)]) {
        let spaces: Vec<Value> = spaces
            .iter()
            .map(|(id, role, n)| json!({ "id": id, "kind": "list", "role": role, "members": n }))
            .collect();
        self.meta
            .insert("spaces".into(), serde_json::to_string(&spaces).unwrap());
        self.restart();
    }

    /// The screens start over (and read every record again).
    fn restart(&mut self) {
        self.event(Event::Screens(ScreensEvent::Start {
            now: NOW,
            zone: "UTC".into(),
            me: Some(ME.into()),
            email: None,
            inbox_name: "Inbox".into(),
            language: Language::default(),
            week_starts_on: None,
            server: None,
        }));
        self.settle();
    }

    /// The event Move sends.
    fn move_event(id: &str, list: Option<&str>, mode: &str) -> Event {
        Event::Routine(RoutineEvent::Move {
            id: id.into(),
            list: list.map(str::to_owned),
            mode: mode.into(),
            now: NOW,
        })
    }

    /// Moves routine `id` as the Move sheet does; the call the shell is told and its error.
    fn move_to(&mut self, id: &str, list: Option<&str>, mode: &str) -> (Call, Option<String>) {
        self.notes.clear();
        self.event(Self::move_event(id, list, mode));
        self.settle();
        let mut done = std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => Some((call, error)),
                _ => None,
            });
        let d = done.next().unwrap();
        assert_eq!(done.next(), None);
        d
    }

    /// Moves routine `id`; its new id.
    fn moved(&mut self, id: &str, list: Option<&str>, mode: &str) -> String {
        match self.move_to(id, list, mode) {
            (Call::RoutineMoved { moved: Some(m), .. }, None) => m,
            other => panic!("not moved: {other:?}"),
        }
    }

    /// Routine `id`'s Move sheet, once its lists' people are asked.
    fn sheet(&mut self, id: &str) -> RoutineMove {
        self.picked(id, None)
    }

    /// Routine `id`'s Move sheet with `pick` picked.
    fn picked(&mut self, id: &str, pick: Option<MovePick>) -> RoutineMove {
        let key = ScreenKey::RoutineMove {
            id: id.into(),
            pick,
        };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        match self.core.screen(&key) {
            Some(Screen::RoutineMove(m)) => (**m).clone(),
            other => panic!("no Move sheet: {other:?}"),
        }
    }

    /// The habitLogs of habit `id` and the spaces they're in.
    fn logs_of(&self, id: &str) -> Vec<String> {
        self.records
            .values()
            .filter(|r| {
                r.payload
                    .as_ref()
                    .is_some_and(|p| p["type"] == "habitLog" && p["fields"]["habit"] == json!(id))
            })
            .map(|r| r.space_id.clone())
            .collect()
    }
}

// @feature:habits.move
#[test]
fn a_routine_moves_into_a_list_as_a_new_routine_there_with_its_days_and_mode() {
    let mut w = World::new(&[("h", plain())]);
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);
    let home = w.list("Home");
    let (call, error) = w.move_to("h", Some(&home), "each");
    assert_eq!(error, None);
    let Call::RoutineMoved {
        id,
        moved: Some(moved),
        name,
        list,
        list_name,
        toast,
        written,
    } = call
    else {
        panic!("not moved: {call:?}")
    };
    assert_eq!(
        (id.as_str(), name.as_str(), list, list_name, toast),
        (
            "h",
            "Read",
            Some(home.clone()),
            Some("Home".to_owned()),
            true
        )
    );
    assert_ne!(moved, "h");
    assert!(written.contains(&"h".to_owned()) && written.contains(&moved));
    // The old one is gone, the new one is in the list's space, Each of us, with the day.
    assert!(!w.records.contains_key("h"));
    assert_eq!(w.records[&moved].space_id, home);
    assert_eq!(w.fields(&moved)["mode"], json!("each"));
    assert!(w.logs_of("h").is_empty());
    assert_eq!(w.logs_of(&moved), [home.as_str()]);
    // The screens follow: the page shows the new one, the old one's details are gone.
    assert_eq!(w.page(), (vec![moved.clone()], vec![]));
    assert_eq!(w.archived("h"), None);
    let sheet = w.sheet(&moved);
    assert_eq!(
        (sheet.list.as_deref(), sheet.mode.as_str()),
        (Some(home.as_str()), "each")
    );
}

// @feature:habits.move
#[test]
fn only_me_takes_a_routine_out_of_its_list() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let there = w.moved("h", Some(&home), "together");
    let (call, error) = w.move_to(&there, None, "together");
    assert_eq!(error, None);
    let Call::RoutineMoved {
        moved: Some(mine),
        list: None,
        list_name: None,
        toast: true,
        ..
    } = call
    else {
        panic!("not moved out: {call:?}")
    };
    assert_eq!(w.records[&mine].space_id, ME);
    assert!(!w.records.contains_key(&there));
    assert_eq!(w.sheet(&mine).list, None);
    // The list stays: it's one of the user's.
    assert_eq!(w.fields(&home)["deletedAt"], Value::Null);
}

// @feature:habits.move
#[test]
fn a_change_of_mode_in_the_same_list_keeps_the_routine_and_shows_no_toast() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let there = w.moved("h", Some(&home), "together");
    let (call, error) = w.move_to(&there, Some(&home), "each");
    assert_eq!(error, None);
    assert!(
        matches!(&call, Call::RoutineMoved { moved: Some(m), toast: false, written, .. }
            if *m == there && written.contains(&there)),
        "{call:?}"
    );
    assert_eq!(w.fields(&there)["mode"], json!("each"));
    assert_eq!(w.sheet(&there).mode, "each");
}

// @feature:habits.move
#[test]
fn the_list_made_for_a_routine_goes_to_the_trash_once_its_left_empty() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    let made = w.list("Read");
    let there = w.moved("h", Some(&made), "together");
    let pages_there = w.moved("p", Some(&made), "together");
    w.mark_for_routine(&made);
    // Another routine is still in it: it stays.
    let mine = w.moved(&there, None, "together");
    assert_eq!(w.fields(&made)["deletedAt"], Value::Null);
    assert_eq!(w.records[&mine].space_id, ME);
    // The last one leaves: to the trash with the move.
    let (call, error) = w.move_to(&pages_there, None, "together");
    assert_eq!(error, None);
    assert!(
        matches!(&call, Call::RoutineMoved { written, .. } if written.contains(&made)),
        "{call:?}"
    );
    assert_eq!(
        w.fields(&made)["deletedAt"],
        json!("2026-10-29T12:00:00.000Z")
    );
}

// @feature:habits.move
#[test]
fn a_move_of_a_routine_that_isnt_there_or_into_a_list_not_offered_writes_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let made = w.list("Made");
    w.mark_for_routine(&made);
    let before = w.records.clone();
    for (id, list, mode, why) in [
        ("nope", Some(home.as_str()), "together", "no such routine"),
        ("h", Some("elsewhere"), "together", "no such list"),
        ("h", Some(made.as_str()), "together", "no such list"),
        ("h", Some(home.as_str()), "both", "no such mode"),
    ] {
        let (call, error) = w.move_to(id, list, mode);
        assert_eq!(error.as_deref(), Some(why));
        assert!(
            matches!(&call, Call::RoutineMoved { moved: None, written, .. } if written.is_empty()),
            "{call:?}"
        );
    }
    assert_eq!(w.records, before);
}

// @feature:habits.move
#[test]
fn the_move_sheet_offers_the_users_lists_and_only_me_while_its_shared() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let solo = w.list("Solo");
    let made = w.list("Made");
    let watched = w.list("Watched");
    w.mark_for_routine(&made);
    // As the last pull left them; the server isn't asked for their people (offline).
    w.pulled(&[
        (&home, "editor", 2),
        (&solo, "owner", 1),
        (&watched, "viewer", 3),
    ]);
    // Only me: not in a list, so no Only me; every list but the one made for a routine and the
    // watched one, in the sidebar's order (one the user doesn't own: Shared with you, last).
    let sheet = w.sheet("h");
    let lists = vec![
        MoveList {
            id: solo.clone(),
            name: "Solo".into(),
            current: false,
            others: false,
            picked: false,
        },
        MoveList {
            id: home.clone(),
            name: "Home".into(),
            current: false,
            others: true,
            picked: false,
        },
    ];
    assert_eq!(
        sheet,
        RoutineMove {
            id: "h".into(),
            name: "Read".into(),
            list: None,
            lists,
            only_me: false,
            mode: "together".into(),
            watching: false,
            pick: MovePick {
                list: None,
                mode: "together".into(),
            },
            only_me_picked: true,
            mode_shown: false,
            action: MoveAction::None,
        }
    );
    // In a list others are in: shared, Only me is offered.
    let shared = w.moved("h", Some(&home), "together");
    let sheet = w.sheet(&shared);
    assert!(sheet.only_me);
    assert_eq!(sheet.list.as_deref(), Some(home.as_str()));
    assert_eq!(
        sheet.lists.iter().map(|l| l.current).collect::<Vec<_>>(),
        [false, true]
    );
    // In a list nobody else is in: just moving lists, no Only me…
    let alone = w.moved(&shared, Some(&solo), "together");
    assert!(!w.sheet(&alone).only_me);
    // …until the server says someone's invited to it.
    w.members.insert(
        solo.clone(),
        json!({ "members": [{ "id": ME, "email": null, "publicKey": "", "role": "owner" }],
                "invited": [{ "id": "u2", "email": null, "publicKey": "", "role": "editor" }] }),
    );
    let key = ScreenKey::RoutineMove {
        id: alone.clone(),
        pick: None,
    };
    w.event(Event::Screens(ScreensEvent::Hide { key }));
    w.settle();
    assert!(w.sheet(&alone).only_me);
}

// @feature:habits.move
#[test]
fn a_list_the_user_only_watches_is_never_moved_into_with_its_people_unknown() {
    let mut w = World::new(&[("h", plain())]);
    let watched = w.list("Watched");
    w.pulled(&[(&watched, "viewer", 2)]);
    assert!(w.sheet("h").lists.is_empty());
    let before = w.records.clone();
    let (call, error) = w.move_to("h", Some(&watched), "together");
    assert_eq!(error.as_deref(), Some("no such list"));
    assert!(matches!(call, Call::RoutineMoved { moved: None, .. }));
    assert_eq!(w.records, before);
}

// @feature:habits.move
#[test]
fn someone_elses_list_made_for_a_routine_stays_when_its_left_empty() {
    let mut w = World::new(&[("h", plain())]);
    let made = w.list("Read");
    let there = w.moved("h", Some(&made), "together");
    w.mark_for_routine(&made);
    // Someone else made it and shared it; their people aren't known (offline).
    w.pulled(&[(&made, "editor", 2)]);
    let sheet = w.sheet(&there);
    assert!(sheet.only_me);
    let (call, error) = w.move_to(&there, None, "together");
    assert_eq!(error, None);
    assert!(
        matches!(&call, Call::RoutineMoved { moved: Some(_), written, .. } if !written.contains(&made)),
        "{call:?}"
    );
    assert_eq!(w.fields(&made)["deletedAt"], Value::Null);
}

// @feature:habits.move
#[test]
fn a_move_stands_when_the_list_it_left_cant_go_to_the_trash() {
    let mut w = World::new(&[("h", plain())]);
    let made = w.list("Read");
    let there = w.moved("h", Some(&made), "together");
    w.mark_for_routine(&made);
    w.failing.push(made.clone());
    let (call, error) = w.move_to(&there, None, "together");
    assert_eq!(error, None);
    let Call::RoutineMoved {
        moved: Some(mine),
        written,
        toast: true,
        ..
    } = call
    else {
        panic!("not moved: {call:?}")
    };
    assert!(written.contains(&mine) && !written.contains(&made));
    assert_eq!(w.records[&mine].space_id, ME);
    assert_eq!(w.fields(&made)["deletedAt"], Value::Null);
}

// @feature:habits.move
#[test]
fn a_move_queued_behind_another_is_checked_again_when_its_turn_comes() {
    let mut w = World::new(&[("h", plain()), ("p", pages())]);
    let made = w.list("Read");
    let h = w.moved("h", Some(&made), "together");
    let p = w.moved("p", Some(&made), "together");
    w.mark_for_routine(&made);
    // Both leave before either is written: the second empties the list.
    w.notes.clear();
    w.event(World::move_event(&h, None, "together"));
    w.event(World::move_event(&p, None, "together"));
    w.settle();
    assert_eq!(
        w.fields(&made)["deletedAt"],
        json!("2026-10-29T12:00:00.000Z")
    );
}

impl World {
    /// The routines there are, with the space each is in.
    fn routines(&self) -> Vec<(String, String)> {
        self.records
            .values()
            .filter(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "habit"))
            .map(|r| (r.id.clone(), r.space_id.clone()))
            .collect()
    }

    /// What the moves the core finished say: from, to, the error.
    fn moves(&mut self) -> Vec<(String, Option<String>, Option<String>)> {
        std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done {
                    call: Call::RoutineMoved { id, moved, .. },
                    error,
                } => Some((id, moved, error)),
                _ => None,
            })
            .collect()
    }

    /// The errors of what the core finished.
    fn errors(&mut self) -> Vec<String> {
        std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { error, .. } => error,
                _ => None,
            })
            .collect()
    }
}

// @feature:habits.move
#[test]
fn a_second_move_while_the_first_is_being_saved_goes_on_from_there() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let solo = w.list("Solo");
    w.notes.clear();
    w.event(World::move_event("h", Some(&home), "together"));
    w.event(World::move_event("h", Some(&solo), "together"));
    w.settle();
    let all = w.routines();
    assert_eq!(all.len(), 1, "{all:?}");
    assert_eq!(all[0].1, solo);
    // Each says what it moved, so its open details follow both.
    let moves = w.moves();
    let first = moves[0].1.clone().unwrap();
    assert_eq!(
        moves,
        [
            ("h".to_owned(), Some(first.clone()), None),
            (first, Some(all[0].0.clone()), None),
        ]
    );
    // And back where it was, asked for with the ID it had there.
    w.event(World::move_event("h", None, "together"));
    w.settle();
    assert_eq!(w.moves()[0].2, None);
    let all = w.routines();
    assert_eq!(all.len(), 1, "{all:?}");
    assert_eq!(all[0].1, ME);
}

// @feature:habits.move
#[test]
fn what_changes_a_routine_while_a_move_of_it_is_being_saved_changes_the_moved_one() {
    // Before the move is written, and from a screen that still has the old ID after it.
    for queued in [true, false] {
        let mut w = World::new(&[("h", plain())]);
        let home = w.list("Home");
        w.event(Event::Routine(RoutineEvent::Category {
            act: CategoryAct::Add {
                name: "Health".into(),
            },
            now: NOW,
        }));
        w.settle();
        let health = w
            .records
            .values()
            .find(|r| {
                r.payload
                    .as_ref()
                    .is_some_and(|p| p["type"] == "habitCategory")
            })
            .unwrap()
            .id
            .clone();
        w.notes.clear();
        w.event(World::move_event("h", Some(&home), "each"));
        if !queued {
            w.settle();
        }
        let id = || "h".to_owned();
        for e in [
            RoutineEvent::File {
                id: id(),
                category: Some(health.clone()),
                now: NOW,
            },
            RoutineEvent::Describe {
                id: id(),
                description: "Ten pages".into(),
                was: None,
                now: NOW,
            },
            RoutineEvent::Join {
                id: id(),
                join: false,
                now: NOW,
            },
            RoutineEvent::Set {
                id: id(),
                now: NOW,
                set: Set::Archived { archived: true },
            },
        ] {
            w.event(Event::Routine(e));
        }
        w.event_tap("h", "2026-10-29", Tap::Ring);
        w.settle();
        assert_eq!(w.errors(), Vec::<String>::new(), "queued: {queued}");
        let all = w.routines();
        assert_eq!(all.len(), 1, "{all:?}");
        let there = &all[0].0;
        assert_eq!(w.fields(there)["description"], json!("Ten pages"));
        assert_eq!(
            w.records[there].payload.as_ref().unwrap()["fields"]["joined"][ME]["fields"]["on"],
            json!(false)
        );
        let logs = w.logs_of(there);
        assert_eq!(logs.len(), 1, "{logs:?}");
        assert!(w.logs_of("h").is_empty());
        let key = derive_id_key(&MASTER).unwrap();
        let prefs = |id: &str| record_ids::habit_prefs(key.as_slice(), id).unwrap();
        let mine = w.fields(&prefs(there));
        assert_eq!(mine["category"], json!(health));
        assert_ne!(mine["archivedAt"], Value::Null);
        assert!(!w.records.contains_key(&prefs("h")));
    }
}

// @feature:habits.move
#[test]
fn someone_elses_routine_that_says_it_was_the_users_isnt_the_moved_one() {
    // Anyone in a list can write any ID there; only the user's own prefs say where it went.
    let mut w = World::new(&[]);
    let home = w.list("Home");
    let mut forged = plain();
    forged["formerIds"] = json!(["h"]);
    w.records
        .insert("theirs".into(), stored("theirs", &home, "habit", &forged));
    w.restart();
    w.pulled(&[(&home, "editor", 2)]);
    let before = w.records.clone();
    let (_, error) = w.move_to("h", None, "together");
    assert_eq!(error.as_deref(), Some("no such routine"));
    w.event_tap("h", "2026-10-29", Tap::Ring);
    w.settle();
    assert_eq!(w.errors().len(), 1);
    assert_eq!(w.records, before);
}

#[test]
fn the_shell_sends_a_move_as_json() {
    let e: RoutineEvent = serde_json::from_value(json!({
        "event": "move", "id": "h", "list": "l1", "mode": "each", "now": NOW,
    }))
    .unwrap();
    assert_eq!(
        e,
        RoutineEvent::Move {
            id: "h".into(),
            list: Some("l1".into()),
            mode: "each".into(),
            now: NOW,
        }
    );
    // Only me: no list.
    let e: RoutineEvent = serde_json::from_value(json!({
        "event": "move", "id": "h", "list": null, "mode": "together", "now": NOW,
    }))
    .unwrap();
    assert!(matches!(e, RoutineEvent::Move { list: None, .. }));
}

// @feature:habits.move
#[test]
fn the_move_sheet_says_what_its_picks_do() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let solo = w.list("Solo");
    let watched = w.list("Watched");
    w.pulled(&[
        (&home, "owner", 2),
        (&solo, "owner", 1),
        (&watched, "viewer", 2),
    ]);
    let pick = |list: Option<&str>, mode: &str| {
        Some(MovePick {
            list: list.map(str::to_owned),
            mode: mode.into(),
        })
    };
    // Only me, nothing picked: nothing to do, no mode.
    let s = w.sheet("h");
    assert_eq!(s.action, MoveAction::None);
    assert!(s.only_me_picked && !s.mode_shown);
    // A list picked: into it, by name, with the mode choice; it's the one checked.
    let s = w.picked("h", pick(Some(&solo), "each"));
    assert_eq!(
        s.action,
        MoveAction::MoveTo {
            list: solo.clone(),
            name: "Solo".into()
        }
    );
    assert!(s.mode_shown && !s.only_me_picked);
    assert_eq!(
        s.lists.iter().map(|l| l.picked).collect::<Vec<_>>(),
        s.lists.iter().map(|l| l.id == solo).collect::<Vec<_>>()
    );
    // A list it isn't offered, or a mode it doesn't know: nothing.
    assert_eq!(
        w.picked("h", pick(Some(&watched), "together")).action,
        MoveAction::None
    );
    assert_eq!(
        w.picked("h", pick(Some(&solo), "alone")).action,
        MoveAction::None
    );
    // In a shared list: its own mode is nothing, another is Save, Only me moves it out.
    let there = w.moved("h", Some(&home), "together");
    assert_eq!(w.sheet(&there).action, MoveAction::None);
    assert_eq!(
        w.picked(&there, pick(Some(&home), "each")).action,
        MoveAction::Save
    );
    assert_eq!(
        w.picked(&there, pick(None, "each")).action,
        MoveAction::MoveToMe
    );
    // In a list nobody else is in, Only me isn't offered.
    let alone = w.moved(&there, Some(&solo), "together");
    assert_eq!(
        w.picked(&alone, pick(None, "together")).action,
        MoveAction::None
    );
}

/// The native app's sample of Move (`src/test/resources/routine-move.json`, written anew with
/// `UPDATE_FIXTURES=1`): the sheet the shell draws, the events it sends (into a list others are
/// in, a mode's change there, out to Only me) and how they end as the shell is told.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_move_sample_is_the_cores() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let solo = w.list("Solo");
    w.pulled(&[(&home, "owner", 2), (&solo, "owner", 1)]);
    let before = w.sheet("h");
    let pick = |list: Option<&str>, mode: &str| {
        Some(MovePick {
            list: list.map(str::to_owned),
            mode: mode.into(),
        })
    };
    let to_home = w.picked("h", pick(Some(&home), "together"));
    let into = World::move_event("h", Some(&home), "together");
    let (into_call, _) = w.move_to("h", Some(&home), "together");
    let Call::RoutineMoved {
        moved: Some(there), ..
    } = &into_call
    else {
        panic!("not moved")
    };
    let there = there.clone();
    let shared = w.sheet(&there);
    let each = w.picked(&there, pick(Some(&home), "each"));
    let to_me = w.picked(&there, pick(None, "each"));
    let mode = World::move_event(&there, Some(&home), "each");
    let (mode_call, _) = w.move_to(&there, Some(&home), "each");
    let out = World::move_event(&there, None, "each");
    let (out_call, _) = w.move_to(&there, None, "each");
    let json = serde_json::to_string_pretty(&json!({
        "sheets": [before, to_home, shared, each, to_me],
        "events": [into, mode, out],
        "calls": [into_call, mode_call, out_call],
    }))
    .unwrap()
        + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-move.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

// The routine editor ------------------------------------------------------------------------

impl World {
    /// The editor for `input`.
    fn editor(&self, input: EditorInput) -> Option<Editor> {
        self.core.routine_editor(input)
    }

    /// The editor on `draft` after `change`.
    fn change(&self, draft: Draft, change: EditorChange) -> Editor {
        self.editor(EditorInput::Change {
            draft: Box::new(draft),
            change,
        })
        .unwrap()
    }

    /// Saves `draft` as Save does; the call the shell is told and its error.
    fn save(&mut self, draft: Draft) -> (Call, Option<String>) {
        self.notes.clear();
        self.event(Event::Routine(RoutineEvent::Save {
            draft: Box::new(draft),
            now: NOW,
        }));
        self.settle();
        let mut done = std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => Some((call, error)),
                _ => None,
            });
        let d = done.next().unwrap();
        assert_eq!(done.next(), None);
        d
    }

    fn fields(&self, id: &str) -> Value {
        self.records[id].payload.as_ref().unwrap()["fields"].clone()
    }
}

// @feature:habits.goals @feature:habits.kinds
#[test]
fn the_editor_opens_a_routine_as_it_is_and_a_new_one_every_day_once() {
    let w = World::new(&[("p", pages()), ("s", avoid())]);
    let e = w
        .editor(EditorInput::Start {
            id: Some("p".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    assert!(!e.creating);
    assert_eq!(e.draft.name, "Pages");
    assert_eq!(e.draft.kind, Kind::Build);
    assert_eq!(
        e.draft.often,
        DraftOften::Times {
            per: Per::Day,
            count: 1,
            days: None
        }
    );
    assert_eq!(
        e.draft.amount,
        DraftAmount {
            target: 20,
            unit: "pages".into(),
            step: 5
        }
    );
    assert!(!e.once && e.show_amount);
    assert_eq!(
        e.presets
            .iter()
            .map(|p| (p.id.as_str(), p.on))
            .collect::<Vec<_>>(),
        [
            ("daily", true),
            ("weekdays", false),
            ("week-3", false),
            ("twice", false),
            ("few-days", false),
            ("custom", false)
        ]
    );
    // An old limit reads as Avoid's times: at most 2 a day.
    let s = w
        .editor(EditorInput::Start {
            id: Some("s".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    assert!(s.limit && s.panel.shapes.is_empty() && s.panel.at_most);
    assert_eq!(s.panel.min_count, 0);
    let new = w
        .editor(EditorInput::Start {
            id: None,
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    assert!(new.creating && new.once);
    assert_eq!(
        new.draft.often,
        DraftOften::Times {
            per: Per::Day,
            count: 1,
            days: None
        }
    );
    assert!(new.draft.color.is_some());
    assert_eq!(
        w.editor(EditorInput::Start {
            id: Some("nope".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None
        }),
        None
    );
}

/// What the native app asks for a new routine that starts with `given`, as it writes it.
fn given(w: &World, given: &Value) -> Editor {
    let input = json!({ "op": "start", "id": null, "now": NOW, "given": given });
    w.editor(serde_json::from_value(input).unwrap()).unwrap()
}

// @feature:habits.create
#[test]
fn a_new_routine_starts_with_what_its_given_and_nothing_is_written() {
    let w = World::new(&[]);
    let e = given(
        &w,
        &json!({
            "name": "Water the plants", "icon": "sprout", "color": "green",
            "often": { "type": "times", "per": "week", "count": 2 },
        }),
    );
    assert!(e.creating && e.once && e.custom);
    assert_eq!(e.draft.id, None);
    assert_eq!(e.draft.name, "Water the plants");
    assert_eq!(e.draft.icon.as_deref(), Some("lucide:sprout"));
    assert_eq!(e.draft.color.as_deref(), Some("green"));
    assert_eq!(
        e.draft.often,
        DraftOften::Times {
            per: Per::Week,
            count: 2,
            days: None
        }
    );
    assert!(w.records.is_empty());
    // Only a name (a task's title: its links as their text, on one line); the rest as any new one's.
    // An icon or a colour this version doesn't know is left out.
    let plain = new_in(&w, None, None).draft;
    let e = given(
        &w,
        &json!({ "name": " Read [the book](https://example.com)\nagain ", "icon": "Not one", "color": "nope" }),
    );
    assert_eq!(
        e.draft,
        Draft {
            name: "Read the book again".into(),
            ..plain
        }
    );
}

// @feature:habits.create @feature:tasks.repeat
#[test]
fn a_tasks_repeat_becomes_how_often_as_far_as_a_routine_can_say_it() {
    let w = World::new(&[]);
    let often = |freq: &str, interval: i64, days: &[i64], own: &[i64], from_done: bool| {
        given(
            &w,
            &json!({ "name": "x", "repeat": {
                "freq": freq, "interval": interval, "days": days, "ownDays": own, "fromDone": from_done,
            } }),
        )
        .draft
        .often
    };
    let on = |days: Option<Vec<i64>>| DraftOften::Times {
        per: Per::Day,
        count: 1,
        days,
    };
    let every =
        |n: i64, unit: Per, from: routine_editor::Anchor| DraftOften::Every { n, unit, from };
    let (schedule, done) = (
        routine_editor::Anchor::Schedule,
        routine_editor::Anchor::Done,
    );
    assert_eq!(often("daily", 1, &[], &[], false), on(None));
    assert_eq!(
        often("daily", 3, &[], &[], false),
        every(3, Per::Day, schedule)
    );
    assert_eq!(often("daily", 3, &[], &[], true), every(3, Per::Day, done));
    // Every week on its days, in the week's order; all seven are every day.
    assert_eq!(
        often("weekly", 1, &[5, 0, 1], &[5, 0, 1], false),
        on(Some(vec![0, 1, 5]))
    );
    assert_eq!(often("weekly", 1, &[4], &[], false), on(Some(vec![4])));
    let all = [1, 2, 3, 4, 5, 6, 0];
    assert_eq!(often("weekly", 1, &all, &all, false), on(None));
    // After it's done: on its own days, else a week later.
    assert_eq!(
        often("weekly", 1, &[1, 3], &[1, 3], true),
        on(Some(vec![1, 3]))
    );
    assert_eq!(
        often("weekly", 1, &[4], &[], true),
        every(1, Per::Week, done)
    );
    // A routine has no days in every second week, no day of the month and no years.
    assert_eq!(
        often("weekly", 2, &[1, 3], &[1, 3], false),
        every(2, Per::Week, schedule)
    );
    assert_eq!(
        often("monthly", 1, &[], &[], false),
        every(1, Per::Month, schedule)
    );
    assert_eq!(
        often("yearly", 1, &[], &[], true),
        every(12, Per::Month, done)
    );
    assert_eq!(
        often("yearly", 999, &[], &[], false),
        every(999, Per::Month, schedule)
    );
}

// @feature:habits.goals @feature:habits.kinds
#[test]
fn the_editors_changes_follow_the_webs_rules() {
    let w = World::new(&[]);
    let new = w
        .editor(EditorInput::Start {
            id: None,
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap()
        .draft;
    // Every day to Chore: its first preset, How much hidden until Custom….
    let chore = w.change(new.clone(), EditorChange::Kind { kind: Kind::Chore });
    assert_eq!(
        chore.draft.often,
        DraftOften::Every {
            n: 1,
            unit: Per::Week,
            from: routine_editor::Anchor::Done
        }
    );
    assert!(!chore.show_amount);
    let custom = w.change(
        chore.draft,
        EditorChange::Preset {
            id: "custom".into(),
        },
    );
    assert!(custom.custom && custom.show_amount);
    assert_eq!(custom.panel.shape, Shape::Every);
    // On days: Monday, Wednesday, Friday; a tap takes one out, the last one stays.
    let days = w.change(new.clone(), EditorChange::Shape { shape: Shape::Days });
    assert_eq!(
        days.panel
            .days
            .iter()
            .filter(|d| d.on)
            .map(|d| d.day)
            .collect::<Vec<_>>(),
        [1, 3, 5]
    );
    let mut d = days.draft;
    for day in [1, 3, 5] {
        d = w.change(d, EditorChange::Day { day }).draft;
    }
    assert_eq!(
        d.often,
        DraftOften::Times {
            per: Per::Day,
            count: 1,
            days: Some(vec![5])
        }
    );
    // A day's count × target stays within a check-in.
    let ml = w
        .change(new.clone(), EditorChange::AmountUnit { unit: "ml".into() })
        .draft;
    assert_eq!(
        ml.amount,
        DraftAmount {
            target: 1,
            unit: "ml".into(),
            step: 250
        }
    );
    let big = w.change(ml, EditorChange::Target { target: 60_000 });
    assert_eq!(big.amount.max, 99_999);
    assert_eq!(big.panel.max_count, 1);
    let twice = w.change(big.draft, EditorChange::Count { count: 5 });
    assert_eq!(
        twice.draft.often,
        DraftOften::Times {
            per: Per::Day,
            count: 1,
            days: None
        }
    );
    let own = w.change(
        new,
        EditorChange::AmountUnit {
            unit: "  laps ".into(),
        },
    );
    assert!(own.amount.own);
    assert_eq!(own.draft.amount.unit, "laps");
}

// @feature:habits.goals
#[test]
fn every_goes_up_to_999_and_no_days_is_every_day() {
    let w = World::new(&[]);
    let new = w
        .editor(EditorInput::Start {
            id: None,
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    assert_eq!((new.panel.min_every, new.panel.max_every), (1, 999));
    assert_eq!(new.amount.max_step, 99_999);
    let every = w
        .change(
            new.draft.clone(),
            EditorChange::Shape {
                shape: Shape::Every,
            },
        )
        .draft;
    let far = w.change(every, EditorChange::Every { n: 500 });
    assert!(matches!(far.draft.often, DraftOften::Every { n: 500, .. }));
    let too_far = w.change(far.draft, EditorChange::Every { n: 5000 });
    assert!(matches!(
        too_far.draft.often,
        DraftOften::Every { n: 999, .. }
    ));
    // A stored `days: []` (no day listed) is every day, as on the web.
    let mut d = new.draft;
    d.often = DraftOften::Times {
        per: Per::Day,
        count: 1,
        days: Some(vec![]),
    };
    let e = w.change(d, EditorChange::Count { count: 1 });
    assert_eq!(e.panel.shape, Shape::Times);
    assert!(e.presets.iter().any(|p| p.id == "daily" && p.on));
}

// @feature:habits.create
#[test]
fn the_icon_colour_and_reminders_are_picked_as_on_the_web() {
    let mut w = World::new(&[("p", pages())]);
    let d = w
        .editor(EditorInput::Start {
            id: Some("p".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap()
        .draft;
    let d = w
        .change(
            d,
            EditorChange::Lucide {
                name: "dumbbell".into(),
            },
        )
        .draft;
    assert_eq!(d.icon.as_deref(), Some("lucide:dumbbell"));
    // Not an icon's name, or not an emoji: nothing changes.
    let same = w
        .change(
            d.clone(),
            EditorChange::Lucide {
                name: "Dumb bell".into(),
            },
        )
        .draft;
    assert_eq!(same.icon, d.icon);
    let same = w
        .change(
            d.clone(),
            EditorChange::Emoji {
                emoji: "run".into(),
            },
        )
        .draft;
    assert_eq!(same.icon, d.icon);
    // A keycap and a letter in a box are emoji too.
    for e in ["1️⃣", "🅰️", "ℹ️"] {
        let picked = w
            .change(d.clone(), EditorChange::Emoji { emoji: e.into() })
            .draft;
        assert_eq!(picked.icon, Some(format!("emoji:{e}")));
    }
    let same = w
        .change(d.clone(), EditorChange::Emoji { emoji: "7".into() })
        .draft;
    assert_eq!(same.icon, d.icon);
    let d = w
        .change(
            d,
            EditorChange::Emoji {
                emoji: "🏃🏽‍♀️".into()
            },
        )
        .draft;
    assert_eq!(d.icon.as_deref(), Some("emoji:🏃🏽‍♀️"));
    let reset = w.change(d.clone(), EditorChange::NoIcon).draft;
    assert_eq!(reset.icon, None);
    // Swatches: a palette name or none; Custom takes the colour's hue, the slider snaps to 5.
    let e = w.change(
        d,
        EditorChange::Color {
            color: Some("teal".into()),
        },
    );
    assert!(e.colors.swatches.iter().any(|s| s.color == "teal" && s.on));
    assert_eq!(e.colors.swatches.len(), 22);
    assert!(!e.colors.none && e.colors.custom.is_none());
    let custom = w.change(e.draft, EditorChange::CustomColor);
    assert_eq!(custom.draft.color.as_deref(), Some("hue:185"));
    let soft = w.change(custom.draft, EditorChange::Soft { soft: true });
    let hue = w.change(soft.draft, EditorChange::Hue { hue: 303 });
    assert_eq!(hue.draft.color.as_deref(), Some("hue:305:soft"));
    assert_eq!(
        hue.colors.custom,
        Some(routine_editor::CustomHue {
            hue: 305,
            soft: true
        })
    );
    let bad = w.change(
        hue.draft.clone(),
        EditorChange::Color {
            color: Some("chartreuse".into()),
        },
    );
    assert_eq!(bad.draft.color, hue.draft.color);
    let none = w.change(hue.draft, EditorChange::Color { color: None });
    assert!(none.colors.none);
    // Reminders: HH:MM, sorted, once each, at most 24.
    let mut d = none.draft;
    for t in ["18:30", "07:05", "18:30", "25:00", "7:05"] {
        d = w
            .change(d, EditorChange::AddReminder { time: t.into() })
            .draft;
    }
    assert_eq!(d.reminders, ["07:05", "18:30"]);
    d = w
        .change(
            d,
            EditorChange::RemoveReminder {
                time: "18:30".into(),
            },
        )
        .draft;
    assert_eq!(d.reminders, ["07:05"]);
    for h in 0..30 {
        d = w
            .change(
                d,
                EditorChange::AddReminder {
                    time: format!("{:02}:00", h % 24),
                },
            )
            .draft;
    }
    let full = w.change(
        d,
        EditorChange::RemoveReminder {
            time: "nope".into(),
        },
    );
    assert_eq!(full.draft.reminders.len(), 24);
    assert!(!full.can_add_reminder);
    // Saved: the icon and colour on the routine, the reminders in the user's prefs.
    let mut d = w
        .change(
            full.draft,
            EditorChange::Lucide {
                name: "dumbbell".into(),
            },
        )
        .draft;
    d = w
        .change(
            d,
            EditorChange::Color {
                color: Some("sage".into()),
            },
        )
        .draft;
    d.reminders.truncate(2);
    let (_, error) = w.save(d);
    assert_eq!(error, None);
    let again = w
        .editor(EditorInput::Start {
            id: Some("p".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap()
        .draft;
    assert_eq!(again.icon.as_deref(), Some("lucide:dumbbell"));
    assert_eq!(again.color.as_deref(), Some("sage"));
    assert_eq!(again.reminders, ["00:00", "01:00"]);
}

// @feature:habits.create @feature:habits.chores
#[test]
fn save_keeps_a_chores_who_and_only_the_users_categories() {
    let w = World::new(&[("p", pages())]);
    let mut d = w
        .editor(EditorInput::Start {
            id: Some("p".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap()
        .draft;
    // Everything it holds, not only what differs from the draft it opened with.
    d.opened = None;
    d.category = Some("not-mine".into());
    let mine = Setting {
        categories: vec!["mine".into()],
        ..Setting::default()
    };
    // An edited chore keeps its who (no Who row here to change it).
    let chore = w
        .change(d.clone(), EditorChange::Kind { kind: Kind::Chore })
        .draft;
    let c = routine_editor::changes(&chore, &mine).unwrap();
    assert!(!c.contains_key("who"));
    assert_eq!(c["category"], json!(null));
    // Not a chore, or new: none.
    assert_eq!(
        routine_editor::changes(&d, &mine).unwrap()["who"],
        json!(null)
    );
    let mut new = chore.clone();
    new.id = None;
    assert_eq!(
        routine_editor::changes(&new, &mine).unwrap()["who"],
        json!(null)
    );
    d.category = Some("mine".into());
    assert_eq!(
        routine_editor::changes(&d, &mine).unwrap()["category"],
        json!("mine")
    );
}

// @feature:habits.create
#[test]
fn a_new_routine_is_saved_last_starting_today() {
    let mut w = World::new(&[("h", plain())]);
    let mut d = w
        .editor(EditorInput::Start {
            id: None,
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap()
        .draft;
    d.name = "  Walk ".into();
    d.description = "Around\nthe block".into();
    let d = w.change(d, EditorChange::Kind { kind: Kind::Avoid }).draft;
    let (call, error) = w.save(d.clone());
    assert_eq!(error, None);
    let Call::RoutineSaved {
        id: Some(id),
        created: true,
        written,
    } = call
    else {
        panic!("{call:?}");
    };
    let key = derive_id_key(&MASTER).unwrap();
    assert_eq!(
        written,
        [
            id.clone(),
            record_ids::habit_prefs(key.as_slice(), &id).unwrap()
        ]
    );
    let f = w.fields(&id);
    assert_eq!(f["name"], json!("Walk"));
    assert_eq!(f["description"], json!("Around the block"));
    assert_eq!(f["kind"], json!("avoid"));
    assert_eq!(
        f["often"],
        json!({ "type": "times", "per": "day", "count": 0 })
    );
    assert_eq!(f["startDate"], json!(TODAY));
    assert_eq!(f["color"], json!(d.color));
    assert_eq!(f["createdBy"], json!(ME));
    // On the page (after "h", which has no order: those without come last).
    assert_eq!(w.page().0, [id, "h".to_owned()]);
}

// @feature:habits.goals @feature:habits.description
#[test]
fn an_edit_saves_the_routines_changes() {
    let mut w = World::new(&[("p", pages())]);
    let e = w
        .editor(EditorInput::Start {
            id: Some("p".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    let mut d = w
        .change(
            e.draft,
            EditorChange::Preset {
                id: "week-3".into(),
            },
        )
        .draft;
    d.description = "A chapter".into();
    let (call, error) = w.save(d);
    assert_eq!(error, None);
    assert!(
        matches!(call, Call::RoutineSaved { id: Some(ref id), created: false, .. } if id == "p")
    );
    let f = w.fields("p");
    assert_eq!(
        f["often"],
        json!({ "type": "times", "per": "week", "count": 3 })
    );
    // The goal older clients read, from how often.
    assert_eq!(f["goal"]["per"], json!("week"));
    assert_eq!(f["goal"]["count"].as_f64(), Some(3.0));
    assert_eq!(
        f["amount"],
        json!({ "target": 20, "unit": "pages", "step": 5 })
    );
    assert_eq!(f["description"], json!("A chapter"));
    let again = w
        .editor(EditorInput::Start {
            id: Some("p".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    assert_eq!(
        again.draft.often,
        DraftOften::Times {
            per: Per::Week,
            count: 3,
            days: None
        }
    );
}

#[test]
fn a_draft_without_a_name_or_of_a_routine_that_isnt_there_writes_nothing() {
    let mut w = World::new(&[("p", pages())]);
    let before = w.records.clone();
    let mut d = w
        .editor(EditorInput::Start {
            id: None,
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap()
        .draft;
    d.name = "   ".into();
    let (call, error) = w.save(d.clone());
    assert_eq!(error.as_deref(), Some("a routine needs a name"));
    assert_eq!(
        call,
        Call::RoutineSaved {
            id: None,
            created: true,
            written: vec![]
        }
    );
    d.name = "Gone".into();
    d.id = Some("nope".into());
    let (_, error) = w.save(d);
    assert_eq!(error.as_deref(), Some("no such routine"));
    assert_eq!(w.records.len(), before.len());
}

/// A member of a list, as the server answers them.
fn member(id: &str, email: &str, role: &str) -> Value {
    json!({ "id": id, "email": email, "publicKey": "", "role": role })
}

/// The user's lists, and their people as the screens know them: Home (`l1`) with Bob, who edits
/// it, and Carol, who only watches; Garden (`l2`) only the user's; a list made for a routine; the
/// Inbox; the category Health; and in Home the chore Bins, taking turns between the user and Bob.
fn household() -> World {
    household_with_bins_in("l1")
}

/// [`household`], with Bins in `list`.
fn household_with_bins_in(list: &str) -> World {
    household_and(list, Vec::new())
}

/// [`household_with_bins_in`] `list`, with `more` records.
fn household_and(list: &str, more: Vec<LocalRecord>) -> World {
    let mut records = vec![
        stored(
            "inbox",
            ME,
            "list",
            &json!({ "name": "", "inbox": true, "order": "Zz" }),
        ),
        stored(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a1" }),
        ),
        stored(
            "l2",
            "l2",
            "list",
            &json!({ "name": "Garden", "order": "a2" }),
        ),
        stored(
            "lr",
            "lr",
            "list",
            &json!({ "name": "Run with Sam", "order": "a3", "forRoutine": true }),
        ),
        stored(
            "cat",
            ME,
            "habitCategory",
            &json!({ "name": "Health", "order": "a0" }),
        ),
        stored(
            "bins",
            list,
            "habit",
            &json!({ "name": "Bins", "kind": "chore", "order": "a0", "startDate": "2026-09-01",
                     "goal": { "per": "day", "count": 1 },
                     "often": { "type": "every", "n": 1, "unit": "week", "from": "done" },
                     "who": { "mode": "turns", "members": [ME, "u2"] } }),
        ),
    ];
    records.extend(more);
    let mut w = World::over(records);
    w.members.insert(
        "l1".into(),
        json!({ "members": [
            member(ME, "alice@example.com", "owner"),
            member("u2", "bob@example.com", "editor"),
            member("u3", "carol@example.com", "viewer"),
        ], "invited": [] }),
    );
    w.members.insert(
        "l2".into(),
        json!({ "members": [member(ME, "alice@example.com", "owner")], "invited": [] }),
    );
    for list in ["l1", "l2"] {
        w.event(Event::Screens(ScreensEvent::Show {
            key: ScreenKey::Members { list: list.into() },
        }));
        w.settle();
    }
    w.notes.clear();
    w
}

fn new_in(w: &World, list: Option<&str>, category: Option<&str>) -> Editor {
    w.editor(EditorInput::Start {
        id: None,
        now: NOW,
        list: list.map(Into::into),
        category: category.map(Into::into),
        spot: None,
        given: None,
    })
    .unwrap()
}

/// The new routine a save made: its id and the record.
fn created(w: &mut World, d: Draft) -> (String, LocalRecord) {
    let (call, error) = w.save(d);
    assert_eq!(error, None);
    let Call::RoutineSaved {
        id: Some(id),
        created: true,
        ..
    } = call
    else {
        panic!("{call:?}");
    };
    let r = w.records[&id].clone();
    (id, r)
}

/// The category of routine `id`: the user's own, in their habitPrefs.
fn category_of(w: &World, id: &str) -> Value {
    let key = derive_id_key(&MASTER).unwrap();
    let prefs = record_ids::habit_prefs(key.as_slice(), id).unwrap();
    w.fields(&prefs)["category"].clone()
}

// @feature:habits.in-list @feature:habits.create
#[test]
fn a_new_routine_picks_its_list_and_is_saved_there_with_its_mode() {
    let mut w = household();
    let e = new_in(&w, None, None);
    // Only me, then the lists a routine can go into: not the Inbox or a routine's own list.
    assert!(e.show_list && !e.in_list && !e.shared && !e.show_mode);
    assert_eq!(
        e.lists
            .iter()
            .map(|l| (l.id.as_str(), l.name.as_str(), l.others, l.on))
            .collect::<Vec<_>>(),
        [("l1", "Home", 1, false), ("l2", "Garden", 0, false)]
    );
    // Into Home, shared with Bob: Together · Each of us for Do.
    let home = w.change(
        e.draft,
        EditorChange::List {
            list: Some("l1".into()),
        },
    );
    assert!(home.in_list && home.shared && home.show_mode);
    assert!(home.lists[0].on);
    // A list it can't go into isn't picked.
    let same = w.change(
        home.draft.clone(),
        EditorChange::List {
            list: Some("lr".into()),
        },
    );
    assert_eq!(same.draft.list.as_deref(), Some("l1"));
    let mut each = w
        .change(home.draft, EditorChange::Mode { mode: Mode::Each })
        .draft;
    assert_eq!(each.mode, Mode::Each);
    // Avoid has no mode: together.
    let avoid = w.change(each.clone(), EditorChange::Kind { kind: Kind::Avoid });
    assert!(!avoid.show_mode);
    each.name = "Stretch".into();
    let (_, r) = created(&mut w, each.clone());
    assert_eq!(r.space_id, "l1");
    let f = &r.payload.as_ref().unwrap()["fields"];
    assert_eq!(f["mode"], json!("each"));
    assert_eq!(f["joined"][ME]["fields"]["on"], json!(true));
    // Garden has nobody else: no mode, saved together.
    let garden = w.change(
        each,
        EditorChange::List {
            list: Some("l2".into()),
        },
    );
    assert!(garden.in_list && !garden.shared && !garden.show_mode);
    let (_, r) = created(&mut w, garden.draft.clone());
    assert_eq!(r.space_id, "l2");
    assert_eq!(
        r.payload.as_ref().unwrap()["fields"]["mode"],
        json!("together")
    );
    // Back to Only me: the user's own, no mode.
    let mine = w.change(garden.draft, EditorChange::List { list: None });
    assert!(!mine.in_list && mine.lists.iter().all(|l| !l.on));
    let (_, r) = created(&mut w, mine.draft);
    assert_eq!(r.space_id, ME);
    assert_eq!(r.payload.as_ref().unwrap()["fields"].get("mode"), None);
    // The + of an open list starts there.
    assert!(new_in(&w, Some("l2"), None).in_list);
}

// @feature:habits.categories @feature:habits.create
#[test]
fn the_category_is_hidden_in_a_list_and_kept_only_if_it_exists() {
    let mut w = household();
    // A category's + starts in it.
    let e = new_in(&w, None, Some("cat"));
    assert!(e.show_category);
    assert_eq!(
        e.categories
            .iter()
            .map(|c| (c.id.as_str(), c.name.as_str(), c.on))
            .collect::<Vec<_>>(),
        [("cat", "Health", true)]
    );
    // One that isn't the user's isn't picked; No category is.
    let kept = w.change(
        e.draft.clone(),
        EditorChange::Category {
            category: Some("nope".into()),
        },
    );
    assert_eq!(kept.draft.category.as_deref(), Some("cat"));
    let none = w.change(e.draft.clone(), EditorChange::Category { category: None });
    assert!(none.draft.category.is_none() && none.categories.iter().all(|c| !c.on));
    // Going into a list: categories are the user's own, so none.
    let home = w.change(
        e.draft.clone(),
        EditorChange::List {
            list: Some("l1".into()),
        },
    );
    assert!(!home.show_category);
    let mut d = home.draft;
    d.name = "Sweep".into();
    let (id, _) = created(&mut w, d);
    assert_eq!(category_of(&w, &id), json!(null));
    let mut d = e.draft;
    d.name = "Walk".into();
    let (id, _) = created(&mut w, d);
    assert_eq!(category_of(&w, &id), json!("cat"));
    // A category gone since: none.
    let mut gone = new_in(&w, None, Some("gone")).draft;
    gone.name = "Swim".into();
    let (id, _) = created(&mut w, gone);
    assert_eq!(category_of(&w, &id), json!(null));
    // Without categories there's no row.
    let lone = World::new(&[]);
    assert!(!new_in(&lone, None, None).show_category);
}

/// What the native app asks for a new routine at `spot`, as it writes it, named.
fn new_at(w: &World, spot: &Value) -> Draft {
    let input = json!({ "op": "start", "id": null, "now": NOW, "spot": spot });
    let e = w.editor(serde_json::from_value(input).unwrap()).unwrap();
    // (The shell keeps the draft's JSON as it came and sends it back.)
    let kept = serde_json::to_value(&e.draft).unwrap();
    Draft {
        name: "New".into(),
        ..serde_json::from_value(kept).unwrap()
    }
}

/// The routines on screen, in their order.
fn in_order(w: &World) -> Vec<String> {
    let view = w.core.screens().view();
    view.habits
        .iter()
        .filter_map(|h| h.get("name").and_then(Value::as_str))
        .map(str::to_owned)
        .collect()
}

// @feature:tasks.add-drag-plus @feature:habits.create
#[test]
fn a_new_routine_goes_where_the_plus_was_let_go() {
    let own = |id: &str, name: &str, order: &str| {
        stored(
            id,
            ME,
            "habit",
            &json!({ "name": name, "kind": "build", "order": order, "startDate": "2026-09-01",
                     "goal": { "per": "day", "count": 1 } }),
        )
    };
    let world = || {
        household_and(
            "l1",
            vec![own("walk", "Walk", "a1"), own("read", "Read", "a2")],
        )
    };
    // Beside one: between the two.
    let mut w = world();
    let d = new_at(&w, &json!({ "routine": "read", "before": true }));
    let (_, r) = created(&mut w, d);
    assert_eq!(r.space_id, ME);
    assert_eq!(in_order(&w), ["Bins", "Walk", "New", "Read"]);
    // Beside one in a list: in that list, right before it.
    let mut w = world();
    let d = new_at(&w, &json!({ "routine": "bins", "before": true }));
    assert_eq!(d.list.as_deref(), Some("l1"));
    let (_, r) = created(&mut w, d);
    assert_eq!(r.space_id, "l1");
    assert_eq!(in_order(&w), ["New", "Bins", "Walk", "Read"]);
    // The same on Today: the user's own, at the same place.
    let mut w = world();
    let d = new_at(
        &w,
        &json!({ "routine": "bins", "before": true, "category": "" }),
    );
    let (_, r) = created(&mut w, d);
    assert_eq!(r.space_id, ME);
    assert_eq!(in_order(&w), ["New", "Bins", "Walk", "Read"]);
    // Among a category's, beside the list's one filed there: the user's own, in that category.
    let mut w = world();
    let d = new_at(
        &w,
        &json!({ "routine": "bins", "before": false, "category": "cat" }),
    );
    let (id, r) = created(&mut w, d);
    assert_eq!(r.space_id, ME);
    assert_eq!(category_of(&w, &id), json!("cat"));
    assert_eq!(in_order(&w), ["Bins", "New", "Walk", "Read"]);
    // Beside one in a list made for it, which takes no other: the user's own.
    let mut w = household_and("lr", vec![own("walk", "Walk", "a1")]);
    let d = new_at(&w, &json!({ "routine": "bins", "before": false }));
    let (_, r) = created(&mut w, d);
    assert_eq!(r.space_id, ME);
    assert_eq!(in_order(&w), ["Bins", "New", "Walk"]);
    // Into a category.
    let mut w = world();
    let d = new_at(&w, &json!({ "category": "cat" }));
    let (id, _) = created(&mut w, d);
    assert_eq!(category_of(&w, &id), json!("cat"));
    // Moved elsewhere in the editor: that place isn't its any more, so it's the last.
    let mut w = world();
    let d = new_at(&w, &json!({ "routine": "walk", "before": true }));
    let d = w
        .change(
            d,
            EditorChange::Category {
                category: Some("cat".into()),
            },
        )
        .draft;
    created(&mut w, d);
    assert_eq!(in_order(&w), ["Bins", "Walk", "Read", "New"]);
    // The one it was let go by is gone: the last too.
    let mut w = world();
    let d = new_at(&w, &json!({ "routine": "gone", "before": true }));
    created(&mut w, d);
    assert_eq!(in_order(&w), ["Bins", "Walk", "Read", "New"]);
}

// @feature:habits.chores @feature:habits.in-list
#[test]
fn a_chores_who_in_a_shared_list_takes_turns_with_one_always_in_them() {
    let mut w = household();
    let home = new_in(&w, Some("l1"), None).draft;
    // Do has no Who; a chore in a list shared with someone has.
    let build = w.change(home.clone(), EditorChange::Kind { kind: Kind::Build });
    assert!(!build.show_who && build.who.people.is_empty());
    let chore = w.change(home, EditorChange::Kind { kind: Kind::Chore });
    assert!(chore.show_who && !chore.show_mode);
    assert_eq!(chore.who.mode, WhoMode::Anyone);
    // The user first, then who does routines there (not Carol, who only watches).
    assert_eq!(
        chore
            .who
            .people
            .iter()
            .map(|p| (p.person.id.as_str(), p.person.name.as_str(), p.person.you))
            .collect::<Vec<_>>(),
        [(ME, "alice", true), ("u2", "bob", false)]
    );
    // Taking turns: everyone, until some are switched off; the last one stays on.
    let turns = w.change(
        chore.draft,
        EditorChange::Who {
            mode: WhoMode::Turns,
        },
    );
    assert_eq!(
        turns.draft.who,
        json!({ "mode": "turns", "members": [ME, "u2"] })
    );
    assert!(turns.who.people.iter().all(|p| p.in_turns && !p.fixed));
    let bob = w.change(
        turns.draft,
        EditorChange::Turn {
            person: ME.into(),
            on: false,
        },
    );
    assert_eq!(bob.draft.who, json!({ "mode": "turns", "members": ["u2"] }));
    assert!(bob.who.people[1].fixed && !bob.who.people[0].in_turns);
    let still = w.change(
        bob.draft.clone(),
        EditorChange::Turn {
            person: "u2".into(),
            on: false,
        },
    );
    assert_eq!(still.draft.who, bob.draft.who);
    // One person: none picked yet, the first; then whom the user picks among the list's people.
    let one = w.change(bob.draft, EditorChange::Who { mode: WhoMode::One });
    assert_eq!(one.draft.who, json!({ "mode": "one", "person": ME }));
    let one = w.change(
        one.draft,
        EditorChange::One {
            person: "u2".into(),
        },
    );
    let not = w.change(
        one.draft.clone(),
        EditorChange::One {
            person: "u3".into(),
        },
    );
    assert_eq!(not.draft.who, one.draft.who);
    assert!(one.who.people[1].one && !one.who.people[0].one);
    let mut d = one.draft;
    d.name = "Dishes".into();
    let (_, r) = created(&mut w, d.clone());
    let f = &r.payload.as_ref().unwrap()["fields"];
    assert_eq!(f["who"], json!({ "mode": "one", "person": "u2" }));
    assert_eq!(f["mode"], json!("together"));
    // Saved with only the list's people in it.
    d.who = json!({ "mode": "turns", "members": ["u3", "u2"] });
    let (id, _) = created(&mut w, d.clone());
    assert_eq!(
        w.fields(&id)["who"],
        json!({ "mode": "turns", "members": ["u2"] })
    );
    // Garden has nobody else: no Who, none saved.
    let garden = w.change(
        d,
        EditorChange::List {
            list: Some("l2".into()),
        },
    );
    assert!(!garden.show_who);
    let (id, _) = created(&mut w, garden.draft);
    assert_eq!(w.fields(&id)["who"], json!(null));
}

// @feature:habits.chores @feature:habits.in-list
#[test]
fn editing_shows_no_list_or_mode_and_keeps_the_routines_list() {
    let mut w = household();
    let e = w
        .editor(EditorInput::Start {
            id: Some("bins".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    assert!(!e.creating && !e.show_list && !e.in_list && !e.show_mode);
    assert_eq!(e.draft.list.as_deref(), Some("l1"));
    // Its list's Who, as it is.
    assert!(e.show_who);
    assert_eq!(e.who.mode, WhoMode::Turns);
    assert!(e.who.people.iter().all(|p| p.in_turns));
    // Its list isn't changed here.
    let same = w.change(e.draft.clone(), EditorChange::List { list: None });
    assert_eq!(same.draft.list.as_deref(), Some("l1"));
    let d = w
        .change(
            e.draft,
            EditorChange::Turn {
                person: "u2".into(),
                on: false,
            },
        )
        .draft;
    let (call, error) = w.save(d);
    assert_eq!(error, None);
    assert!(matches!(call, Call::RoutineSaved { created: false, .. }));
    assert_eq!(w.records["bins"].space_id, "l1");
    let f = w.fields("bins");
    assert_eq!(f["who"], json!({ "mode": "turns", "members": [ME] }));
    assert_eq!(f.get("mode"), None);
}

// @feature:habits.chores @feature:habits.move
#[test]
fn an_edits_who_follows_the_routines_list_as_it_is_now() {
    let opened = household();
    let start = EditorInput::Start {
        id: Some("bins".into()),
        now: NOW,
        list: None,
        category: None,
        spot: None,
        given: None,
    };
    let d = opened.editor(start).unwrap().draft;
    assert_eq!(d.list.as_deref(), Some("l1"));
    // Another device moved Bins into Garden, where nobody else is, while the editor was open.
    let mut w = household_with_bins_in("l2");
    let e = w.change(d.clone(), EditorChange::Kind { kind: Kind::Chore });
    assert!(!e.show_who && e.who.people.is_empty());
    // Saved without a Who to show: the chore keeps its own, not trimmed to Home's people.
    let (_, error) = w.save(d);
    assert_eq!(error, None);
    assert_eq!(
        w.fields("bins")["who"],
        json!({ "mode": "turns", "members": [ME, "u2"] })
    );
}

/// The native app's sample of the editor (`src/test/resources/routine-editor.json`, written anew
/// with `UPDATE_FIXTURES=1`): what it asks, the editor it gets, and Save's event and call.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_editor_sample_is_the_cores() {
    let mut w = World::new(&[("p", pages())]);
    let start = EditorInput::Start {
        id: Some("p".into()),
        now: NOW,
        list: None,
        category: None,
        spot: None,
        given: None,
    };
    let opened = w.editor(start.clone()).unwrap();
    let kind = EditorInput::Change {
        draft: Box::new(opened.draft.clone()),
        change: EditorChange::Kind { kind: Kind::Chore },
    };
    let chore = w.editor(kind.clone()).unwrap();
    let custom = EditorInput::Change {
        draft: Box::new(chore.draft.clone()),
        change: EditorChange::Preset {
            id: "custom".into(),
        },
    };
    let customised = w.editor(custom.clone()).unwrap();
    let new = w
        .editor(EditorInput::Start {
            id: None,
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap();
    let save = Event::Routine(RoutineEvent::Save {
        draft: Box::new(customised.draft.clone()),
        now: NOW,
    });
    let (call, _) = w.save(customised.draft.clone());
    // The icon, colour and reminders, on the new routine.
    let look_changes = [
        EditorChange::Lucide {
            name: "dumbbell".into(),
        },
        EditorChange::CustomColor,
        EditorChange::AddReminder {
            time: "07:30".into(),
        },
    ];
    let mut look_inputs = Vec::new();
    let mut look_editors = Vec::new();
    let mut d = new.draft.clone();
    for change in look_changes {
        let input = EditorInput::Change {
            draft: Box::new(d),
            change,
        };
        let e = w.editor(input.clone()).unwrap();
        d = e.draft.clone();
        look_inputs.push(input);
        look_editors.push(e);
    }
    // A new routine in a list shared with Bob: a chore, taking turns without the user.
    let mut h = household();
    let place_start = EditorInput::Start {
        id: None,
        now: NOW,
        list: Some("l1".into()),
        category: None,
        spot: None,
        given: None,
    };
    let placed = h.editor(place_start.clone()).unwrap();
    let place_changes = [
        EditorChange::Kind { kind: Kind::Chore },
        EditorChange::Who {
            mode: WhoMode::Turns,
        },
        EditorChange::Turn {
            person: ME.into(),
            on: false,
        },
    ];
    let mut place_inputs = Vec::new();
    let mut place_editors = vec![placed.clone()];
    let mut d = placed.draft;
    for change in place_changes {
        let input = EditorInput::Change {
            draft: Box::new(d),
            change,
        };
        let e = h.editor(input.clone()).unwrap();
        d = e.draft.clone();
        place_inputs.push(input);
        place_editors.push(e);
    }
    d.name = "Bins".into();
    let place_save = Event::Routine(RoutineEvent::Save {
        draft: Box::new(d.clone()),
        now: NOW,
    });
    let (place_call, _) = h.save(d);
    let json = serde_json::to_string_pretty(&json!({
        "inputs": [start, kind, custom],
        "editors": [opened, chore, customised, new],
        "lookInputs": look_inputs,
        "lookEditors": look_editors,
        "save": save,
        "call": call,
        "placeStart": place_start,
        "placeInputs": place_inputs,
        "placeEditors": place_editors,
        "placeSave": place_save,
        "placeCall": place_call,
    }))
    .unwrap()
        + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-editor.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

// Sharing a routine with people ------------------------------------------------------------

/// Someone with an account: their id, address and keys (from a master key of their own).
fn account(id: &str, email: &str, seed: u8) -> Value {
    let master = [seed; 32];
    let identity = ensydo_kernel::keys::derive_identity(&master).unwrap();
    let kem = ensydo_kernel::pq::derive_kem_identity(&master).unwrap();
    json!({
        "id": id, "email": email,
        "publicKey": identity.public_key, "kemPublicKey": kem.public_key,
    })
}

/// `account` as a member of a list with `role`.
fn in_list(account: &Value, role: &str) -> Value {
    let mut m = account.clone();
    m["role"] = json!(role);
    m
}

/// The server a routine's Share talks to: sync accepts every push, the API answers from what
/// it's given and notes what it's sent.
#[derive(Default)]
struct Server {
    /// No answer at all.
    offline: bool,
    /// Paths (their start) that answer 503.
    refused: Vec<String>,
    /// The accounts, by address.
    accounts: BTreeMap<String, Value>,
    /// Each list's members besides the user, and who's invited.
    people: BTreeMap<String, (Vec<Value>, Vec<Value>)>,
    /// Each list's role and head count, as a pull lists them.
    spaces: BTreeMap<String, (String, u32)>,
    /// Spaces a push brought.
    pushed: std::collections::BTreeSet<String>,
    seq: u64,
    /// Invitations sent: the list and the body.
    shares: Vec<(String, Value)>,
    /// Invitations by email: the list and the body.
    pending: Vec<(String, Value)>,
    /// Roles set and people removed: the method, the path and the body.
    changed: Vec<(Method, String, Value)>,
    /// It can't invite by email (open sign-up without SMTP).
    no_mail: bool,
    /// It notes what an address invited by email may do (TZUZD20X); one from before doesn't.
    notes_roles: bool,
    /// The user's agents (`GET /agents`): each one's id and public key.
    agents: Vec<Value>,
}

impl Server {
    fn serve(&mut self, op: &ServerOp) -> Answer {
        use ensydo_types::protocol::{Accepted, PullResponse, PushRequest, PushResponse};
        let ServerOp::Fetch {
            method, path, body, ..
        } = op
        else {
            panic!("not a fetch: {op:?}")
        };
        if self.offline {
            return Answer::Failed {
                message: "offline".into(),
            };
        }
        if self.refused.iter().any(|r| path.starts_with(r.as_str())) {
            return Answer::Response {
                status: 503,
                body: b"{}".to_vec(),
            };
        }
        let ok = |v: Value| Answer::Response {
            status: 200,
            body: serde_json::to_vec(&v).unwrap(),
        };
        let wire = |v: &dyn Fn() -> Vec<u8>| Answer::Response {
            status: 200,
            body: v(),
        };
        let sent = || serde_json::from_slice::<Value>(body).unwrap_or(Value::Null);
        match path.as_str() {
            "/sync/push" => {
                let request: PushRequest = ensydo_types::wire::decode_wire(body).unwrap();
                let mut accepted = Vec::new();
                for r in &request.records {
                    self.seq += 1;
                    self.pushed.insert(r.space_id.clone());
                    accepted.push(Accepted {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        seq: self.seq,
                    });
                }
                let response = PushResponse {
                    accepted,
                    conflicts: vec![],
                    purged: vec![],
                    deleted_spaces: vec![],
                    refused: None,
                    full: None,
                    paused: None,
                };
                return wire(&|| ensydo_types::wire::encode_wire(&response).unwrap());
            }
            "/sync/pull" => {
                let mut spaces =
                    vec![json!({ "id": ME, "kind": "personal", "role": "owner", "members": 1 })];
                let ids: std::collections::BTreeSet<&String> = self
                    .pushed
                    .iter()
                    .chain(self.spaces.keys())
                    .filter(|s| *s != ME)
                    .collect();
                for id in ids {
                    let (role, n) = self.spaces.get(id).cloned().unwrap_or(("owner".into(), 1));
                    spaces.push(json!({ "id": id, "kind": "list", "role": role, "members": n }));
                }
                let response = PullResponse {
                    pushed: Vec::new(),
                    spaces: serde_json::from_value(json!(spaces)).unwrap(),
                    records: vec![],
                    purged: vec![],
                    cursors: ensydo_types::js::Record(vec![]),
                    more: false,
                    epoch: Some("e1".into()),
                    restart: None,
                    shares: None,
                    identity: None,
                    trash: None,
                };
                return wire(&|| ensydo_types::wire::encode_wire(&response).unwrap());
            }
            "/instance" => return ok(json!({ "discovery": true })),
            "/shares" => return ok(json!({ "shares": [], "requests": [] })),
            "/agents" if *method == Method::Post => {
                let mut agent = sent();
                agent["id"] = json!(format!("agent{}", self.agents.len() + 1));
                self.agents.push(agent.clone());
                return ok(json!({ "id": agent["id"] }));
            }
            "/agents" => return ok(json!({ "agents": self.agents })),
            _ => {}
        }
        if let Some(email) = path.strip_prefix("/users?email=") {
            let email = email.replace("%40", "@");
            return match self.accounts.get(&email) {
                Some(user) => ok(user.clone()),
                None => Answer::Response {
                    status: 404,
                    body: b"{}".to_vec(),
                },
            };
        }
        let rest = path
            .strip_prefix("/spaces/")
            .unwrap_or_else(|| panic!("{path}"));
        let (list, what) = rest.split_once('/').unwrap();
        match (method, what) {
            (Method::Get, "members") => {
                let me = account(ME, "me@example.com", 0x5c);
                let (members, invited) = self.people.get(list).cloned().unwrap_or_default();
                let members: Vec<Value> = std::iter::once(in_list(&me, "owner"))
                    .chain(members)
                    .collect();
                let pending: Vec<Value> = self
                    .pending
                    .iter()
                    .enumerate()
                    .filter(|(_, (l, _))| l == list)
                    .map(|(i, (_, p))| {
                        json!({ "id": format!("p{i}"), "email": p["email"],
                        "via": "email", "invitedBy": ME })
                    })
                    .collect();
                ok(json!({ "members": members, "invited": invited, "pending": pending }))
            }
            (Method::Post, "shares") => {
                self.shares.push((list.to_owned(), sent()));
                ok(json!({}))
            }
            (Method::Post, "pending") if self.no_mail => Answer::Response {
                status: 409,
                body: serde_json::to_vec(&json!({ "error": "no_mail" })).unwrap(),
            },
            (Method::Post, "pending") => {
                self.pending.push((list.to_owned(), sent()));
                if self.notes_roles && sent()["role"] == "viewer" {
                    return ok(json!({ "via": "email", "role": "viewer" }));
                }
                ok(json!({ "via": "email" }))
            }
            (Method::Delete, w) if w.starts_with("pending/p") => {
                let i: usize = w.trim_start_matches("pending/p").parse().unwrap();
                self.pending.remove(i);
                ok(json!({}))
            }
            (Method::Put | Method::Delete, w) if w.starts_with("members/") => {
                self.changed.push((*method, path.clone(), sent()));
                ok(json!({}))
            }
            _ => panic!("not served here: {method:?} {path}"),
        }
    }
}

fn pick(id: &str) -> Pick {
    Pick {
        id: Some(id.into()),
        ..Pick::default()
    }
}

fn watcher(id: &str) -> Pick {
    Pick {
        watches: true,
        ..pick(id)
    }
}

fn address(email: &str) -> Pick {
    Pick {
        email: Some(email.into()),
        ..Pick::default()
    }
}

impl World {
    /// The server for a routine's Share, with these lists' people (members besides the user),
    /// which the last pull listed as the user's with everyone in them.
    fn serving(&mut self, lists: &[(&str, Vec<Value>)]) {
        let mut server = Server::default();
        let mut pulled = Vec::new();
        for (list, people) in lists {
            let n = u32::try_from(people.len()).unwrap() + 1;
            server
                .people
                .insert((*list).to_owned(), (people.clone(), vec![]));
            server
                .spaces
                .insert((*list).to_owned(), ("owner".into(), n));
            pulled.push(((*list).to_owned(), n));
        }
        for p in lists.iter().flat_map(|(_, people)| people) {
            server
                .accounts
                .insert(p["email"].as_str().unwrap().to_owned(), p.clone());
        }
        self.server = Some(server);
        let pulled: Vec<(&str, &str, u32)> = pulled
            .iter()
            .map(|(l, n)| (l.as_str(), "owner", *n))
            .collect();
        self.pulled(&pulled);
    }

    fn server(&mut self) -> &mut Server {
        self.server.as_mut().unwrap()
    }

    /// Routine `id`'s Share sheet with these picks and mode, once the people are asked.
    fn share_sheet(
        &mut self,
        id: &str,
        picks: Option<Vec<Pick>>,
        mode: Option<&str>,
    ) -> RoutineShare {
        let key = ScreenKey::RoutineShare {
            id: id.into(),
            picks,
            mode: mode.map(str::to_owned),
        };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        match self.core.screen(&key) {
            Some(Screen::RoutineShare(m)) => (**m).clone(),
            other => panic!("no Share sheet: {other:?}"),
        }
    }

    /// The event Share sends.
    fn share_event(id: &str, picks: Vec<Pick>, mode: &str, widen: bool) -> Event {
        Event::Routine(RoutineEvent::Share {
            id: id.into(),
            picks,
            mode: mode.into(),
            widen,
            locale: None,
            local: false,
            now: NOW,
        })
    }

    /// Shares routine `id` as the sheet's Share does; the call the shell is told and its error.
    fn share(
        &mut self,
        id: &str,
        picks: Vec<Pick>,
        mode: &str,
        widen: bool,
    ) -> (Call, Option<String>) {
        self.notes.clear();
        self.event(Self::share_event(id, picks, mode, widen));
        self.settle();
        let mut done = std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done {
                    call: call @ Call::RoutineShared { .. },
                    error,
                } => Some((call, error)),
                _ => None,
            });
        let d = done.next().unwrap();
        assert_eq!(done.next(), None);
        d
    }

    /// The event the shell sends when the user says yes to one of Share's asks.
    fn answer_event(ask: ShareAsk) -> Event {
        Event::Routine(RoutineEvent::Answer {
            ask,
            locale: None,
            now: NOW,
        })
    }

    /// Answers one of Share's asks yes; the call the shell is told.
    fn answer_call(&mut self, ask: ShareAsk) -> Call {
        self.notes.clear();
        self.event(Self::answer_event(ask));
        self.settle();
        let mut done = std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done {
                    call: call @ Call::RoutineAnswered { .. },
                    error: None,
                } => Some(call),
                _ => None,
            });
        let d = done.next().unwrap();
        assert_eq!(done.next(), None);
        d
    }

    /// Answers one of Share's asks yes; how the invitation went, its toast and its asks.
    fn answer(&mut self, ask: ShareAsk) -> (Invitee, Option<ShareToast>, Vec<ShareAsk>) {
        match self.answer_call(ask) {
            Call::RoutineAnswered { invite, end, .. } => (invite, end.toast, end.asks),
            other => panic!("not answered: {other:?}"),
        }
    }

    /// The ids of the routines in `space`.
    fn routines_in(&self, space: &str) -> Vec<String> {
        self.records
            .values()
            .filter(|r| {
                r.space_id == space && r.payload.as_ref().is_some_and(|p| p["type"] == "habit")
            })
            .map(|r| r.id.clone())
            .collect()
    }
}

/// The outcomes of a share's invitations, by person.
fn outcomes(call: &Call) -> Vec<(String, SharingOutcome)> {
    match call {
        Call::RoutineShared { invites, .. } => invites
            .iter()
            .map(|i| (i.person.clone(), i.outcome.clone()))
            .collect(),
        other => panic!("not shared: {other:?}"),
    }
}

/// What a share's call says to toast and ask.
fn end(call: &Call) -> (Option<&ShareToast>, &[ShareAsk]) {
    match call {
        Call::RoutineShared { end, .. } => (end.toast.as_ref(), end.asks.as_slice()),
        other => panic!("not shared: {other:?}"),
    }
}

/// The routine Read in the user's own, and Family with Sam (who edits) and Kim (who watches).
fn family() -> (World, String) {
    let mut w = World::new(&[("h", plain())]);
    let family = w.list("Family");
    let sam = account("sam", "sam@example.com", 0x11);
    let kim = account("kim", "kim@example.com", 0x22);
    w.serving(&[(
        &family,
        vec![in_list(&sam, "editor"), in_list(&kim, "viewer")],
    )]);
    (w, family)
}

// @feature:habits.share
#[test]
fn a_routine_of_the_user_alone_gets_a_list_of_its_own_with_whoever_is_picked() {
    let (mut w, family) = family();
    // As it opens: everyone the user shares a list with, nobody ticked, nothing to do.
    let sheet = w.share_sheet("h", None, None);
    assert!(sheet.ready && !sheet.can_share && !sheet.in_list && !sheet.shared);
    assert_eq!(sheet.plan, SharePlan::None);
    assert_eq!(sheet.action, ShareAction::Share);
    // Only me: it opens With people, nothing picked.
    assert_eq!(sheet.opens, Way::People);
    assert!(sheet.picks.is_empty() && sheet.by_email.is_empty());
    // Ticking someone puts their pick in.
    assert_eq!(sheet.people[0].pick, pick("sam"));
    assert_eq!(
        sheet
            .people
            .iter()
            .map(|p| (p.id.as_str(), p.name.as_str(), p.ticked, p.in_list))
            .collect::<Vec<_>>(),
        [("sam", "sam", false, false), ("kim", "kim", false, false)]
    );
    // Sam only watches; someone new by their address.
    let picks = vec![watcher("sam"), address("New@Example.com")];
    let sheet = w.share_sheet("h", Some(picks.clone()), None);
    assert_eq!(
        sheet.plan,
        SharePlan::New {
            people: vec!["sam".into(), "email:new@example.com".into()],
        }
    );
    assert_eq!(sheet.widen, None);
    assert!(sheet.can_share && sheet.in_list);
    assert_eq!(
        sheet.action,
        ShareAction::ShareWith {
            count: 2,
            name: None
        }
    );
    let new = sheet.people.last().unwrap();
    assert_eq!(
        (new.id.as_str(), new.name.as_str(), new.ticked, new.by_email),
        ("email:new@example.com", "new@example.com", true, true)
    );
    assert!(sheet.people[0].watches);
    // The picks as the core has them (the address in lower case): what changes start from.
    assert_eq!(sheet.picks, [watcher("sam"), address("new@example.com")]);
    assert_eq!(
        (sheet.people[0].pick.clone(), new.pick.clone()),
        (watcher("sam"), address("new@example.com"))
    );
    assert_eq!(sheet.by_email, ["new@example.com"]);
    // Share: the list made for it, the routine moved there, then the invitations.
    let (call, error) = w.share("h", picks, "each", false);
    assert_eq!(error, None);
    let Call::RoutineShared {
        moved: Some(moved),
        list: Some(made),
        list_name,
        written,
        widen: false,
        ..
    } = &call
    else {
        panic!("not shared: {call:?}")
    };
    assert_eq!(list_name.as_deref(), Some("Read"));
    assert!(written.contains(made) && written.contains(moved));
    // Everyone invited, by the names the sheet showed; nothing to ask.
    assert_eq!(
        end(&call),
        (
            Some(&ShareToast::Invited {
                names: vec!["sam".into(), "new@example.com".into()],
                list_name: "Read".into(),
            }),
            &[][..]
        )
    );
    let f = w.fields(made);
    assert_eq!(
        (f["name"].clone(), f["forRoutine"].clone()),
        (json!("Read"), json!(true))
    );
    assert_eq!(w.routines_in(made), std::slice::from_ref(moved));
    assert_eq!(w.fields(moved)["mode"], json!("each"));
    assert_ne!(made, &family);
    assert!(matches!(
        outcomes(&call).as_slice(),
        [
            (sam, SharingOutcome::Invited { user_id }),
            (new, SharingOutcome::InvitedByEmail { .. }),
        ] if sam == "sam" && user_id == "sam" && new == "email:new@example.com"
    ));
    // Sam to watch only; the address noted, so the list's keys reach them once they join.
    let server = w.server();
    assert_eq!(server.shares.len(), 1);
    assert_eq!(server.shares[0].0, *made);
    assert_eq!(
        (
            server.shares[0].1["to"].clone(),
            server.shares[0].1["role"].clone()
        ),
        (json!("sam"), json!("viewer"))
    );
    assert_eq!(server.pending.len(), 1);
    assert_eq!(server.pending[0].1["email"], "new@example.com");
    assert!(w.records.values().any(|r| {
        r.payload
            .as_ref()
            .is_some_and(|p| p["type"] == "invited" && p["fields"]["email"] == "new@example.com")
    }));
}

// @feature:habits.share
#[test]
fn offline_the_routine_still_moves_and_the_invitations_say_they_failed() {
    let mut w = World::new(&[("h", plain())]);
    w.server = Some(Server {
        offline: true,
        ..Server::default()
    });
    let picks = vec![address("new@example.com")];
    // Only me: nobody's people needed; someone new by address.
    let sheet = w.share_sheet("h", Some(picks.clone()), None);
    assert!(sheet.ready && sheet.can_share);
    let (call, error) = w.share("h", picks, "together", false);
    assert_eq!(error, None);
    let Call::RoutineShared {
        moved: Some(moved),
        list: Some(made),
        ..
    } = &call
    else {
        panic!("not shared: {call:?}")
    };
    assert_eq!(w.routines_in(made), std::slice::from_ref(moved));
    assert!(!w.records.contains_key("h"));
    assert!(matches!(
        outcomes(&call).as_slice(),
        [(_, SharingOutcome::Failed(_))]
    ));
    assert_eq!(end(&call).0, Some(&ShareToast::Failed));
}

// @feature:habits.share
#[test]
fn someone_added_to_a_list_it_is_in_moves_it_out_or_joins_all_of_the_list() {
    let mut w = World::new(&[("h", plain())]);
    let garden = w.list("Garden");
    let there = w.moved("h", Some(&garden), "together");
    let alex = account("alex", "alex@example.com", 0x33);
    let sam = account("sam", "sam@example.com", 0x11);
    let club = w.list("Club");
    w.serving(&[
        (&garden, vec![in_list(&alex, "editor")]),
        (&club, vec![in_list(&sam, "editor")]),
    ]);
    // As it opens: Garden's people ticked, marked with its name, then the others.
    let sheet = w.share_sheet(&there, None, None);
    assert!(sheet.ready && sheet.shared && !sheet.own_list);
    assert_eq!(sheet.via.as_deref(), Some("Garden"));
    // In one of the user's lists: it opens In a list.
    assert_eq!(sheet.opens, Way::List);
    assert_eq!(sheet.picks, [pick("alex")]);
    assert_eq!(
        sheet
            .people
            .iter()
            .map(|p| (p.id.as_str(), p.ticked, p.in_list))
            .collect::<Vec<_>>(),
        [("alex", true, true), ("sam", false, false)]
    );
    let picks = vec![pick("alex"), pick("sam")];
    let sheet = w.share_sheet(&there, Some(picks.clone()), None);
    assert_eq!(
        sheet.plan,
        SharePlan::New {
            people: vec!["alex".into(), "sam".into()]
        }
    );
    assert_eq!(
        sheet.widen,
        Some(WidenOffer {
            list: garden.clone(),
            list_name: "Garden".into(),
            add: vec!["sam".into()],
            names: vec!["sam".into()],
        })
    );
    // All of Garden instead: it stays, Sam joins Garden.
    let (call, error) = w.share(&there, picks, "together", true);
    assert_eq!(error, None);
    assert!(
        matches!(&call, Call::RoutineShared { widen: true, list: Some(l), .. } if *l == garden),
        "{call:?}"
    );
    assert_eq!(
        end(&call).0,
        Some(&ShareToast::Invited {
            names: vec!["sam".into()],
            list_name: "Garden".into(),
        })
    );
    assert_eq!(w.routines_in(&garden).len(), 1);
    assert!(matches!(
        outcomes(&call).as_slice(),
        [(sam, SharingOutcome::Invited { .. })] if sam == "sam"
    ));
    assert_eq!(w.server().shares[0].0, garden);
    // Nobody left: back to Only me.
    let now_there = w.routines_in(&garden)[0].clone();
    let sheet = w.share_sheet(&now_there, Some(vec![]), None);
    assert_eq!(sheet.plan, SharePlan::Move { list_id: None });
    assert_eq!(
        sheet.action,
        ShareAction::MoveTo {
            list: None,
            list_name: None
        }
    );
    let (call, error) = w.share(&now_there, vec![], "together", false);
    assert_eq!(error, None);
    assert!(
        matches!(&call, Call::RoutineShared { list: None, .. }),
        "{call:?}"
    );
    // It moved: "“Read” is only yours again".
    assert_eq!(
        end(&call).0,
        Some(&ShareToast::Moved {
            name: "Read".into(),
            list_name: None,
        })
    );
    assert!(w.routines_in(&garden).is_empty());
    assert_eq!(w.routines_in(ME).len(), 1);
    assert_eq!(w.server().shares.len(), 1, "nobody else invited");
}

// @feature:habits.share
#[test]
fn the_sheet_says_what_share_does_as_the_web_does() {
    let s = |v: &[&str]| v.iter().map(|x| (*x).to_owned()).collect::<Vec<_>>();
    // The user's alone: who'll see it, the check-ins that stay theirs; who only watches, apart.
    let (mut w, _) = family();
    let sheet = w.share_sheet("h", None, None);
    assert!(sheet.note.is_empty() && sheet.watch_note.is_empty());
    let sheet = w.share_sheet("h", Some(vec![watcher("sam"), pick("kim")]), None);
    assert_eq!(
        sheet.note,
        [NotePart::Sees { names: s(&["kim"]) }, NotePart::Yours]
    );
    assert_eq!(
        sheet.watch_note,
        [NotePart::Watch {
            names: s(&["sam"]),
            name: "Read".into()
        }]
    );
    // Only watchers: "yours" goes with what they'll see.
    let sheet = w.share_sheet("h", Some(vec![watcher("sam")]), None);
    assert!(sheet.note.is_empty());
    assert_eq!(
        sheet.watch_note,
        [
            NotePart::Watch {
                names: s(&["sam"]),
                name: "Read".into()
            },
            NotePart::Yours
        ]
    );
    // In Garden with Alex: someone new moves it out into its own list, said by name.
    let mut w = World::new(&[("h", plain())]);
    let garden = w.list("Garden");
    let there = w.moved("h", Some(&garden), "together");
    let alex = account("alex", "alex@example.com", 0x33);
    let sam = account("sam", "sam@example.com", 0x11);
    let club = w.list("Club");
    w.serving(&[
        (&garden, vec![in_list(&alex, "editor")]),
        (&club, vec![in_list(&sam, "editor")]),
    ]);
    assert!(w.share_sheet(&there, None, None).note.is_empty());
    let sheet = w.share_sheet(&there, Some(vec![pick("alex"), pick("sam")]), None);
    assert_eq!(
        sheet.note,
        [
            NotePart::NotInOne {
                name: "sam".into(),
                list: "Garden".into()
            },
            NotePart::OwnList {
                name: "Read".into(),
                names: s(&["alex", "sam"]),
                list: "Garden".into()
            }
        ]
    );
    // Alex left out for Sam: Alex loses it, it leaves Garden.
    let sheet = w.share_sheet(&there, Some(vec![pick("sam")]), None);
    assert_eq!(
        sheet.note,
        [
            NotePart::Loses {
                names: s(&["alex"]),
                name: "Read".into()
            },
            NotePart::Leaves {
                list: "Garden".into(),
                names: s(&["sam"])
            }
        ]
    );
    // Alex only watches now: that's for all of Garden, so it moves.
    let sheet = w.share_sheet(&there, Some(vec![watcher("alex")]), None);
    assert_eq!(
        sheet.note,
        [NotePart::RoleMoves {
            name: "Read".into(),
            names: s(&["alex"]),
            list: "Garden".into()
        }]
    );
    // Nobody: back to Only me (`habit_move_out`).
    let sheet = w.share_sheet(&there, Some(vec![]), None);
    assert_eq!(
        sheet.note,
        [
            NotePart::Loses {
                names: s(&["alex"]),
                name: "Read".into()
            },
            NotePart::Out
        ]
    );
    // Its own list: who's taken out, who does it now; who only watches apart.
    let mut w = World::new(&[("h", plain())]);
    let own = w.list("Read");
    let there = w.moved("h", Some(&own), "together");
    w.mark_for_routine(&own);
    let sam = account("sam", "sam@example.com", 0x11);
    let kim = account("kim", "kim@example.com", 0x22);
    w.serving(&[(&own, vec![in_list(&sam, "viewer"), in_list(&kim, "viewer")])]);
    let sheet = w.share_sheet(&there, Some(vec![pick("sam")]), None);
    assert_eq!(
        sheet.note,
        [
            NotePart::Loses {
                names: s(&["kim"]),
                name: "Read".into()
            },
            NotePart::DoesNow { names: s(&["sam"]) }
        ]
    );
    assert!(sheet.watch_note.is_empty());
}

// @feature:habits.share
#[test]
fn only_its_mode_changing_moves_nothing_and_toasts_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let garden = w.list("Garden");
    let there = w.moved("h", Some(&garden), "together");
    let alex = account("alex", "alex@example.com", 0x33);
    w.serving(&[(&garden, vec![in_list(&alex, "editor")])]);
    let sheet = w.share_sheet(&there, None, Some("each"));
    assert_eq!(
        sheet.plan,
        SharePlan::Move {
            list_id: Some(garden.clone())
        }
    );
    assert_eq!(sheet.action, ShareAction::Save);
    let (call, error) = w.share(&there, sheet.picks, "each", false);
    assert_eq!(error, None);
    assert!(
        matches!(&call, Call::RoutineShared { list: Some(l), .. } if *l == garden),
        "{call:?}"
    );
    assert_eq!(end(&call).0, None);
    let now_there = w.routines_in(&garden);
    assert_eq!(now_there.len(), 1);
    assert_eq!(w.fields(&now_there[0])["mode"], json!("each"));
}

// @feature:habits.share
#[test]
fn the_people_of_its_own_list_change_in_place() {
    let mut w = World::new(&[("h", plain())]);
    let own = w.list("Read");
    let there = w.moved("h", Some(&own), "together");
    w.mark_for_routine(&own);
    let sam = account("sam", "sam@example.com", 0x11);
    let kim = account("kim", "kim@example.com", 0x22);
    w.serving(&[(&own, vec![in_list(&sam, "editor"), in_list(&kim, "viewer")])]);
    let sheet = w.share_sheet(&there, None, None);
    assert!(sheet.own_list && sheet.shared);
    assert_eq!(sheet.via, None, "a list made for it isn't named");
    // A list made for it isn't one of the user's lists: With people.
    assert_eq!(sheet.opens, Way::People);
    assert_eq!(
        sheet
            .people
            .iter()
            .map(|p| (p.id.as_str(), p.ticked, p.watches))
            .collect::<Vec<_>>(),
        [("sam", true, false), ("kim", true, true)]
    );
    // Sam only watches now, Kim does it too: their roles change, nobody moves.
    let picks = vec![watcher("sam"), pick("kim")];
    let sheet = w.share_sheet(&there, Some(picks.clone()), None);
    assert_eq!(sheet.action, ShareAction::Save);
    let (call, error) = w.share(&there, picks, "together", false);
    assert_eq!(error, None);
    let Call::RoutineShared { changes, moved, .. } = &call else {
        panic!("not shared: {call:?}")
    };
    assert_eq!(moved.as_deref(), Some(there.as_str()));
    // Only roles changed: nothing to toast.
    assert_eq!(end(&call).0, None);
    assert_eq!(
        changes
            .iter()
            .map(|c| (c.person.as_str(), c.role, c.outcome.clone()))
            .collect::<Vec<_>>(),
        [
            ("sam", Some(Role::Viewer), SharingOutcome::RoleSet),
            ("kim", Some(Role::Editor), SharingOutcome::RoleSet),
        ]
    );
    assert_eq!(
        w.server()
            .changed
            .iter()
            .map(|(m, p, b)| (
                *m,
                p.rsplit('/').next().unwrap().to_owned(),
                b["role"].clone()
            ))
            .collect::<Vec<_>>(),
        [
            (Method::Put, "sam".to_owned(), json!("viewer")),
            (Method::Put, "kim".to_owned(), json!("editor")),
        ]
    );
    // Kim taken out while the server refuses: it says so, and nobody new is invited after.
    w.server()
        .refused
        .push(format!("/spaces/{own}/members/kim"));
    let picks = vec![pick("sam"), address("new@example.com")];
    let sheet = w.share_sheet(&there, Some(picks.clone()), None);
    assert_eq!(
        sheet.plan,
        SharePlan::Members {
            list_id: own.clone(),
            add: vec!["email:new@example.com".into()],
            remove: vec!["kim".into()],
            roles: vec![],
        }
    );
    let (call, error) = w.share(&there, picks, "together", false);
    assert!(error.is_some());
    let Call::RoutineShared {
        changes, invites, ..
    } = &call
    else {
        panic!("not shared: {call:?}")
    };
    assert!(matches!(
        changes.as_slice(),
        [c] if c.person == "kim" && c.role.is_none() && matches!(c.outcome, SharingOutcome::Failed(_))
    ));
    assert!(invites.is_empty());
    assert!(w.server().pending.is_empty());
    assert_eq!(w.routines_in(&own), [there]);
}

// @feature:habits.share
#[test]
fn a_share_that_cant_be_carried_out_writes_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let garden = w.list("Garden");
    let there = w.moved("h", Some(&garden), "together");
    w.server = Some(Server {
        offline: true,
        ..Server::default()
    });
    w.pulled(&[(&garden, "owner", 2)]);
    // Who's in Garden isn't known (offline): not ready.
    let sheet = w.share_sheet(&there, Some(vec![address("new@example.com")]), None);
    assert!(!sheet.ready && !sheet.can_share);
    let before = w.records.clone();
    let (call, error) = w.share(&there, vec![address("new@example.com")], "together", false);
    assert_eq!(error.as_deref(), Some("its list's people aren't known yet"));
    assert!(matches!(call, Call::RoutineShared { moved: None, .. }));
    assert_eq!(w.records, before);
    // Nothing to do, no such mode, no such routine.
    let mut w = World::new(&[("h", plain())]);
    assert_eq!(
        w.share("h", vec![], "together", false).1.as_deref(),
        Some("nothing to share")
    );
    assert_eq!(
        w.share("h", vec![address("a@b.c")], "both", false)
            .1
            .as_deref(),
        Some("no such mode")
    );
    assert_eq!(
        w.share("x", vec![address("a@b.c")], "each", false)
            .1
            .as_deref(),
        Some("no such routine")
    );
    assert_eq!(
        w.share("h", vec![address("a@b.c")], "each", true)
            .1
            .as_deref(),
        Some("adding to all of its list isn't offered")
    );
}

// @feature:habits.share
#[test]
fn without_an_account_a_share_writes_nothing() {
    let (mut w, _) = family();
    w.share_sheet("h", Some(vec![pick("sam")]), None);
    let before = w.records.clone();
    w.notes.clear();
    w.event(Event::Routine(RoutineEvent::Share {
        id: "h".into(),
        picks: vec![pick("sam")],
        mode: "together".into(),
        widen: false,
        locale: None,
        local: true,
        now: NOW,
    }));
    w.settle();
    let errors: Vec<_> = std::mem::take(&mut w.notes)
        .into_iter()
        .filter_map(|n| match n {
            SyncOp::Done {
                call: Call::RoutineShared { moved: None, .. },
                error,
            } => Some(error),
            _ => None,
        })
        .collect();
    assert_eq!(errors, [Some("no account".to_owned())]);
    // No list made for it, no move, nothing sent.
    assert_eq!(w.records, before);
    assert!(w.server().shares.is_empty());
}

// @feature:habits.share
#[test]
fn someone_picked_is_invited_as_the_account_the_lists_know() {
    let (mut w, _) = family();
    w.share_sheet("h", None, None);
    // Sam's address now finds another account: Sam is invited with the keys the lists know.
    let other = account("other", "sam@example.com", 0x55);
    w.server().accounts.insert("sam@example.com".into(), other);
    let (call, error) = w.share("h", vec![pick("sam")], "together", false);
    assert_eq!(error, None);
    assert!(
        matches!(
            outcomes(&call).as_slice(),
            [(_, SharingOutcome::Invited { user_id })] if user_id == "sam"
        ),
        "{call:?}"
    );
    assert_eq!(w.server().shares.len(), 1);
    assert_eq!(w.server().shares[0].1["to"], "sam");
}

// @feature:habits.share
#[test]
fn an_address_picked_by_its_id_is_invited_by_email() {
    let (mut w, _) = family();
    let (call, error) = w.share("h", vec![pick("email:new@example.com")], "together", false);
    assert_eq!(error, None);
    assert!(
        matches!(
            outcomes(&call).as_slice(),
            [(new, SharingOutcome::InvitedByEmail { .. })] if new == "email:new@example.com"
        ),
        "{call:?}"
    );
    assert_eq!(w.server().pending.len(), 1);
}

// @feature:habits.share
#[test]
fn a_changed_key_is_reported_and_sent_again_once_trusted() {
    let (mut w, _) = family();
    // Sam is known once the sheet is shown (it asks for the lists' people).
    assert_eq!(
        w.share("h", vec![pick("sam")], "together", false)
            .1
            .as_deref(),
        Some("someone picked isn't known")
    );
    w.share_sheet("h", None, None);
    let (call, _) = w.share("h", vec![pick("sam")], "together", false);
    assert!(
        matches!(
            outcomes(&call).as_slice(),
            [(_, SharingOutcome::Invited { .. })]
        ),
        "{call:?}"
    );
    // Sam reset their keys since: the next routine's invitation asks first.
    let fresh = account("sam", "sam@example.com", 0x44);
    w.server().accounts.insert("sam@example.com".into(), fresh);
    w.records
        .insert("p".into(), stored("p", ME, "habit", &pages()));
    w.restart();
    w.share_sheet("p", None, None);
    let (call, error) = w.share("p", vec![pick("sam")], "together", false);
    assert_eq!(error, None);
    let Call::RoutineShared {
        list: Some(made),
        invites,
        ..
    } = &call
    else {
        panic!("not shared: {call:?}")
    };
    let [invitee] = invites.as_slice() else {
        panic!("{invites:?}")
    };
    let SharingOutcome::KeyChanged { fingerprint, .. } = &invitee.outcome else {
        panic!("{invitee:?}")
    };
    assert_eq!(invitee.email.as_deref(), Some("sam@example.com"));
    // The shell asks about it, with the name the sheet showed; nobody was invited: no toast.
    let (toast, asks) = end(&call);
    assert_eq!(toast, None);
    assert_eq!(
        asks,
        [ShareAsk::KeyChanged {
            list: made.clone(),
            list_name: "Pages".into(),
            email: "sam@example.com".into(),
            name: "sam".into(),
            watches: false,
            fingerprint: fingerprint.clone(),
        }]
    );
    assert_eq!(w.server().shares.len(), 1);
    let ask = asks[0].clone();
    // Sam resets their keys once more before the user says yes: asked anew, with the new code.
    let again = account("sam", "sam@example.com", 0x66);
    w.server().accounts.insert("sam@example.com".into(), again);
    let (invite, toast, asks) = w.answer(ask);
    let SharingOutcome::KeyChanged {
        fingerprint: newer, ..
    } = &invite.outcome
    else {
        panic!("{invite:?}")
    };
    assert_ne!(newer, fingerprint);
    assert_eq!(toast, None);
    let [
        ShareAsk::KeyChanged {
            fingerprint: asked, ..
        },
    ] = asks.as_slice()
    else {
        panic!("{asks:?}")
    };
    assert_eq!(asked, newer);
    assert_eq!(w.server().shares.len(), 1);
    // The user agrees: invited with that key, and the toast says so.
    let (invite, toast, asks) = w.answer(asks[0].clone());
    assert!(
        matches!(invite.outcome, SharingOutcome::Invited { .. }),
        "{invite:?}"
    );
    assert_eq!(
        toast,
        Some(ShareToast::Invited {
            names: vec!["sam".into()],
            list_name: "Pages".into(),
        })
    );
    assert!(asks.is_empty());
    assert_eq!(w.server().shares.len(), 2);
    assert_eq!(w.server().shares[1].0, *made);
}

// @feature:share.routines
#[test]
fn an_address_asked_about_is_invited_by_email_once_the_user_says_yes() {
    let (mut w, family) = family();
    let (invite, toast, asks) = w.answer(ShareAsk::NoAccount {
        list: family.clone(),
        list_name: "Family".into(),
        email: "new@example.com".into(),
        name: "new@example.com".into(),
        discovery: true,
        invites: InviteMode::Email,
    });
    assert!(
        matches!(invite.outcome, SharingOutcome::InvitedByEmail { .. }),
        "{invite:?}"
    );
    assert_eq!(
        toast,
        Some(ShareToast::Invited {
            names: vec!["new@example.com".into()],
            list_name: "Family".into(),
        })
    );
    assert!(asks.is_empty());
    assert_eq!(w.server().pending.len(), 1);
    // The server can't email: "not everyone could be invited".
    w.server().no_mail = true;
    let (invite, toast, _) = w.answer(ShareAsk::NoAccount {
        list: family,
        list_name: "Family".into(),
        email: "other@example.com".into(),
        name: "other@example.com".into(),
        discovery: true,
        invites: InviteMode::Email,
    });
    assert_eq!(invite.outcome, SharingOutcome::NoMail);
    assert_eq!(toast, Some(ShareToast::Failed));
}

// @feature:habits.share
#[test]
fn an_invitation_that_cant_go_out_among_others_toasts_that_not_everyone_could_be() {
    let (mut w, _) = family();
    w.share_sheet("h", None, None);
    w.server().no_mail = true;
    let picks = vec![pick("sam"), address("new@example.com")];
    let (call, error) = w.share("h", picks, "together", false);
    assert_eq!(error, None);
    assert!(
        matches!(
            outcomes(&call).as_slice(),
            [
                (_, SharingOutcome::Invited { .. }),
                (_, SharingOutcome::NoMail)
            ]
        ),
        "{call:?}"
    );
    // As the web's `#invite`: one that failed says so, over who was invited.
    assert_eq!(end(&call), (Some(&ShareToast::Failed), &[][..]));
}

#[test]
fn the_shell_sends_a_share_as_json() {
    let e: RoutineEvent = serde_json::from_value(json!({
        "event": "share", "id": "h", "mode": "each", "now": NOW,
        "picks": [{ "id": "sam", "watches": true }, { "email": "new@example.com" }],
    }))
    .unwrap();
    assert_eq!(
        e,
        RoutineEvent::Share {
            id: "h".into(),
            picks: vec![watcher("sam"), address("new@example.com")],
            mode: "each".into(),
            widen: false,
            locale: None,
            local: false,
            now: NOW,
        }
    );
    let key: ScreenKey = serde_json::from_value(json!({
        "screen": "routineShare", "id": "h", "picks": [{ "id": "sam" }],
    }))
    .unwrap();
    assert_eq!(
        key,
        ScreenKey::RoutineShare {
            id: "h".into(),
            picks: Some(vec![pick("sam")]),
            mode: None,
        }
    );
}

/// The native app's sample of Share "With people" (`src/test/resources/routine-share.json`,
/// written anew with `UPDATE_FIXTURES=1`): the sheet as it opens and with picks, the event it
/// sends and how it ends as the shell is told.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_share_sample_is_the_cores() {
    let (mut w, _) = family();
    let opens = w.share_sheet("h", None, None);
    let picks = vec![pick("sam"), watcher("kim"), address("new@example.com")];
    let picked = w.share_sheet("h", Some(picks.clone()), Some("each"));
    let event = World::share_event("h", picks.clone(), "each", false);
    let (call, _) = w.share("h", picks, "each", false);
    // Sam reset their keys: the next routine's Share asks; trusted, the answer ends it.
    let fresh = account("sam", "sam@example.com", 0x44);
    w.server().accounts.insert("sam@example.com".into(), fresh);
    w.records
        .insert("p".into(), stored("p", ME, "habit", &pages()));
    w.restart();
    w.share_sheet("p", None, None);
    let (asked, _) = w.share("p", vec![pick("sam")], "together", false);
    let ask = end(&asked).1.first().cloned().unwrap();
    let answer = World::answer_event(ask.clone());
    let answered = w.answer_call(ask);
    // A routine in one of the user's lists: its sheet opens In a list.
    let mut g = World::new(&[("h", plain())]);
    let garden = g.list("Garden");
    let there = g.moved("h", Some(&garden), "together");
    let alex = account("alex", "alex@example.com", 0x33);
    g.serving(&[(&garden, vec![in_list(&alex, "editor")])]);
    let in_garden = g.share_sheet(&there, None, None);
    let json = serde_json::to_string_pretty(&json!({
        "sheets": [opens, picked, in_garden],
        "events": [event, answer],
        "calls": [call, asked, answered],
    }))
    .unwrap()
        + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-share.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

impl World {
    /// List `id`'s routines as its page shows them: (id, takes part, list name).
    fn list_routines(&mut self, id: &str) -> Vec<(String, bool, Option<String>)> {
        let key = ScreenKey::List {
            id: id.into(),
            look: Default::default(),
        };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        let Some(Screen::List(l)) = self.core.screen(&key) else {
            panic!("no list");
        };
        l.routines
            .iter()
            .map(|r| (r.id.clone(), r.takes_part, r.list_name.clone()))
            .collect()
    }

    /// Joins or leaves routine `id`; the call the shell is told.
    fn join(&mut self, id: &str, join: bool) -> Call {
        self.notes.clear();
        self.event(Event::Routine(RoutineEvent::Join {
            id: id.into(),
            join,
            now: NOW,
        }));
        self.settle();
        std::mem::take(&mut self.notes)
            .into_iter()
            .find_map(|n| match n {
                SyncOp::Done { call, error } => {
                    assert_eq!(error, None);
                    Some(call)
                }
                _ => None,
            })
            .unwrap()
    }
}

// @feature:habits.in-list
#[test]
fn a_lists_page_shows_its_routines_and_join_and_leave_change_who_takes_part() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let Call::RoutineMoved {
        moved: Some(moved), ..
    } = w.move_to("h", Some(&home), "each").0
    else {
        panic!("not moved")
    };
    // In the list, without its name (it's the page's).
    assert_eq!(w.list_routines(&home), [(moved.clone(), true, None)]);
    let call = w.join(&moved, false);
    assert_eq!(
        call,
        Call::RoutineJoined {
            id: moved.clone(),
            join: false,
            written: vec![moved.clone()],
        }
    );
    assert_eq!(w.list_routines(&home), [(moved.clone(), false, None)]);
    w.join(&moved, true);
    assert_eq!(w.list_routines(&home), [(moved, true, None)]);
}

// @feature:habits.in-list
#[test]
fn the_shell_sends_a_join_as_json() {
    let e: RoutineEvent =
        serde_json::from_value(json!({"event": "join", "id": "h", "join": true, "now": 1}))
            .unwrap();
    assert_eq!(
        e,
        RoutineEvent::Join {
            id: "h".into(),
            join: true,
            now: 1
        }
    );
}

impl World {
    /// Routine `id`'s details.
    fn details(&mut self, id: &str) -> ensydo_core::screens::routines_page::RoutineDetails {
        let key = ScreenKey::Routine { id: id.into() };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        let Some(Screen::Routine(d)) = self.core.screen(&key) else {
            panic!("no details");
        };
        (**d).clone()
    }
}

// @feature:habits.details
#[test]
fn the_details_show_whom_its_shared_with_and_each_of_us_with_join_and_leave() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let alex = account("alex", "alex@example.com", 0x33);
    w.serving(&[(&home, vec![in_list(&alex, "editor")])]);
    let moved = w.moved("h", Some(&home), "each");
    let d = w.details(&moved);
    let ids = |p: &[ensydo_core::screens::routine_day::Person]| -> Vec<String> {
        p.iter().map(|p| p.id.clone()).collect()
    };
    assert_eq!(
        ids(&d.shared_with),
        ["alex"],
        "the others: the header's faces"
    );
    assert_eq!(d.owner, None, "not watched");
    let p = d.people.unwrap();
    assert_eq!(
        (p.list.as_deref(), p.mode.as_deref()),
        (Some("Home"), Some("each"))
    );
    let joined: Vec<_> = p.joined.iter().map(|j| j.person.id.clone()).collect();
    assert_eq!(joined, [ME], "the user takes part, their week beside");
    assert_eq!(p.joined[0].week.len(), 7);
    assert!(p.joined[0].person.you && p.can_leave);
    assert_eq!(ids(&p.not_in), ["alex"]);
    // Left: the user's row offers Join.
    w.join(&moved, false);
    let p = w.details(&moved).people.unwrap();
    assert!(p.joined.is_empty() && !p.can_leave);
    assert_eq!(ids(&p.not_in), [ME, "alex"]);
    assert!(p.not_in[0].you);
}

// @feature:habits.details
#[test]
fn together_shows_who_checked_in_on_the_last_days_and_by_person() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let alex = account("alex", "alex@example.com", 0x33);
    w.serving(&[(&home, vec![in_list(&alex, "editor")])]);
    let moved = w.moved("h", Some(&home), "together");
    w.tap(&moved, TODAY, Tap::Ring);
    let p = w.details(&moved).people.unwrap();
    assert_eq!(p.mode.as_deref(), Some("together"));
    assert_eq!(p.days.len(), 7);
    let today = &p.days[0];
    assert_eq!(
        (today.date.as_str(), today.days, today.count, today.marks),
        (TODAY, 0, 1.0, 1)
    );
    let who: Vec<_> = today
        .people
        .iter()
        .map(|c| (c.person.id.as_str(), c.count))
        .collect();
    assert_eq!(who, [(ME, 1.0)]);
    assert!(p.days[1].people.is_empty());
    let by: Vec<_> = p
        .by_person
        .iter()
        .map(|c| (c.person.id.as_str(), c.count))
        .collect();
    assert_eq!(by, [(ME, 1.0), ("alex", 0.0)]);
}

/// The native app's sample of the details' people: `routine-people.json` (Together with a
/// check-in today; Each of us with the user in and Alex not).
// @feature:habits.details
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_people_sample_is_the_cores() {
    let mut w = World::new(&[("h", plain()), ("g", plain())]);
    let home = w.list("Home");
    let alex = account("alex", "alex@example.com", 0x33);
    w.serving(&[(&home, vec![in_list(&alex, "editor")])]);
    let together = w.moved("h", Some(&home), "together");
    w.tap(&together, TODAY, Tap::Ring);
    let each = w.moved("g", Some(&home), "each");
    let json = serde_json::to_string_pretty(&json!({
        "together": w.details(&together),
        "each": w.details(&each),
    }))
    .unwrap()
        + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-people.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

// @feature:habits.details
#[test]
fn who_only_watches_is_shared_with_but_not_among_its_people() {
    let mut w = World::new(&[("h", plain())]);
    let home = w.list("Home");
    let alex = account("alex", "alex@example.com", 0x33);
    let kim = account("kim", "kim@example.com", 0x44);
    w.serving(&[(
        &home,
        vec![in_list(&alex, "editor"), in_list(&kim, "viewer")],
    )]);
    let moved = w.moved("h", Some(&home), "together");
    let d = w.details(&moved);
    let shared: Vec<_> = d.shared_with.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(shared, ["alex", "kim"]);
    let p = d.people.unwrap();
    assert!(p.together);
    let by: Vec<_> = p.by_person.iter().map(|c| c.person.id.as_str()).collect();
    assert_eq!(by, [ME, "alex"], "Kim only watches");
}

impl World {
    /// Does `act` to the user's routine categories; the call the shell is told and its error.
    fn category(&mut self, act: CategoryAct) -> (Call, Option<String>) {
        self.notes.clear();
        self.event(Event::Routine(RoutineEvent::Category { act, now: NOW }));
        self.settle();
        let mut calls = std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => Some((call, error)),
                _ => None,
            });
        let call = calls.next().unwrap();
        assert_eq!(calls.next(), None);
        call
    }

    /// The Routines page's category headings: (name, can move up, can move down).
    fn headings(&mut self) -> Vec<(String, bool, bool)> {
        self.headings_in(RoutinesLook::default())
    }

    /// [`World::headings`] of the page in `look` (shown until it's hidden).
    fn headings_in(&mut self, look: RoutinesLook) -> Vec<(String, bool, bool)> {
        let key = ScreenKey::Routines { look };
        self.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
        self.settle();
        let Some(Screen::Routines(p)) = self.core.screen(&key) else {
            panic!("no page");
        };
        p.groups
            .iter()
            .filter_map(|g| match &g.kind {
                GroupKind::Category { name, up, down, .. } => Some((name.clone(), *up, *down)),
                _ => None,
            })
            .collect()
    }
}

// @feature:habits.categories
#[test]
fn categories_are_added_last_renamed_moved_and_deleted_with_an_undo() {
    let mut w = World::new(&[("h", plain())]);
    let add = |w: &mut World, name: &str| match w.category(CategoryAct::Add { name: name.into() }) {
        (
            Call::RoutineCategory {
                id: Some(id),
                undo: None,
                written,
                ..
            },
            None,
        ) => {
            assert_eq!(written, std::slice::from_ref(&id));
            id
        }
        other => panic!("not added: {other:?}"),
    };
    let a = add(&mut w, "Category");
    let b = add(&mut w, "Category");
    assert_eq!(
        w.headings(),
        [
            ("Category".to_owned(), false, true),
            ("Category".to_owned(), true, false)
        ]
    );
    w.category(CategoryAct::Rename {
        id: a.clone(),
        name: "Health".into(),
    });
    w.category(CategoryAct::Rename {
        id: b.clone(),
        name: "Home".into(),
    });
    let names = |w: &mut World| w.headings().into_iter().map(|h| h.0).collect::<Vec<_>>();
    assert_eq!(names(&mut w), ["Health", "Home"]);
    w.category(CategoryAct::Move {
        id: b.clone(),
        up: true,
    });
    assert_eq!(names(&mut w), ["Home", "Health"]);
    w.category(CategoryAct::Move {
        id: b.clone(),
        up: false,
    });
    assert_eq!(names(&mut w), ["Health", "Home"]);
    // The first can't go up: nothing written.
    let before = w.records.clone();
    let (call, error) = w.category(CategoryAct::Move {
        id: a.clone(),
        up: true,
    });
    assert!(error.is_some());
    assert!(matches!(call, Call::RoutineCategory { written, .. } if written.is_empty()));
    assert_eq!(w.records, before);
    // Deleted: gone, its routine stays; the toast's Undo brings it back.
    let (call, error) = w.category(CategoryAct::Deleted {
        id: a.clone(),
        deleted: true,
    });
    assert_eq!(error, None);
    assert_eq!(
        call,
        Call::RoutineCategory {
            act: CategoryAct::Deleted {
                id: a.clone(),
                deleted: true
            },
            id: Some(a.clone()),
            undo: Some(CategoryAct::Deleted {
                id: a.clone(),
                deleted: false
            }),
            written: vec![a.clone()],
        }
    );
    assert_eq!(
        w.records[&a].payload.as_ref().unwrap()["fields"]["deletedAt"],
        json!("2026-10-29T12:00:00.000Z")
    );
    assert_eq!(names(&mut w), ["Home"]);
    assert_eq!(w.page().0, ["h"]);
    w.category(CategoryAct::Deleted {
        id: a,
        deleted: false,
    });
    assert_eq!(names(&mut w), ["Health", "Home"]);
}

// @feature:habits.categories
#[test]
fn the_shell_sends_a_category_act_as_json() {
    let e: RoutineEvent = serde_json::from_value(json!({
        "event": "category", "now": NOW, "act": { "act": "move", "id": "c", "up": true },
    }))
    .unwrap();
    assert_eq!(
        e,
        RoutineEvent::Category {
            act: CategoryAct::Move {
                id: "c".into(),
                up: true
            },
            now: NOW,
        }
    );
    let call = Call::RoutineCategory {
        act: CategoryAct::Add {
            name: "Category".into(),
        },
        id: Some("c".into()),
        undo: None,
        written: vec!["c".into()],
    };
    assert_eq!(
        serde_json::to_value(call).unwrap(),
        json!({ "call": "routineCategory", "act": { "act": "add", "name": "Category" },
                "id": "c", "written": ["c"] })
    );
}

/// Categories Health, Home and Garden, in that order; their ids.
fn three_categories(w: &mut World) -> Vec<String> {
    ["Health", "Home", "Garden"]
        .into_iter()
        .map(
            |name| match w.category(CategoryAct::Add { name: name.into() }) {
                (Call::RoutineCategory { id: Some(id), .. }, None) => id,
                other => panic!("not added: {other:?}"),
            },
        )
        .collect()
}

// @feature:habits.categories
#[test]
fn a_category_moves_past_the_next_one_the_page_shows() {
    let mut w = World::new(&[("h", plain())]);
    let ids = three_categories(&mut w);
    let look = RoutinesLook {
        hidden: vec![format!("cat:{}", ids[1])],
        ..RoutinesLook::default()
    };
    // Home hidden: Garden is the last shown, Health the first.
    assert_eq!(
        w.headings_in(look.clone()),
        [
            ("Health".to_owned(), false, true),
            ("Garden".to_owned(), true, false)
        ]
    );
    // The default page isn't shown meanwhile: only the one with Home hidden is.
    w.event(Event::Screens(ScreensEvent::Hide {
        key: ScreenKey::Routines {
            look: RoutinesLook::default(),
        },
    }));
    w.settle();
    let (_, error) = w.category(CategoryAct::Move {
        id: ids[2].clone(),
        up: true,
    });
    assert_eq!(error, None);
    w.event(Event::Screens(ScreensEvent::Hide {
        key: ScreenKey::Routines { look },
    }));
    w.settle();
    let names = w.headings().into_iter().map(|h| h.0).collect::<Vec<_>>();
    assert_eq!(names, ["Garden", "Health", "Home"]);
}

// @feature:habits.categories
#[test]
fn moves_and_adds_in_a_row_each_see_the_one_before() {
    let mut w = World::new(&[("h", plain())]);
    let ids = three_categories(&mut w);
    w.notes.clear();
    for _ in 0..2 {
        w.event(Event::Routine(RoutineEvent::Category {
            act: CategoryAct::Move {
                id: ids[2].clone(),
                up: true,
            },
            now: NOW,
        }));
    }
    for name in ["A", "B"] {
        w.event(Event::Routine(RoutineEvent::Category {
            act: CategoryAct::Add { name: name.into() },
            now: NOW,
        }));
    }
    w.settle();
    let names = w.headings().into_iter().map(|h| h.0).collect::<Vec<_>>();
    assert_eq!(names, ["Garden", "Health", "Home", "A", "B"]);
}

// @feature:habits.categories
#[test]
fn a_rename_is_trimmed_and_an_emptied_or_unchanged_one_writes_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let ids = three_categories(&mut w);
    let renamed = |w: &mut World, name: &str| match w.category(CategoryAct::Rename {
        id: ids[0].clone(),
        name: name.into(),
    }) {
        (Call::RoutineCategory { written, .. }, None) => written,
        other => panic!("refused: {other:?}"),
    };
    assert!(renamed(&mut w, "  ").is_empty());
    assert!(renamed(&mut w, " Health ").is_empty());
    assert_eq!(renamed(&mut w, " Body "), [ids[0].clone()]);
    assert_eq!(w.headings()[0].0, "Body");
}

// @feature:share.invite-by-email
#[test]
fn a_lists_invitation_by_email_notes_the_address_and_syncs_it_before_the_server_sends_it() {
    use ensydo_core::features::sharing::{Event as SharingEvent, SharingOp};
    let mut w = World::new(&[]);
    let garden = w.list("Garden");
    w.server = Some(Server::default());
    w.event(Event::Sharing(SharingEvent::InviteByEmail {
        now: NOW,
        list: garden.clone(),
        email: "new@example.com".into(),
        locale: Some("en".into()),
        role: None,
    }));
    w.settle();
    assert!(w.sharing.iter().any(|e| matches!(
        e,
        Effect::Sharing(SharingOp::Done {
            result: SharingOutcome::InvitedByEmail { .. },
            ..
        })
    )));
    assert_eq!(w.server().pending.len(), 1);
    assert_eq!(w.server().pending[0].0, garden);
    // Noted, so the list's keys reach them once they join; and on the server before it sends.
    let noted = w
        .records
        .values()
        .find(|r| {
            r.payload.as_ref().is_some_and(|p| {
                p["type"] == "invited" && p["fields"]["email"] == "new@example.com"
            })
        })
        .expect("the address noted");
    assert_eq!(
        noted.payload.as_ref().unwrap()["fields"]["list"],
        json!(garden)
    );
    assert!(!noted.dirty, "pushed: {noted:?}");
}

// @feature:share.look-only
#[test]
fn an_address_is_invited_to_look_only_where_the_server_notes_that() {
    use ensydo_core::features::sharing::{Event as SharingEvent, Role, SharingOp};
    let invite = |notes_roles: bool| {
        let mut w = World::new(&[]);
        let garden = w.list("Garden");
        w.server = Some(Server {
            notes_roles,
            ..Server::default()
        });
        w.event(Event::Sharing(SharingEvent::InviteByEmail {
            now: NOW,
            list: garden,
            email: "New@example.com".into(),
            locale: None,
            role: Some(Role::Viewer),
        }));
        w.settle();
        let noted = w
            .records
            .values()
            .filter_map(|r| r.payload.as_ref())
            .find(|p| p["type"] == "invited" && p["fields"]["email"] == "new@example.com")
            .cloned();
        let result = w.sharing.iter().find_map(|e| match e {
            Effect::Sharing(SharingOp::Done { result, .. }) => Some(result.clone()),
            _ => None,
        });
        (w, noted, result.expect("told"))
    };
    let (mut w, noted, result) = invite(true);
    assert!(
        matches!(result, SharingOutcome::InvitedByEmail { .. }),
        "{result:?}"
    );
    assert_eq!(w.server().pending[0].1["role"], "viewer");
    assert!(noted.is_some(), "the address noted");

    // From before the role: it noted someone who may change the list. That's taken back, and
    // without the note no device ever sends the address the list's keys.
    let (mut w, noted, result) = invite(false);
    let SharingOutcome::Failed(why) = result else {
        panic!("not refused: {result:?}");
    };
    assert_eq!(
        serde_json::to_value(&why).unwrap()["code"],
        "look_only_unsupported"
    );
    assert!(w.server().pending.is_empty(), "withdrawn");
    assert!(noted.is_none_or(|p| p["fields"]["done"] == true));
}

impl World {
    /// Sends routine event `e`; the calls the shell is told, with their errors.
    fn routine(&mut self, e: RoutineEvent) -> Vec<(Call, Option<String>)> {
        self.notes.clear();
        self.event(Event::Routine(e));
        self.settle();
        std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => Some((call, error)),
                _ => None,
            })
            .collect()
    }
}

// @feature:habits.sidebar
#[test]
fn shown_writes_habits_hidden_and_the_page_follows_it() {
    let mut w = World::new(&[("h", plain())]);
    assert_eq!(w.page().0, ["h"]);
    let calls = w.routine(RoutineEvent::Shown {
        changes: ensydo_core::screens::calendar_layers::Changes {
            show: vec![],
            hide: vec!["mine".into()],
        },
        now: NOW,
    });
    let settings = record_ids::settings(derive_id_key(&MASTER).unwrap().as_slice()).unwrap();
    assert_eq!(
        calls,
        [(
            Call::Batch {
                ids: vec![settings.clone()],
                undo: None,
                undid: None
            },
            None
        )]
    );
    assert_eq!(
        w.records[&settings].payload.as_ref().unwrap()["fields"]["habitsHidden"],
        json!(["mine"])
    );
    assert!(w.page().0.is_empty());
    // Hiding it again changes nothing; showing it brings it back.
    let calls = w.routine(RoutineEvent::Shown {
        changes: ensydo_core::screens::calendar_layers::Changes {
            show: vec![],
            hide: vec!["mine".into()],
        },
        now: NOW,
    });
    assert!(matches!(&calls[..], [(Call::Batch { ids, .. }, None)] if ids.is_empty()));
    w.routine(RoutineEvent::Shown {
        changes: ensydo_core::screens::calendar_layers::Changes {
            show: vec!["mine".into()],
            hide: vec![],
        },
        now: NOW,
    });
    assert_eq!(w.page().0, ["h"]);
}

// @feature:habits.watch
#[test]
fn file_puts_a_routine_in_a_category_of_the_users_last_there_and_out_again() {
    let mut w = World::over(vec![
        stored("h", ME, "habit", &plain()),
        stored(
            "cat",
            ME,
            "habitCategory",
            &json!({ "name": "Health", "order": "a0" }),
        ),
    ]);
    let file = |category: Option<&str>| RoutineEvent::File {
        id: "h".into(),
        category: category.map(str::to_owned),
        now: NOW,
    };
    let calls = w.routine(file(Some("cat")));
    let prefs = record_ids::habit_prefs(derive_id_key(&MASTER).unwrap().as_slice(), "h").unwrap();
    assert_eq!(
        calls,
        [(
            Call::RoutineSaved {
                id: Some("h".into()),
                created: false,
                written: vec![prefs.clone()]
            },
            None
        )]
    );
    assert_eq!(
        w.records[&prefs].payload.as_ref().unwrap()["fields"]["category"],
        json!("cat")
    );
    let key = ScreenKey::Routines {
        look: RoutinesLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    let Some(Screen::Routines(p)) = w.core.screen(&key) else {
        panic!("no page")
    };
    let g = p.groups.iter().find(|g| g.key == "cat").unwrap();
    assert_eq!(g.routines[0].id, "h");
    // Out of it again.
    w.routine(file(None));
    assert_eq!(
        w.records[&prefs].payload.as_ref().unwrap()["fields"]["category"],
        json!(null)
    );
    // A category that isn't there writes nothing.
    let calls = w.routine(file(Some("nope")));
    assert!(
        matches!(&calls[..], [(Call::RoutineSaved { written, .. }, None)] if written.is_empty())
    );
}

/// At a start the page waits for the stored spaces before it shows: a routine in someone else's
/// list is under Shared with me from the first model, never under No category first.
// @feature:habits.page
#[test]
fn the_page_shows_shared_routines_under_shared_with_me_from_its_first_model() {
    let mut w = World::over(vec![
        stored(
            "theirs",
            "theirs",
            "list",
            &json!({ "name": "Run", "order": "a1", "forRoutine": true }),
        ),
        stored("h", "theirs", "habit", &plain()),
    ]);
    let there = "h".to_owned();
    w.pulled(&[("theirs", "editor", 2)]);
    let key = ScreenKey::Routines {
        look: RoutinesLook::default(),
    };
    let group_of = |w: &World| match w.core.screen(&key) {
        Some(Screen::Routines(p)) => p
            .groups
            .iter()
            .find(|g| g.routines.iter().any(|r| r.id == there))
            .map(|g| g.key.clone()),
        _ => None,
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    assert_eq!(group_of(&w).as_deref(), Some("shared"));
    // Started again: every answer at a time, the page looked at after each.
    w.event(Event::Screens(ScreensEvent::Start {
        now: NOW,
        zone: "UTC".into(),
        me: Some(ME.into()),
        email: None,
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_starts_on: None,
        server: None,
    }));
    let mut seen = Vec::new();
    while !w.open.is_empty() {
        let r = w.open.remove(0);
        let answer = match &r.effect {
            Effect::Storage(op) => w.store(op),
            Effect::Server(op) => w.serve(op),
            other => panic!("not a storage request: {other:?}"),
        };
        let requests = w.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
        w.take(requests);
        if let Some(g) = group_of(&w) {
            seen.push(g);
        }
    }
    assert!(!seen.is_empty());
    assert!(seen.iter().all(|g| g == "shared"), "{seen:?}");
}

// @feature:habits.page
#[test]
fn the_page_shows_when_the_stored_spaces_cant_be_read() {
    let mut w = World::new(&[("h", plain())]);
    let key = ScreenKey::Routines {
        look: RoutinesLook::default(),
    };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.event(Event::Screens(ScreensEvent::Start {
        now: NOW,
        zone: "UTC".into(),
        me: Some(ME.into()),
        email: None,
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_starts_on: None,
        server: None,
    }));
    while !w.open.is_empty() {
        let r = w.open.remove(0);
        let answer = match &r.effect {
            Effect::Storage(StorageOp::GetMeta { key }) if key.as_str() == "spaces" => {
                Answer::Failed {
                    message: "disk".into(),
                }
            }
            Effect::Storage(op) => w.store(op),
            Effect::Server(op) => w.serve(op),
            other => panic!("not a storage request: {other:?}"),
        };
        let requests = w.core.resolve_at(r.id.unwrap(), NOW, answer).unwrap();
        w.take(requests);
    }
    assert!(
        matches!(w.core.screen(&key), Some(Screen::Routines(p)) if p.groups.iter().any(|g| g.routines.iter().any(|r| r.id == "h"))),
        "{:?}",
        w.core.screen(&key).is_some()
    );
}

// @feature:habits.watch
#[test]
fn writes_on_a_routine_in_a_list_are_refused_while_the_spaces_cant_be_read() {
    let mut w = World::over(vec![
        stored(
            "theirs",
            "theirs",
            "list",
            &json!({ "name": "Run", "order": "a1", "forRoutine": true }),
        ),
        stored("h", "theirs", "habit", &plain()),
        stored("mine", ME, "habit", &plain()),
    ]);
    w.pulled(&[("theirs", "viewer", 2)]);
    let key = ScreenKey::Routines {
        look: RoutinesLook::default(),
    };
    // Opened from cold, nothing kept, the stored spaces failing to read: none are known.
    w.spaces_failing = true;
    w.cold_start();
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    // The one in someone's list may be one the user only watches: refused, nothing written.
    let calls = errors(w.routine(describe("h")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e == "not_known")),
        "{calls:?}"
    );
    assert_ne!(w.fields("h")["description"], json!("Around the block"));
    // The user's own, in no list, is theirs.
    assert_eq!(errors(w.routine(describe("mine"))), [None]);
    // Shown again, the spaces are read: it's one the user only watches.
    w.spaces_failing = false;
    w.event(Event::Screens(ScreensEvent::Show { key }));
    w.settle();
    let calls = errors(w.routine(describe("h")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e.contains("only watches"))),
        "{calls:?}"
    );
}

/// A check-in's end while whose list its routine is in isn't known: nothing written, and why.
fn not_known() -> (Option<Outcome>, Option<String>) {
    (Some(Outcome::Nothing), Some("not_known".into()))
}

fn describe(id: &str) -> RoutineEvent {
    RoutineEvent::Describe {
        id: id.into(),
        description: "Around the block".into(),
        was: None,
        now: NOW,
    }
}

fn errors(calls: Vec<(Call, Option<String>)>) -> Vec<Option<String>> {
    calls.into_iter().map(|(_, e)| e).collect()
}

/// Record `r` as written on this device and never pushed: no `seq` from the server yet.
fn made_here(mut r: LocalRecord) -> LocalRecord {
    r.seq = 0;
    r.dirty = true;
    r
}

/// The user's own list Garden (`ours`) with routine `h`, a list made on this device since the
/// spaces were pulled (`fresh`, never pushed) with `n`, and someone's list the user only watches (`theirs`) with `w`; the
/// spaces pulled, the Routines page shown.
fn own_and_watched() -> World {
    let list = |id: &str, order: &str| {
        stored(
            id,
            id,
            "list",
            &json!({ "name": id, "order": order, "forRoutine": true }),
        )
    };
    let mut w = World::over(vec![
        list("ours", "a1"),
        stored("h", "ours", "habit", &plain()),
        made_here(list("fresh", "a2")),
        made_here(stored("n", "fresh", "habit", &plain())),
        list("theirs", "a3"),
        stored("w", "theirs", "habit", &plain()),
    ]);
    w.pulled(&[("ours", "owner", 1), ("theirs", "viewer", 2)]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Routines {
            look: RoutinesLook::default(),
        },
    }));
    w.settle();
    w
}

/// Opened from cold with the stored spaces failing to read, the Routines page shown.
fn cold_start_failing(w: &mut World) {
    w.spaces_failing = true;
    w.cold_start();
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Routines {
            look: RoutinesLook::default(),
        },
    }));
    w.settle();
}

// @feature:habits.watch
#[test]
fn a_routine_in_the_users_own_list_works_from_a_cold_start_with_the_spaces_kept() {
    let mut w = own_and_watched();
    // Gone to the background: the spaces are kept with the screens.
    w.event(Event::Screens(ScreensEvent::Keep));
    w.settle();
    cold_start_failing(&mut w);
    // (The engine's own reads work: only the screens' read failed, and they don't read again
    // while nothing is refused.)
    w.spaces_failing = false;
    // The user's own list, and one made since (not among the kept spaces: the user's own), are
    // theirs: checked in and described as ever.
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);
    assert_eq!(errors(w.routine(describe("h"))), [None]);
    assert_eq!(w.fields("h")["description"], json!("Around the block"));
    assert_eq!(errors(w.routine(describe("n"))), [None]);
    // The kept spaces say whose the watched one is.
    let calls = errors(w.routine(describe("w")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e.contains("only watches"))),
        "{calls:?}"
    );
    assert_eq!(w.tap("w", TODAY, Tap::Ring), [Outcome::Nothing]);
}

// @feature:habits.watch
#[test]
fn a_routine_in_the_users_own_list_waits_from_a_cold_start_without_the_spaces_until_a_retry() {
    let mut w = own_and_watched();
    // Nothing kept: whose the lists are isn't known.
    cold_start_failing(&mut w);
    // A check-in changes nothing, as on one the user watches, and says why (the shell says it
    // can't be saved right now); other writes are refused.
    assert_eq!(w.tap_ends("h", TODAY, Tap::Ring), [not_known()]);
    assert_eq!(w.logged("h", TODAY), None);
    let calls = errors(w.routine(describe("h")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e == "not_known")),
        "{calls:?}"
    );
    // The disk works again: a refused write reads the spaces again, so the next one goes through.
    w.spaces_failing = false;
    let calls = errors(w.routine(describe("h")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e == "not_known")),
        "{calls:?}"
    );
    assert_eq!(errors(w.routine(describe("h"))), [None]);
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);

    // Again from cold: a tick reads them again too.
    cold_start_failing(&mut w);
    assert_eq!(w.tap_ends("n", TODAY, Tap::Ring), [not_known()]);
    w.spaces_failing = false;
    w.event(Event::Screens(ScreensEvent::Tick { now: NOW }));
    w.settle();
    assert_eq!(w.tap("n", TODAY, Tap::Ring), [written()]);
}

// @feature:habits.watch
#[test]
fn spaces_that_dont_parse_count_as_a_failed_read_and_ask_for_a_sync() {
    let mut w = own_and_watched();
    w.meta.insert("spaces".into(), "{not json".into());
    w.cold_start();
    assert!(
        (w.start_notes.iter()).any(|n| matches!(n, SyncOp::PushSoon)),
        "{:?}",
        w.start_notes
    );
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Routines {
            look: RoutinesLook::default(),
        },
    }));
    w.settle();
    // Not read as no spaces at all (every list the user's own): the watched one isn't writable.
    let calls = errors(w.routine(describe("w")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e == "not_known")),
        "{calls:?}"
    );
    // Read again at each tick, and again on a refused write, while they still don't parse: the
    // sync was asked for once this run, not at every read (its pull would fail each time too).
    w.notes.clear();
    for _ in 0..3 {
        w.event(Event::Screens(ScreensEvent::Tick { now: NOW }));
        w.settle();
    }
    w.event(Event::Routine(describe("w")));
    w.settle();
    assert!(
        !w.notes.iter().any(|n| matches!(n, SyncOp::PushSoon)),
        "{:?}",
        w.notes
    );
}

// @feature:habits.watch
#[test]
fn every_routine_write_refused_while_its_list_isnt_known_says_not_known() {
    let mut w = own_and_watched();
    // Nothing kept: whose `ours` is isn't known.
    cold_start_failing(&mut w);
    // The code the shells match, on the check-in and on every other write on the routine.
    assert_eq!(w.tap_ends("h", TODAY, Tap::Ring), [not_known()]);
    let code = Some("not_known".to_owned());
    let set = w.routine(RoutineEvent::Set {
        id: "h".into(),
        now: NOW,
        set: Set::Archived { archived: true },
    });
    assert!(
        matches!(&set[..], [(Call::RoutineSet { .. }, e)] if *e == code),
        "{set:?}"
    );
    let described = w.routine(describe("h"));
    assert!(
        matches!(&described[..], [(Call::RoutineSaved { .. }, e)] if *e == code),
        "{described:?}"
    );
    let draft = w
        .editor(EditorInput::Start {
            id: Some("h".into()),
            now: NOW,
            list: None,
            category: None,
            spot: None,
            given: None,
        })
        .unwrap()
        .draft;
    let (call, error) = w.save(draft);
    assert!(matches!(call, Call::RoutineSaved { .. }), "{call:?}");
    assert_eq!(error, code);
    let (call, error) = w.move_to("h", None, "together");
    assert!(matches!(call, Call::RoutineMoved { .. }), "{call:?}");
    assert_eq!(error, code);
    let (_, error) = w.share("h", Vec::new(), "together", false);
    assert_eq!(error, code);
    // Nothing was written.
    assert_eq!(w.logged("h", TODAY), None);
    assert_eq!(w.fields("h").get("description"), None);
    assert_eq!(w.fields("h").get("archived"), None);
}

// @feature:habits.watch
#[test]
fn spaces_that_dont_parse_ask_for_a_sync_again_for_another_user() {
    let mut w = own_and_watched();
    w.meta.insert("spaces".into(), "{not json".into());
    w.cold_start();
    let show = |w: &mut World| {
        w.event(Event::Screens(ScreensEvent::Show {
            key: ScreenKey::Routines {
                look: RoutinesLook::default(),
            },
        }));
        w.settle();
    };
    show(&mut w);
    // Started as someone else, whose stored spaces don't parse either: their sync is asked for.
    w.notes.clear();
    w.event(Event::Screens(ScreensEvent::Start {
        now: NOW,
        zone: "UTC".into(),
        me: Some("bob".into()),
        email: None,
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_starts_on: None,
        server: None,
    }));
    w.settle();
    show(&mut w);
    assert!(
        w.notes.iter().any(|n| matches!(n, SyncOp::PushSoon)),
        "{:?}",
        w.notes
    );
}

// @feature:habits.watch
#[test]
fn spaces_that_parsed_and_then_dont_ask_for_a_sync_again() {
    let mut w = own_and_watched();
    let show = |w: &mut World| {
        w.event(Event::Screens(ScreensEvent::Show {
            key: ScreenKey::Routines {
                look: RoutinesLook::default(),
            },
        }));
        w.settle();
    };
    let good = w.meta["spaces"].clone();
    w.meta.insert("spaces".into(), "{not json".into());
    w.cold_start();
    assert!(
        (w.start_notes.iter()).any(|n| matches!(n, SyncOp::PushSoon)),
        "{:?}",
        w.start_notes
    );
    show(&mut w);
    // A sync wrote them again: read at the next tick, they parse.
    w.meta.insert("spaces".into(), good);
    w.event(Event::Screens(ScreensEvent::Tick { now: NOW }));
    w.settle();
    assert_eq!(errors(w.routine(describe("h"))), [None]);
    // Later in the same run they don't parse again (read as the page is shown again): a sync is
    // asked for again.
    w.meta.insert("spaces".into(), "{not json".into());
    w.notes.clear();
    show(&mut w);
    assert!(
        w.notes.iter().any(|n| matches!(n, SyncOp::PushSoon)),
        "{:?}",
        w.notes
    );
}

// @feature:habits.watch
#[test]
fn spaces_stored_empty_are_none_as_the_engine_reads_them() {
    let mut w = own_and_watched();
    // (As a store keeps an unset value.) Nothing kept: no good copy to fall back on.
    w.meta.insert("spaces".into(), String::new());
    w.cold_start();
    w.notes.clear();
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Routines {
            look: RoutinesLook::default(),
        },
    }));
    w.settle();
    // A good read of none: no sync asked for, and the lists are the user's own.
    assert!(
        !w.notes.iter().any(|n| matches!(n, SyncOp::PushSoon)),
        "{:?}",
        w.notes
    );
    assert_eq!(errors(w.routine(describe("h"))), [None]);
    assert_eq!(w.tap("h", TODAY, Tap::Ring), [written()]);
}

// @feature:habits.watch
#[test]
fn a_list_shared_with_the_user_since_the_kept_spaces_isnt_taken_for_their_own() {
    // The spaces kept with the user's own list alone; `theirs2` isn't among them yet.
    let list = |id: &str, order: &str| {
        stored(
            id,
            id,
            "list",
            &json!({ "name": id, "order": order, "forRoutine": true }),
        )
    };
    let mut w = World::over(vec![
        list("ours", "a1"),
        stored("h", "ours", "habit", &plain()),
        list("theirs2", "a2"),
        stored("w2", "theirs2", "habit", &plain()),
        made_here(list("made", "a3")),
        made_here(stored("m", "made", "habit", &plain())),
    ]);
    w.pulled(&[("ours", "owner", 1)]);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Routines {
            look: RoutinesLook::default(),
        },
    }));
    w.settle();
    w.event(Event::Screens(ScreensEvent::Keep));
    w.settle();
    // A pull since: `theirs2` was shared with the user, who may only view it (its records came
    // from the server). Then the spaces can't be read, from cold.
    w.meta.insert(
        "spaces".into(),
        json!([
            { "id": "ours", "kind": "list", "role": "owner", "members": 1 },
            { "id": "theirs2", "kind": "list", "role": "viewer", "members": 2 },
        ])
        .to_string(),
    );
    cold_start_failing(&mut w);
    // Not among the kept spaces, with records from the server: whose it is isn't known.
    let calls = errors(w.routine(describe("w2")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e == "not_known")),
        "{calls:?}"
    );
    assert_eq!(w.tap_ends("w2", TODAY, Tap::Ring), [not_known()]);
    assert_eq!(w.fields("w2").get("description"), None);
    // The user's own, kept, and a list made on this device since (never pushed) are theirs.
    assert_eq!(errors(w.routine(describe("h"))), [None]);
    assert_eq!(errors(w.routine(describe("m"))), [None]);
    // (The engine's own read of the spaces, for the check-in, works: only the screens' failed,
    // and they don't read again while nothing is refused.)
    w.spaces_failing = false;
    assert_eq!(w.tap("m", TODAY, Tap::Ring), [written()]);
}

// @feature:habits.watch
#[test]
fn kept_spaces_are_taken_when_the_kept_models_dont_read() {
    let mut w = own_and_watched();
    w.event(Event::Screens(ScreensEvent::Keep));
    w.settle();
    // Models another build kept, in a shape this one can't read: the spaces kept with them still
    // are.
    let mut kept: Value = serde_json::from_str(&w.meta["keptScreens"]).unwrap();
    kept["screens"] = json!("another shape");
    w.meta.insert("keptScreens".into(), kept.to_string());
    cold_start_failing(&mut w);
    assert_eq!(errors(w.routine(describe("h"))), [None]);
    let calls = errors(w.routine(describe("w")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e.contains("only watches"))),
        "{calls:?}"
    );
}

// @feature:habits.watch
#[test]
fn another_users_kept_spaces_arent_taken_for_a_good_copy() {
    let mut w = own_and_watched();
    // Kept as the user, with their own list `ours` among the spaces.
    w.event(Event::Screens(ScreensEvent::Keep));
    w.settle();
    // Opened from cold as someone else, the spaces failing to read.
    w.spaces_failing = true;
    w.user = "bob";
    w.cold_start();
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Routines {
            look: RoutinesLook::default(),
        },
    }));
    w.settle();
    // The first user's copy says nothing of bob's: whose `ours` is isn't known.
    let calls = errors(w.routine(describe("h")));
    assert!(
        calls
            .iter()
            .any(|e| e.as_deref().is_some_and(|e| e == "not_known")),
        "{calls:?}"
    );
    assert_eq!(w.tap_ends("h", TODAY, Tap::Ring), [not_known()]);
}

// @feature:habits.description
#[test]
fn describe_writes_one_line_and_the_same_text_writes_nothing() {
    let mut w = World::new(&[("h", plain())]);
    let describe = |text: &str| RoutineEvent::Describe {
        id: "h".into(),
        description: text.into(),
        was: None,
        now: NOW,
    };
    let saved = |written: Vec<String>| {
        (
            Call::RoutineSaved {
                id: Some("h".into()),
                created: false,
                written,
            },
            None,
        )
    };
    assert_eq!(
        w.routine(describe("  Around\n  the block ")),
        [saved(vec!["h".into()])]
    );
    assert_eq!(w.fields("h")["description"], json!("Around the block"));
    // The same again: nothing to write.
    assert_eq!(w.routine(describe("Around the block")), [saved(vec![])]);
    // A longer one (from elsewhere) isn't cut: the apps only stop typing past the limit.
    w.routine(describe(&"x".repeat(600)));
    assert_eq!(
        w.fields("h")["description"].as_str().map(str::len),
        Some(600)
    );
    // Cleared.
    w.routine(describe(""));
    assert_eq!(w.fields("h")["description"], json!(""));
    // One that isn't there is refused.
    let calls = w.routine(RoutineEvent::Describe {
        id: "nope".into(),
        description: "x".into(),
        was: None,
        now: NOW,
    });
    assert!(matches!(&calls[..], [(Call::RoutineSaved { .. }, Some(_))]));
    let e: RoutineEvent = serde_json::from_value(
        json!({ "event": "describe", "id": "h", "description": "x", "now": NOW }),
    )
    .unwrap();
    assert!(matches!(e, RoutineEvent::Describe { .. }));
}

// @feature:habits.description
#[test]
fn a_description_cleared_before_its_first_write_lands_stays_cleared() {
    let mut w = World::new(&[("h", plain())]);
    let describe = |text: &str| {
        Event::Routine(RoutineEvent::Describe {
            id: "h".into(),
            description: text.into(),
            was: None,
            now: NOW,
        })
    };
    // Typed, then cleared, before either is written.
    w.event(describe("Around the block"));
    w.event(describe(""));
    w.settle();
    assert_eq!(w.fields("h")["description"], json!(""));
}

/// Someone else's list the user only watches (a viewer), with their routine `w`, and one of the
/// user's categories, `cat`.
fn watching() -> World {
    let mut w = World::over(vec![
        stored(
            "theirs",
            "theirs",
            "list",
            &json!({ "name": "Theirs", "order": "a1" }),
        ),
        stored("w", "theirs", "habit", &plain()),
        stored(
            "cat",
            ME,
            "habitCategory",
            &json!({ "name": "Health", "order": "a0" }),
        ),
    ]);
    w.pulled(&[("theirs", "viewer", 2)]);
    w
}

// @feature:habits.watch
#[test]
fn file_writes_only_the_users_own_part_of_a_watched_routine() {
    let mut w = watching();
    let key = ScreenKey::Routine { id: "w".into() };
    w.event(Event::Screens(ScreensEvent::Show { key: key.clone() }));
    w.settle();
    let Some(Screen::Routine(d)) = w.core.screen(&key) else {
        panic!("no details")
    };
    assert!(d.card.watching, "a viewer's routine is watched");
    let habit = w.records["w"].clone();
    let calls = w.routine(RoutineEvent::File {
        id: "w".into(),
        category: Some("cat".into()),
        now: NOW,
    });
    let prefs = record_ids::habit_prefs(derive_id_key(&MASTER).unwrap().as_slice(), "w").unwrap();
    assert_eq!(
        calls,
        [(
            Call::RoutineSaved {
                id: Some("w".into()),
                created: false,
                written: vec![prefs.clone()]
            },
            None
        )]
    );
    // Their routine as it was; the user's habitPrefs, in the user's own space, has the category.
    assert_eq!(w.records["w"], habit);
    assert_eq!(w.records[&prefs].space_id, ME);
    assert_eq!(
        w.records[&prefs].payload.as_ref().unwrap()["fields"]["category"],
        json!("cat")
    );
}

/// The member removals the server was sent.
fn removals(w: &mut World) -> Vec<String> {
    w.server()
        .changed
        .iter()
        .filter(|(m, _, _)| *m == Method::Delete)
        .map(|(_, path, _)| path.clone())
        .collect()
}

// @feature:habits.watch
#[test]
fn stop_watching_takes_the_user_out_of_their_list_and_nothing_else() {
    let mut w = watching();
    // (Its details are open: its ⋯ has Stop watching.)
    assert_eq!(w.archived("w"), Some(false));
    w.server = Some(Server::default());
    let calls = w.routine(RoutineEvent::Leave {
        id: "w".into(),
        now: NOW,
    });
    assert_eq!(
        calls,
        [(
            Call::RoutineLeft {
                id: "w".into(),
                name: "Read".into(),
                watched: true,
                left: true
            },
            None
        )]
    );
    assert_eq!(removals(&mut w), [format!("/spaces/theirs/members/{ME}")]);
}

// @feature:habits.share
#[test]
fn leave_routine_takes_the_user_out_of_a_list_made_for_it_they_dont_own() {
    let mut w = World::over(vec![
        stored(
            "made",
            "made",
            "list",
            &json!({ "name": "Run", "order": "a1", "forRoutine": true }),
        ),
        stored("h", "made", "habit", &plain()),
    ]);
    w.pulled(&[("made", "editor", 2)]);
    assert_eq!(w.archived("h"), Some(false));
    w.server = Some(Server::default());
    let calls = w.routine(RoutineEvent::Leave {
        id: "h".into(),
        now: NOW,
    });
    assert!(
        matches!(
            &calls[..],
            [(
                Call::RoutineLeft {
                    watched: false,
                    left: true,
                    ..
                },
                None
            )]
        ),
        "{calls:?}"
    );
    assert_eq!(removals(&mut w), [format!("/spaces/made/members/{ME}")]);
}

// @feature:habits.watch
#[test]
fn a_leave_that_fails_says_why() {
    let mut w = watching();
    // (Its details are open: its ⋯ has Stop watching.)
    assert_eq!(w.archived("w"), Some(false));
    w.server = Some(Server {
        offline: true,
        ..Server::default()
    });
    let calls = w.routine(RoutineEvent::Leave {
        id: "w".into(),
        now: NOW,
    });
    assert!(
        matches!(&calls[..], [(Call::RoutineLeft { left: false, .. }, Some(e))] if e == "unreachable"),
        "{calls:?}"
    );
}

// @feature:habits.watch
#[test]
fn leave_refuses_a_routine_of_the_users_own() {
    let mut w = World::new(&[("h", plain())]);
    let calls = w.routine(RoutineEvent::Leave {
        id: "h".into(),
        now: NOW,
    });
    assert_eq!(
        calls,
        [(
            Call::RoutineLeft {
                id: "h".into(),
                name: String::new(),
                watched: false,
                left: false
            },
            None
        )]
    );
}

#[test]
fn the_shell_sends_shown_file_and_leave_as_json() {
    let e: RoutineEvent = serde_json::from_value(json!({
        "event": "shown", "now": NOW, "changes": { "show": ["mine"], "hide": [] },
    }))
    .unwrap();
    assert!(matches!(e, RoutineEvent::Shown { .. }));
    let e: RoutineEvent =
        serde_json::from_value(json!({ "event": "file", "id": "h", "category": null, "now": NOW }))
            .unwrap();
    assert!(matches!(e, RoutineEvent::File { category: None, .. }));
    let e: RoutineEvent =
        serde_json::from_value(json!({ "event": "leave", "id": "h", "now": NOW })).unwrap();
    assert!(matches!(e, RoutineEvent::Leave { .. }));
}

/// The editor in a list whose people aren't known yet reads as not shared; once the shell shows
/// the list's members (which asks for them), Show words the same draft with its mode and Who.
// @feature:habits.in-list @feature:habits.chores
#[test]
fn the_editor_words_its_draft_again_once_its_lists_people_are_known() {
    let mut w = World::over(vec![
        stored(
            "inbox",
            ME,
            "list",
            &json!({ "name": "", "inbox": true, "order": "Zz" }),
        ),
        stored(
            "l1",
            "l1",
            "list",
            &json!({ "name": "Home", "order": "a1" }),
        ),
    ]);
    w.members.insert(
        "l1".into(),
        json!({ "members": [
            member(ME, "alice@example.com", "owner"),
            member("u2", "bob@example.com", "editor"),
        ], "invited": [] }),
    );
    let e = new_in(&w, Some("l1"), None);
    assert!(e.in_list && !e.shared && !e.show_mode);
    w.event(Event::Screens(ScreensEvent::Show {
        key: ScreenKey::Members { list: "l1".into() },
    }));
    w.settle();
    let shown = w
        .editor(EditorInput::Show {
            draft: Box::new(e.draft.clone()),
        })
        .unwrap();
    assert!(shown.shared && shown.show_mode);
    assert_eq!(shown.draft, e.draft);
    let chore = w.change(e.draft, EditorChange::Kind { kind: Kind::Chore });
    assert!(chore.show_who);
}

// @feature:share.area
#[test]
fn inviting_someone_to_an_area_seals_each_list_inside_it_for_them() {
    use ensydo_core::features::sharing::{Event as SharingEvent, SharingOp};
    let mut w = World::new(&[]);
    let garden = w.list("Garden");
    let errands = w.list("Errands");
    w.notes.clear();
    w.event(Event::Lists(ListsEvent::CreateArea {
        now: NOW,
        name: "Home".into(),
        icon: None,
        color: None,
        personal_name: "Personal".into(),
    }));
    w.settle();
    let area = std::mem::take(&mut w.notes)
        .into_iter()
        .find_map(|n| match n {
            SyncOp::Done {
                call: Call::Lists { made: Some(id), .. },
                error: None,
            } => Some(id),
            _ => None,
        })
        .unwrap();
    for id in [&garden, &errands] {
        w.event(Event::Lists(ListsEvent::MoveToArea {
            now: NOW,
            id: id.clone(),
            area: Some(area.clone()),
            to: None,
            stop: false,
        }));
        w.settle();
    }
    let bob = account("bob", "bob@example.com", 0x42);
    let mut server = Server::default();
    server
        .accounts
        .insert("bob@example.com".into(), bob.clone());
    w.server = Some(server);
    w.event(Event::Sharing(SharingEvent::Invite {
        now: NOW,
        list: area.clone(),
        email: "bob@example.com".into(),
        role: None,
        trusted_fingerprint: None,
    }));
    w.settle();
    assert!(
        w.sharing.iter().any(|e| matches!(
            e,
            Effect::Sharing(SharingOp::Done {
                result: SharingOutcome::Invited { user_id },
                ..
            }) if user_id == "bob"
        )),
        "{:?}",
        w.sharing
    );
    // An invitation to the area and to each list in it, each with that list's key sealed for
    // Bob (from the user's identity), the lists naming the area as their parent.
    let me = ensydo_kernel::keys::derive_identity(&MASTER).unwrap();
    let identity = ensydo_kernel::keys::derive_identity(&[0x42; 32]).unwrap();
    let kem = ensydo_kernel::pq::derive_kem_identity(&[0x42; 32]).unwrap();
    let recipient = ensydo_kernel::pq::Recipient {
        public_key: &identity.public_key,
        secret_key: identity.secret_key.as_slice(),
        kem_public_key: &kem.public_key,
        kem_secret_key: kem.secret_key.as_slice(),
    };
    let shares = &w.server().shares;
    let mut sealed: Vec<(String, Value)> = shares
        .iter()
        .map(|(list, body)| {
            assert_eq!(body["to"], "bob", "{body}");
            let text = ensydo_kernel::pq::open_from_user(
                body["sealed"].as_str().unwrap(),
                &me.public_key,
                &recipient,
            )
            .unwrap();
            (list.clone(), serde_json::from_slice(&text).unwrap())
        })
        .collect();
    sealed.sort_by(|a, b| a.0.cmp(&b.0));
    let mut want = vec![area.clone(), garden.clone(), errands.clone()];
    want.sort();
    assert_eq!(
        sealed.iter().map(|(l, _)| l.clone()).collect::<Vec<_>>(),
        want
    );
    for (list, message) in &sealed {
        assert_eq!(message["spaceId"], json!(list));
        assert!(
            message["key"].as_str().is_some_and(|k| !k.is_empty()),
            "{message}"
        );
        let parent = if *list == area {
            Value::Null
        } else {
            json!(area)
        };
        assert_eq!(
            message.get("parent").cloned().unwrap_or(Value::Null),
            parent
        );
    }
}

/// The user's agent's master key, as its record in the user's space keeps it.
fn agent_master(w: &World) -> Vec<u8> {
    let key = w
        .records
        .values()
        .find_map(|r| {
            let p = r.payload.as_ref()?;
            (p["type"] == "agent").then(|| p["fields"]["key"].as_str().unwrap().to_owned())
        })
        .unwrap();
    ensydo_kernel::encoding::from_base64(&key).unwrap()
}

// @feature:share.agents
#[test]
fn an_agent_is_added_to_a_list_with_the_keys_derived_from_its_master_key_not_the_servers() {
    use ensydo_core::features::access::Event as AccessEvent;
    use ensydo_core::features::account::api::Failure;
    use ensydo_core::features::sharing::{Call as SharingCall, Event as SharingEvent, SharingOp};
    let mut w = World::new(&[]);
    let list = w.list("Garden");
    w.serving(&[(list.as_str(), vec![])]);
    w.event(Event::Access(AccessEvent::AddAgent {
        now: NOW,
        name: "Claude".into(),
    }));
    w.settle();
    assert_eq!(w.server().agents.len(), 1);
    let add = |w: &mut World| {
        w.sharing.clear();
        w.event(Event::Sharing(SharingEvent::InviteAgent {
            now: NOW,
            list: list.clone(),
            agent: "agent1".into(),
        }));
        w.settle();
        let ends: Vec<_> = w
            .sharing
            .iter()
            .filter_map(|e| match e {
                Effect::Sharing(SharingOp::Done { call, result }) => {
                    Some((call.clone(), result.clone()))
                }
                _ => None,
            })
            .collect();
        assert_eq!(ends.len(), 1, "{ends:?}");
        let (call, result) = ends.into_iter().next().unwrap();
        assert_eq!(
            call,
            SharingCall::InviteAgent {
                list: list.clone(),
                agent: "agent1".into(),
            }
        );
        result
    };
    // The server says another key is the agent's: nothing is sent.
    let real = w.server().agents[0]["publicKey"].clone();
    let other = account("x", "x@example.com", 0x42);
    w.server().agents[0]["publicKey"] = other["publicKey"].clone();
    assert_eq!(add(&mut w), SharingOutcome::Failed(Failure::code("no_key")));
    assert!(w.server().shares.is_empty());
    // An agent the server doesn't list as the user's: neither.
    let listed = std::mem::take(&mut w.server().agents);
    assert_eq!(add(&mut w), SharingOutcome::Failed(Failure::code("no_key")));
    assert!(w.server().shares.is_empty());
    w.server().agents = listed;
    w.server().agents[0]["publicKey"] = real;
    // The server's KEM key is never used: another one there changes nothing.
    w.server().agents[0]["kemPublicKey"] = other["kemPublicKey"].clone();
    // Its own key: invited, the list's key sealed for the keys its master key gives.
    assert_eq!(
        add(&mut w),
        SharingOutcome::Invited {
            user_id: "agent1".into()
        }
    );
    let master = agent_master(&w);
    let identity = ensydo_kernel::keys::derive_identity(&master).unwrap();
    let kem = ensydo_kernel::pq::derive_kem_identity(&master).unwrap();
    assert_ne!(json!(kem.public_key), w.server().agents[0]["kemPublicKey"]);
    // Trusted as verified, with the keys derived here (the web's `trustContact(…, true)`).
    let contact = w
        .records
        .values()
        .filter_map(|r| r.payload.as_ref())
        .find(|p| p["type"] == "contact" && p["fields"]["userId"] == "agent1")
        .expect("the agent's contact");
    assert_eq!(contact["fields"]["verified"], json!(true));
    assert_eq!(contact["fields"]["kemPublicKey"], json!(kem.public_key));
    let me = ensydo_kernel::keys::derive_identity(&MASTER).unwrap();
    let recipient = ensydo_kernel::pq::Recipient {
        public_key: &identity.public_key,
        secret_key: identity.secret_key.as_slice(),
        kem_public_key: &kem.public_key,
        kem_secret_key: kem.secret_key.as_slice(),
    };
    let shares = &w.server().shares;
    assert_eq!(shares.len(), 1);
    let (to, body) = &shares[0];
    assert_eq!((to, &body["to"]), (&list, &json!("agent1")));
    let text = ensydo_kernel::pq::open_from_user(
        body["sealed"].as_str().unwrap(),
        &me.public_key,
        &recipient,
    )
    .unwrap();
    let message: Value = serde_json::from_slice(&text).unwrap();
    assert_eq!(message["spaceId"], json!(list));
    // Once it's in the list, it isn't added again.
    let agent = json!({ "id": "agent1", "email": null, "publicKey": identity.public_key,
                        "kemPublicKey": kem.public_key, "agentOf": ME, "role": "editor" });
    w.server()
        .people
        .insert(list.clone(), (vec![agent.clone()], vec![]));
    w.server().shares.clear();
    assert!(matches!(
        add(&mut w),
        SharingOutcome::Failed(f) if f.code == "already_member"
    ));
    assert!(w.server().shares.is_empty());
    // Nor once it's invited.
    w.server()
        .people
        .insert(list.clone(), (vec![], vec![agent]));
    assert!(matches!(
        add(&mut w),
        SharingOutcome::Failed(f) if f.code == "already_member"
    ));
    assert!(w.server().shares.is_empty());
}

#[test]
fn a_routine_goes_into_every_list_but_the_inbox() {
    let mut w = World::new(&[("h", plain())]);
    let inbox = w.list("Mine");
    let club = w.list("Club");
    // (Made as one's Inbox each, on two devices: the one nobody else is in is it.)
    for id in [&inbox, &club] {
        let r = w.records.get_mut(id.as_str()).unwrap();
        r.rev += 1;
        r.payload.as_mut().unwrap().get_mut("fields").unwrap()["inbox"] = json!(true);
    }
    w.pulled(&[(inbox.as_str(), "owner", 1), (club.as_str(), "owner", 2)]);
    let offered = serde_json::to_string(&w.sheet("h")).unwrap();
    assert!(
        offered.contains(&club) && !offered.contains(&inbox),
        "{offered}"
    );
    let (_, error) = w.move_to("h", Some(&inbox), "together");
    assert!(error.is_some());
    let (_, error) = w.move_to("h", Some(&club), "together");
    assert_eq!(error, None);
}

/// Another device's change of routine `id`, come by sync.
fn came(w: &mut World, id: &str, fields: &Value) {
    let f = w.records.get_mut(id).unwrap().payload.as_mut().unwrap();
    for (k, v) in fields.as_object().unwrap() {
        f["fields"][k] = v.clone();
    }
}

// @feature:habits.create @feature:habits.description
#[test]
fn a_routines_save_writes_only_what_was_changed_in_the_editor() {
    let mut w = World::new(&[("p", pages())]);
    let start = || EditorInput::Start {
        id: Some("p".into()),
        now: NOW,
        list: None,
        category: None,
        spot: None,
        given: None,
    };
    let mut d = w.editor(start()).unwrap().draft;
    // Through the shells' JSON, as they hold it.
    d = serde_json::from_value(serde_json::to_value(&d).unwrap()).unwrap();
    d.name = "Read pages".into();
    let often = json!({ "type": "times", "per": "week", "count": 3 });
    came(
        &mut w,
        "p",
        &json!({ "often": often, "color": "teal", "description": "From the phone" }),
    );
    let (_, error) = w.save(d);
    assert_eq!(error, None);
    let f = w.fields("p");
    assert_eq!(f["name"], json!("Read pages"));
    assert_eq!(f["often"], often);
    assert_eq!(f["color"], json!("teal"));
    assert_eq!(f["description"], json!("From the phone"));

    // Saved without a change: nothing of it.
    let d = w.editor(start()).unwrap().draft;
    came(&mut w, "p", &json!({ "name": "Pages a day" }));
    let (_, error) = w.save(d);
    assert_eq!(error, None);
    assert_eq!(w.fields("p")["name"], json!("Pages a day"));
}

// @feature:habits.description
#[test]
fn a_description_typed_over_an_older_one_keeps_what_came_since() {
    let mut w = World::new(&[("h", plain())]);
    came(
        &mut w,
        "h",
        &json!({ "description": "Ten pages, before bed" }),
    );
    let describe = |text: &str| RoutineEvent::Describe {
        id: "h".into(),
        description: text.into(),
        was: Some("Ten pages".into()),
        now: NOW,
    };
    // Left as it was: nothing written.
    w.routine(describe("Ten pages"));
    assert_eq!(w.fields("h")["description"], json!("Ten pages, before bed"));
    w.routine(describe("Twenty pages"));
    // Both changed the same line: both stay.
    assert_eq!(
        w.fields("h")["description"],
        json!("Ten pages, before bed\nTwenty pages")
    );
}
