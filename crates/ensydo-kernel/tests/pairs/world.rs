//! Devices of one user and a server, all in memory, that can be copied at any moment: every case
//! starts from the same one. Time is a number the test moves on, and random bytes are counted.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::future::Future;
use std::pin::pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

use ensydo_kernel::dates::iso_date;
use ensydo_kernel::sync::engine::{Options, SyncEngine};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::storage::{
    Abort, LocalRecord, Modify, Steps, StorageAdapter, StorageError,
};
use ensydo_kernel::sync::transport::{FileRef, FileTransport, Transport, TransportError};
use ensydo_kernel::zone::Zone;
use ensydo_types::js::Record;
use ensydo_types::protocol::{
    Accepted, ForgetRequest, ForgetResponse, PullResponse, PurgedRecord, PushRequest, PushResponse,
    ServerRecord, SpaceInfo, SpaceKind, SpaceRole,
};
use serde_json::{Map, Value};
use zeroize::Zeroizing;

pub type Obj = Map<String, Value>;
pub type Engine = SyncEngine<Mem, Net, Sh>;

/// 2025-12-23T14:26:40Z
const START: i64 = 1_766_500_000_000;

/// Runs a future that never really waits.
pub fn run<F: Future>(f: F) -> F::Output {
    let mut f = pin!(f);
    let mut cx = Context::from_waker(Waker::noop());
    for _ in 0..100_000 {
        if let Poll::Ready(o) = f.as_mut().poll(&mut cx) {
            return o;
        }
    }
    panic!("never finished")
}

pub fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => panic!("not an object"),
    }
}

/// The user.
pub fn me() -> String {
    "000a11ce-0000-4000-9000-000000000000".into()
}

thread_local!(static RANDOM: Cell<u64> = const { Cell::new(1) });

/// The random bytes from here on are the same every time.
pub fn reseed(seed: u64) {
    RANDOM.set(seed);
}

fn random(dest: &mut [u8]) {
    for b in dest {
        let x = RANDOM
            .get()
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        RANDOM.set(x);
        *b = x.to_be_bytes()[2];
    }
}

/// A device's storage.
#[derive(Clone, Default)]
pub struct Mem {
    records: RefCell<BTreeMap<String, LocalRecord>>,
    meta: RefCell<BTreeMap<String, String>>,
}

impl Mem {
    fn some(&self, f: impl Fn(&LocalRecord) -> bool) -> Result<Vec<LocalRecord>, StorageError> {
        let records = self.records.borrow();
        Ok(records.values().filter(|r| f(r)).cloned().collect())
    }
}

fn names<'a>(r: &'a LocalRecord, kind: &str, field: &str) -> Option<&'a str> {
    let p = r.payload.as_ref()?;
    (p.get("type")?.as_str()? == kind).then_some(())?;
    p.get("fields")?.get(field)?.as_str()
}

impl StorageAdapter for Mem {
    async fn get(&self, id: &str) -> Result<Option<LocalRecord>, StorageError> {
        Ok(self.records.borrow().get(id).cloned())
    }
    async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>, StorageError> {
        let records = self.records.borrow();
        Ok(ids.iter().map(|i| records.get(i).cloned()).collect())
    }
    async fn all(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.some(|_| true)
    }
    async fn by_space(&self, space: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.some(|r| r.space_id == space)
    }
    async fn list_records(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.some(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
    }
    async fn children_of(&self, ids: &[String]) -> Result<Vec<LocalRecord>, StorageError> {
        self.some(|r| {
            names(r, "item", "parent")
                .or(names(r, "comment", "item"))
                .is_some_and(|p| ids.iter().any(|i| i == p))
        })
    }
    async fn dirty(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.some(|r| r.dirty && r.payload.is_some())
    }
    async fn pending(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.some(|r| r.pending.is_some())
    }
    async fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<(), StorageError> {
        let mut next = Vec::new();
        for id in ids {
            let current = self.records.borrow().get(id).cloned();
            match f(current, id) {
                Ok(Some(r)) => next.push((id.clone(), r)),
                Ok(None) => {}
                Err(Abort) => return Err(StorageError::aborted()),
            }
        }
        self.records.borrow_mut().extend(next);
        Ok(())
    }
    async fn modify_in_steps(
        &self,
        _: &[String],
        _: Modify<'_>,
        _: &mut impl Steps,
    ) -> Option<Result<(), StorageError>> {
        None
    }
    async fn remove(&self, ids: &[String]) -> Result<(), StorageError> {
        self.records.borrow_mut().retain(|id, _| !ids.contains(id));
        Ok(())
    }
    async fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>, StorageError> {
        let mut records = self.records.borrow_mut();
        let mut changed = Vec::new();
        for (id, rev) in revs {
            if records.get(id).is_some_and(|r| r.rev == *rev) {
                records.remove(id);
            } else {
                changed.push(id.clone());
            }
        }
        Ok(changed)
    }
    async fn get_meta(&self, key: &str) -> Result<Option<String>, StorageError> {
        Ok(self.meta.borrow().get(key).cloned())
    }
    async fn set_meta(&self, key: &str, value: &str) -> Result<(), StorageError> {
        self.meta.borrow_mut().insert(key.into(), value.into());
        Ok(())
    }
    async fn update_meta(
        &self,
        key: &str,
        f: &mut dyn FnMut(Option<String>) -> Option<String>,
    ) -> Result<(), StorageError> {
        let current = self.meta.borrow().get(key).cloned();
        if let Some(v) = f(current) {
            self.meta.borrow_mut().insert(key.into(), v);
        }
        Ok(())
    }
    async fn clear(&self) -> Result<(), StorageError> {
        self.records.borrow_mut().clear();
        self.meta.borrow_mut().clear();
        Ok(())
    }
}

/// A record as the server has it: no data once it's deleted for good.
#[derive(Clone)]
struct Row {
    seq: u64,
    key_id: String,
    data: Option<Vec<u8>>,
    trashed: Option<bool>,
}

/// The server.
#[derive(Clone, Default)]
pub struct Server {
    /// Goes up with every write.
    pub seq: u64,
    rows: BTreeMap<(String, String), Row>,
    lists: BTreeSet<String>,
    /// Lists deleted for good: their IDs are never taken again.
    gone: BTreeSet<String>,
}

impl Server {
    fn put(&mut self, at: (String, String), key_id: &str, data: Option<Vec<u8>>) -> u64 {
        self.seq += 1;
        let (seq, key_id) = (self.seq, key_id.to_owned());
        let row = Row {
            seq,
            key_id,
            data,
            trashed: None,
        };
        self.rows.insert(at, row);
        seq
    }
}

fn of_row(at: &(String, String), row: &Row) -> Result<ServerRecord, PurgedRecord> {
    let ((space_id, id), seq) = (at.clone(), row.seq);
    match row.data.clone() {
        Some(ciphertext) => Ok(ServerRecord {
            space_id,
            id,
            key_id: row.key_id.clone(),
            seq,
            ciphertext,
            trashed: row.trashed,
        }),
        None => Err(PurgedRecord { space_id, id, seq }),
    }
}

/// A device's way to the server.
#[derive(Clone)]
pub struct Net(Rc<RefCell<Server>>);

impl FileTransport for Net {
    async fn copy(
        &self,
        _: &FileRef,
        _: &str,
        _: &str,
        _: Option<&str>,
    ) -> Result<(), TransportError> {
        Ok(())
    }
    async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        None
    }
}

impl Transport for Net {
    async fn pull(
        &self,
        cursors: &[(String, u64)],
        _: Option<&str>,
        _: &[String],
    ) -> Result<PullResponse, TransportError> {
        let s = self.0.borrow();
        let mut spaces = vec![(me(), SpaceKind::Personal)];
        spaces.extend(s.lists.iter().map(|id| (id.clone(), SpaceKind::List)));
        let since = |space: &str| cursors.iter().find(|c| c.0 == space).map_or(0, |c| c.1);
        let (mut records, mut purged) = (vec![], vec![]);
        for (at, row) in &s.rows {
            if spaces.iter().any(|x| x.0 == at.0) && row.seq > since(&at.0) {
                match of_row(at, row) {
                    Ok(r) => records.push(r),
                    Err(p) => purged.push(p),
                }
            }
        }
        let info = |(id, kind)| SpaceInfo {
            id,
            kind,
            role: SpaceRole::Owner,
            members: 1,
            members_tag: None,
            owner: None,
            rekey: None,
            deleted: None,
            pending_ready: None,
            resend: None,
            link: None,
            inbox: None,
        };
        Ok(PullResponse {
            pushed: Vec::new(),
            cursors: Record(spaces.iter().map(|x| (x.0.clone(), s.seq)).collect()),
            spaces: spaces.into_iter().map(info).collect(),
            records,
            purged,
            more: false,
            epoch: Some("00000e00-0000-4000-9000-000000000000".into()),
            restart: None,
            shares: None,
            identity: None,
            trash: Some(true),
        })
    }
    async fn push(&self, q: &PushRequest) -> Result<PushResponse, TransportError> {
        let mut s = self.0.borrow_mut();
        let mut out = PushResponse {
            accepted: vec![],
            conflicts: vec![],
            purged: vec![],
            deleted_spaces: vec![],
            refused: None,
            full: None,
            paused: None,
        };
        for id in &q.delete_spaces {
            s.seq += 1;
            s.lists.remove(id);
            s.gone.insert(id.clone());
            s.rows.retain(|at, _| at.0 != *id);
            out.deleted_spaces.push(id.clone());
        }
        for r in &q.records {
            if s.gone.contains(&r.space_id) {
                if !out.deleted_spaces.contains(&r.space_id) {
                    out.deleted_spaces.push(r.space_id.clone());
                }
                continue;
            }
            if r.space_id != me() {
                s.lists.insert(r.space_id.clone());
            }
            let at = (r.space_id.clone(), r.id.clone());
            if let Some(row) = s.rows.get(&at)
                && row.seq != r.base_seq
            {
                match of_row(&at, row) {
                    Ok(newer) => out.conflicts.push(newer),
                    Err(purged) => out.purged.push(purged),
                }
                continue;
            }
            let seq = s.put(at.clone(), &r.key_id, Some(r.ciphertext.clone()));
            if let Some(row) = s.rows.get_mut(&at) {
                row.trashed = r.trashed;
            }
            let (space_id, id) = at;
            out.accepted.push(Accepted { space_id, id, seq });
        }
        for p in &q.purges {
            if s.gone.contains(&p.space_id) {
                continue;
            }
            let at = (p.space_id.clone(), p.id.clone());
            // Nothing there, or gone already: nothing to say.
            if s.rows.get(&at).is_none_or(|row| of_row(&at, row).is_err()) {
                continue;
            }
            if let Some(row) = s.rows.get(&at)
                && p.base_seq.is_some_and(|b| b != row.seq)
                && let Ok(newer) = of_row(&at, row)
            {
                out.conflicts.push(newer);
                continue;
            }
            let seq = s.put(at.clone(), "", None);
            let (space_id, id) = at;
            out.purged.push(PurgedRecord { space_id, id, seq });
        }
        Ok(out)
    }
    async fn forget(&self, _: &ForgetRequest) -> Option<Result<ForgetResponse, TransportError>> {
        None
    }
    type Files = Self;
    fn files(&self) -> Option<&Self> {
        Some(self)
    }
}

/// A device's clock and randomness.
pub struct Sh(Rc<Cell<i64>>);

impl Shell for Sh {
    fn wall(&self) -> i64 {
        self.0.get()
    }
    fn fill_random(&self, dest: &mut [u8]) {
        random(dest);
    }
    fn on_status(&self, _: SyncStatus, _: Option<&str>) {}
    fn on_received(&self, _: &[Received]) {}
    fn on_paused(&self, _: &[String]) {}
    fn on_full(&self, _: &[String]) {}
    fn warn(&self, _: &str) {}
    async fn before_merge(&self, _: i64) -> Result<(), ShellError> {
        Ok(())
    }
    async fn pause_for_page(&self) {}
}

pub struct Utc;

#[expect(
    clippy::cast_possible_truncation,
    reason = "the times here are whole and small"
)]
impl Zone for Utc {
    fn local_date(&self, ms: f64) -> String {
        iso_date((ms / 86_400_000.0).floor() as i64)
    }
    fn local_ms(&self, _: &str, _: &str) -> f64 {
        // Only for reminders and times of day, which no task here has.
        f64::NAN
    }
    fn local_time(&self, ms: f64) -> String {
        let minutes = (ms / 60_000.0).floor() as i64;
        format!("{:02}:{:02}", minutes / 60 % 24, minutes % 60)
    }
}

/// The clock and the server of a case.
pub struct World {
    pub server: Rc<RefCell<Server>>,
    pub clock: Rc<Cell<i64>>,
}

/// A moment of a world: its server, its devices' storages and the time.
#[derive(Clone)]
pub struct Moment {
    server: Server,
    devices: Vec<Mem>,
    clock: i64,
}

impl World {
    pub fn new() -> Self {
        Self {
            server: Rc::default(),
            clock: Rc::new(Cell::new(START)),
        }
    }

    /// The world as it was at `moment`, with its devices.
    pub fn at(moment: &Moment) -> (Self, Vec<Engine>) {
        let world = Self {
            server: Rc::new(RefCell::new(moment.server.clone())),
            clock: Rc::new(Cell::new(moment.clock)),
        };
        let devices = moment.devices.iter().cloned();
        let engines = devices.map(|mem| world.device(mem)).collect();
        (world, engines)
    }

    pub fn moment(&self, devices: &[&Engine]) -> Moment {
        Moment {
            server: self.server.borrow().clone(),
            devices: devices.iter().map(|e| e.storage.clone()).collect(),
            clock: self.clock.get(),
        }
    }

    pub fn device(&self, storage: Mem) -> Engine {
        let options = Options {
            user_id: me(),
            master_key: Some(Zeroizing::new([7; 32])),
            history_hold_ms: Some(0),
            via: None,
        };
        let shell = Sh(Rc::clone(&self.clock));
        let net = Net(Rc::clone(&self.server));
        run(SyncEngine::create(storage, net, shell, options)).unwrap()
    }

    /// A second goes by.
    #[expect(clippy::cast_precision_loss, reason = "a date's milliseconds fit")]
    pub fn tick(&self) -> f64 {
        self.clock.set(self.clock.get() + 1000);
        self.clock.get() as f64
    }
}
