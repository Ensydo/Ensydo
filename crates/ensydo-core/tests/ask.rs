//! Ask's model (`features::ask`, bVpLkmST) on a core whose store and model server are a
//! [`World`]: nothing goes out before a yes, again for a list newly shared, only to the place the
//! key was typed for, only what's kept under "What was sent", and nothing after a log-out.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use std::collections::{BTreeMap, BTreeSet};

use ensydo_core::features::account::{Event as AccountEvent, Sensitive};
use ensydo_core::features::ask::changes::{Held, TaskChange, UNDO, UNDO_MS, Why};
use ensydo_core::features::ask::place::{Choice, Home, Provider};
use ensydo_core::features::ask::question::{InList, MAX_TASKS, MadeTask};
use ensydo_core::features::ask::request::{Exchange, FailureKind, ModelOp};
use ensydo_core::features::ask::{
    CONSENT, Entry, Event as AskEvent, KEEP_MS, KEYS, KeyInput, LOG, MODEL, Outcome, Problem,
    sent_key,
};
use ensydo_core::features::sync::{Call, Event as SyncEvent};
use ensydo_core::screens::{Event as ScreensEvent, Language};
use ensydo_core::{Answer, Core, Effect, Event, Request, Secrets, ServerOp, StorageOp, SyncOp};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::js::stringify;
use ensydo_kernel::keys::{derive_id_key, record_ids};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::sync::transport::Method;
use ensydo_types::payload::{has_null_for_empty, parse_payload};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const MASTER: [u8; 32] = [0x5c; 32];
const SEED: [u8; 32] = [0xa5; 32];
/// 2026-12-16 12:00 in Berlin.
const NOON: i64 = 1_797_418_800_000;
const HOME: &str = "http://10.0.0.5:11434/v1";
/// No real key: the model server is this file.
const KEY: &str = "test-key-1";

/// A request the model server got.
#[derive(Debug, Clone)]
struct Got {
    request: u64,
    method: Method,
    url: String,
    headers: BTreeMap<String, String>,
    body: Value,
}

/// The shell: a store answering every storage request at once, and the model server, which
/// answers `reply` unless `held`.
struct World {
    core: Core,
    records: BTreeMap<String, LocalRecord>,
    meta: BTreeMap<String, String>,
    open: Vec<Request>,
    notes: Vec<SyncOp>,
    now: i64,
    /// The meta key that can't be written.
    full: Option<String>,
    got: Vec<Got>,
    cancelled: Vec<u64>,
    reply: Answer,
    /// Requests to the model stay open, in `waiting`.
    held: bool,
    /// The server's answer to a list's `/members`; offline without.
    members: Option<Value>,
    waiting: Vec<u32>,
}

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    serde_json::from_value(json!({
        "id": id, "spaceId": space, "keyId": "k1", "rev": 1, "seq": 1, "dirty": false,
        "payload": {"type": kind, "schema": 4, "t": "00000000100aadev1", "fields": fields},
    }))
    .unwrap()
}

/// An answer of a server that speaks OpenAI's API.
fn says(answer: &Value) -> Answer {
    let body = json!({"choices": [{
        "finish_reason": "stop", "message": {"content": answer.to_string()},
    }]});
    Answer::Response {
        status: 200,
        body: body.to_string().into_bytes(),
    }
}

/// A written record's payload parses, and says no null for a field with an empty value.
fn parses(record: &LocalRecord, now: i64) {
    if let Some(payload) = &record.payload {
        let json = stringify(&Value::Object(payload.clone()));
        if let Err(e) = parse_payload(&json, now) {
            panic!("{}: {e}: {json}", record.id);
        }
        assert!(!has_null_for_empty(payload), "{}: {json}", record.id);
    }
}

impl World {
    /// The task `t` in list `l1` with a subtask, the task `u` in `l2` (its parent is in another
    /// list, so it's no subtask), the engine open and the screens started.
    fn new() -> Self {
        let mut w = Self {
            core: Core::with_secrets(Secrets {
                seed: Zeroizing::new(SEED),
                master_key: Some(Zeroizing::new(MASTER)),
            }),
            records: BTreeMap::new(),
            meta: BTreeMap::from([
                ("keyedIds".into(), "2".into()),
                ("payloadSchema".into(), "4".into()),
                ("localFormat".into(), "1".into()),
            ]),
            open: Vec::new(),
            notes: Vec::new(),
            now: NOON,
            full: None,
            got: Vec::new(),
            cancelled: Vec::new(),
            reply: says(&json!({"steps": ["Book the hall", "Buy tickets"]})),
            held: false,
            members: None,
            waiting: Vec::new(),
        };
        for r in [
            record("l1", "l1", "list", &json!({"name": "Trip", "order": "a0"})),
            record(
                "l2",
                "l2",
                "list",
                &json!({"name": "Family", "order": "a1"}),
            ),
            record(
                "t",
                "l1",
                "item",
                &json!({"title": "Plan the party", "order": "a0", "body": "Forty\npeople",
                    "checklist": {"c": {"t": "00000000100aadev1",
                        "fields": {"text": "Pick a date", "order": "a0", "done": null}}}}),
            ),
            record(
                "s",
                "l1",
                "item",
                &json!({"title": "Buy tickets", "order": "a1", "parent": "t"}),
            ),
            record(
                "u",
                "l2",
                "item",
                &json!({"title": "Paint the shed", "order": "a2", "parent": "t"}),
            ),
        ] {
            w.records.insert(r.id.clone(), r);
        }
        w.event(Event::Sync(SyncEvent::Open {
            now: NOON,
            user_id: "u1".into(),
            before_merge: false,
        }));
        assert!(
            matches!(
                w.notes.as_slice(),
                [
                    ..,
                    SyncOp::Done {
                        call: Call::Open,
                        error: None
                    }
                ]
            ),
            "{:?}",
            w.notes
        );
        w.event(Event::Screens(ScreensEvent::Start {
            now: NOON,
            zone: "Europe/Berlin".into(),
            me: Some("u1".into()),
            email: None,
            inbox_name: "Inbox".into(),
            language: Language {
                language: "en".into(),
                day_first: true,
            },
            week_starts_on: None,
            server: None,
        }));
        w.notes.clear();
        w
    }

    /// Ollama on another computer picked, without a key.
    fn with_home() -> Self {
        let mut w = Self::new();
        assert_eq!(w.choose(Provider::Ollama, HOME, KeyInput::None), None);
        w
    }

    fn take(&mut self, requests: Vec<Request>) {
        for r in requests {
            match (&r.id, &r.effect) {
                (Some(_), _) => self.open.push(r),
                (None, Effect::Sync(op)) => self.notes.push(op.clone()),
                (None, Effect::Model(ModelOp::Cancel { request })) => self.cancelled.push(*request),
                (None, _) => {}
            }
        }
    }

    /// Sends `e` and answers what's asked, the first asked first.
    fn event(&mut self, e: Event) {
        let requests = self.core.update(e);
        self.take(requests);
        self.settle();
    }

    fn settle(&mut self) {
        while !self.open.is_empty() {
            let r = self.open.remove(0);
            let id = r.id.unwrap();
            let answer = match &r.effect {
                Effect::Storage(op) => self.store(op),
                Effect::Model(op) => {
                    self.serve(op);
                    if self.held {
                        self.waiting.push(id);
                        continue;
                    }
                    self.reply.clone()
                }
                Effect::Server(ServerOp::Fetch { path, .. })
                    if self.members.is_some() && path.ends_with("/members") =>
                {
                    Answer::Response {
                        status: 200,
                        body: serde_json::to_vec(&self.members).unwrap(),
                    }
                }
                _ => Answer::Failed {
                    message: "offline".into(),
                },
            };
            self.answer(id, answer);
        }
    }

    fn answer(&mut self, id: u32, answer: Answer) {
        let requests = self.core.resolve_at(id, self.now, answer).unwrap();
        self.take(requests);
    }

    /// The model server takes a request.
    fn serve(&mut self, op: &ModelOp) {
        let ModelOp::Send {
            request,
            method,
            url,
            headers,
            body,
        } = op
        else {
            panic!("a cancel is never answered")
        };
        self.got.push(Got {
            request: *request,
            method: *method,
            url: url.clone(),
            headers: headers
                .iter()
                .map(|(k, v)| (k.clone(), v.expose().to_owned()))
                .collect(),
            body: serde_json::from_slice(&body.0).unwrap_or(Value::Null),
        });
    }

    /// The store: each op in one transaction.
    fn store(&mut self, op: &StorageOp) -> Answer {
        let records = |f: &dyn Fn(&LocalRecord) -> bool| Answer::Records {
            records: self.records.values().filter(|r| f(r)).cloned().collect(),
        };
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
            StorageOp::Dirty => records(&|r| r.dirty && r.payload.is_some()),
            StorageOp::Pending => records(&|r| r.pending.is_some()),
            StorageOp::PutIfUnchanged { rows } => {
                let conflicts: Vec<String> = rows
                    .iter()
                    .filter(|row| {
                        self.records
                            .get(&row.record.id)
                            .map_or((0, 0), |s| (s.rev, s.seq))
                            != (row.base_rev, row.base_seq)
                    })
                    .map(|row| row.record.id.clone())
                    .collect();
                if conflicts.is_empty() {
                    for row in rows {
                        parses(&row.record, self.now);
                        self.records
                            .insert(row.record.id.clone(), row.record.clone());
                    }
                }
                Answer::Put { conflicts }
            }
            StorageOp::RemoveUnchanged { revs } => {
                let mut ids = Vec::new();
                for r in revs {
                    match self.records.get(&r.id) {
                        Some(s) if s.rev != r.rev => ids.push(r.id.clone()),
                        _ => {
                            self.records.remove(&r.id);
                        }
                    }
                }
                Answer::Ids { ids }
            }
            StorageOp::Remove { ids } => {
                for id in ids {
                    self.records.remove(id);
                }
                Answer::Done
            }
            StorageOp::GetMeta { key } => Answer::Meta {
                value: self.meta.get(key).cloned(),
            },
            StorageOp::Clear => {
                self.records.clear();
                self.meta.clear();
                Answer::Done
            }
            StorageOp::SetMeta { key, .. } if self.full.as_deref() == Some(key.as_str()) => {
                Answer::Failed {
                    message: "disk full".into(),
                }
            }
            StorageOp::SetMeta { key, value } => {
                self.meta.insert(key.clone(), value.clone());
                Answer::Done
            }
            StorageOp::SetMetaIf {
                key,
                expected,
                value,
            } => {
                if self.meta.get(key) == expected.as_ref() {
                    self.meta.insert(key.clone(), value.clone());
                    Answer::Put { conflicts: vec![] }
                } else {
                    Answer::Put {
                        conflicts: vec![key.clone()],
                    }
                }
            }
            other => panic!("not asked here: {other:?}"),
        }
    }

    /// Sends an Ask event; the calls that ended, with their errors.
    fn ask(&mut self, e: AskEvent) -> Vec<(Call, Option<String>)> {
        self.event(Event::Ask(e));
        self.ended()
    }

    fn ended(&mut self) -> Vec<(Call, Option<String>)> {
        std::mem::take(&mut self.notes)
            .into_iter()
            .filter_map(|n| match n {
                SyncOp::Done { call, error } => Some((call, error)),
                _ => None,
            })
            .collect()
    }

    fn choose(&mut self, provider: Provider, base: &str, key: KeyInput) -> Option<Problem> {
        let now = self.now;
        let ended = self.ask(AskEvent::Choose {
            now,
            choice: Choice {
                provider,
                base: base.into(),
                model: "m1".into(),
            },
            key,
        });
        match ended.as_slice() {
            [(Call::AskSetup { problem, .. }, None)] => *problem,
            other => panic!("no setup: {other:?}"),
        }
    }

    fn agree(&mut self, provider: Provider, base: &str, shared: &[&str]) {
        let now = self.now;
        self.ask(AskEvent::Agree {
            now,
            provider,
            base: base.into(),
            shared: shared.iter().map(|s| (*s).to_owned()).collect(),
        });
    }

    /// Suggests steps for `t`: how it ended.
    fn steps(&mut self) -> Outcome {
        self.steps_for("t")
    }

    fn steps_for(&mut self, task: &str) -> Outcome {
        let now = self.now;
        let ended = self.ask(AskEvent::Steps {
            now,
            call: 7,
            task: task.into(),
        });
        one(ended)
    }

    fn question(&mut self, question: &str) -> Outcome {
        one(self.ask(asks(question)))
    }

    /// The instructions the model got last: the person's lists and tasks.
    fn told(&self) -> &str {
        let body = &self.got.last().unwrap().body;
        let system = body.pointer("/messages/0/content");
        system.and_then(Value::as_str).unwrap()
    }

    /// Writes a task, as another device's change does.
    fn set(&mut self, id: &str, list: &str, fields: &Value) {
        self.put(record(id, list, "item", fields));
    }

    fn put(&mut self, mut r: LocalRecord) {
        r.rev += 1;
        r.seq += 1;
        self.records.insert(r.id.clone(), r);
        self.event(Event::Sync(SyncEvent::Open {
            now: NOON,
            user_id: "u1".into(),
            before_merge: false,
        }));
        self.notes.clear();
    }

    /// With an Inbox and the lists' keys, as every account has.
    fn with_inbox() -> Self {
        let mut w = Self::new();
        let fields = json!({"name": "Inbox", "inbox": true, "order": "0"});
        w.put(record("in", "in", "list", &fields));
        let id_key = derive_id_key(&MASTER).unwrap();
        for list in ["l1", "l2", "in"] {
            let id = record_ids::key(id_key.as_slice(), list, 1).unwrap();
            let mut key = record(&id, "u1", "key", &json!({}));
            key.key_id = "master".into();
            key.payload = Some(
                json!({"type": "key", "schema": 4, "spaceId": list, "version": 1,
                    "key": to_base64(&[7; 32]), "t": "00000000100aadev1"})
                .as_object()
                .cloned()
                .unwrap(),
            );
            w.put(key);
        }
        w
    }

    /// The stored task titled `title`.
    fn stored_task(&self, title: &str) -> &LocalRecord {
        self.records
            .values()
            .find(|r| {
                r.payload
                    .as_ref()
                    .and_then(|p| p.get("fields")?.get("title"))
                    .is_some_and(|t| t == title)
            })
            .unwrap_or_else(|| panic!("no task {title}"))
    }

    fn sent(&mut self) -> Vec<Entry> {
        let now = self.now;
        match self.ask(AskEvent::Sent { now }).remove(0) {
            (Call::AskSent { entries }, None) => entries,
            other => panic!("no list: {other:?}"),
        }
    }

    /// The person's lists: `shared` have two people in them.
    fn share(&mut self, shared: &[&str]) {
        let spaces: Vec<Value> = ["l1", "l2"]
            .iter()
            .map(|l| {
                let members = if shared.contains(l) { 2 } else { 1 };
                json!({"id": l, "kind": "list", "role": "owner", "members": members})
            })
            .collect();
        self.meta
            .insert("spaces".into(), Value::Array(spaces).to_string());
    }

    /// With everything a move needs and a yes, for changes.
    fn for_changes() -> Self {
        let mut w = Self::with_inbox();
        assert_eq!(w.choose(Provider::Ollama, HOME, KeyInput::None), None);
        w.agree(Provider::Ollama, HOME, &["l1", "l2"]);
        w
    }

    /// The model proposes `changes`, each task named by its title: what's shown.
    fn proposed(&mut self, mut changes: Value) -> Vec<TaskChange> {
        // (The refs are the ones of a question that sends the same.)
        self.reply = says(&json!({"answer": "Well", "tasks": [], "make": [], "change": []}));
        self.question("Change them");
        let told = self.told().to_owned();
        let ref_of = |name: &Value| {
            let name = format!(": {}", name.as_str().unwrap());
            let line = told.lines().find(|l| {
                let after = l.split_once(&name).map(|(_, after)| after);
                after.is_some_and(|a| a.is_empty() || a.starts_with(" ·") || a.starts_with(" ("))
            });
            line.unwrap_or_else(|| panic!("{name}: {told}"))
                .split(':')
                .next()
                .unwrap()
                .to_owned()
        };
        for c in changes.as_array_mut().unwrap() {
            for key in ["task", "list"] {
                if c.get(key).is_some_and(Value::is_string) {
                    c[key] = ref_of(&c[key]).into();
                }
            }
        }
        self.reply = says(&json!({"answer": "", "tasks": [], "make": [], "change": changes}));
        match self.question("Change them") {
            Outcome::Answer {
                change, more: 0, ..
            } => change,
            other => panic!("no changes: {other:?}"),
        }
    }

    fn change(&mut self, tasks: Vec<TaskChange>) -> Outcome {
        let now = self.now;
        one(self.ask(AskEvent::Change {
            now,
            call: 9,
            tasks,
        }))
    }

    /// The last change as its undo shows it.
    fn last(&mut self) -> (i64, Vec<TaskChange>) {
        let now = self.now;
        match one(self.ask(AskEvent::LastChange { now, call: 9 })) {
            Outcome::Last { at, tasks } => (at, tasks),
            other => panic!("no last change: {other:?}"),
        }
    }

    fn undo(&mut self, at: i64, tasks: Vec<TaskChange>) -> Outcome {
        let now = self.now;
        one(self.ask(AskEvent::UndoChange {
            now,
            call: 9,
            at,
            tasks,
        }))
    }

    fn fields_of(&self, title: &str) -> Value {
        self.stored_task(title).payload.as_ref().unwrap()["fields"].clone()
    }

    /// Everything the store holds, as one text.
    fn stored(&self) -> String {
        format!("{:?}", self.meta)
    }
}

fn one(mut ended: Vec<(Call, Option<String>)>) -> Outcome {
    assert_eq!(ended.len(), 1, "{ended:?}");
    match ended.remove(0) {
        (
            Call::Ask {
                outcome: Some(outcome),
                ..
            },
            None,
        ) => outcome,
        other => panic!("no outcome: {other:?}"),
    }
}

fn asks(question: &str) -> AskEvent {
    AskEvent::Question {
        now: NOON,
        call: 7,
        question: question.into(),
        earlier: Vec::new(),
    }
}

fn made(title: &str, list: Option<(&str, &str)>) -> MadeTask {
    MadeTask {
        title: title.into(),
        list: list.map(|(id, name)| InList {
            id: id.into(),
            name: name.into(),
            shared: false,
        }),
        date: None,
        note: None,
    }
}

fn typed(key: &str) -> KeyInput {
    KeyInput::Typed { value: key.into() }
}

fn shared_of(outcome: &Outcome) -> Vec<&str> {
    match outcome {
        Outcome::NeedsConsent { shared, .. } => shared.iter().map(|l| l.id.as_str()).collect(),
        other => panic!("not asked: {other:?}"),
    }
}

fn is_steps(outcome: &Outcome) -> bool {
    matches!(outcome, Outcome::Steps { .. })
}

#[test]
fn steps_come_from_the_model_picked_after_a_yes_and_are_new_ones() {
    let mut w = World::new();
    assert_eq!(w.steps(), Outcome::NoModel);
    assert_eq!(w.choose(Provider::Ollama, HOME, KeyInput::None), None);

    let asked = w.steps();
    let Outcome::NeedsConsent { place, shared } = &asked else {
        panic!("not asked: {asked:?}")
    };
    assert_eq!(
        (place.host.as_str(), place.home),
        ("10.0.0.5:11434", Some(Home::Network))
    );
    assert!(shared.is_empty());
    assert!(w.got.is_empty(), "nothing goes out before the yes");
    assert!(w.sent().is_empty());

    w.agree(Provider::Ollama, HOME, &[]);
    let Outcome::Steps { steps } = w.steps() else {
        panic!("no steps")
    };
    // "Buy tickets" is a subtask already.
    let steps: Vec<&str> = steps.iter().map(Sensitive::expose).collect();
    assert_eq!(steps, ["Book the hall"]);

    let [got] = w.got.as_slice() else {
        panic!("one request: {:?}", w.got)
    };
    assert_eq!(got.method, Method::Post);
    assert_eq!(got.url, format!("{HOME}/chat/completions"));
    assert_eq!(
        got.headers.keys().collect::<Vec<_>>(),
        ["content-type"],
        "no key, no session, nothing else"
    );
    assert_eq!(got.body["model"], "m1");
    assert_eq!(
        got.body["messages"][1]["content"],
        "Task: Plan the party\nList: Trip\nDescription: Forty people\nChecklist: Pick a date\n\
         Subtasks it has: Buy tickets"
    );
    let system = got.body["messages"][0]["content"].as_str().unwrap();
    assert!(system.contains("(the app is in English)"), "{system}");
    assert!(system.ends_with("Today is 2026-12-16."), "{system}");
    let format = &got.body["response_format"]["json_schema"];
    assert_eq!(format["strict"], true);
    assert_eq!(format["schema"]["required"], json!(["steps"]));
}

#[test]
fn anthropic_gets_its_own_request_with_the_key_in_its_own_header() {
    let mut w = World::new();
    let base = "https://api.anthropic.com";
    assert_eq!(
        w.choose(Provider::Anthropic, base, KeyInput::None),
        Some(Problem::Key)
    );
    assert_eq!(w.choose(Provider::Anthropic, "", typed(KEY)), None);
    w.agree(Provider::Anthropic, base, &[]);
    w.reply = Answer::Response {
        status: 200,
        body: json!({"stop_reason": "end_turn",
            "content": [{"type": "text", "text": "{\"steps\":[\"Call\"]}"}]})
        .to_string()
        .into_bytes(),
    };
    assert!(is_steps(&w.steps()));
    let got = w.got.remove(0);
    assert_eq!(got.url, "https://api.anthropic.com/v1/messages");
    assert_eq!(got.headers["x-api-key"], KEY);
    assert_eq!(got.headers["anthropic-version"], "2026-10-21");
    assert!(!got.headers.contains_key("authorization"));
    assert_eq!(got.body["output_config"]["format"]["type"], "json_schema");
    assert_eq!(got.body["messages"].as_array().unwrap().len(), 1);
}

#[test]
fn a_shared_list_no_earlier_yes_named_asks_again() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    assert!(is_steps(&w.steps()));

    // The task's list is shared now.
    w.share(&["l1"]);
    assert_eq!(shared_of(&w.steps()), ["l1"]);
    w.agree(Provider::Ollama, HOME, &["l1"]);
    assert!(is_steps(&w.steps()));

    // So is another: asked for its own tasks only, and the earlier yes still counts.
    w.share(&["l1", "l2"]);
    assert!(is_steps(&w.steps()));
    assert_eq!(shared_of(&w.steps_for("u")), ["l2"]);
    assert_eq!(w.got.len(), 3, "only what was agreed to went out");
    w.agree(Provider::Ollama, HOME, &["l2"]);
    assert!(is_steps(&w.steps_for("u")));
    assert!(is_steps(&w.steps()));
}

#[test]
fn a_list_someone_else_owns_is_shared_whatever_the_count_says() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.meta.insert(
        "spaces".into(),
        json!([{"id": "l1", "kind": "list", "role": "editor", "members": 1}]).to_string(),
    );
    assert_eq!(shared_of(&w.steps()), ["l1"]);
    assert!(w.got.is_empty());
}

#[test]
fn a_yes_and_a_key_are_for_one_place_only() {
    let mut w = World::new();
    let other = "http://10.0.0.6:11434/v1";
    assert_eq!(w.choose(Provider::Ollama, HOME, typed(KEY)), None);
    w.agree(Provider::Ollama, HOME, &[]);
    assert!(is_steps(&w.steps()));
    assert_eq!(w.got[0].headers["authorization"], format!("Bearer {KEY}"));

    // Another address: asked again, and the kept key stays behind.
    assert_eq!(w.choose(Provider::Ollama, other, KeyInput::Kept), None);
    assert_eq!(shared_of(&w.steps()), [""; 0]);
    w.agree(Provider::Ollama, other, &[]);
    assert!(is_steps(&w.steps()));
    assert!(w.got[1].url.starts_with(other));
    assert!(!w.got[1].headers.contains_key("authorization"));

    // The settings' list of models is no way around it.
    let models = |w: &mut World, base: &str| {
        w.reply = Answer::Response {
            status: 200,
            body: br#"{"data":[{"id":"m1"},{"id":"m2"}]}"#.to_vec(),
        };
        one(w.ask(AskEvent::Models {
            now: NOON,
            call: 1,
            provider: Provider::Ollama,
            base: base.into(),
            key: KeyInput::Kept,
        }))
    };
    let both = Outcome::Models {
        models: vec!["m1".into(), "m2".into()],
    };
    assert_eq!(models(&mut w, other), both);
    assert!(!w.got[2].headers.contains_key("authorization"));
    assert_eq!(models(&mut w, HOME), both);
    assert_eq!(w.got[3].headers["authorization"], format!("Bearer {KEY}"));
    assert_eq!(w.got[3].method, Method::Get);
    assert_eq!(w.got[3].url, format!("{HOME}/models"));
    assert_eq!(w.sent().len(), 2, "no task went with those");
}

#[test]
fn a_setup_with_a_problem_saves_nothing() {
    let mut w = World::with_home();
    let before = w.meta.clone();
    for (provider, base, key, problem) in [
        (Provider::Other, "nowhere", KeyInput::None, Problem::Address),
        (Provider::OpenAi, "", KeyInput::Kept, Problem::Key),
        (Provider::OpenAi, "", typed("a\r\nx: 1"), Problem::Key),
        // An empty field stands for the key kept, and there's none.
        (Provider::OpenAi, "", typed("  "), Problem::Key),
        // Plain http over the internet.
        (
            Provider::Other,
            "http://93.184.216.34/v1",
            typed(KEY),
            Problem::Address,
        ),
    ] {
        assert_eq!(w.choose(provider, base, key), Some(problem));
    }
    assert_eq!(w.meta, before);
}

#[test]
fn a_key_field_left_empty_keeps_the_key() {
    let mut w = World::new();
    w.choose(Provider::Ollama, HOME, typed(KEY));
    assert_eq!(w.choose(Provider::Ollama, HOME, typed("  ")), None);
    w.agree(Provider::Ollama, HOME, &[]);
    assert!(is_steps(&w.steps()));
    let auth = &w.got[0].headers["authorization"];
    assert_eq!(auth, &format!("Bearer {KEY}"));
}

/// A list that can't be read stops requests, not the settings, and clearing it leaves no text.
#[test]
fn clearing_a_list_that_cannot_be_read_empties_its_texts() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    for _ in 0..3 {
        assert!(is_steps(&w.steps()));
    }
    // A slot whose text was never written, below others.
    w.meta.remove(&sent_key(1));
    w.meta.insert(LOG.into(), "{".into());
    let ended = w.ask(AskEvent::Open { now: NOON });
    assert!(
        matches!(
            ended.as_slice(),
            [(
                Call::AskSetup {
                    choice: Some(_),
                    ..
                },
                None
            )]
        ),
        "{ended:?}"
    );
    assert!(w.stored().contains("Plan the party"));
    w.ask(AskEvent::ClearSent { now: NOON });
    assert!(!w.stored().contains("Plan the party"), "{}", w.stored());
    assert!(w.sent().is_empty());
    assert!(is_steps(&w.steps()), "and requests go again");
}

#[test]
fn what_cannot_be_kept_is_not_sent() {
    for row in [LOG.to_owned(), sent_key(0)] {
        let mut w = World::with_home();
        w.agree(Provider::Ollama, HOME, &[]);
        w.full = Some(row);
        let ended = w.ask(AskEvent::Steps {
            now: NOON,
            call: 7,
            task: "t".into(),
        });
        assert!(
            matches!(
                ended.as_slice(),
                [(Call::Ask { asked: 7, outcome: None }, Some(e))] if e.contains("disk full")
            ),
            "{ended:?}"
        );
        assert!(w.got.is_empty());
        w.full = None;
        assert!(
            w.sent().is_empty(),
            "nothing was sent, so nothing is listed"
        );
        assert!(is_steps(&w.steps()), "and the next one goes");
        assert_eq!(w.sent().len(), 1);
    }
    // Nor with a list that can't be read: its texts would be lost sight of.
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.meta.insert(LOG.into(), "{".into());
    let ended = w.ask(AskEvent::Steps {
        now: NOON,
        call: 7,
        task: "t".into(),
    });
    assert!(matches!(ended.as_slice(), [(_, Some(_))]), "{ended:?}");
    assert!(w.got.is_empty());
}

#[test]
fn what_was_sent_is_listed_for_thirty_days_and_can_be_cleared() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.steps();
    w.now += 1000;
    w.steps();
    let entries = w.sent();
    let ats: Vec<i64> = entries.iter().map(|e| e.at).collect();
    assert_eq!(ats, [NOON + 1000, NOON]);
    assert_eq!(entries[0].base, HOME);

    let text = |w: &mut World, slot, at| {
        let now = w.now;
        match w.ask(AskEvent::SentRequest { now, slot, at }).remove(0) {
            (Call::AskRequest { prompt, .. }, None) => prompt.map(|p| p.user.expose().to_owned()),
            other => panic!("no text: {other:?}"),
        }
    };
    let first = entries[1].slot;
    let sent = text(&mut w, first, NOON).unwrap();
    assert_eq!(sent, w.got[0].body["messages"][1]["content"]);
    assert_eq!(text(&mut w, first, NOON + 1), None, "another's time");

    // The first is too old now: gone, and its text with it.
    w.now = NOON + KEEP_MS;
    assert_eq!(w.sent().len(), 1);
    assert_eq!(w.meta[&sent_key(first)], "");
    assert_eq!(text(&mut w, first, NOON), None);
    // Its slot is taken again.
    w.steps();
    assert_eq!(w.sent()[0].slot, first);

    let now = w.now;
    w.ask(AskEvent::ClearSent { now });
    assert!(w.sent().is_empty());
    assert!(!w.stored().contains("Plan the party"), "{}", w.stored());
}

#[test]
fn removing_the_model_forgets_every_key_and_yes() {
    let mut w = World::new();
    w.choose(Provider::OpenAi, "", typed("test-key-2"));
    w.choose(Provider::Ollama, HOME, typed(KEY));
    w.agree(Provider::Ollama, HOME, &[]);
    assert!(w.stored().contains(KEY) && w.stored().contains("test-key-2"));
    let ended = w.ask(AskEvent::Remove { now: NOON });
    assert!(matches!(
        ended.as_slice(),
        [(
            Call::AskSetup {
                choice: None,
                key: false,
                problem: None
            },
            None
        )]
    ));
    assert!(!w.stored().contains("test-key"), "{}", w.stored());
    assert_eq!(w.steps(), Outcome::NoModel);
    w.choose(Provider::Ollama, HOME, KeyInput::Kept);
    assert_eq!(shared_of(&w.steps()), [""; 0], "asked again");
}

#[test]
fn a_stopped_request_ends_at_once_and_its_late_answer_is_dropped() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.held = true;
    let steps = AskEvent::Steps {
        now: NOON,
        call: 7,
        task: "t".into(),
    };
    assert!(w.ask(steps.clone()).is_empty());
    // The same number again while it runs is ignored.
    assert!(w.ask(steps.clone()).is_empty());
    assert_eq!(w.got.len(), 1);

    let stop = AskEvent::Stop { now: NOON, call: 7 };
    assert_eq!(one(w.ask(stop.clone())), Outcome::Stopped);
    assert_eq!(w.cancelled, [w.got[0].request]);
    assert!(w.ask(stop).is_empty(), "over already");

    // The number is free again, and the first one's late answer isn't taken for the second's.
    assert!(w.ask(steps).is_empty());
    let (first, second) = (w.waiting[0], w.waiting[1]);
    w.answer(first, w.reply.clone());
    w.settle();
    assert!(w.ended().is_empty());
    w.answer(second, w.reply.clone());
    w.settle();
    assert!(is_steps(&one(w.ended())));
    assert_ne!(w.got[0].request, w.got[1].request);
}

#[test]
fn a_log_out_leaves_nothing_breaks_off_requests_and_drops_their_answers() {
    let mut w = World::with_home();
    w.choose(Provider::Ollama, HOME, typed(KEY));
    w.agree(Provider::Ollama, HOME, &[]);
    w.held = true;
    w.ask(AskEvent::Steps {
        now: NOON,
        call: 7,
        task: "t".into(),
    });
    w.event(Event::Account(AccountEvent::SignOut {
        now: NOON,
        force: true,
    }));
    assert_eq!(w.cancelled, [w.got[0].request]);
    for row in [MODEL, KEYS, CONSENT, LOG] {
        assert!(!w.meta.contains_key(row), "{row}");
    }
    w.ended();
    let late = w.waiting.remove(0);
    w.answer(late, w.reply.clone());
    w.settle();
    assert!(w.ended().is_empty());
    assert!(!w.stored().contains(KEY) && !w.stored().contains("party"));
    // Nothing goes out any more, nor is anything kept.
    w.ask(AskEvent::Steps {
        now: NOON,
        call: 8,
        task: "t".into(),
    });
    assert_eq!(w.got.len(), 1);
    assert!(!w.stored().contains("party"));
}

#[test]
fn a_failure_says_which_and_a_task_that_is_gone_sends_nothing() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    let kind = |w: &mut World, reply: Answer| {
        w.reply = reply;
        match w.steps() {
            Outcome::Failed(f) => f.kind,
            other => panic!("no failure: {other:?}"),
        }
    };
    let offline = Answer::Failed {
        message: "refused".into(),
    };
    assert_eq!(kind(&mut w, offline), FailureKind::Unreachable);
    // The shell follows no redirect: one is the server's failure.
    let moved = Answer::Response {
        status: 302,
        body: Vec::new(),
    };
    assert_eq!(kind(&mut w, moved), FailureKind::Server);
    let known = says(&json!({"steps": ["buy tickets"]}));
    assert_eq!(kind(&mut w, known), FailureKind::Answer);

    let got = w.got.len();
    let ended = w.ask(AskEvent::Steps {
        now: NOON,
        call: 7,
        task: "nope".into(),
    });
    assert_eq!(one(ended), Outcome::Gone);
    assert_eq!(w.got.len(), got);
}

#[test]
fn a_question_is_answered_from_the_tasks_with_what_it_names() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.reply = says(&json!({
        "answer": " Paint the shed. ",
        "tasks": ["t1", "t1", "t99", 3],
        "make": [
            {"title": "Buy\npaint", "list": "l2", "date": "2026-12-20", "note": "Green"},
            {"title": "Rent a ladder", "list": "l9", "date": "2026-02-30", "note": " "},
            {"title": " ", "list": null, "date": null, "note": null},
            {"list": "l1"},
        ],
    }));
    let outcome = w.question("What about the shed?");
    let Outcome::Answer {
        text, tasks, make, ..
    } = outcome
    else {
        panic!("{outcome:?}")
    };
    assert_eq!(text.expose(), "Paint the shed.");
    assert_eq!(
        tasks.len(),
        1,
        "a ref that isn't there, or twice, is left out"
    );
    assert_eq!(
        tasks[0].id, "u",
        "what the question's words find goes first"
    );
    assert_eq!(tasks[0].title.expose(), "Paint the shed");
    assert_eq!(tasks[0].list.expose(), "Family");
    let paint = MadeTask {
        date: Some("2026-12-20".into()),
        note: Some("Green".into()),
        ..made("Buy paint", Some(("l2", "Family")))
    };
    assert_eq!(make, [paint, made("Rent a ladder", None)]);

    let told = w.told();
    for line in [
        "Today is Wednesday, 2026-12-16.",
        "l1: Trip\nl2: Family",
        "Tasks (all):\nt1: Paint the shed · list l2",
        "Plan the party · list l1\n  description: Forty people\n  checklist: Pick a date",
    ] {
        assert!(told.contains(line), "{line}: {told}");
    }
    let messages = w.got[0].body["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 2);
    assert_eq!(
        messages[1],
        json!({"role": "user", "content": "What about the shed?"})
    );
    assert_eq!(w.sent().len(), 1, "it's under what was sent");
    assert_eq!(w.records.len(), 5, "nothing is written yet");
}

#[test]
fn a_question_goes_on_from_the_ones_before() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.reply = says(&json!({"answer": "Yes.", "tasks": [], "make": []}));
    w.ask(AskEvent::Question {
        now: NOON,
        call: 7,
        question: "And then?".into(),
        earlier: vec![Exchange {
            question: "What's first?".into(),
            answer: "The hall.".into(),
        }],
    });
    let messages = w.got[0].body["messages"].as_array().unwrap();
    assert_eq!(
        messages[1..],
        [
            json!({"role": "user", "content": "What's first?"}),
            json!({"role": "assistant", "content": "The hall."}),
            json!({"role": "user", "content": "And then?"}),
        ]
    );
    let kept = &w.meta[&sent_key(0)];
    assert!(kept.contains("The hall."), "the log has all that went out");
}

#[test]
fn a_question_names_every_list_so_each_shared_one_needs_a_yes() {
    let mut w = World::with_home();
    assert!(shared_of(&w.question("What's next?")).is_empty());
    w.agree(Provider::Ollama, HOME, &[]);
    w.share(&["l2"]);
    assert_eq!(shared_of(&w.question("What about the party?")), ["l2"]);
    assert!(w.got.is_empty(), "nothing went out before the yes");
    w.agree(Provider::Ollama, HOME, &["l2"]);
    w.reply = says(&json!({"answer": "It's on.", "tasks": [], "make": []}));
    let outcome = w.question("What about the party?");
    assert!(matches!(outcome, Outcome::Answer { .. }), "{outcome:?}");
}

#[test]
fn a_task_to_make_says_whether_others_would_see_it() {
    let mut w = World::with_home();
    w.share(&["l2"]);
    w.agree(Provider::Ollama, HOME, &["l2"]);
    w.reply = says(&json!({"answer": "", "tasks": [], "make": [
        {"title": "One", "list": "l1", "date": null, "note": null},
        {"title": "Two", "list": "l2", "date": null, "note": null},
    ]}));
    let outcome = w.question("Plan the party");
    let Outcome::Answer { make, .. } = outcome else {
        panic!("{outcome:?}")
    };
    let shared = make.iter().map(|t| t.list.as_ref().unwrap().shared);
    assert_eq!(shared.collect::<Vec<_>>(), [false, true]);
}

#[test]
fn due_tasks_and_ones_done_lately_go_along_and_long_done_ones_do_not() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.set(
        "s",
        "l1",
        &json!({"title": "Buy tickets", "order": "b", "priority": 3, "tags": ["Fun"],
            "start": {"date": "2026-12-18", "time": "09:30"}, "deadline": {"date": "2026-12-19"}}),
    );
    w.set(
        "d1",
        "l1",
        &json!({"title": "Call Ann", "order": "d", "completedAt": "2026-12-14T09:00:00.000Z"}),
    );
    w.set(
        "d2",
        "l1",
        &json!({"title": "Call Bob", "order": "e", "completedAt": "2026-11-14T09:00:00.000Z"}),
    );
    w.reply = says(&json!({"answer": "Tickets.", "tasks": ["t1"], "make": []}));
    let outcome = w.question("So?");
    let Outcome::Answer { tasks, .. } = outcome else {
        panic!("{outcome:?}")
    };
    assert_eq!(tasks[0].id, "s", "what's due goes first");
    let told = w.told();
    assert!(
        told.contains(
            "t1: Buy tickets · list l1 · starts 2026-12-18 09:30 · deadline 2026-12-19 · \
             priority high · tags #Fun"
        ),
        "{told}"
    );
    assert!(
        told.contains("Call Ann · list l1 · done 2026-12-14"),
        "{told}"
    );
    assert!(!told.contains("Call Bob"), "{told}");
}

#[test]
fn a_question_sends_a_few_hundred_tasks_at_most() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    for i in 0..MAX_TASKS {
        let id = format!("x{i}");
        let fields = json!({"title": format!("Errand {i}"), "order": "x", "body": "Details"});
        w.records
            .insert(id.clone(), record(&id, "l1", "item", &fields));
    }
    w.set(
        "last",
        "l2",
        &json!({"title": "Feed the llama", "order": "z"}),
    );
    w.reply = says(&json!({"answer": "Hay.", "tasks": [], "make": []}));
    w.question("What does the llama eat?");
    let told = w.told();
    assert!(told.contains("t1: Feed the llama"), "{told}");
    assert!(told.contains("Tasks (the 300 most relevant):"));
    assert!(told.contains("\nt300: ") && !told.contains("\nt301: "));
    assert!(told.matches("description: ").count() <= 20);
}

#[test]
fn an_answer_with_nothing_in_it_is_a_failure() {
    let mut w = World::with_home();
    w.agree(Provider::Ollama, HOME, &[]);
    w.reply = says(&json!({"answer": "", "tasks": ["t77"], "make": []}));
    let outcome = w.question("What's next?");
    assert!(
        matches!(&outcome, Outcome::Failed(f) if f.kind == FailureKind::Answer),
        "{outcome:?}"
    );
}

#[test]
fn picked_tasks_are_made_as_written_and_nothing_goes_out() {
    // No model is set up: making needs none.
    let mut w = World::with_inbox();
    let tasks = vec![
        MadeTask {
            date: Some("2026-12-20".into()),
            note: Some("Green".into()),
            ..made("Buy paint tomorrow #house !!", Some(("l2", "Family")))
        },
        made("Rent a ladder", Some(("l2", "Family"))),
        made("Ask Ann", None),
        made("Ask Bob", Some(("gone", "Gone"))),
    ];
    w.event(Event::Ask(AskEvent::Make {
        now: NOON,
        call: 9,
        tasks,
    }));
    assert!(w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
    let outcome = one(w.ended());
    let Outcome::Made { ids } = outcome else {
        panic!("{outcome:?}")
    };
    let first = w.stored_task("Buy paint tomorrow #house !!");
    let second = w.stored_task("Rent a ladder");
    let others = ["Ask Ann", "Ask Bob"].map(|title| w.stored_task(title));
    let all = [first, second, others[0], others[1]].map(|r| r.id.clone());
    assert_eq!(ids, all, "in their order");
    assert!(
        others.iter().all(|r| r.space_id == "in"),
        "without a list, or one that's gone: the Inbox"
    );
    assert_eq!((first.space_id.as_str(), first.dirty), ("l2", true));
    let field = |r: &LocalRecord, key: &str| r.payload.as_ref().unwrap()["fields"][key].clone();
    assert_eq!(field(first, "start")["date"], "2026-12-20");
    assert_eq!(field(first, "body"), "Green");
    assert!(field(first, "tags").as_array().is_none_or(Vec::is_empty));
    assert!(
        field(first, "order").as_str() < field(second, "order").as_str(),
        "the first is above the second"
    );
    assert!(w.got.is_empty());
}

#[test]
fn tasks_made_are_on_the_screens_at_once() {
    let mut w = World::with_inbox();
    assert_eq!(w.choose(Provider::Ollama, HOME, KeyInput::None), None);
    w.agree(Provider::Ollama, HOME, &[]);
    w.ask(AskEvent::Make {
        now: NOON,
        call: 9,
        tasks: vec![made("Zebra crossing", None)],
    });
    w.reply = says(&json!({"answer": "It's in the Inbox.", "tasks": [], "make": []}));
    w.question("Where's the zebra?");
    assert!(w.told().contains("Zebra crossing"), "{}", w.told());
}

#[test]
fn a_list_shared_since_the_answer_is_told_before_a_task_is_made_in_it() {
    let mut w = World::with_inbox();
    w.share(&["l2"]);
    let before = w.records.len();
    let make = |tasks| AskEvent::Make {
        now: NOON,
        call: 9,
        tasks,
    };
    let mut task = made("Buy cake", Some(("l2", "Family")));
    let tasks = vec![made("Rent a ladder", Some(("l1", "Trip"))), task.clone()];
    let lists = vec!["l2".to_owned()];
    assert_eq!(one(w.ask(make(tasks))), Outcome::NowShared { lists });
    assert_eq!(w.records.len(), before, "nothing is written");

    task.list.as_mut().unwrap().shared = true;
    let outcome = one(w.ask(make(vec![task])));
    assert!(matches!(outcome, Outcome::Made { .. }), "{outcome:?}");
    assert_eq!(w.stored_task("Buy cake").space_id, "l2");
}

#[test]
fn a_task_that_cannot_be_made_ends_the_making_there() {
    let mut w = World::with_inbox();
    let tasks = |w: &World| {
        let task = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "item");
        w.records.values().filter(task).count()
    };
    let before = tasks(&w);
    let make = |tasks: Vec<MadeTask>| AskEvent::Make {
        now: NOON,
        call: 9,
        tasks,
    };
    let trip = Some(("l1", "Trip"));
    let ended = w.ask(make(vec![
        made("One", trip),
        made(" ", trip),
        made("Two", trip),
    ]));
    let outcome = one(ended);
    assert!(
        matches!(&outcome, Outcome::Made { ids } if ids.len() == 1),
        "{outcome:?}"
    );
    assert_eq!(tasks(&w), before + 1);

    let ended = w.ask(make(vec![made(" ", trip)]));
    assert!(
        matches!(
            ended.as_slice(),
            [(
                Call::Ask {
                    asked: 9,
                    outcome: None
                },
                Some(_)
            )]
        ),
        "{ended:?}"
    );
}

/// Every field ticked, as after the person ticked what wasn't.
fn all_on(mut tasks: Vec<TaskChange>) -> Vec<TaskChange> {
    for f in tasks.iter_mut().flat_map(|t| &mut t.fields) {
        f.on = true;
    }
    tasks
}

#[test]
fn changes_are_shown_then_written_then_undone() {
    let mut w = World::for_changes();
    w.set(
        "u",
        "l2",
        &json!({"title": "Paint the shed", "order": "a2", "tags": ["house"],
        "someday": true}),
    );
    let shown = w.proposed(json!([{
        "task": "Paint the shed", "title": "Paint the barn", "start": "2026-12-20 09:30",
        "deadline": null, "priority": "high", "addTags": ["#Paint"], "removeTags": ["HOUSE"],
        "list": null, "done": null,
    }]));
    assert_eq!(shown.len(), 1);
    assert_eq!(shown[0].fields.len(), 4);
    assert!(shown[0].fields.iter().all(|f| f.on));
    let before = w.fields_of("Paint the shed");
    assert_eq!(before["someday"], true, "nothing is written by the answer");

    let requests = w.got.len();
    w.event(Event::Ask(AskEvent::Change {
        now: NOON,
        call: 9,
        tasks: shown,
    }));
    assert!(w.notes.contains(&SyncOp::PushSoon), "{:?}", w.notes);
    let ids = vec!["u".to_owned()];
    assert_eq!(one(w.ended()), Outcome::Changed { ids, left: 0 });
    assert_eq!(w.got.len(), requests, "nothing goes to the model");
    let f = w.fields_of("Paint the barn");
    assert_eq!(f["start"], json!({"date": "2026-12-20", "time": "09:30"}));
    assert_eq!(
        (&f["priority"], &f["tags"], &f["someday"]),
        (&json!(3), &json!(["Paint"]), &json!(false))
    );
    w.question("What now?");
    assert!(
        w.told().contains("Paint the barn"),
        "the screens have it at once"
    );

    let (at, back) = w.last();
    assert_eq!((at, back.len(), back[0].fields.len()), (NOON, 1, 4));
    assert_eq!(w.undo(at + 1, back.clone()), Outcome::Gone, "not that one");
    let undone = w.undo(at, back.clone());
    assert!(
        matches!(undone, Outcome::Undone { left: 0, .. }),
        "{undone:?}"
    );
    let f = w.fields_of("Paint the shed");
    assert_eq!(
        (&f["start"], &f["priority"], &f["tags"], &f["someday"]),
        (&Value::Null, &json!(0), &json!(["house"]), &json!(true))
    );
    assert_eq!(w.last().1, [], "once");
    assert_eq!(w.undo(at, back), Outcome::Gone);
}

#[test]
fn only_what_is_ticked_is_written() {
    let mut w = World::for_changes();
    let mut shown = w.proposed(json!([
        {"task": "Paint the shed", "title": "Paint the barn", "priority": "low"},
    ]));
    shown[0]
        .fields
        .retain(|f| matches!(f.after, Held::Priority(_)));
    w.change(shown);
    assert_eq!(w.fields_of("Paint the shed")["priority"], 1);
    // One that comes with its tick off isn't either.
    let mut shown = w.proposed(json!([{"task": "Paint the shed", "priority": "high"}]));
    shown[0].fields[0].on = false;
    assert_eq!(
        w.change(shown),
        Outcome::Changed {
            ids: vec![],
            left: 0
        }
    );
    assert_eq!(w.fields_of("Paint the shed")["priority"], 1);
    assert_eq!(w.last().1.len(), 1, "the change before can still be undone");
}

#[test]
fn a_task_moves_with_its_subtasks_checked_off_and_back() {
    let mut w = World::for_changes();
    let shown = w.proposed(json!([
        {"task": "Plan the party", "list": "Family", "done": true},
        {"task": "Buy tickets", "list": "Family"},
    ]));
    let list = &shown[0].fields[1];
    assert_eq!((list.on, list.why, list.along), (true, Some(Why::Along), 1));
    assert_eq!(shown[1].left[0].why, Why::Subtask);
    let outcome = w.change(shown);
    assert!(
        matches!(&outcome, Outcome::Changed { ids, left: 0 } if ids.len() > 2),
        "{outcome:?}"
    );
    let live = |w: &World, title: &str| {
        let r = w.stored_task(title);
        (
            r.space_id.clone(),
            r.payload.as_ref().unwrap()["fields"]["completedAt"].is_string(),
        )
    };
    assert_eq!(live(&w, "Plan the party"), ("l2".to_owned(), true));
    assert_eq!(live(&w, "Buy tickets"), ("l2".to_owned(), false));

    let (at, back) = w.last();
    assert_eq!(back[0].fields.len(), 2);
    let undone = w.undo(at, back);
    assert!(
        matches!(undone, Outcome::Undone { left: 0, .. }),
        "{undone:?}"
    );
    assert_eq!(live(&w, "Plan the party"), ("l1".to_owned(), false));
    let parent = w.fields_of("Buy tickets")["parent"].clone();
    assert_eq!(parent, w.stored_task("Plan the party").id, "still under it");
}

/// A start put back on a task that had neither Someday nor This Evening, also from a
/// kept row with nulls: the store takes only what parses (`parses`).
#[test]
fn undoing_a_start_puts_back_someday_and_the_evening_of_a_task_without_them() {
    let mut w = World::for_changes();
    let shown = w.proposed(json!([{"task": "Paint the shed", "start": "2026-12-20"}]));
    assert!(w.fields_of("Paint the shed").get("someday").is_none());
    w.change(all_on(shown));
    let kept: Value = serde_json::from_str(&w.meta[UNDO]).unwrap();
    assert_eq!(kept["tasks"][0]["day"]["someday"], Value::Null);
    let (at, back) = w.last();
    let undone = w.undo(at, back);
    assert!(
        matches!(undone, Outcome::Undone { left: 0, .. }),
        "{undone:?}"
    );
    let task = w.fields_of("Paint the shed");
    for key in ["someday", "evening"] {
        assert!(matches!(task.get(key), None | Some(Value::Bool(false))));
    }
    assert_eq!(task["start"], Value::Null);
}

#[test]
fn what_changed_meanwhile_is_told_and_nothing_written() {
    let mut w = World::for_changes();
    let shown = w.proposed(json!([
        {"task": "Paint the shed", "priority": "high"},
        {"task": "Buy tickets", "priority": "low"},
    ]));
    w.set(
        "u",
        "l2",
        &json!({"title": "Paint the shed", "order": "a2", "priority": 1}),
    );
    let Outcome::Stale { tasks } = w.change(shown) else {
        panic!("written")
    };
    let u = tasks.iter().find(|t| t.id == "u").unwrap();
    assert_eq!(
        (u.fields[0].on, u.fields[0].why),
        (false, Some(Why::Changed))
    );
    assert!(
        w.fields_of("Buy tickets")["priority"].is_null(),
        "nor the other"
    );
    assert!(!w.meta.contains_key(UNDO));
    // Ticked again, it's overwritten.
    let outcome = w.change(all_on(tasks));
    assert!(
        matches!(outcome, Outcome::Changed { left: 0, .. }),
        "{outcome:?}"
    );
    assert_eq!(w.fields_of("Paint the shed")["priority"], 3);

    // The same for an undo.
    let (at, back) = w.last();
    w.set(
        "u",
        "l2",
        &json!({"title": "Paint the shed", "order": "a2", "priority": 2}),
    );
    assert!(matches!(w.undo(at, back), Outcome::Stale { .. }));
    assert_eq!(w.fields_of("Paint the shed")["priority"], 2);
    let (_, back) = w.last();
    let u = back.iter().find(|t| t.id == "u").unwrap();
    assert!(!u.fields[0].on);
}

/// Undoing a move back into a list that was shared after it: its people would see the task, so
/// it's told and not ticked; a list that was shared already is as it was (d2t8UDG3).
#[test]
fn undoing_a_move_into_a_list_shared_since_is_ticked_by_hand() {
    let people = ["u1", "u3"].map(|id| json!({"id": id, "email": null, "publicKey": ""}));
    for before in [false, true] {
        let mut w = World::for_changes();
        w.members = Some(json!({"members": people, "invited": []}));
        if before {
            w.share(&["l2"]);
        }
        let shown = w.proposed(json!([
            {"task": "Paint the shed", "list": "Trip", "priority": "high"},
        ]));
        let from = w.stored_task("Paint the shed").space_id.clone();
        w.change(all_on(shown));
        assert_ne!(w.stored_task("Paint the shed").space_id, from);
        w.share(&[&from]);
        let (at, back) = w.last();
        let ticks: Vec<(bool, Option<Why>)> =
            back[0].fields.iter().map(|f| (f.on, f.why)).collect();
        assert_eq!(ticks[0], (true, None), "the priority");
        let told = (before, (!before).then_some(Why::Sharing));
        assert_eq!(ticks[1], told, "shared before: {before}");
        // As shown, the priority is put back, and the task goes back only where that's ticked.
        w.undo(at, back);
        let there = w.stored_task("Paint the shed").space_id == from;
        assert_eq!(there, before);
        assert_ne!(w.fields_of("Paint the shed")["priority"], json!(3));
    }
    // Ticked by hand, it goes back: the list was said to be shared.
    let mut w = World::for_changes();
    w.members = Some(json!({"members": people, "invited": []}));
    let shown = w.proposed(json!([{"task": "Paint the shed", "list": "Trip"}]));
    let from = w.stored_task("Paint the shed").space_id.clone();
    w.change(all_on(shown));
    w.share(&[&from]);
    let (at, back) = w.last();
    assert!(!back[0].fields[0].on);
    let done = w.undo(at, all_on(back));
    assert!(matches!(done, Outcome::Undone { left: 0, .. }), "{done:?}");
    assert_eq!(w.stored_task("Paint the shed").space_id, from);
}

#[test]
fn a_list_shared_since_is_told_before_a_task_in_or_into_it_changes() {
    let mut w = World::for_changes();
    let shown = w.proposed(json!([{"task": "Paint the shed", "list": "Trip"}]));
    assert!(shown[0].fields[0].on);
    for shared in ["l1", "l2"] {
        w.share(&[shared]);
        let Outcome::Stale { tasks } = w.change(shown.clone()) else {
            panic!("moved")
        };
        assert!(!tasks[0].fields[0].on, "{shared}");
    }
    assert_eq!(w.stored_task("Paint the shed").space_id, "l2");
    // Into a list others are in, they can't be asked for offline: nothing is written.
    w.share(&["l1"]);
    let shown = all_on(w.proposed(json!([
        {"task": "Paint the shed", "list": "Trip", "priority": "high"},
    ])));
    let ended = w.ask(AskEvent::Change {
        now: NOON,
        call: 9,
        tasks: shown,
    });
    assert!(
        matches!(
            ended.as_slice(),
            [(Call::Ask { outcome: None, .. }, Some(_))]
        ),
        "{ended:?}"
    );
    assert!(w.fields_of("Paint the shed")["priority"].is_null());
}

#[test]
fn what_could_not_be_undone_is_not_changed() {
    let mut w = World::for_changes();
    let shown = w.proposed(json!([{"task": "Paint the shed", "priority": "high"}]));
    w.full = Some(UNDO.into());
    let ended = w.ask(AskEvent::Change {
        now: NOON,
        call: 9,
        tasks: shown,
    });
    assert!(
        matches!(
            ended.as_slice(),
            [(Call::Ask { outcome: None, .. }, Some(_))]
        ),
        "{ended:?}"
    );
    assert!(w.fields_of("Paint the shed")["priority"].is_null());
}

#[test]
fn a_change_can_be_undone_for_a_day_and_not_after_a_log_out() {
    let mut w = World::for_changes();
    let change = |w: &mut World, priority: &str| {
        let shown = w.proposed(json!([{"task": "Paint the shed", "priority": priority}]));
        w.change(shown);
    };
    change(&mut w, "high");
    w.now = NOON + UNDO_MS - 1;
    let (at, back) = w.last();
    assert_eq!(back.len(), 1);
    w.now += 1;
    assert_eq!(w.undo(at, back), Outcome::Gone);
    assert_eq!(w.meta[UNDO], "", "nor is it kept");

    w.now = NOON;
    change(&mut w, "low");
    assert!(w.meta[UNDO].contains("Paint the shed"));
    let now = w.now + UNDO_MS;
    w.ask(AskEvent::Open { now });
    assert_eq!(w.meta[UNDO], "", "opening Ask forgets it too");

    change(&mut w, "high");
    w.event(Event::Account(AccountEvent::SignOut {
        now: NOON,
        force: true,
    }));
    assert!(!w.meta.contains_key(UNDO));
}

#[test]
fn a_task_moved_since_by_another_device_is_found_for_the_undo() {
    let mut w = World::for_changes();
    let shown = w.proposed(json!([{"task": "Paint the shed", "priority": "high"}]));
    w.change(shown);
    w.records.remove("u");
    w.set(
        "u2",
        "l1",
        &json!({"title": "Paint the shed", "order": "a2", "priority": 3,
        "formerIds": ["u"]}),
    );
    let (at, back) = w.last();
    assert_eq!(back[0].id, "u2");
    let undone = w.undo(at, back);
    assert_eq!(
        undone,
        Outcome::Undone {
            ids: vec!["u2".into()],
            left: 0
        }
    );
    assert_eq!(w.fields_of("Paint the shed")["priority"], 0);
}

#[test]
fn malformed_changes_are_left_out() {
    let mut w = World::for_changes();
    let shown = w.proposed(json!([
        {"task": "Paint the shed", "title": " ", "start": "2026-02-30", "deadline": "2026-12-20 25:00",
            "priority": "urgent", "addTags": ["#"], "done": false},
        {"task": "Buy tickets", "start": "none", "deadline": "2026-12-20T08:00"},
    ]));
    assert_eq!(shown.len(), 1);
    assert_eq!(shown[0].fields.len(), 1, "no start to clear: {shown:?}");
    w.reply = says(&json!({"answer": "", "tasks": [], "make": [],
        "change": [{"task": "t99", "priority": "high"}, 3, {}]}));
    assert!(
        matches!(w.question("?"), Outcome::Failed(_)),
        "an unknown task is nothing"
    );
}

/// Whatever form the model's values have, what's written can be read by every device (the store
/// parses each record), and so can what the undo puts back. The apps can't hand in others.
#[test]
fn a_value_of_the_wrong_form_is_never_written() {
    let wrong = [
        json!(5),
        json!(-1.5),
        json!(true),
        json!([]),
        json!([5, null, {"a": 1}, ["x"], "ok"]),
        json!({"date": 5, "time": {}}),
        json!("someday soon"),
        json!("2026-12-20 9:5"),
        json!("9"),
        json!("\u{0}\u{feff}\u{1f600}"),
        json!("x".repeat(5000)),
    ];
    let keys = [
        "title",
        "start",
        "deadline",
        "priority",
        "addTags",
        "removeTags",
        "list",
        "done",
    ];
    let mut written = 0;
    for value in &wrong {
        for key in keys {
            let mut w = World::for_changes();
            let mut change = json!({"task": "Paint the shed", "start": "2026-12-20"});
            if key == "list" {
                // (`proposed` looks a name up; this is no list's.)
                change["list"] = json!([value]);
            } else {
                change[key] = value.clone();
            }
            // (Nothing left of it is a failure, which stores nothing.)
            if key == "start" {
                change["priority"] = "high".into();
            }
            let shown = w.proposed(json!([change]));
            let changed = w.change(all_on(shown));
            assert!(
                matches!(changed, Outcome::Changed { left: 0, .. }),
                "{key}: {value}"
            );
            let (at, back) = w.last();
            let undone = w.undo(at, all_on(back));
            assert!(
                matches!(undone, Outcome::Undone { left: 0, .. }),
                "{key}: {value}"
            );
            written += 1;
        }
    }
    assert_eq!(written, wrong.len() * keys.len());

    let held = |field: &str, value: Value| {
        serde_json::from_value::<Held>(json!({"field": field, "value": value})).is_ok()
    };
    assert!(held("priority", json!(2)) && held("start", json!({"date": "2026-12-20"})));
    for (field, value) in [
        ("title", json!(5)),
        ("done", json!("yes")),
        ("start", json!("2026-12-20")),
        ("deadline", json!({"date": 5})),
        ("priority", json!("high")),
        ("priority", json!(300)),
        ("tags", json!([5])),
        ("tags", Value::Null),
    ] {
        assert!(!held(field, value.clone()), "{field}: {value}");
    }
}

#[test]
fn debug_shows_neither_the_key_nor_what_is_sent_or_answered() {
    let mut w = World::with_home();
    let choose = AskEvent::Choose {
        now: NOON,
        choice: Choice {
            provider: Provider::Ollama,
            base: HOME.into(),
            model: "m1".into(),
        },
        key: typed(KEY),
    };
    assert!(!format!("{choose:?}").contains(KEY));
    w.ask(choose);
    w.agree(Provider::Ollama, HOME, &[]);
    w.share(&["l1"]);
    let mut shown = format!("{:?}", w.steps());
    w.agree(Provider::Ollama, HOME, &["l1"]);
    w.held = true;
    let requests = w.core.update(Event::Ask(AskEvent::Steps {
        now: NOON,
        call: 7,
        task: "t".into(),
    }));
    w.take(requests);
    while !w.open.is_empty() {
        let r = w.open.remove(0);
        if let Effect::Model(_) = r.effect {
            shown += &format!("{r:?}");
            // Written out, the shell gets both.
            assert!(serde_json::to_string(&r).unwrap().contains(KEY));
            let reply = w.reply.clone();
            w.answer(r.id.unwrap(), reply);
        } else {
            w.open.insert(0, r);
            let r = w.open.remove(0);
            let Effect::Storage(op) = &r.effect else {
                continue;
            };
            let answer = w.store(op);
            w.answer(r.id.unwrap(), answer);
        }
    }
    shown += &format!("{:?}", w.notes);
    w.notes.clear();
    w.held = false;
    w.reply = says(&json!({"answer": "Shed first", "tasks": ["t1"], "make": [
        {"title": "Get paint", "list": "l1", "date": null, "note": "Green"},
    ], "change": [{"task": "t1", "title": "Oval ball", "addTags": ["violet"]}]}));
    let question = AskEvent::Question {
        now: NOON,
        call: 8,
        question: "Which party?".into(),
        earlier: vec![Exchange {
            question: "Who comes?".into(),
            answer: "Nobody".into(),
        }],
    };
    shown += &format!("{question:?}");
    let answer = one(w.ask(question));
    assert!(matches!(answer, Outcome::Answer { .. }), "{answer:?}");
    shown += &format!("{answer:?}");
    let Outcome::Answer { change, .. } = answer else {
        panic!("no answer")
    };
    let change = AskEvent::Change {
        now: NOON,
        call: 9,
        tasks: change,
    };
    shown += &format!("{change:?}");
    let asked = BTreeSet::from([
        KEY,
        "party",
        "Trip",
        "Book the hall",
        "Shed first",
        "Get paint",
        "Green",
        "Who comes",
        "Nobody",
        "Oval ball",
        "violet",
    ]);
    for secret in asked {
        assert!(!shown.contains(secret), "{secret}: {shown}");
    }
}

#[test]
fn debug_hides_every_meta_value_the_key_is_one() {
    let shown = format!(
        "{:?} {:?} {:?}",
        StorageOp::SetMeta {
            key: KEYS.into(),
            value: KEY.into(),
        },
        StorageOp::SetMetaIf {
            key: KEYS.into(),
            expected: Some(KEY.into()),
            value: KEY.into(),
        },
        Answer::Meta {
            value: Some(KEY.into()),
        },
    );
    assert!(!shown.contains(KEY), "{shown}");
    assert!(shown.contains(KEYS), "{shown}");
    // Whether there was one still shows.
    assert_eq!(
        format!("{:?}", Answer::Meta { value: None }),
        "Meta { value: None }"
    );
}

#[test]
fn events_and_requests_read_back_from_the_shells_json() {
    let choose: AskEvent = serde_json::from_value(json!({
        "event": "choose", "now": NOON, "key": {"kind": "typed", "value": KEY},
        "choice": {"provider": "ollama", "base": HOME, "model": "m1"},
    }))
    .unwrap();
    let steps = AskEvent::Steps {
        now: NOON,
        call: 7,
        task: "t".into(),
    };
    let question = serde_json::from_value(json!({
        "event": "question", "now": NOON, "call": 7, "question": "What's next?",
    }))
    .unwrap();
    assert_eq!(question, asks("What's next?"));
    let make = AskEvent::Make {
        now: NOON,
        call: 7,
        tasks: vec![made("Buy paint", Some(("l2", "Family")))],
    };
    let mut w = World::for_changes();
    let tasks = w.proposed(json!([
        {"task": "Paint the shed", "title": "x", "start": "2026-12-20", "priority": "low",
            "addTags": ["a"], "list": "Trip", "done": true},
    ]));
    let change = AskEvent::Change {
        now: NOON,
        call: 7,
        tasks: tasks.clone(),
    };
    let undo = AskEvent::UndoChange {
        now: NOON,
        call: 7,
        at: 1,
        tasks,
    };
    for event in [choose, steps, question, make, change, undo] {
        let event = Event::Ask(event);
        let text = serde_json::to_string(&event).unwrap();
        assert_eq!(serde_json::from_str::<Event>(&text).unwrap(), event);
    }

    let mut w = World::with_home();
    w.choose(Provider::Ollama, HOME, typed(KEY));
    w.agree(Provider::Ollama, HOME, &[]);
    let requests = w.core.update(Event::Ask(AskEvent::Steps {
        now: NOON,
        call: 7,
        task: "t".into(),
    }));
    w.take(requests);
    while !matches!(w.open[0].effect, Effect::Model(_)) {
        let r = w.open.remove(0);
        let Effect::Storage(op) = &r.effect else {
            panic!("not a storage request: {r:?}")
        };
        let answer = w.store(op);
        w.answer(r.id.unwrap(), answer);
    }
    let sent = &w.open[0].effect;
    let json = serde_json::to_value(sent).unwrap();
    assert_eq!(serde_json::from_value::<Effect>(json).unwrap(), *sent);
}
