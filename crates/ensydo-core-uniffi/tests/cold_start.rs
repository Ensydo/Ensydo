//! A cold start on a large account, timed through the binding as the Android shell drives it
//! (iwSTm6K1): the store opened on its file, the core started, Today shown, each storage request
//! carried out by the store (`SqliteStore.carryOut`, on the store's thread in the app) and
//! resolved without JSON (`Core.resolveStored`). A first run keeps the screens (`keep`, as the
//! app going to the background); the start timed is the next one. `-- --nocapture`
//! prints its steps at 2,000 and 20,000 tasks (`HUGE=1`: every task in the Inbox;
//! `PERF_SIZES=<n,n>`): when Today shows (what was kept), when every record is read, and the longest
//! call on the core's thread (what an event waits for at most meanwhile).
#![expect(
    clippy::unwrap_used,
    clippy::disallowed_types,
    clippy::disallowed_methods,
    clippy::print_stdout,
    reason = "a timing check times itself and prints what it measured; a panic fails it"
)]

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use ensydo_core::PutRow;
use ensydo_core_uniffi::{Core, Message, SqliteStore};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

#[path = "../../dev/perf.rs"]
mod perf;

const KEY: &str = "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=";
/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const LISTS: usize = 40;
const TODAY: &str = r#"{"screen":"today"}"#;

fn record(id: &str, space: &str, payload: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: payload.as_object().cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// An account of `tasks` tasks in 40 lists (all in `list0`, the Inbox, with `huge`): a third
/// done, one in four with a start, the first 160 around today.
fn account(tasks: usize, huge: bool) -> Vec<LocalRecord> {
    let mut records: Vec<LocalRecord> = (0..LISTS)
        .map(|l| {
            let id = format!("list{l}");
            let name = if l == 0 {
                "Inbox".to_owned()
            } else {
                format!("List {l}")
            };
            record(
                &id,
                &id,
                &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                         "fields": { "name": name, "order": format!("a{l:03}") } }),
            )
        })
        .collect();
    records.extend((0..tasks).map(|t| {
        let date = if t < 160 {
            format!("2026-12-{:02}", 10 + t % 10)
        } else {
            format!("2027-{:02}-{:02}", 1 + t % 12, 1 + t % 28)
        };
        let start = t
            .is_multiple_of(4)
            .then(|| json!({ "date": date, "time": null }));
        let done = (t % 3 == 1).then(|| format!("2026-12-{:02}T10:00:00.000Z", 1 + t % 14));
        let list = if huge { 0 } else { t % LISTS };
        record(
            &format!("task{t}"),
            &format!("list{list}"),
            &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                     "fields": { "kind": "task", "title": format!("Call the plumber about the sink {t}"),
                                 "order": format!("b{t:07}"), "start": start, "completedAt": done,
                                 "tags": if t % 5 == 0 { json!(["home"]) } else { json!([]) } } }),
        )
    }));
    records
}

/// Where a start's time went.
#[derive(Default)]
struct Spent {
    /// The store and the core opened.
    open: Duration,
    /// Until Today's model is published (what was kept, on the second start).
    today: Option<Duration>,
    /// Until every record is read and every storage request answered.
    loaded: Duration,
    /// The calls on the core's thread, in all, and the longest one.
    core: Duration,
    longest: Duration,
    /// The store's work (the app's store thread).
    store: Duration,
    /// What crossed from the core to the shell: its messages (JSON and bytes) and Today's model.
    bytes: usize,
}

/// The app's loop, its threads in turn: events first (on the core's thread), then each storage
/// request in the order asked (the store's thread), its answer resolved on the core's thread.
struct Shell {
    core: Core,
    store: SqliteStore,
    asked: VecDeque<(u32, String, Vec<u8>)>,
    began: Instant,
    spent: Spent,
}

impl Shell {
    fn open(path: &str) -> Self {
        let began = Instant::now();
        let store = SqliteStore::open(path, KEY, vec![3; 32]).unwrap();
        let core = Core::with_seed(vec![5; 32]).unwrap();
        let spent = Spent {
            open: began.elapsed(),
            ..Spent::default()
        };
        Self {
            core,
            store,
            asked: VecDeque::new(),
            began,
            spent,
        }
    }

    fn on_core(&mut self, call: impl FnOnce(&Core) -> Message) {
        let at = Instant::now();
        let batch = call(&self.core);
        let took = at.elapsed();
        self.spent.bytes += batch.json.len() + batch.bytes.len();
        self.spent.core += took;
        self.spent.longest = self.spent.longest.max(took);
        let requests: Vec<Value> = serde_json::from_str(&batch.json).unwrap();
        for r in requests {
            let Some(effect) = r.get("effect") else {
                continue;
            };
            let Some(id) = r.get("id").and_then(Value::as_u64) else {
                continue;
            };
            assert_eq!(
                effect.get("effect").and_then(Value::as_str),
                Some("storage")
            );
            self.asked.push_back((
                u32::try_from(id).unwrap(),
                effect.to_string(),
                batch.bytes.clone(),
            ));
        }
        if self.spent.today.is_none()
            && let Some(today) = self.core.screen(TODAY).unwrap()
            && !today.contains("loading")
        {
            self.spent.today = Some(self.began.elapsed());
            self.spent.bytes += today.len();
        }
    }

    fn send(&mut self, event: &Value) {
        self.on_core(|core| core.update(&event.to_string(), Vec::new()).unwrap());
    }

    fn answer_all(&mut self) {
        while let Some((id, effect, bytes)) = self.asked.pop_front() {
            let at = Instant::now();
            let answer = self.store.carry_out(&effect, bytes).unwrap();
            self.spent.store += at.elapsed();
            self.on_core(|core| core.resolve_stored(id, &answer).unwrap());
        }
        self.spent.loaded = self.began.elapsed();
    }

    /// As `AppViewModel.start`: the screens, the last list, Browse, then the screens the app has
    /// open (Today).
    fn start(path: &str, inbox: &str) -> Self {
        let mut shell = Self::open(path);
        shell.send(&json!({"feature":"screens","event":"start","now":NOON,"zone":"Europe/Berlin",
                           "me":"u1","inboxName":"Inbox","language":{"language":"en","dayFirst":true}}));
        shell.send(&json!({"feature":"list","event":"open","spaceId":inbox}));
        shell.send(&json!({"feature":"screens","event":"show","key":{"screen":"browse"}}));
        shell.send(&json!({"feature":"screens","event":"show","key":{"screen":"today"}}));
        shell.answer_all();
        shell
    }
}

/// Runs in every build: at 2,000 tasks in a debug build (CI's `rust-test`), at 2,000 and
/// 20,000 in release; the nightly performance guard (DR-3, `perf.yml`) at 20,000 and 100,000.
#[test]
fn cold_start_at_scale() {
    let huge = std::env::var("HUGE").is_ok_and(|h| !h.is_empty());
    let default: &[usize] = if cfg!(debug_assertions) {
        &[2_000]
    } else {
        &[2_000, 20_000]
    };
    for tasks in perf::sizes(default) {
        let dir = std::env::temp_dir().join(format!("ensydo-cold-{}-{tasks}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("store.db");
        let path = path.to_str().unwrap();
        {
            let store = ensydo_store_sqlite::SqliteStore::open(
                path,
                LocalKey::from_stored(KEY).unwrap(),
                &Zeroizing::new([1; 32]),
            )
            .unwrap();
            let rows: Vec<PutRow> = account(tasks, huge)
                .into_iter()
                .map(|record| PutRow {
                    base_rev: 0,
                    base_seq: 0,
                    base_pending_seq: None,
                    base_sent: Vec::new(),
                    record,
                })
                .collect();
            assert!(store.put_if_unchanged(&rows).unwrap().is_empty());
        }
        // The first start keeps the screens as the app leaves; the second is timed.
        let mut first = Shell::start(path, "list0");
        first.send(&json!({"feature":"screens","event":"keep"}));
        first.answer_all();
        drop(first);
        let second = Shell::start(path, "list0");
        let s = &second.spent;
        println!(
            "{tasks} tasks{}: opened in {:?}, Today at {:?}, every record read at {:?}; \
             the core's thread {:?} in all, {:?} at most at once; the store's {:?}",
            if huge { " (all in the Inbox)" } else { "" },
            s.open,
            s.today,
            s.loaded,
            s.core,
            s.longest,
            s.store
        );
        // Today shows (what the first start kept) before every record is read.
        let today = s.today.expect("Today shows");
        assert!(
            today <= s.loaded,
            "Today at {today:?}, loaded at {:?}",
            s.loaded
        );
        let us = |d: Duration| d.as_secs_f64() * 1e6;
        let name = if huge {
            "cold_start-huge"
        } else {
            "cold_start"
        };
        perf::note(name, tasks, "today", us(today), s.bytes);
        perf::note(name, tasks, "loaded", us(s.loaded), s.bytes);
        perf::note(name, tasks, "longest", us(s.longest), s.bytes);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
