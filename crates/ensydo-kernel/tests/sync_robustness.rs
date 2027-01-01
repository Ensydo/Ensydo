//! The engine with records that don't fit: malformed ones, ones that clash with what's here, and
//! server answers that don't add up. One of them never stops the rest of a sync, and never costs
//! what was written on this device. Devices of one user, on a server kept in memory; the
//! engine's ordinary behaviour is tested in `packages/kernel/test/sync/engine.test.ts`.
#![cfg(test)]

#[path = "sync_robustness/empty_values.rs"]
mod empty_values;
#[path = "sync_robustness/only_viewed.rs"]
mod only_viewed;

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::future::Future;
use std::pin::pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{moved_record_id, record_ids};
use ensydo_kernel::record_crypto::{RecordAddress, decrypt_json, encrypt_json};
use ensydo_kernel::rekey::is_old_derived_id;
use ensydo_kernel::repo::comments::{CommentValues, create_comment, edit_comment};
use ensydo_kernel::repo::drafts::{self, let_go_draft, restore_draft};
use ensydo_kernel::repo::habits::{create_habit, habit_of, set_checkin, update_habit};
use ensydo_kernel::repo::items::{create_item, move_item, update_item};
use ensydo_kernel::repo::lists::create_list;
use ensydo_kernel::repo::typed_edits::{TYPED_EDITS, restore};
use ensydo_kernel::repo::write::update_fields;
use ensydo_kernel::sharing::{ensure_profile, store_space_key, update_profile};
use ensydo_kernel::sync::engine::{
    Options, RecordRef, Rescued, SyncEngine, meta, space_key_id, unsynced_changes,
};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::storage::{
    Abort, LocalRecord, Modify, Steps, StorageAdapter, StorageError, with_start,
};
use ensydo_kernel::sync::transport::{FileRef, FileTransport, Transport, TransportError};
use ensydo_types::js::Record;
use ensydo_types::protocol::{
    Accepted, ForgetRequest, ForgetResponse, PullResponse, PurgedRecord, PushRequest, PushResponse,
    ServerRecord, SpaceInfo, SpaceKind, SpaceRole,
};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

type Obj = Map<String, Value>;
const MASTER: [u8; 32] = [7; 32];
const NOW: i64 = 1_766_500_000_000;

fn run<F: Future>(f: F) -> F::Output {
    let mut f = pin!(f);
    let mut cx = Context::from_waker(Waker::noop());
    for _ in 0..1_000_000 {
        if let Poll::Ready(o) = f.as_mut().poll(&mut cx) {
            return o;
        }
    }
    panic!("never finished")
}
fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => panic!("not an object"),
    }
}
fn uuid(n: u32) -> String {
    format!("{n:08x}-0000-4000-9000-000000000000")
}

#[derive(Default)]
struct Mem {
    r: RefCell<BTreeMap<String, LocalRecord>>,
    m: RefCell<BTreeMap<String, String>>,
    /// Writes many records in steps of this many (0: it has no steps).
    step: Cell<usize>,
    /// Fails to write this record.
    refuses: RefCell<Option<String>>,
    /// What the user writes while something is being kept.
    meanwhile: RefCell<Option<LocalRecord>>,
    /// What the user writes as soon as the record of this ID is written.
    typed: RefCell<Option<(String, LocalRecord)>>,
    /// Fails to write this setting.
    refuses_meta: RefCell<Option<String>>,
    /// The app is killed as it writes this record or setting.
    killed_at: RefCell<Option<String>>,
    /// What a sync brings right after this many reads of its ID found nothing.
    arrives: RefCell<Option<(u32, LocalRecord)>>,
}
/// A record as every store reads it.
fn read(r: LocalRecord) -> LocalRecord {
    with_start(r).unwrap()
}
impl Mem {
    fn sel(&self, f: impl Fn(&LocalRecord) -> bool) -> Result<Vec<LocalRecord>, StorageError> {
        let all = self.r.borrow();
        Ok(all.values().cloned().map(read).filter(f).collect())
    }
    /// Goes no further where the app is killed ([`Self::killed_at`]).
    async fn killed(&self, id: &str) {
        if self.killed_at.borrow_mut().take_if(|at| at == id).is_some() {
            std::future::pending::<()>().await;
        }
    }
}
fn field<'a>(r: &'a LocalRecord, kind: &str, name: &str) -> Option<&'a str> {
    let p = r.payload.as_ref()?;
    (p.get("type")?.as_str()? == kind).then_some(())?;
    p.get("fields")?.get(name)?.as_str()
}
impl StorageAdapter for Mem {
    async fn get(&self, id: &str) -> Result<Option<LocalRecord>, StorageError> {
        let found = self.r.borrow().get(id).cloned().map(read);
        let now = self.arrives.borrow_mut().take_if(|(reads, r)| {
            if r.id == id {
                *reads -= 1;
            }
            *reads == 0
        });
        if let Some((_, r)) = now {
            self.r.borrow_mut().insert(r.id.clone(), r);
        }
        Ok(found)
    }
    async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>, StorageError> {
        Ok(ids
            .iter()
            .map(|i| self.r.borrow().get(i).cloned().map(read))
            .collect())
    }
    async fn all(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.sel(|_| true)
    }
    async fn by_space(&self, s: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.sel(|r| r.space_id == s)
    }
    async fn list_records(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.sel(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "list"))
    }
    async fn children_of(&self, ids: &[String]) -> Result<Vec<LocalRecord>, StorageError> {
        self.sel(|r| {
            field(r, "item", "parent")
                .or(field(r, "comment", "item"))
                .is_some_and(|p| ids.iter().any(|i| i == p))
        })
    }
    async fn dirty(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.sel(|r| r.dirty && r.payload.is_some())
    }
    async fn pending(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.sel(|r| r.pending.is_some())
    }
    async fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<(), StorageError> {
        let mut next = Vec::new();
        for id in ids {
            let cur = self.r.borrow().get(id).cloned().map(read);
            match f(cur, id) {
                Ok(r) => next.push((id.clone(), r)),
                Err(Abort) => return Err(StorageError::aborted()),
            }
        }
        for (id, _) in next.iter().filter(|(_, r)| r.is_some()) {
            self.killed(id).await;
        }
        let refused = self.refuses.borrow().clone();
        if next
            .iter()
            .any(|(id, r)| r.is_some() && refused.as_ref() == Some(id))
        {
            return Err(StorageError("the disk is full".into()));
        }
        for (id, r) in next {
            if let Some(r) = r {
                self.r.borrow_mut().insert(id.clone(), r);
                if let Some((_, typed)) = self.typed.borrow_mut().take_if(|(on, _)| *on == id) {
                    self.r.borrow_mut().insert(typed.id.clone(), typed);
                }
            }
        }
        Ok(())
    }
    async fn modify_in_steps(
        &self,
        ids: &[String],
        f: Modify<'_>,
        steps: &mut impl Steps,
    ) -> Option<Result<(), StorageError>> {
        if self.step.get() == 0 {
            return None;
        }
        for (i, some) in ids.chunks(self.step.get()).enumerate() {
            if i > 0
                && let Err(e) = steps.pause().await
            {
                return Some(Err(e));
            }
            if let Err(e) = self.modify(some, f).await {
                return Some(Err(e));
            }
        }
        Some(Ok(()))
    }
    async fn remove(&self, ids: &[String]) -> Result<(), StorageError> {
        for i in ids {
            self.r.borrow_mut().remove(i);
        }
        Ok(())
    }
    async fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>, StorageError> {
        let mut out = vec![];
        for (id, rev) in revs {
            let same = self.r.borrow().get(id).is_some_and(|r| r.rev == *rev);
            if same {
                self.r.borrow_mut().remove(id);
            } else {
                out.push(id.clone());
            }
        }
        Ok(out)
    }
    async fn get_meta(&self, k: &str) -> Result<Option<String>, StorageError> {
        Ok(self.m.borrow().get(k).cloned())
    }
    async fn set_meta(&self, k: &str, v: &str) -> Result<(), StorageError> {
        self.m.borrow_mut().insert(k.into(), v.into());
        Ok(())
    }
    async fn update_meta(
        &self,
        k: &str,
        f: &mut dyn FnMut(Option<String>) -> Option<String>,
    ) -> Result<(), StorageError> {
        self.killed(k).await;
        let cur = self.m.borrow().get(k).cloned();
        if self.refuses_meta.borrow().as_deref() == Some(k) {
            return Err(StorageError("the disk is full".into()));
        }
        if let Some(v) = f(cur) {
            self.m.borrow_mut().insert(k.into(), v);
            if k == "rescued"
                && let Some(r) = self.meanwhile.take()
            {
                self.r.borrow_mut().insert(r.id.clone(), r);
            }
        }
        Ok(())
    }
    async fn clear(&self) -> Result<(), StorageError> {
        self.r.borrow_mut().clear();
        self.m.borrow_mut().clear();
        Ok(())
    }
}

#[derive(Clone)]
struct Row {
    seq: u64,
    key_id: String,
    data: Option<Vec<u8>>,
    trashed: Option<bool>,
}
#[derive(Default)]
struct Srv {
    seq: u64,
    rows: BTreeMap<(String, String), Row>,
    spaces: BTreeMap<String, BTreeMap<String, SpaceRole>>,
    /// Names a new epoch with every pull.
    new_epochs: bool,
    /// How many pulls name a new epoch, then no more.
    epochs_left: u32,
    epoch: u32,
    /// Says there's more with every page.
    always_more: bool,
    /// Every purge finds a version newer than the one it names.
    always_newer: bool,
    /// What another member writes (list, ID, key, record) just before the next purge comes in.
    before_purge: Option<(String, String, Vec<u8>, Obj)>,
    /// Copies no files.
    copies_none: bool,
    /// Copies this many more, then none.
    copies: Option<u32>,
    /// What happens on this device while the next file is copied.
    meanwhile: Option<Box<dyn FnOnce()>>,
    /// Has none of the files to copy.
    files_gone: bool,
    pulls: u64,
    pushes: u64,
}
impl Srv {
    fn put(&mut self, space: &str, id: &str, key_id: &str, data: Option<Vec<u8>>) {
        self.seq += 1;
        self.rows.insert(
            (space.into(), id.into()),
            Row {
                seq: self.seq,
                key_id: key_id.into(),
                data,
                trashed: None,
            },
        );
    }
    fn rec(k: &(String, String), r: &Row) -> Option<ServerRecord> {
        Some(ServerRecord {
            space_id: k.0.clone(),
            id: k.1.clone(),
            key_id: r.key_id.clone(),
            seq: r.seq,
            ciphertext: r.data.clone()?,
            trashed: r.trashed,
        })
    }
}
#[derive(Clone)]
struct Net {
    srv: Rc<RefCell<Srv>>,
    me: String,
    /// Sends null where a field has its empty value, in the lists of these keys.
    nulls: BTreeMap<String, Vec<u8>>,
}
impl FileTransport for Net {
    async fn copy(
        &self,
        _: &FileRef,
        _: &str,
        _: &str,
        _: Option<&str>,
    ) -> Result<(), TransportError> {
        if self.srv.borrow().copies_none {
            return Err(TransportError::Other("no copies now".into()));
        }
        let meanwhile = self.srv.borrow_mut().meanwhile.take();
        if let Some(happens) = meanwhile {
            happens();
        }
        match &mut self.srv.borrow_mut().copies {
            Some(0) => return Err(TransportError::Other("no more copies".into())),
            Some(left) => *left -= 1,
            None => {}
        }
        if self.srv.borrow().files_gone {
            return Err(TransportError::Http {
                status: 404,
                code: None,
            });
        }
        Ok(())
    }
    async fn missing(&self, _: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        None
    }
}
impl Transport for Net {
    async fn pull(
        &self,
        cur: &[(String, u64)],
        _: Option<&str>,
        _: &[String],
    ) -> Result<PullResponse, TransportError> {
        let mut s = self.srv.borrow_mut();
        s.pulls += 1;
        if s.pulls > 5_000 {
            return Err(TransportError::Other("5000 pulls in one test".into()));
        }
        if s.new_epochs || s.epochs_left > 0 {
            s.epoch += 1;
            s.epochs_left = s.epochs_left.saturating_sub(1);
        }
        let mut spaces = vec![(self.me.clone(), SpaceKind::Personal, SpaceRole::Owner)];
        for (id, m) in &s.spaces {
            if let Some(r) = m.get(&self.me) {
                spaces.push((id.clone(), SpaceKind::List, *r));
            }
        }
        let since = |sp: &str| cur.iter().find(|c| c.0 == sp).map_or(0, |c| c.1);
        let (mut records, mut purged) = (vec![], vec![]);
        for (k, r) in &s.rows {
            if !spaces.iter().any(|x| x.0 == k.0) || r.seq <= since(&k.0) {
                continue;
            }
            match Srv::rec(k, r) {
                Some(x) => records.push(x),
                None => purged.push(PurgedRecord {
                    space_id: k.0.clone(),
                    id: k.1.clone(),
                    seq: r.seq,
                }),
            }
        }
        Ok(PullResponse {
            pushed: Vec::new(),
            cursors: Record(spaces.iter().map(|x| (x.0.clone(), s.seq)).collect()),
            spaces: spaces
                .into_iter()
                .map(|(id, kind, role)| SpaceInfo {
                    id,
                    kind,
                    role,
                    members: 1,
                    members_tag: None,
                    owner: None,
                    rekey: None,
                    deleted: None,
                    pending_ready: None,
                    resend: None,
                    link: None,
                    inbox: None,
                })
                .collect(),
            records,
            purged,
            more: s.always_more,
            epoch: Some(uuid(0xe00 + s.epoch)),
            restart: None,
            shares: None,
            identity: None,
            trash: Some(true),
        })
    }
    async fn push(&self, q: &PushRequest) -> Result<PushResponse, TransportError> {
        let mut s = self.srv.borrow_mut();
        s.pushes += 1;
        if s.pushes > 5_000 {
            return Err(TransportError::Other("5000 pushes in one test".into()));
        }
        if !q.purges.is_empty()
            && let Some((space, id, key, p)) = s.before_purge.take()
        {
            let data = seal(&space, &id, &key, &p);
            s.put(&space, &id, &key_id(&space), Some(data));
        }
        let mut out = PushResponse {
            accepted: vec![],
            conflicts: vec![],
            purged: vec![],
            deleted_spaces: vec![],
            refused: None,
            full: None,
            paused: None,
        };
        // As the real server: one such record fails the whole push, before anything is done.
        if q.records
            .iter()
            .any(|r| r.space_id == self.me && is_old_derived_id(&r.id))
        {
            return Err(TransportError::Http {
                status: 400,
                code: Some("legacy_id".into()),
            });
        }
        for r in &q.records {
            if r.space_id != self.me {
                let me = self.me.clone();
                s.spaces
                    .entry(r.space_id.clone())
                    .or_insert_with(|| [(me, SpaceRole::Owner)].into());
            }
            let k = (r.space_id.clone(), r.id.clone());
            // A key on the server never changes.
            let fixed = r.space_id == self.me && r.create_only == Some(true);
            if let Some(row) = s.rows.get(&k)
                && (row.seq != r.base_seq || fixed)
            {
                match Srv::rec(&k, row) {
                    Some(c) => out.conflicts.push(c),
                    None => out.purged.push(PurgedRecord {
                        space_id: k.0,
                        id: k.1,
                        seq: row.seq,
                    }),
                }
                continue;
            }
            let data = match self.nulls.get(&r.space_id) {
                Some(key) => empty_values::as_null(&r.space_id, &r.id, key, &r.ciphertext),
                None => r.ciphertext.clone(),
            };
            s.put(&r.space_id, &r.id, &r.key_id, Some(data));
            s.rows.get_mut(&k).unwrap().trashed = r.trashed;
            out.accepted.push(Accepted {
                space_id: k.0,
                id: k.1,
                seq: s.seq,
            });
        }
        for p in &q.purges {
            let k = (p.space_id.clone(), p.id.clone());
            if s.always_newer
                && let Some(Row { key_id, data, .. }) = s.rows.get(&k).cloned()
            {
                s.put(&k.0, &k.1, &key_id, data);
            }
            if let Some(row) = s.rows.get(&k)
                && (s.always_newer || p.base_seq.is_some_and(|b| b != row.seq))
                && let Some(newer) = Srv::rec(&k, row)
            {
                out.conflicts.push(newer);
                continue;
            }
            s.put(&p.space_id, &p.id, "", None);
            out.purged.push(PurgedRecord {
                space_id: p.space_id.clone(),
                id: p.id.clone(),
                seq: s.seq,
            });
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

thread_local!(static RNG: Cell<u64> = const { Cell::new(1) });
fn rnd(dest: &mut [u8]) {
    for b in dest {
        let x = RNG
            .get()
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        RNG.set(x);
        *b = x.to_be_bytes()[2];
    }
}
struct Rnd;
impl ensydo_kernel::random::Random for Rnd {
    fn fill(&mut self, d: &mut [u8]) {
        rnd(d);
    }
}
#[derive(Default)]
struct Sh {
    warned: RefCell<Vec<String>>,
    /// Which of the next merges' waits fails (1: the next one).
    fails_at: Cell<u32>,
}
impl Shell for Sh {
    fn wall(&self) -> i64 {
        NOW
    }
    fn fill_random(&self, d: &mut [u8]) {
        rnd(d);
    }
    fn on_status(&self, _: SyncStatus, _: Option<&str>) {}
    fn on_received(&self, _: &[Received]) {}
    fn on_paused(&self, _: &[String]) {}
    fn on_full(&self, _: &[String]) {}
    fn warn(&self, m: &str) {
        self.warned.borrow_mut().push(m.into());
    }
    async fn before_merge(&self, _: i64) -> Result<(), ShellError> {
        let left = self.fails_at.get();
        self.fails_at.set(left.saturating_sub(1));
        if left == 1 {
            return Err(ShellError("the app went away".into()));
        }
        Ok(())
    }
    async fn pause_for_page(&self) {}
}
type Eng = SyncEngine<Mem, Net, Sh>;
fn device(srv: &Rc<RefCell<Srv>>) -> Eng {
    over(srv, Mem::default(), BTreeMap::new())
}
/// The app over what a device has stored.
fn over(srv: &Rc<RefCell<Srv>>, storage: Mem, nulls: BTreeMap<String, Vec<u8>>) -> Eng {
    run(SyncEngine::create(
        storage,
        Net {
            srv: srv.clone(),
            me: me(),
            nulls,
        },
        Sh::default(),
        Options {
            user_id: me(),
            master_key: Some(Zeroizing::new(MASTER)),
            history_hold_ms: None,
            via: None,
        },
    ))
    .unwrap()
}
/// The app killed while it does `f`, as it writes record or setting `at`, and started again.
fn killed_at(srv: &Rc<RefCell<Srv>>, e: &Eng, at: &str, f: impl AsyncFnOnce(&Eng)) -> Eng {
    *e.storage.killed_at.borrow_mut() = Some(at.into());
    {
        let mut f = pin!(f(e));
        let mut cx = Context::from_waker(Waker::noop());
        while e.storage.killed_at.borrow().is_some() {
            assert!(f.as_mut().poll(&mut cx).is_pending(), "never wrote {at}");
        }
    }
    let storage = Mem {
        r: RefCell::new(e.storage.r.take()),
        m: RefCell::new(e.storage.m.take()),
        ..Mem::default()
    };
    over(srv, storage, BTreeMap::new())
}
/// The key a record of this space goes under: the tests' users have IDs of this form.
fn key_id(space: &str) -> String {
    if space == me() {
        "master".into()
    } else {
        space_key_id(space, 1)
    }
}
fn me() -> String {
    uuid(0xa11ce)
}
fn seal(space: &str, id: &str, key: &[u8], p: &Obj) -> Vec<u8> {
    let kid = key_id(space);
    let at = RecordAddress {
        space_id: space,
        id,
        key_id: &kid,
    };
    encrypt_json(&mut Rnd, &at, key, &Value::Object(p.clone())).unwrap()
}
fn open(space: &str, id: &str, key: &[u8], data: &[u8]) -> Result<Value, String> {
    let kid = key_id(space);
    let at = RecordAddress {
        space_id: space,
        id,
        key_id: &kid,
    };
    decrypt_json(&at, key, data).map_err(|e| e.to_string())
}
fn payload(e: &Eng, id: &str) -> Option<Obj> {
    run(e.storage.get(id)).unwrap().and_then(|r| r.payload)
}
fn list(e: &Eng, name: &str) -> (String, Vec<u8>) {
    let id = run(create_list(
        e,
        &obj(json!({"name": name, "order": "a0"})),
        None,
    ))
    .unwrap();
    let k = run(e.space_key(&id, 1)).unwrap().unwrap().to_vec();
    (id, k)
}
fn task(e: &Eng, list: &str, v: Value) -> String {
    run(create_item(e, list, &obj(v), None)).unwrap()
}
fn setup() -> (Rc<RefCell<Srv>>, Eng) {
    let srv = Rc::new(RefCell::new(Srv::default()));
    let e = device(&srv);
    (srv, e)
}

/// Another member's version of a record.
fn put(srv: &Rc<RefCell<Srv>>, space: &str, id: &str, key: &[u8], p: &Obj) {
    let data = seal(space, id, key, p);
    srv.borrow_mut().put(space, id, &key_id(space), Some(data));
}
/// A payload of this type, written now.
fn record(e: &Eng, kind: &str, fields: Value) -> Obj {
    let schema = ensydo_types::payload::PAYLOAD_SCHEMA;
    let mut p = obj(json!({"type": kind, "schema": schema, "t": e.now(), "ts": {}}));
    p.insert("fields".into(), fields);
    p
}
fn sync(e: &Eng) {
    run(e.sync()).unwrap();
}
fn edit(e: &Eng, id: &str, v: Value) {
    run(update_item(e, id, obj(v))).unwrap();
}
fn local(e: &Eng, id: &str) -> LocalRecord {
    run(e.storage.get(id)).unwrap().unwrap()
}
/// A field of a record here; null where there's none.
fn value(e: &Eng, id: &str, name: &str) -> Value {
    payload(e, id).map_or(Value::Null, |p| p["fields"][name].clone())
}
fn drafts(e: &Eng) -> Vec<Rescued> {
    run(e.rescued()).unwrap()
}
/// The IDs of the drafts the user sees.
fn shown(e: &Eng) -> Vec<String> {
    let all = run(e.storage.all()).unwrap();
    let list = drafts::drafts(&drafts(e), &all);
    list.into_iter().map(|d| d.id).collect()
}
/// A text of this many letters (two that are together too large for one record: 300,000).
fn long(letter: &str) -> String {
    letter.repeat(300_000)
}
/// Another member's change to a task, too large together with a long note.
fn long_checklist(srv: &Rc<RefCell<Srv>>, e: &Eng, l: &str, t: &str, k: &[u8]) {
    let row = srv.borrow().rows[&(l.to_owned(), t.to_owned())].clone();
    let mut p = obj(open(l, t, k, row.data.as_ref().unwrap()).unwrap());
    let s = e.now();
    p["fields"].as_object_mut().unwrap().remove("body");
    p["fields"]["checklist"] = json!({"i1": {"t": s,
        "fields": {"text": long("b"), "done": null, "order": "a0"}}});
    p["t"] = json!(s);
    p.insert("ts".into(), json!({}));
    put(srv, l, t, k, &p);
}
/// The note's first letter, of a task here or a draft.
fn note(p: &Obj) -> String {
    p["fields"]["body"]
        .as_str()
        .unwrap_or("")
        .chars()
        .take(1)
        .collect()
}
fn comment(e: &Eng, on: &str, body: &str) -> String {
    let values = CommentValues {
        body: Some(json!(body)),
        author: Some(json!(me())),
        ..CommentValues::default()
    };
    run(create_comment(e, on, values, "2025-12-23T10:00:00.000Z")).unwrap()
}
/// What the server holds, as JSON text, of one list.
fn on_server(srv: &Rc<RefCell<Srv>>, space: &str, key: &[u8]) -> String {
    let s = srv.borrow();
    let rows = s.rows.iter().filter(|(k, _)| k.0 == space);
    rows.filter_map(|(k, r)| Some(open(&k.0, &k.1, key, r.data.as_ref()?).unwrap().to_string()))
        .collect()
}
/// This user's role in a list, from the next pull on.
fn set_role(srv: &Rc<RefCell<Srv>>, list: &str, role: SpaceRole) {
    let mut s = srv.borrow_mut();
    s.spaces.get_mut(list).unwrap().insert(me(), role);
}
/// A few more syncs write nothing: the devices agree, or at least don't answer each other.
fn settled(srv: &Rc<RefCell<Srv>>, devices: &[&Eng]) {
    let before = srv.borrow().seq;
    for _ in 0..3 {
        devices.iter().for_each(|e| sync(e));
    }
    assert_eq!(srv.borrow().seq, before, "syncing goes on writing");
}

#[test]
fn a_second_device_gets_what_the_first_wrote() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "hello", "order": "a0"}));
    sync(&a);
    let b = device(&srv);
    sync(&b);
    assert_eq!(value(&b, &t, "title"), "hello");
    settled(&srv, &[&a, &b]);
}

#[test]
fn an_older_version_with_a_higher_seq_undoes_nothing() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0", "body": "one"}));
    sync(&a);
    let old = srv.borrow().rows[&(l.clone(), t.clone())].clone();
    edit(&a, &t, json!({"title": "v2", "body": "two"}));
    sync(&a);
    srv.borrow_mut().put(&l, &t, &old.key_id, old.data);
    sync(&a);
    assert_eq!(value(&a, &t, "title"), "v2");
    assert_eq!(value(&a, &t, "body"), "two");
}

#[test]
fn a_ciphertext_under_another_id_or_list_changes_nothing() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let (l2, _) = list(&a, "L2");
    let t = task(&a, &l, json!({"title": "one", "order": "a0"}));
    let u = task(&a, &l, json!({"title": "two", "order": "a0"}));
    let v = task(&a, &l2, json!({"title": "three", "order": "a0"}));
    sync(&a);
    let row = srv.borrow().rows[&(l.clone(), t)].clone();
    srv.borrow_mut().put(&l, &u, &row.key_id, row.data.clone());
    srv.borrow_mut().put(&l2, &v, &key_id(&l2), row.data);
    sync(&a);
    assert_eq!(value(&a, &u, "title"), "two");
    assert_eq!(value(&a, &v, "title"), "three");
}

/// Someone who shares one list with the user knows that list's key. With the server's help they
/// could write a task under it into any other place of the user's: it must not appear there.
#[test]
fn the_key_of_one_list_writes_nothing_into_another_or_the_personal_space() {
    let (srv, a) = setup();
    let (shared, k) = list(&a, "Shared");
    let (private, _) = list(&a, "Private");
    let kept = task(&a, &private, json!({"title": "mine", "order": "a0"}));
    sync(&a);
    let kid = key_id(&shared);
    let planted = record(&a, "item", json!({"title": "planted", "order": "a0"}));
    let plant = |space: &str, id: &str| {
        let at = RecordAddress {
            space_id: space,
            id,
            key_id: &kid,
        };
        let data = encrypt_json(&mut Rnd, &at, &k, &Value::Object(planted.clone())).unwrap();
        srv.borrow_mut().put(space, id, &kid, Some(data));
    };
    // Into the list it belongs to it comes: what is planted is a record that opens.
    plant(&shared, &uuid(1));
    plant(&private, &uuid(2));
    plant(&private, &kept);
    plant(&me(), &uuid(3));
    sync(&a);
    assert_eq!(value(&a, &uuid(1), "title"), "planted");
    assert_eq!(payload(&a, &uuid(2)), None);
    assert_eq!(value(&a, &kept, "title"), "mine");
    assert_eq!(payload(&a, &uuid(3)), None);
}

#[test]
fn a_backup_has_what_a_newer_app_wrote_though_this_one_cannot_read_it() {
    let (srv, a) = setup();
    let (l, k, _) = one_task(&srv, &a);
    let mut newer = record(&a, "item", json!({"title": "from a newer app"}));
    newer.insert("schema".into(), json!(999));
    put(&srv, &l, &uuid(2), &k, &newer);
    sync(&a);
    assert!(payload(&a, &uuid(2)).is_none());
    let backup = run(a.backup_records()).unwrap();
    assert_eq!(backup.skipped, 0);
    let kept = backup.records.iter().find(|r| r.id == uuid(2)).unwrap();
    let kept = open(&l, &kept.id, &k, &kept.ciphertext).unwrap();
    assert_eq!(kept["fields"]["title"], "from a newer app");
}

// ---- the same ID in two spaces ----

#[test]
fn an_unreadable_personal_record_leaves_the_lists_record_of_its_id() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    sync(&a);
    edit(&a, &t, json!({"title": "edited here"}));
    srv.borrow_mut().put(&me(), &t, "master", Some(vec![9; 80]));
    sync(&a);
    assert_eq!(local(&a, &t).space_id, l);
    assert_eq!(value(&a, &t, "title"), "edited here");
    assert!(on_server(&srv, &l, &k).contains("edited here"));

    // The list's record goes on syncing, and the personal one goes on waiting.
    let mut p = payload(&a, &t).unwrap();
    p["fields"]["body"] = json!("from elsewhere");
    p["t"] = json!(a.now());
    p.insert("ts".into(), json!({}));
    put(&srv, &l, &t, &k, &p);
    sync(&a);
    assert_eq!(value(&a, &t, "body"), "from elsewhere");
    assert_eq!(local(&a, &t).pending.unwrap().space_id, me());
    settled(&srv, &[&a]);
}

#[test]
fn of_two_unreadable_personal_records_the_newer_one_waits() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    sync(&a);
    for junk in [9, 8] {
        let data = Some(vec![junk; 80]);
        srv.borrow_mut().put(&me(), &t, "master", data);
        sync(&a);
        let waiting = local(&a, &t).pending.unwrap();
        assert_eq!(waiting.seq, srv.borrow().rows[&(me(), t.clone())].seq);
    }
    assert_eq!(value(&a, &t, "title"), "v1");
}

#[test]
fn an_unreadable_personal_record_leaves_what_a_newer_app_wrote_to_the_list_waiting() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    sync(&a);
    let mut newer = record(&a, "item", json!({"title": "from a newer app"}));
    newer.insert("schema".into(), json!(999));
    put(&srv, &l, &t, &k, &newer);
    sync(&a);
    srv.borrow_mut().put(&me(), &t, "master", Some(vec![9; 80]));
    sync(&a);
    assert_eq!(local(&a, &t).pending.unwrap().space_id, l);
}

#[test]
fn a_readable_personal_record_wins_and_the_other_ones_edits_are_kept() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    sync(&a);
    edit(&a, &t, json!({"title": "edited here"}));
    let p = record(&a, "placement", json!({"list": l, "order": "a0"}));
    put(&srv, &me(), &t, &MASTER, &p);
    sync(&a);
    assert_eq!(local(&a, &t).space_id, me());
    let kept = drafts(&a);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].payload["fields"]["title"], "edited here");
    settled(&srv, &[&a]);
}

#[test]
fn an_unreadable_personal_record_that_came_first_gives_way_until_it_opens() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    sync(&a);
    srv.borrow_mut().put(&me(), &t, "master", Some(vec![9; 80]));
    let b = device(&srv);
    sync(&b);
    assert_eq!(value(&b, &t, "title"), "v1");
    assert_eq!(local(&b, &t).pending.unwrap().space_id, me());
}

// ---- a list's ID key ----

#[test]
fn an_id_key_that_is_none_counts_as_missing_and_is_set_anew() {
    for bad in [to_base64(&[1; 65]), to_base64(&[1; 31]), "!!!".to_owned()] {
        let (srv, a) = setup();
        let (l, k) = list(&a, "L");
        sync(&a);
        let good = value(&a, &l, "idKey");
        let mut p = payload(&a, &l).unwrap();
        let t = a.now();
        p["fields"]["idKey"] = json!(bad);
        p["t"] = json!(t);
        p.insert("ts".into(), json!({}));
        put(&srv, &l, &l, &k, &p);
        // Someone's member record, which needs the list's ID key.
        let m = record(&a, "member", json!({"user": uuid(5), "publicKey": "AA=="}));
        put(&srv, &l, &uuid(77), &k, &m);
        let b = device(&srv);
        sync(&a);
        sync(&b);
        let (other, _) = list(&b, "another list");
        sync(&b);
        assert!(srv.borrow().rows.contains_key(&(other.clone(), other)));

        // A viewer reads none; who writes sets the one the list had, once.
        set_role(&srv, &l, SpaceRole::Viewer);
        sync(&b);
        assert!(run(b.list_id_key(&l, true)).unwrap().is_none());
        set_role(&srv, &l, SpaceRole::Owner);
        sync(&b);
        assert!(run(b.list_id_key(&l, false)).unwrap().is_none());
        assert_eq!(run(b.list_id_key(&l, true)).unwrap().unwrap().len(), 32);
        assert_eq!(value(&b, &l, "idKey"), good);
        sync(&b);
        sync(&a);
        assert_eq!(value(&a, &l, "idKey"), good);
        sync(&b);
        settled(&srv, &[&a, &b]);
    }
}

// ---- a record's type ----

#[test]
fn a_record_that_comes_back_as_another_type_keeps_the_one_here() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    let still = task(&a, &l, json!({"title": "not edited", "order": "a1"}));
    let quiet = task(&a, &l, json!({"title": "not edited either", "order": "a2"}));
    sync(&a);
    edit(&a, &t, json!({"body": "written offline"}));
    let p = record(&a, "section", json!({"name": "x", "order": "a0"}));
    put(&srv, &l, &t, &k, &p);
    put(&srv, &l, &quiet, &k, &p);
    // A list too, which only takes the place of what is under its own ID.
    let p = record(&a, "list", json!({"name": "x", "order": "a0"}));
    put(&srv, &l, &still, &k, &p);
    sync(&a);
    assert_eq!(value(&a, &t, "body"), "written offline");
    assert_eq!(value(&a, &still, "title"), "not edited");
    assert_eq!(value(&a, &quiet, "title"), "not edited either");
    // The edit went out over it; without one, nothing is sent.
    let row = srv.borrow().rows[&(l.clone(), t.clone())].clone();
    let v = open(&l, &t, &k, row.data.as_ref().unwrap()).unwrap();
    assert_eq!(v["fields"]["body"], "written offline");
    assert!(!local(&a, &still).dirty);
    assert!(!local(&a, &quiet).dirty);
    // A device that has only the other type doesn't start a fight over it.
    let b = device(&srv);
    sync(&b);
    settled(&srv, &[&a, &b]);
}

#[test]
fn a_task_someone_writes_a_list_over_stays_the_task() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "milk", "order": "a0"}));
    sync(&a);
    let p = record(&a, "list", json!({"name": "x", "order": "a0"}));
    put(&srv, &l, &t, &k, &p);
    sync(&a);
    assert_eq!(value(&a, &t, "title"), "milk");
    assert!(drafts(&a).is_empty());
    settled(&srv, &[&a]);
}

#[test]
fn a_lists_own_record_stays_a_list() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "Groceries");
    let t = task(&a, &l, json!({"title": "milk", "order": "a0"}));
    sync(&a);
    put(
        &srv,
        &l,
        &l,
        &k,
        &record(&a, "section", json!({"name": "x", "order": "a0"})),
    );

    // New here: an unnamed list, so its tasks can be reached. Nothing is written for it.
    let before = srv.borrow().seq;
    let b = device(&srv);
    sync(&b);
    assert_eq!(payload(&b, &l).unwrap()["type"], "list");
    assert_eq!(value(&b, &l, "name"), "");
    assert_eq!(value(&b, &t, "title"), "milk");
    assert!(!local(&b, &l).dirty);
    let own = srv.borrow().rows[&(l.clone(), l.clone())].seq;
    assert!(own <= before);

    // Who may write sends it again, once, and the new device gets it.
    sync(&a);
    sync(&b);
    assert_eq!(value(&a, &l, "name"), "Groceries");
    assert_eq!(value(&b, &l, "name"), "Groceries");
    settled(&srv, &[&a, &b]);
}

#[test]
fn a_viewer_keeps_a_lists_own_record_and_sends_nothing() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "Groceries");
    sync(&a);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    let p = record(&a, "section", json!({"name": "x", "order": "a0"}));
    put(&srv, &l, &l, &k, &p);
    sync(&a);
    assert_eq!(value(&a, &l, "name"), "Groceries");
    assert!(!local(&a, &l).dirty);
    settled(&srv, &[&a]);
}

/// A device from before may hold another type under a list's own ID: the list replaces it.
#[test]
fn a_list_replaces_what_is_none_under_its_own_id() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "Groceries");
    sync(&a);
    let good = payload(&a, &l).unwrap();
    let mut held = local(&a, &l);
    held.payload = Some(record(&a, "item", json!({"title": "x", "order": "a0"})));
    held.dirty = true;
    a.storage.r.borrow_mut().insert(l.clone(), held);
    put(&srv, &l, &l, &k, &good);
    sync(&a);
    assert_eq!(value(&a, &l, "name"), "Groceries");
    assert_eq!(drafts(&a)[0].payload["fields"]["title"], "x");
    settled(&srv, &[&a]);
}

/// Another member who has no newer key yet edits a task this device has an unsent edit of, written
/// under the newer one: both edits stay.
#[test]
fn an_unsent_edit_under_a_newer_key_takes_in_anothers_under_the_older_one() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let mut theirs = payload(&a, &t).unwrap();
    run(store_space_key(&a, &l, 2, &to_base64(&[9; 32]), &[])).unwrap();
    edit(&a, &t, json!({"title": "edited here"}));
    assert_eq!(local(&a, &t).key_id, space_key_id(&l, 2));
    change(&a, &mut theirs, "body", "from someone else");
    put(&srv, &l, &t, &k, &theirs);
    sync(&a);
    let b = device(&srv);
    sync(&b);
    for e in [&a, &b] {
        assert_eq!(value(e, &t, "title"), "edited here");
        assert_eq!(value(e, &t, "body"), "from someone else");
    }
    settled(&srv, &[&a, &b]);
}

/// A tab with a build from before keyed IDs, left open next to this one, changes something: the
/// server refuses it under the ID it has there, so it goes out under the one it belongs to
/// (DWeeKF6U).
#[test]
fn what_an_old_build_wrote_in_another_tab_still_gets_to_the_server() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    sync(&a);
    let old = "0000abcd-0000-8000-8000-000000000001".to_owned();
    let written = LocalRecord {
        id: old.clone(),
        space_id: me(),
        key_id: "master".into(),
        payload: Some(record(&a, "follow", json!({"item": t, "on": true}))),
        seq: 0,
        dirty: true,
        rev: 1,
        synced: None,
        sent: Vec::new(),
        pending: None,
    };
    a.storage.r.borrow_mut().insert(old.clone(), written);
    // Another change of the user's isn't held up by it either.
    edit(&a, &t, json!({"title": "v2"}));
    sync(&a);
    let id = record_ids::follow(run(a.id_key()).unwrap().as_slice(), &t).unwrap();
    let b = device(&srv);
    sync(&b);
    assert_eq!(value(&b, &id, "item"), json!(t));
    assert_eq!(value(&b, &t, "title"), "v2");
    assert_eq!(payload(&a, &old), None);
    settled(&srv, &[&a, &b]);
}

/// Someone else's device gave the list another ID key. Who is in the list and the check-ins move
/// to where it puts them, or each would be there twice, once per key.
#[test]
fn who_is_in_a_list_and_its_check_ins_move_with_a_new_id_key() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    sync(&a);
    let (user, habit) = (uuid(5), uuid(6));
    let ids = |key: &[u8]| {
        [
            record_ids::member(key, &user).unwrap(),
            record_ids::habit_log(key, &habit, &user, 2025).unwrap(),
        ]
    };
    let was = ids(&run(a.list_id_key(&l, false)).unwrap().unwrap());
    let now = ids(&[3; 32]);
    let days = json!({"2025-12-23": {"t": a.now(), "fields": {"count": 1}}});
    let held = [
        record(&a, "member", json!({"user": user, "publicKey": "AA=="})),
        record(
            &a,
            "habitLog",
            json!({"habit": habit, "user": user, "year": 2025, "days": days}),
        ),
    ];
    for (id, p) in was.iter().zip(&held) {
        put(&srv, &l, id, &k, p);
    }
    let viewer = device(&srv);
    sync(&a);
    sync(&viewer);
    let mut p = payload(&a, &l).unwrap();
    change(&a, &mut p, "idKey", &to_base64(&[3; 32]));
    put(&srv, &l, &l, &k, &p);

    // Who may only view the list keeps what there is until it came from someone who may write.
    let here = |e: &Eng| {
        let there = |id: &&String| payload(e, id).is_some();
        let ids = was.iter().chain(&now).filter(there);
        ids.cloned().collect::<Vec<_>>()
    };
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&viewer);
    assert_eq!(here(&viewer), was);
    assert!(run(viewer.storage.dirty()).unwrap().is_empty());
    let (id, p) = (&now[1], &held[1]);
    put(&srv, &l, id, &k, p);
    sync(&viewer);
    assert_eq!(here(&viewer), [was[0].clone(), now[1].clone()]);

    set_role(&srv, &l, SpaceRole::Owner);
    sync(&a);
    assert_eq!(here(&a), now);
    assert_eq!(value(&a, &now[0], "user"), json!(user));
    assert_eq!(value(&a, &now[1], "days"), days);
    // On the server too: a new device has each of them once.
    for id in &was {
        assert!(srv.borrow().rows[&(l.clone(), id.clone())].data.is_none());
    }
    let b = device(&srv);
    sync(&b);
    assert_eq!(here(&b), now);
    // (An owner by now too, as every device here.)
    sync(&viewer);
    assert_eq!(here(&viewer), now);
    settled(&srv, &[&a, &b, &viewer]);

    // Another key, with nothing under it yet: the list's record alone is enough.
    let next = ids(&[4; 32]);
    let mut p = payload(&a, &l).unwrap();
    change(&a, &mut p, "idKey", &to_base64(&[4; 32]));
    put(&srv, &l, &l, &k, &p);
    sync(&a);
    assert!(next.iter().all(|id| payload(&a, id).is_some()));
    for id in &now {
        assert!(srv.borrow().rows[&(l.clone(), id.clone())].data.is_none());
    }
}

// ---- records too large together ----

#[test]
fn a_task_too_large_with_the_changes_here_keeps_them_as_a_draft() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    let t = task(&a, &l, json!({"title": "v1", "order": "a0"}));
    let c = comment(&a, &t, "stays on it");
    sync(&a);
    let mut p = payload(&a, &t).unwrap();
    edit(&a, &t, json!({"body": "a".repeat(300_000)}));
    let other = task(&a, &l, json!({"title": "another change", "order": "a1"}));
    let s = a.now();
    p["fields"]["checklist"] = json!({"i1": {"t": s,
        "fields": {"text": "b".repeat(300_000), "done": null, "order": "a0"}}});
    p["t"] = json!(s);
    put(&srv, &l, &t, &k, &p);
    sync(&a);
    let row = srv.borrow().rows[&(l.clone(), t.clone())].clone();
    assert!(open(&l, &t, &k, row.data.as_ref().unwrap()).is_ok());
    assert!(srv.borrow().rows.contains_key(&(l.clone(), other)));
    // The task as the server has it, and what was written here as a draft of it.
    assert!(
        payload(&a, &t).unwrap()["fields"]
            .get("checklist")
            .is_some()
    );
    let kept = drafts(&a);
    assert_eq!(kept.len(), 1);
    assert_eq!(
        kept[0].payload["fields"]["body"].as_str().unwrap().len(),
        300_000
    );
    settled(&srv, &[&a]);
    // Restored, it's a task of its own; the comment stays where it is.
    let again = run(restore_draft(&a, &t, &l, "2025-12-23T10:00:00.000Z")).unwrap();
    assert_eq!(value(&a, &again, "body").as_str().unwrap().len(), 300_000);
    assert_eq!(value(&a, &c, "item"), json!(t));
    assert!(drafts(&a).is_empty());
    sync(&a);
    settled(&srv, &[&a]);
}

#[test]
fn a_merge_that_is_too_large_and_no_draft_stays_here_unsent() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    sync(&a);
    let mut p = payload(&a, &l).unwrap();
    let r = RecordRef {
        space_id: l.clone(),
        id: l.clone(),
        key_id: key_id(&l),
    };
    run(a.write(&r, |cur| {
        let mut next = cur.unwrap().clone();
        next["fields"]["icon"] = json!("a".repeat(300_000));
        next.insert("ts".into(), json!({"icon": a.now()}));
        Ok(next)
    }))
    .unwrap();
    p["fields"]["name"] = json!("b".repeat(300_000));
    p.insert("ts".into(), json!({"name": a.now()}));
    put(&srv, &l, &l, &k, &p);
    let t = task(&a, &l, json!({"title": "another change", "order": "a0"}));
    sync(&a);
    assert!(srv.borrow().rows.contains_key(&(l.clone(), t)));
    let row = srv.borrow().rows[&(l.clone(), l.clone())].clone();
    assert!(open(&l, &l, &k, row.data.as_ref().unwrap()).is_ok());
    assert_eq!(value(&a, &l, "icon").as_str().unwrap().len(), 300_000);
    assert_eq!(value(&a, &l, "name").as_str().unwrap().len(), 300_000);
    assert!(local(&a, &l).dirty);
    settled(&srv, &[&a]);
}

/// A list with a task the server has, and its key.
fn one_task(srv: &Rc<RefCell<Srv>>, e: &Eng) -> (String, Vec<u8>, String) {
    let (l, k) = list(e, "L");
    sync(e);
    // (The first by ID, so the first a sync writes.)
    let t = uuid(1);
    put(
        srv,
        &l,
        &t,
        &k,
        &record(e, "item", json!({"title": "v1", "order": "a0"})),
    );
    sync(e);
    (l, k, t)
}

#[test]
fn a_sync_that_ends_in_a_later_step_keeps_what_was_written_here() {
    for wait_fails in [true, false] {
        let (srv, a) = setup();
        let (l, k, t) = one_task(&srv, &a);
        edit(&a, &t, json!({"body": long("a")}));
        long_checklist(&srv, &a, &l, &t, &k);
        for i in 2..130 {
            let p = record(&a, "item", json!({"title": "new", "order": "a0"}));
            put(&srv, &l, &uuid(i), &k, &p);
        }
        a.storage.step.set(50);
        if wait_fails {
            a.shell.fails_at.set(3); // before the merge, after a step, after another
        } else {
            a.storage.refuses.replace(Some(uuid(129)));
        }
        run(a.sync()).unwrap_err();
        // Steps before the error are written; the task's own changes are where they were.
        assert_eq!(value(&a, &uuid(2), "title"), "new");
        assert_eq!(note(&payload(&a, &t).unwrap()), "a");
        assert!(shown(&a).is_empty());

        a.storage.refuses.replace(None);
        sync(&a);
        assert_eq!(value(&a, &uuid(129), "title"), "new");
        assert_eq!(note(&payload(&a, &t).unwrap()), "");
        assert_eq!(shown(&a), [t]);
        assert_eq!(note(&drafts(&a)[0].payload), "a");
        settled(&srv, &[&a]);
    }
}

#[test]
fn what_gives_way_is_kept_before_it_is_written_over() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    edit(&a, &t, json!({"body": long("a")}));
    long_checklist(&srv, &a, &l, &t, &k);
    // As when the app is closed in between: kept, and not written over yet.
    a.storage.refuses.replace(Some(t.clone()));
    run(a.sync()).unwrap_err();
    assert_eq!(drafts(&a).len(), 1);
    assert_eq!(note(&payload(&a, &t).unwrap()), "a");
    // The task is still here with its changes: no draft of it is shown.
    assert!(shown(&a).is_empty());

    // The user goes on writing, and the next sync goes on: one draft, with all of it.
    a.storage.refuses.replace(None);
    edit(&a, &t, json!({"title": "v2"}));
    sync(&a);
    assert_eq!(shown(&a), [t]);
    assert_eq!(drafts(&a).len(), 1);
    assert_eq!(drafts(&a)[0].payload["fields"]["title"], "v2");
    settled(&srv, &[&a]);
}

#[test]
fn what_is_written_while_a_version_is_kept_is_kept_too() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    edit(&a, &t, json!({"body": long("a")}));
    let before = local(&a, &t);
    edit(&a, &t, json!({"title": "typed meanwhile"}));
    let after = local(&a, &t);
    a.storage.r.borrow_mut().insert(t.clone(), before);
    a.storage.meanwhile.replace(Some(after));
    long_checklist(&srv, &a, &l, &t, &k);
    sync(&a);
    assert_eq!(note(&payload(&a, &t).unwrap()), "");
    assert_eq!(drafts(&a).len(), 1);
    assert_eq!(drafts(&a)[0].payload["fields"]["title"], "typed meanwhile");
    settled(&srv, &[&a]);
}

#[test]
fn a_task_whose_changes_did_not_fit_twice_has_two_drafts() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let mut seen = Vec::new();
    for letter in ["c", "d"] {
        edit(&a, &t, json!({"body": long(letter), "checklist": {}}));
        long_checklist(&srv, &a, &l, &t, &k);
        sync(&a);
        seen.push(letter.to_owned());
        let mut notes: Vec<String> = drafts(&a).iter().map(|d| note(&d.payload)).collect();
        notes.sort();
        assert_eq!(notes, seen);
        assert_eq!(shown(&a).len(), seen.len());
    }
    // Each is restored to a task of its own, and none takes the place of the one still here.
    let mut again = Vec::new();
    for d in shown(&a) {
        let id = run(restore_draft(&a, &d, &l, "2025-12-23T10:00:00.000Z")).unwrap();
        again.push(note(&payload(&a, &id).unwrap()));
    }
    again.sort();
    assert_eq!(again, ["c", "d"]);
    assert!(drafts(&a).is_empty());
    settle_first(&srv, &a);
}

#[test]
fn a_restored_draft_does_not_take_what_is_kept_of_the_task_later() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    edit(&a, &t, json!({"body": long("c")}));
    long_checklist(&srv, &a, &l, &t, &k);
    sync(&a);
    let copy = run(restore_draft(&a, &t, &l, "2025-12-23T10:00:00.000Z")).unwrap();
    edit(&a, &copy, json!({"body": "mine", "checklist": {}}));
    edit(&a, &t, json!({"body": long("d"), "checklist": {}}));
    long_checklist(&srv, &a, &l, &t, &k);
    sync(&a);
    assert_eq!(value(&a, &copy, "body"), "mine");
    assert_eq!(shown(&a), [t]);
    settle_first(&srv, &a);
}

/// The oldest went without a word past 500, though only the user lets a draft go (zrVb0iBW).
#[test]
fn every_change_to_many_tasks_deleted_elsewhere_is_a_draft() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    let add = |n: i32| task(&a, &l, json!({"title": format!("t{n}"), "order": "a0"}));
    let mut tasks: Vec<String> = (0..501).map(add).collect();
    sync(&a);
    for t in &tasks {
        edit(&a, t, json!({"title": "mine"}));
    }
    for t in &tasks {
        srv.borrow_mut().put(&l, t, "", None);
    }
    sync(&a);
    let mut kept = shown(&a);
    kept.sort();
    tasks.sort();
    assert!(kept == tasks, "{} of {} kept", kept.len(), tasks.len());
    settle_first(&srv, &a);
}

/// Without a connection its files can't be copied: nothing is restored then, or every try left
/// another task without them beside the draft (K5EMCfye).
#[test]
fn a_draft_whose_files_cannot_be_copied_now_is_not_half_restored() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let file = |id: &str| {
        let mut files = json!({});
        files[id] = json!({"t": a.now(),
            "fields": {"name": id, "size": 1, "type": "text/plain", "key": "AA==", "deletedAt": null}});
        files
    };
    let sub = task(&a, &l, json!({"title": "sub", "order": "a1", "parent": t}));
    sync(&a);
    edit(&a, &t, json!({"title": "mine", "attachments": file("f1")}));
    edit(
        &a,
        &sub,
        json!({"title": "mine too", "attachments": file("f2")}),
    );
    let c = comment(&a, &t, "with a file");
    let mut held = local(&a, &c);
    held.payload.as_mut().unwrap()["fields"]["attachments"] = file("f3");
    a.storage.r.borrow_mut().insert(c, held);
    for gone in [&t, &sub] {
        srv.borrow_mut().put(&l, gone, "", None);
    }
    sync(&a);
    assert_eq!(shown(&a), std::slice::from_ref(&t));

    let records = || a.storage.r.borrow().len();
    let before = records();
    let restore = || run(restore_draft(&a, &t, &l, "2025-12-23T10:00:00.000Z"));
    // (The comment is still in the list: it needs no copy.)
    for copied in [0, 1] {
        srv.borrow_mut().copies = Some(copied);
        assert!(restore().is_err());
        assert_eq!(records(), before, "after {copied} files");
        assert_eq!(shown(&a), std::slice::from_ref(&t));
    }
    srv.borrow_mut().copies = None;
    let again = restore().unwrap();
    assert!(drafts(&a).is_empty());
    assert_eq!(value(&a, &again, "title"), "mine");
    // (A log has no fields.)
    let field = |r: &LocalRecord, name: &str| -> Option<String> {
        let fields = r.payload.as_ref()?.get("fields")?;
        Some(fields.get(name)?.as_str()?.to_owned())
    };
    let files = |name: &str, is: &str| {
        let all = a.storage.r.borrow();
        let r = all.values().find(|r| field(r, name).as_deref() == Some(is));
        let fields = &r.unwrap().payload.as_ref().unwrap()["fields"];
        let files = fields["attachments"].as_object().unwrap();
        files.keys().cloned().collect::<Vec<_>>()
    };
    assert_eq!(files("title", "mine"), ["f1"]);
    assert_eq!(files("parent", &again), ["f2"]);
    assert_eq!(files("item", &again), ["f3"]);
    settle_first(&srv, &a);
}

/// A draft of task `t` with a file, whose comment `c`, with one too, is still in its list `l`; and
/// another list to restore it to.
fn draft_with_files(srv: &Rc<RefCell<Srv>>, a: &Eng) -> (String, String, String, String) {
    let (l, _, t) = one_task(srv, a);
    let (inbox, _) = list(a, "Inbox");
    let file = |id: &str| {
        let mut files = json!({});
        files[id] = json!({"t": a.now(),
            "fields": {"name": id, "size": 1, "type": "text/plain", "key": "AA==", "deletedAt": null}});
        files
    };
    let c = comment(a, &t, "with a file");
    let mut held = local(a, &c);
    held.payload.as_mut().unwrap()["fields"]["attachments"] = file("f2");
    a.storage.r.borrow_mut().insert(c.clone(), held);
    sync(a);
    edit(a, &t, json!({"title": "mine", "attachments": file("f1")}));
    srv.borrow_mut().put(&l, &t, "", None);
    sync(a);
    assert_eq!(shown(a), std::slice::from_ref(&t));
    (l, inbox, t, c)
}

/// The tasks called "mine" here.
fn mine(a: &Eng) -> usize {
    let all = a.storage.r.borrow();
    let title = |r: &&LocalRecord| {
        let p = r.payload.as_ref();
        p.is_some_and(|p| p.get("fields").is_some_and(|f| f["title"] == "mine"))
    };
    all.values().filter(title).count()
}

/// Its list is in the trash, so it goes to the Inbox, and the comment left in the list comes along
/// with its file: also copied before anything is written (K5EMCfye).
#[test]
fn a_draft_restored_to_another_list_waits_for_its_comments_files_too() {
    let (srv, a) = setup();
    let (l, inbox, t, _) = draft_with_files(&srv, &a);
    let gone = json!({"deletedAt": "2025-12-23T10:00:00.000Z"});
    run(update_fields(&a, "list", &l, obj(gone))).unwrap();
    let restore = || run(restore_draft(&a, &t, &inbox, "2025-12-23T10:00:00.000Z"));
    for copied in [0, 1] {
        srv.borrow_mut().copies = Some(copied);
        assert!(restore().is_err());
        assert_eq!(mine(&a), 0, "after {copied} files");
        assert_eq!(shown(&a), std::slice::from_ref(&t));
    }
    // Both files, and not one more: none is copied once the task is there.
    srv.borrow_mut().copies = Some(2);
    let again = restore().unwrap();
    assert!(drafts(&a).is_empty());
    assert_eq!((mine(&a), local(&a, &again).space_id), (1, inbox));
    let all = a.storage.r.borrow();
    let on = |r: &&LocalRecord| {
        let p = r.payload.as_ref();
        p.is_some_and(|p| p.get("fields").is_some_and(|f| f["item"] == json!(again)))
    };
    let comments: Vec<_> = all.values().filter(on).collect();
    assert_eq!(comments.len(), 1);
    let files = &comments[0].payload.as_ref().unwrap()["fields"]["attachments"];
    assert!(files.get("f2").is_some(), "{files}");
    drop(all);
    settle_first(&srv, &a);
}

/// Copying files takes a while: what changed meanwhile doesn't leave a task beside its draft
/// (K5EMCfye).
#[test]
fn a_draft_is_looked_at_again_once_its_files_are_copied() {
    let setup = || {
        let (srv, a) = setup();
        let a = Rc::new(a);
        let (l, inbox, t, c) = draft_with_files(&srv, &a);
        (srv, a, l, inbox, t, c)
    };
    let restore =
        |a: &Eng, t: &str, inbox: &str| run(restore_draft(a, t, inbox, "2025-12-23T10:00:00.000Z"));

    // The comment left in the list was deleted.
    let (srv, a, _, inbox, t, c) = setup();
    let b = a.clone();
    srv.borrow_mut().meanwhile = Some(Box::new(move || {
        run(b.purge(&[c], &[], &[])).unwrap();
    }));
    restore(&a, &t, &inbox).unwrap();
    assert_eq!((mine(&a), drafts(&a).len()), (1, 0));

    // The list went to the trash: it goes to the Inbox instead.
    let (srv, a, l, inbox, t, _) = setup();
    let b = a.clone();
    srv.borrow_mut().meanwhile = Some(Box::new(move || {
        let gone = json!({"deletedAt": "2025-12-23T10:00:00.000Z"});
        run(update_fields(&b, "list", &l, obj(gone))).unwrap();
    }));
    let task = restore(&a, &t, &inbox).unwrap();
    assert_eq!((mine(&a), local(&a, &task).space_id), (1, inbox));

    // It was let go: it doesn't come back as a task.
    let (srv, a, _, inbox, t, _) = setup();
    let (b, id) = (a.clone(), t.clone());
    srv.borrow_mut().meanwhile = Some(Box::new(move || {
        run(let_go_draft(&b, &id)).unwrap();
    }));
    assert!(restore(&a, &t, &inbox).is_err());
    assert_eq!((mine(&a), drafts(&a).len()), (0, 0));
}

/// Sends what's left to send, then nothing more is written.
fn settle_first(srv: &Rc<RefCell<Srv>>, e: &Eng) {
    sync(e);
    settled(srv, &[e]);
}

#[test]
fn a_draft_too_large_for_the_moved_task_stays_and_the_rest_follows() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    edit(&a, &t, json!({"body": long("c")}));
    long_checklist(&srv, &a, &l, &t, &k);
    sync(&a);
    let c = comment(&a, &t, "follows");
    sync(&a);
    // It went on as another task: a copy that names it, and the old one gone.
    let mut p = payload(&a, &t).unwrap();
    p["fields"]["formerIds"] = json!([t]);
    put(&srv, &l, &uuid(0xc1), &k, &p);
    srv.borrow_mut().put(&l, &t, "", None);
    sync(&a);
    assert_eq!(value(&a, &c, "item"), json!(uuid(0xc1)));
    assert_eq!(shown(&a), [t]);
    settle_first(&srv, &a);
}

// ---- a sync ends ----

#[test]
fn a_restored_draft_leads_no_link_away_from_a_task_that_is_here() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let before = uuid(0xb1);
    edit(&a, &t, json!({"formerIds": [before]}));
    sync(&a);
    edit(&a, &t, json!({"body": long("c")}));
    long_checklist(&srv, &a, &l, &t, &k);
    sync(&a);
    let now = "2025-12-23T10:00:00.000Z";
    let copy = run(restore_draft(&a, &t, &l, now)).unwrap();
    assert_eq!(value(&a, &copy, "formerIds"), Value::Null);
    assert_eq!(value(&a, &t, "formerIds"), json!([before]));
    settle_first(&srv, &a);
}

/// Changes one field of a payload, now; the others keep their times.
fn change(e: &Eng, p: &mut Obj, name: &str, to: &str) {
    let (was, now) = (p["t"].clone(), e.now());
    let mut ts = p.get("ts").cloned().unwrap_or_else(|| json!({}));
    for n in p["fields"].as_object().unwrap().keys() {
        if ts.get(n).is_none() {
            ts[n] = was.clone();
        }
    }
    ts[name] = json!(now);
    p["fields"][name] = json!(to);
    p.insert("ts".into(), ts);
    p.insert("t".into(), json!(now));
}

/// A task with a comment, both on the server, which then goes on as the task `uuid(0xc1)` of
/// another list, without the comment. Returns the comment's ID and that of its copy.
fn moved_without_its_comment(srv: &Rc<RefCell<Srv>>, e: &Eng) -> (String, String) {
    let (l, _, t) = one_task(srv, e);
    let (l2, k2) = list(e, "L2");
    let c = comment(e, &t, "first");
    sync(e);
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(srv, &l2, &uuid(0xc1), &k2, &record(e, "item", there));
    srv.borrow_mut().put(&l, &t, "", None);
    let copy = moved_record_id(&c, &uuid(0xc1)).unwrap();
    (c, copy)
}

#[test]
fn a_copy_that_could_not_be_written_comes_in_from_another_device() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    let sub = task(&a, &l, json!({"title": "sub", "parent": t, "order": "a0"}));
    sync(&a);
    // Its parent goes on in another list, without it.
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
    srv.borrow_mut().put(&l, &t, "", None);
    let copy = moved_record_id(&sub, &uuid(0xc1)).unwrap();
    *a.storage.refuses.borrow_mut() = Some(copy.clone());
    sync(&a);
    assert!(run(a.storage.get(&copy)).unwrap().is_none());
    // Another device brings it over meanwhile.
    let mut p = payload(&a, &sub).unwrap();
    p["fields"]["parent"] = json!(uuid(0xc1));
    put(&srv, &l2, &copy, &k2, &p);
    srv.borrow_mut().put(&l, &sub, "", None);
    *a.storage.refuses.borrow_mut() = None;
    sync(&a);
    assert_eq!(value(&a, &copy, "title"), "sub");
    settle_first(&srv, &a);
}

#[test]
fn what_is_typed_while_a_sync_brings_a_comment_over_is_there_after_it() {
    let (srv, a) = setup();
    let (c, copy) = moved_without_its_comment(&srv, &a);
    let mut typed = local(&a, &c);
    let mut p = typed.payload.take().unwrap();
    change(&a, &mut p, "body", "first, and more");
    typed.payload = Some(p);
    typed.dirty = true;
    typed.rev += 1;
    *a.storage.typed.borrow_mut() = Some((copy.clone(), typed));
    sync(&a);
    assert_eq!(value(&a, &copy, "body"), "first, and more");
    settle_first(&srv, &a);
}

#[test]
fn what_was_deleted_or_moved_away_unsent_is_back_with_a_list_joined_again() {
    let (srv, a) = setup();
    let (l, _, moved) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    let deleted = task(&a, &l, json!({"title": "t2", "order": "a1"}));
    sync(&a);
    let copy = run(move_item(&a, &moved, &l2, None)).unwrap();
    run(a.purge(std::slice::from_ref(&deleted), &[], &[])).unwrap();
    // Taken off the list before either got to the server, then invited again.
    let mut members = srv.borrow_mut().spaces.insert(l.clone(), BTreeMap::new());
    sync(&a);
    assert!(payload(&a, &deleted).is_none() && payload(&a, &moved).is_none());
    srv.borrow_mut()
        .spaces
        .insert(l.clone(), members.take().unwrap());
    sync(&a);
    // The others still have both there, so they're here too.
    assert_eq!(value(&a, &deleted, "title"), "t2");
    assert_eq!(value(&a, &moved, "title"), "v1");
    assert_eq!(value(&a, &copy, "title"), "v1");
    settled(&srv, &[&a]);
    // Deleted here now, it's gone for everyone.
    run(a.purge(std::slice::from_ref(&deleted), &[], &[])).unwrap();
    sync(&a);
    assert!(payload(&a, &deleted).is_none());
    assert!(srv.borrow().rows[&(l, deleted)].data.is_none());
}

#[test]
fn a_change_to_a_task_moved_here_is_kept_though_the_sync_ends_while_keeping_it() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    sync(&a);
    let mut p = payload(&a, &t).unwrap();
    let copy = run(move_item(&a, &t, &l2, None)).unwrap();
    // Another member changes it before the move is on the server.
    change(&a, &mut p, "title", "v2");
    put(&srv, &l, &t, &k, &p);
    *a.storage.refuses_meta.borrow_mut() = Some("rescued".into());
    assert!(run(a.sync()).is_err());
    *a.storage.refuses_meta.borrow_mut() = None;
    sync(&a);
    assert_eq!(value(&a, &copy, "title"), "v2");
    settle_first(&srv, &a);
}

/// The comment is one written here that the move left on the old task, which another tab had back
/// until its deletion came: what the comment was on is kept too, beside the change (Kw8dzUlF).
#[test]
fn a_change_to_a_task_moved_here_gets_to_the_copy_though_a_comment_stayed_on_the_old_one() {
    for sent in [false, true] {
        let (srv, a) = setup();
        let (l, k, t) = one_task(&srv, &a);
        let (l2, _) = list(&a, "L2");
        sync(&a);
        let was = local(&a, &t);
        let copy = run(move_item(&a, &t, &l2, None)).unwrap();
        a.storage.r.borrow_mut().insert(t.clone(), was.clone());
        let c = comment(&a, &t, "stayed");
        if sent {
            let p = payload(&a, &c).unwrap();
            put(&srv, &l, &c, &k, &p);
            let mut there = local(&a, &c);
            (there.dirty, there.synced) = (false, Some(p));
            there.seq = srv.borrow().rows[&(l.clone(), c.clone())].seq;
            a.storage.r.borrow_mut().insert(c.clone(), there);
        }
        // Another member writes a line before the move is on the server, after this one's pull.
        let mut p = was.payload.unwrap();
        change(&a, &mut p, "body", "their line");
        srv.borrow_mut().before_purge = Some((l, t, k, p));
        sync(&a);
        assert_eq!(value(&a, &copy, "body"), "their line", "sent: {sent}");
        let brought = moved_record_id(&c, &copy).unwrap();
        assert_eq!(value(&a, &brought, "body"), "stayed", "sent: {sent}");
        assert!(shown(&a).is_empty(), "sent: {sent}");
        settle_first(&srv, &a);
    }
}

/// What stayed on the old one of a task moved here ([`moved_with_something_left`]).
#[derive(Clone, Copy, Debug, PartialEq)]
enum Left {
    Comment,
    /// One that was there before the move, edited after it.
    EditedComment,
    CommentWithFile,
    /// With a comment on it.
    Subtask,
}

/// A task that was moved here to another list, its old one there again with what stayed on it,
/// written here.
struct Moved {
    srv: Rc<RefCell<Srv>>,
    a: Eng,
    l: String,
    l2: String,
    k: Vec<u8>,
    /// The old task, as the server has it.
    t: String,
    was: Obj,
    copy: String,
    /// The comment that stayed.
    c: String,
}

/// Moves a task on `a` while another tab has the old one back (until its deletion comes) and
/// writes `left` on it; `sent`: the server has that already. The move isn't there yet.
fn moved_with_something_left(left: Left, sent: bool) -> Moved {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    let before = (left == Left::EditedComment).then(|| comment(&a, &t, "first"));
    sync(&a);
    let back: Vec<LocalRecord> = std::iter::once(&t)
        .chain(&before)
        .map(|id| local(&a, id))
        .collect();
    let copy = run(move_item(&a, &t, &l2, None)).unwrap();
    for r in &back {
        a.storage.r.borrow_mut().insert(r.id.clone(), r.clone());
    }
    let mut on = t.clone();
    let mut made = Vec::new();
    if left == Left::Subtask {
        on = task(&a, &l, json!({"title": "sub", "parent": t, "order": "a0"}));
        made.push(on.clone());
    }
    let c = before.unwrap_or_else(|| comment(&a, &on, "stayed"));
    made.push(c.clone());
    let mut r = local(&a, &c);
    let mut p = r.payload.take().unwrap();
    if left == Left::EditedComment {
        change(&a, &mut p, "body", "stayed");
    }
    if left == Left::CommentWithFile {
        p["fields"]["attachments"] = json!({"f1": {"t": a.now(), "fields":
            {"name": "f", "size": 1, "type": "text/plain", "key": "AA==", "deletedAt": null}}});
    }
    (r.payload, r.dirty) = (Some(p), true);
    a.storage.r.borrow_mut().insert(c.clone(), r);
    for id in made.iter().filter(|_| sent) {
        let p = payload(&a, id).unwrap();
        put(&srv, &l, id, &k, &p);
        let mut there = local(&a, id);
        (there.dirty, there.synced) = (false, Some(p));
        there.seq = srv.borrow().rows[&(l.clone(), id.clone())].seq;
        a.storage.r.borrow_mut().insert(id.clone(), there);
    }
    let was = back[0].payload.clone().unwrap();
    Moved {
        srv,
        a,
        l,
        l2,
        k,
        t,
        was,
        copy,
        c,
    }
}

impl Moved {
    /// Another member writes a line in the old task before the move is on the server, after this
    /// device's pull.
    fn their_line(&self) {
        let mut p = self.was.clone();
        change(&self.a, &mut p, "body", "their line");
        let change = (self.l.clone(), self.t.clone(), self.k.clone(), p);
        self.srv.borrow_mut().before_purge = Some(change);
    }

    /// The one draft there is: the old task with its title and the comment, nothing of it changed
    /// here. The comment is nowhere else.
    fn comment_is_a_draft(&self, case: &str) {
        let all = run(self.a.storage.all()).unwrap();
        let list = drafts::drafts(&drafts(&self.a), &all);
        assert_eq!(shown(&self.a), [self.t.as_str()], "{case}");
        assert_eq!(list[0].title, Some(json!("v1")), "{case}");
        let comments = json!([{"what": "comments", "count": 1}]);
        assert_eq!(json!(list[0].changes), comments, "{case}");
        let of: Vec<&String> = list[0].left.iter().chain(&list[0].with).collect();
        assert_eq!(of, [&self.c], "{case}");
    }
}

/// Without the task it would show nowhere. What others changed in it, waiting for the copy, has
/// nowhere to go either, and is no reason to lose what the comment was on (Kw8dzUlF).
#[test]
fn a_comment_left_on_a_task_moved_here_is_a_draft_once_the_copy_is_deleted_before_a_change_gets_there()
 {
    for left in [Left::Comment, Left::EditedComment, Left::CommentWithFile] {
        for (sent, theirs) in [(false, false), (false, true), (true, false), (true, true)] {
            let case = format!("{left:?}, sent: {sent}, theirs: {theirs}");
            let m = moved_with_something_left(left, sent);
            if theirs {
                m.their_line();
            }
            // Deleted for good here, with the comment that went along.
            let below = run(m.a.storage.children_of(std::slice::from_ref(&m.copy))).unwrap();
            let mut gone: Vec<String> = below.into_iter().map(|r| r.id).collect();
            gone.push(m.copy.clone());
            run(m.a.purge(&gone, &[], &[])).unwrap();
            sync(&m.a);
            m.comment_is_a_draft(&case);
            settle_first(&m.srv, &m.a);
            m.comment_is_a_draft(&case);
        }
    }
}

/// A subtask is no draft: it's still in the list, with its comment.
#[test]
fn a_subtask_left_on_a_task_moved_here_stays_in_its_list_once_the_copy_is_deleted() {
    for sent in [false, true] {
        let m = moved_with_something_left(Left::Subtask, sent);
        m.their_line();
        run(m.a.purge(std::slice::from_ref(&m.copy), &[], &[])).unwrap();
        settle_first(&m.srv, &m.a);
        assert!(payload(&m.a, &m.t).is_none());
        let on = value(&m.a, &m.c, "item").as_str().unwrap().to_owned();
        assert_eq!(value(&m.a, &on, "title"), "sub", "sent: {sent}");
        assert_eq!(local(&m.a, &on).space_id, m.l, "sent: {sent}");
        assert!(shown(&m.a).is_empty(), "sent: {sent}");
    }
}

/// The task is kept for as long as the comment hasn't followed, not only until its copy is found.
#[test]
fn a_comment_whose_file_cannot_be_copied_now_is_a_draft_once_the_moved_task_is_deleted() {
    for (sent, theirs) in [(false, false), (false, true), (true, false), (true, true)] {
        for deleted in [false, true] {
            let case = format!("sent: {sent}, theirs: {theirs}, deleted: {deleted}");
            let m = moved_with_something_left(Left::CommentWithFile, sent);
            if theirs {
                m.their_line();
            }
            m.srv.borrow_mut().copies_none = true;
            sync(&m.a);
            sync(&m.a);
            assert!(payload(&m.a, &m.t).is_none(), "{case}");
            assert!(payload(&m.a, &m.c).is_some(), "{case}");
            // It's on its way: the task is there, in the other list.
            assert!(shown(&m.a).is_empty(), "{case}");
            if deleted {
                m.srv.borrow_mut().put(&m.l2, &m.copy, "", None);
                sync(&m.a);
                m.comment_is_a_draft(&case);
            } else {
                m.srv.borrow_mut().copies_none = false;
                sync(&m.a);
                let brought = moved_record_id(&m.c, &m.copy).unwrap();
                assert_eq!(value(&m.a, &brought, "body"), "stayed", "{case}");
                sync(&m.a);
                assert!(drafts(&m.a).is_empty(), "{case}");
            }
            m.srv.borrow_mut().copies_none = false;
            settle_first(&m.srv, &m.a);
        }
    }
}

/// Edited here as well: that change gets to the copy, and the comment still needs the task.
#[test]
fn a_comment_that_waits_on_a_task_edited_here_is_a_draft_once_the_moved_task_is_deleted() {
    for (edited, deleted) in [(false, true), (true, true), (true, false)] {
        let case = format!("edited: {edited}, deleted: {deleted}");
        let (srv, b) = setup();
        let (_, _, t) = one_task(&srv, &b);
        let (l2, _) = list(&b, "L2");
        sync(&b);
        let a = device(&srv);
        sync(&a);
        sync(&a);
        if edited {
            edit(&a, &t, json!({"body": "mine"}));
        }
        let c = with_file(&a, &t);
        srv.borrow_mut().copies_none = true;
        let copy = run(move_item(&b, &t, &l2, None)).unwrap();
        sync(&b);
        sync(&a);
        sync(&a);
        assert!(shown(&a).is_empty(), "{case}");
        if edited {
            assert_eq!(value(&a, &copy, "body"), "mine", "{case}");
        }
        if deleted {
            srv.borrow_mut().put(&l2, &copy, "", None);
            sync(&a);
            let all = run(a.storage.all()).unwrap();
            let list = drafts::drafts(&drafts(&a), &all);
            assert_eq!(shown(&a), [t.as_str()], "{case}");
            assert_eq!(list[0].left, [c.as_str()], "{case}");
            srv.borrow_mut().copies_none = false;
        } else {
            srv.borrow_mut().copies_none = false;
            sync(&a);
            let brought = moved_record_id(&c, &copy).unwrap();
            assert_eq!(value(&a, &brought, "body"), "with a file", "{case}");
            sync(&a);
            assert!(drafts(&a).is_empty(), "{case}");
        }
        settle_first(&srv, &a);
    }
}

/// Its task is in a list that can only be viewed: the draft and the task made for it are called
/// the same.
#[test]
fn an_edited_comment_whose_task_moved_to_a_list_only_viewed_is_a_draft_with_its_title() {
    let (srv, b) = setup();
    let (l, _, t) = one_task(&srv, &b);
    let (l2, _) = list(&b, "L2");
    let c = comment(&b, &t, "first");
    sync(&b);
    let a = device(&srv);
    sync(&a);
    sync(&a);
    let body = obj(json!({"body": "edited offline"}));
    run(update_fields(&a, "comment", &c, body)).unwrap();
    let copy = run(move_item(&b, &t, &l2, None)).unwrap();
    sync(&b);
    set_role(&srv, &l2, SpaceRole::Viewer);
    sync(&a);
    sync(&a);
    let all = run(a.storage.all()).unwrap();
    let list = drafts::drafts(&drafts(&a), &all);
    assert_eq!(shown(&a), [c.as_str()]);
    assert_eq!(list[0].title, Some(json!("v1")));
    let made = run(restore_draft(&a, &c, &l, "2025-12-23T10:00:00.000Z")).unwrap();
    assert_ne!(made, copy);
    assert_eq!(value(&a, &made, "title"), "v1");
    let all = run(a.storage.all()).unwrap();
    let on = |r: &&LocalRecord| field(r, "comment", "item") == Some(&made);
    let on: Vec<_> = all.iter().filter(on).collect();
    assert_eq!(on.len(), 1);
    assert_eq!(field(on[0], "comment", "body"), Some("edited offline"));
    assert!(drafts(&a).is_empty());
}

/// Nothing to keep the task for then, wherever its copy is.
#[test]
fn a_task_kept_for_a_comment_that_waits_goes_with_that_comment() {
    for (viewed, theirs) in [(false, false), (false, true), (true, false), (true, true)] {
        let case = format!("viewed: {viewed}, theirs: {theirs}");
        let m = moved_with_something_left(Left::CommentWithFile, true);
        if theirs {
            m.their_line();
        }
        m.srv.borrow_mut().copies_none = true;
        sync(&m.a);
        if viewed {
            set_role(&m.srv, &m.l2, SpaceRole::Viewer);
        }
        sync(&m.a);
        let on: Vec<Rescued> = drafts(&m.a);
        assert!(on.iter().any(|k| k.context == Some(true)), "{case}");
        m.srv.borrow_mut().put(&m.l, &m.c, "", None);
        sync(&m.a);
        assert!(drafts(&m.a).is_empty(), "{case}");
        settle_first(&m.srv, &m.a);
    }
}

/// A comment with a file on `on`, written after the others.
fn with_file(e: &Eng, on: &str) -> String {
    let c = comment(e, on, "with a file");
    let mut r = local(e, &c);
    let fields = &mut r.payload.as_mut().unwrap()["fields"];
    // (Two written at the same moment are taken for copies of one.)
    fields["createdAt"] = json!("2025-12-23T10:00:01.000Z");
    fields["attachments"] = json!({"f1": {"t": e.now(), "fields":
        {"name": "f", "size": 1, "type": "text/plain", "key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
         "addedAt": "2025-12-23T10:00:00.000Z", "deletedAt": null}}});
    e.storage.r.borrow_mut().insert(c.clone(), r);
    c
}

/// The task is kept only by the device that wrote the comment: kept by each that changed the task,
/// it could be restored twice.
#[test]
fn a_waiting_comment_keeps_its_task_only_where_it_was_written() {
    let (srv, b) = setup();
    let (_, _, t) = one_task(&srv, &b);
    let (l2, _) = list(&b, "L2");
    sync(&b);
    let (a, d) = (device(&srv), device(&srv));
    for e in [&a, &d] {
        sync(e);
        sync(e);
    }
    edit(&a, &t, json!({"body": "mine"}));
    edit(&d, &t, json!({"priority": 2}));
    let c = with_file(&a, &t);
    srv.borrow_mut().copies_none = true;
    let copy = run(move_item(&b, &t, &l2, None)).unwrap();
    sync(&b);
    for e in [&a, &d, &a, &d] {
        sync(e);
    }
    assert_eq!(value(&d, &c, "body"), "with a file");
    assert_eq!(value(&a, &copy, "body"), "mine");
    assert_eq!(value(&a, &copy, "priority"), 2);
    srv.borrow_mut().put(&l2, &copy, "", None);
    sync(&a);
    sync(&d);
    assert_eq!(shown(&a), [t.as_str()]);
    assert!(shown(&d).is_empty());
}

/// Its task was moved, and is in the trash there: the comment goes on a new one, which shows it.
#[test]
fn an_edited_comment_whose_moved_task_is_in_the_trash_is_restored_on_a_new_one() {
    let (srv, b) = setup();
    let (l, _, t) = one_task(&srv, &b);
    let (l2, _) = list(&b, "L2");
    let c = comment(&b, &t, "first");
    sync(&b);
    let a = device(&srv);
    sync(&a);
    sync(&a);
    let body = obj(json!({"body": "edited offline"}));
    run(update_fields(&a, "comment", &c, body)).unwrap();
    run(b.purge(std::slice::from_ref(&c), &[], &[])).unwrap();
    let copy = run(move_item(&b, &t, &l2, None)).unwrap();
    edit(&b, &copy, json!({"deletedAt": "2025-12-23T10:00:00.000Z"}));
    sync(&b);
    sync(&a);
    sync(&a);
    assert_eq!(shown(&a), [c.as_str()]);
    let made = run(restore_draft(&a, &c, &l, "2025-12-23T10:00:00.000Z")).unwrap();
    assert_ne!(made, copy);
    assert_eq!(value(&a, &made, "title"), "v1");
    let all = run(a.storage.all()).unwrap();
    let on = |r: &&LocalRecord| field(r, "comment", "item") == Some(&made);
    assert_eq!(all.iter().filter(on).count(), 1);
}

/// A subtask that was moved on its own, with a comment still to follow, is no part of the draft of
/// the task it was under: restored with it, it would be there twice, and letting go of the draft
/// would take the comment.
#[test]
fn a_moved_subtask_is_no_part_of_the_draft_of_the_task_it_was_under() {
    for (edited, restored) in [(true, true), (true, false), (false, true), (false, false)] {
        let case = format!("edited: {edited}, restored: {restored}");
        let (srv, b) = setup();
        let (l, _, t) = one_task(&srv, &b);
        let (l2, _) = list(&b, "L2");
        let sub = json!({"title": "sub", "order": "a1", "parent": t});
        let sub = task(&b, &l, sub);
        sync(&b);
        let a = device(&srv);
        sync(&a);
        sync(&a);
        if edited {
            edit(&a, &t, json!({"body": "mine"}));
        } else {
            comment(&a, &t, "on it");
        }
        let c = with_file(&a, &sub);
        srv.borrow_mut().copies_none = true;
        let copy = run(move_item(&b, &sub, &l2, None)).unwrap();
        run(b.purge(std::slice::from_ref(&t), &[], &[])).unwrap();
        sync(&b);
        sync(&a);
        sync(&a);
        assert_eq!(shown(&a), [t.as_str()], "{case}");
        if restored {
            run(restore_draft(&a, &t, &l, "2025-12-23T10:00:00.000Z")).unwrap();
        } else {
            run(let_go_draft(&a, &t)).unwrap();
        }
        srv.borrow_mut().copies_none = false;
        sync(&a);
        sync(&a);
        assert!(drafts(&a).is_empty(), "{case}");
        let brought = moved_record_id(&c, &copy).unwrap();
        assert_eq!(value(&a, &brought, "body"), "with a file", "{case}");
        let all = run(a.storage.all()).unwrap();
        let titled = |title| {
            let named = |r: &&LocalRecord| field(r, "item", "title") == Some(title);
            all.iter().filter(named).count()
        };
        let there = (titled("sub"), titled("v1"));
        assert_eq!(there, (1, usize::from(restored)), "{case}");
        settle_first(&srv, &a);
    }
}

/// The moved task is there, so it's no draft: restored, it would be there twice.
#[test]
fn an_edited_comment_deleted_elsewhere_is_a_draft_without_its_task_that_was_only_moved() {
    for (waits, deleted) in [(false, false), (false, true), (true, false), (true, true)] {
        let case = format!("another one waits: {waits}, task deleted: {deleted}");
        let (srv, b) = setup();
        let (l, _, t) = one_task(&srv, &b);
        let (l2, _) = list(&b, "L2");
        let c = comment(&b, &t, "first");
        sync(&b);
        let a = device(&srv);
        sync(&a);
        sync(&a);
        run(update_fields(
            &a,
            "comment",
            &c,
            obj(json!({"body": "edited offline"})),
        ))
        .unwrap();
        let other = waits.then(|| {
            let other = with_file(&a, &t);
            srv.borrow_mut().copies_none = true;
            other
        });
        run(b.purge(std::slice::from_ref(&c), &[], &[])).unwrap();
        let copy = run(move_item(&b, &t, &l2, None)).unwrap();
        sync(&b);
        sync(&a);
        sync(&a);
        let all = run(a.storage.all()).unwrap();
        let list = drafts::drafts(&drafts(&a), &all);
        assert_eq!(shown(&a), [c.as_str()], "{case}");
        let text = json!([{"what": "comment", "body": "edited offline"}]);
        assert_eq!(json!(list[0].changes), text, "{case}");
        if deleted {
            srv.borrow_mut().put(&l2, &copy, "", None);
            sync(&a);
            // The other one needs its task now, and this one is with it.
            let on = if waits { &t } else { &c };
            assert_eq!(shown(&a), [on.as_str()], "{case}");
        } else {
            let now = "2025-12-23T10:00:00.000Z";
            run(restore_draft(&a, &c, &l, now)).unwrap();
            srv.borrow_mut().copies_none = false;
            sync(&a);
            sync(&a);
            assert!(drafts(&a).is_empty(), "{case}");
            // On the moved task, not on one made for it.
            let on = |body: &str| {
                let all = run(a.storage.all()).unwrap();
                let c = all
                    .iter()
                    .find(|r| field(r, "comment", "body") == Some(body));
                field(c.unwrap(), "comment", "item").map(str::to_owned)
            };
            assert_eq!(on("edited offline").as_ref(), Some(&copy), "{case}");
            if let Some(other) = other {
                let brought = moved_record_id(&other, &copy).unwrap();
                assert_eq!(value(&a, &brought, "body"), "with a file", "{case}");
            }
            let all = run(a.storage.all()).unwrap();
            let named = all
                .iter()
                .filter(|r| field(r, "item", "title") == Some("v1"));
            assert_eq!(named.count(), 1, "{case}");
        }
        srv.borrow_mut().copies_none = false;
        settle_first(&srv, &a);
    }
}

/// Until the next sync, what others changed in it is kept beside it: only their part of the task.
#[test]
fn a_draft_of_a_moved_task_is_restored_whole_though_a_change_still_waits_for_the_copy() {
    let m = moved_with_something_left(Left::CommentWithFile, false);
    edit(&m.a, &m.copy, json!({"body": long("c")}));
    // Too large for the copy together, so it waits.
    let mut p = m.was.clone();
    let s = m.a.now();
    p["fields"]["checklist"] = json!({"i1": {"t": s,
        "fields": {"text": long("b"), "done": null, "order": "a0"}}});
    p["t"] = json!(s);
    m.srv.borrow_mut().before_purge = Some((m.l.clone(), m.t.clone(), m.k.clone(), p));
    m.srv.borrow_mut().copies_none = true;
    sync(&m.a);
    assert!(drafts(&m.a).iter().any(|k| k.partial == Some(true)));
    run(m.a.purge(std::slice::from_ref(&m.copy), &[], &[])).unwrap();
    m.comment_is_a_draft("before the sync");
    m.srv.borrow_mut().copies_none = false;
    let now = "2025-12-23T10:00:00.000Z";
    let restored = run(restore_draft(&m.a, &m.t, &m.l, now)).unwrap();
    assert_eq!(value(&m.a, &restored, "title"), "v1");
    let below = run(m.a.storage.children_of(std::slice::from_ref(&restored))).unwrap();
    assert_eq!(below.len(), 1);
    settle_first(&m.srv, &m.a);
}

#[test]
fn a_file_that_cannot_be_copied_now_does_not_keep_a_sync_going() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    let c = comment(&a, &t, "with a file");
    let mut p = payload(&a, &c).unwrap();
    let s = a.now();
    p["fields"]["attachments"] = json!({"f1": {"t": s,
        "fields": {"name": "f", "size": 1, "type": "text/plain", "key": "AA==", "deletedAt": null}}});
    p["t"] = json!(s);
    sync(&a);
    let mut held = local(&a, &c);
    held.payload = Some(p);
    a.storage.r.borrow_mut().insert(c.clone(), held);
    let moved = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", moved));
    srv.borrow_mut().put(&l, &t, "", None);
    srv.borrow_mut().copies_none = true;
    let before = srv.borrow().pulls;
    sync(&a);
    assert!(srv.borrow().pulls - before < 10);
    assert!(run(a.storage.get(&c)).unwrap().is_some());
    // The next sync brings it over.
    srv.borrow_mut().copies_none = false;
    sync(&a);
    assert!(run(a.storage.get(&c)).unwrap().is_none());
    settle_first(&srv, &a);
}

/// A task edited here, with the file `f1` attached, while another device joined it into its other
/// copy in the same list, `uuid(0xc1)`: the file is still to be copied to that one.
fn attached_while_joined(srv: &Rc<RefCell<Srv>>, e: &Eng) -> String {
    let (l, k, t) = one_task(srv, e);
    let entry = json!({"t": e.now(),
        "fields": {"name": "f", "size": 1, "type": "text/plain", "key": "AA==", "deletedAt": null}});
    edit(
        e,
        &t,
        json!({"title": "typed here", "attachments": {"f1": entry}}),
    );
    let joined = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(srv, &l, &uuid(0xc1), &k, &record(e, "item", joined));
    srv.borrow_mut().put(&l, &t, "", None);
    uuid(0xc1)
}

#[test]
fn a_file_the_server_lost_does_not_stop_the_sync() {
    let (srv, a) = setup();
    let to = attached_while_joined(&srv, &a);
    srv.borrow_mut().files_gone = true;
    sync(&a);
    // The edit is there, and the attachment still listed: another device may have its file.
    assert_eq!(value(&a, &to, "title"), "typed here");
    assert_eq!(value(&a, &to, "attachments")["f1"]["fields"]["name"], "f");
    assert!(shown(&a).is_empty());
    settle_first(&srv, &a);
}

#[test]
fn a_file_that_cannot_be_copied_now_is_copied_by_a_later_sync() {
    let (srv, a) = setup();
    let to = attached_while_joined(&srv, &a);
    srv.borrow_mut().copies_none = true;
    // (Whether this one fails or not.)
    let _ = run(a.sync());
    assert_eq!(drafts(&a).len(), 1, "what waits for its file was let go");
    srv.borrow_mut().copies_none = false;
    sync(&a);
    assert_eq!(value(&a, &to, "title"), "typed here");
    // Under an ID of its own: the file `f1` goes with the task it was attached to.
    let own = moved_record_id("f1", &to).unwrap();
    assert_eq!(value(&a, &to, "attachments")[own]["fields"]["name"], "f");
    settle_first(&srv, &a);
}

#[test]
fn a_comment_edited_after_another_device_moved_it_keeps_that_edit() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    let c = comment(&a, &t, "first");
    sync(&a);
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
    srv.borrow_mut().put(&l, &t, "", None);
    // The other device moved the comment too and edited it there; its purge is still to come.
    let copy = moved_record_id(&c, &uuid(0xc1)).unwrap();
    let mut p = payload(&a, &c).unwrap();
    p["fields"]["item"] = json!(uuid(0xc1));
    change(&a, &mut p, "body", "edited there");
    put(&srv, &l2, &copy, &k2, &p);
    sync(&a);
    assert_eq!(value(&a, &copy, "body"), "edited there");
    assert!(payload(&a, &c).is_none());
    settle_first(&srv, &a);
}

/// Every record's ID and version on the server: what a sync must leave as it is.
fn all_rows(srv: &Rc<RefCell<Srv>>) -> Vec<(String, u64)> {
    let s = srv.borrow();
    s.rows.iter().map(|(k, r)| (k.1.clone(), r.seq)).collect()
}

#[test]
fn what_a_moved_task_left_behind_stays_where_one_of_the_lists_can_only_be_viewed() {
    for viewed in ["where it was", "where it went"] {
        let (srv, a) = setup();
        let (l, _, t) = one_task(&srv, &a);
        let (l2, k2) = list(&a, "L2");
        let c = comment(&a, &t, "first");
        let sub = task(&a, &l, json!({"title": "sub", "parent": t, "order": "a0"}));
        sync(&a);
        // Someone else moves the task on, with neither its comment nor its subtask.
        let only_view = if viewed == "where it was" { &l } else { &l2 };
        set_role(&srv, only_view, SpaceRole::Viewer);
        let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
        put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
        srv.borrow_mut().put(&l, &t, "", None);
        let before = all_rows(&srv);
        for _ in 0..3 {
            sync(&a);
        }
        // Not this user's to take out of the one or to put into the other.
        assert_eq!(all_rows(&srv), before, "{viewed}");
        for id in [&c, &sub] {
            let r = local(&a, id);
            assert_eq!((&r.space_id, r.dirty), (&l, false), "{viewed}");
        }
        assert!(shown(&a).is_empty(), "{viewed}");
        // What's kept is only what the comment was on, for when the moved task goes too.
        assert!(
            drafts(&a).iter().all(|k| k.context == Some(true)),
            "{viewed}"
        );
    }
}

/// Not before: the task is there, in the other list (Kw8dzUlF).
#[test]
fn a_comment_left_behind_by_a_move_is_a_draft_once_the_moved_task_is_deleted() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    comment(&a, &t, "first");
    sync(&a);
    set_role(&srv, &l2, SpaceRole::Viewer);
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
    srv.borrow_mut().put(&l, &t, "", None);
    sync(&a);
    assert!(shown(&a).is_empty());
    srv.borrow_mut().put(&l2, &uuid(0xc1), "", None);
    sync(&a);
    assert_eq!(shown(&a), [t]);

    // Both deleted before this device heard of the move: likewise.
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    comment(&a, &t, "first");
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
    sync(&a);
    srv.borrow_mut().put(&l, &t, "", None);
    srv.borrow_mut().put(&l2, &uuid(0xc1), "", None);
    sync(&a);
    assert_eq!(shown(&a), [t]);
}

#[test]
fn tasks_moved_under_each_other_are_left_alone_in_a_list_that_can_only_be_viewed() {
    let (srv, a) = setup();
    let (l, k) = list(&a, "L");
    let (l2, k2) = list(&a, "L2");
    sync(&a);
    // Each under what the other one was before its move.
    let nested = |under: u32, was: u32| {
        let f =
            json!({"title": "t", "order": "a0", "parent": uuid(under), "formerIds": [uuid(was)]});
        record(&a, "item", f)
    };
    set_role(&srv, &l, SpaceRole::Viewer);
    put(&srv, &l, &uuid(1), &k, &nested(0x92, 0x91));
    put(&srv, &l2, &uuid(2), &k2, &nested(0x91, 0x92));
    let before = all_rows(&srv);
    for _ in 0..3 {
        sync(&a);
    }
    assert_eq!(all_rows(&srv), before);
    assert!(!local(&a, &uuid(1)).dirty && !local(&a, &uuid(2)).dirty);
    // Once it can be changed too, they're put right: the first at the top, the other under it, as
    // is a third one.
    set_role(&srv, &l, SpaceRole::Owner);
    let third = record(
        &a,
        "item",
        json!({"title": "below", "order": "a0", "parent": uuid(0x91)}),
    );
    put(&srv, &l2, &uuid(3), &k2, &third);
    sync(&a);
    settle_first(&srv, &a);
    assert!(value(&a, &uuid(1), "parent").is_null());
    let live = run(a.storage.all()).unwrap();
    let under_first = live
        .iter()
        .filter_map(|r| r.payload.as_ref())
        .filter(|p| p["type"] == "item" && p["fields"]["parent"] == json!(uuid(1)));
    let mut titles: Vec<&Value> = under_first.map(|p| &p["fields"]["title"]).collect();
    titles.sort_by_key(ToString::to_string);
    assert_eq!(titles, ["below", "t"]);
}

#[test]
fn a_subtask_another_device_brought_over_already_is_not_brought_again() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    let sub = task(&a, &l, json!({"title": "sub", "parent": t, "order": "a0"}));
    sync(&a);
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
    srv.borrow_mut().put(&l, &t, "", None);
    // Its copy is there, renamed since; the purge of this one is still to come.
    let copy = moved_record_id(&sub, &uuid(0xc1)).unwrap();
    let mut p = payload(&a, &sub).unwrap();
    p["fields"]["parent"] = json!(uuid(0xc1));
    p["fields"]["formerIds"] = json!([sub]);
    change(&a, &mut p, "title", "renamed there");
    put(&srv, &l2, &copy, &k2, &p);
    sync(&a);
    assert_eq!(value(&a, &copy, "title"), "renamed there");
    // Left to the device that is moving it: that one may still be bringing over what's under it.
    assert!(srv.borrow().rows[&(l.clone(), sub.clone())].data.is_some());
    settled(&srv, &[&a]);
    // And when it's done, only the copy is left.
    srv.borrow_mut().put(&l, &sub, "", None);
    sync(&a);
    assert!(payload(&a, &sub).is_none());
    assert_eq!(value(&a, &copy, "title"), "renamed there");
    settle_first(&srv, &a);
}

#[test]
fn a_comment_follows_its_task_though_the_task_went_a_sync_after_its_copy_came() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    let c = comment(&a, &t, "first");
    sync(&a);
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
    sync(&a);
    // The task is still here, so its comment stays with it.
    assert!(payload(&a, &c).is_some());
    srv.borrow_mut().put(&l, &t, "", None);
    sync(&a);
    let copy = moved_record_id(&c, &uuid(0xc1)).unwrap();
    assert_eq!(value(&a, &copy, "body"), "first");
    assert!(payload(&a, &c).is_none());
    settle_first(&srv, &a);
}

#[test]
fn a_task_moved_in_two_tabs_is_one_task_though_the_first_move_was_synced() {
    let (srv, a) = setup();
    let (_, _, t) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    sync(&a);
    let was = local(&a, &t);
    let first = run(move_item(&a, &t, &l2, None)).unwrap();
    sync(&a);
    // The other tab had read the task before that, and ends its own move only now.
    let copy = RecordRef {
        space_id: l2.clone(),
        id: uuid(0xc2),
        key_id: key_id(&l2),
    };
    let mut p = was.payload.clone().unwrap();
    change(&a, &mut p, "title", "v1");
    let stamp = a.now();
    p["fields"]["formerIds"] = json!([t]);
    p["ts"]["formerIds"] = json!(stamp);
    run(a.write(&copy, |_| Ok(p.clone()))).unwrap();
    run(a.purge(
        std::slice::from_ref(&t),
        std::slice::from_ref(&was),
        std::slice::from_ref(&copy.id),
    ))
    .unwrap();
    sync(&a);
    settle_first(&srv, &a);
    let tasks = run(a.storage.by_space(&l2)).unwrap();
    let tasks = tasks
        .iter()
        .filter(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "item"));
    let ids: Vec<&String> = tasks.map(|r| &r.id).collect();
    assert_eq!(ids, [&first]);
}

#[test]
fn a_purge_that_always_finds_a_newer_version_waits_for_the_next_sync() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    run(a.purge(std::slice::from_ref(&t), &[], &[])).unwrap();
    srv.borrow_mut().always_newer = true;
    let before = srv.borrow().pushes;
    sync(&a);
    assert!(srv.borrow().pushes - before < 20);
    srv.borrow_mut().always_newer = false;
    sync(&a);
    assert!(srv.borrow().rows[&(l, t)].data.is_none());
    settled(&srv, &[&a]);
}

#[test]
fn a_sync_starts_over_only_a_few_times() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    sync(&a);
    srv.borrow_mut().new_epochs = true;
    let before = srv.borrow().pulls;
    let failed = run(a.sync()).unwrap_err();
    assert_eq!(failed.to_string(), "The server keeps starting over");
    assert!(srv.borrow().pulls - before < 10);
    // Nothing is lost, and the next sync works again.
    srv.borrow_mut().new_epochs = false;
    sync(&a);
    assert_eq!(value(&a, &l, "name"), "L");
    // One new epoch, or two in a row, are no failure.
    for n in [1, 2] {
        srv.borrow_mut().epochs_left = n;
        sync(&a);
    }
    settled(&srv, &[&a]);
}

#[test]
fn pages_that_bring_nothing_new_end_a_sync() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    sync(&a);
    srv.borrow_mut().always_more = true;
    let before = srv.borrow().pulls;
    let failed = run(a.sync()).unwrap_err();
    assert_eq!(
        failed.to_string(),
        "The server says there is more, but sends nothing new"
    );
    assert!(srv.borrow().pulls - before < 10);
    srv.borrow_mut().always_more = false;
    sync(&a);
    assert_eq!(value(&a, &l, "name"), "L");
}

/// What the old Android app had typed and not stored, as the move brings it (`kept-edits.test.ts`
/// has the same cases for the web app's own).
fn typed(e: &Eng, id: &str, edits: &[(&str, &str, &str)]) {
    let page: Vec<Value> = edits
        .iter()
        .map(|(field, from, to)| json!({"id": id, "field": field, "from": from, "to": to}))
        .collect();
    let pages = json!([page]).to_string();
    e.storage.m.borrow_mut().insert(TYPED_EDITS.into(), pages);
}
fn waits(e: &Eng) -> bool {
    let kept = e.storage.m.borrow().get(TYPED_EDITS).cloned();
    kept.is_some_and(|v| !v.is_empty())
}
/// A task `Groceries` with the description `Milk`, then `now` where it changed since.
fn groceries(e: &Eng, now: Value) -> String {
    let (l, _) = list(e, "Home");
    let id = task(
        e,
        &l,
        json!({"title": "Groceries", "body": "Milk", "order": "a"}),
    );
    if now.as_object().is_some_and(|o| !o.is_empty()) {
        edit(e, &id, now);
    }
    id
}

#[test]
fn text_typed_before_the_update_is_written_once() {
    let (srv, a) = setup();
    let id = groceries(&a, json!({}));
    sync(&a);
    typed(
        &a,
        &id,
        &[
            ("title", "Groceries", "Groceries and more"),
            ("body", "Milk", "Milk\nBread"),
            ("title", "Groceries and more", "Groceries and more yet"),
        ],
    );
    run(restore(&a)).unwrap();
    assert_eq!(value(&a, &id, "title"), "Groceries and more yet");
    assert_eq!(value(&a, &id, "body"), "Milk\nBread");
    assert!(!waits(&a));
    // A change like any other: it's on its way to the server.
    assert!(local(&a, &id).dirty);
    sync(&a);
    settled(&srv, &[&a]);
    // Nothing waits any more: nothing is written.
    let rev = local(&a, &id).rev;
    run(restore(&a)).unwrap();
    assert_eq!(local(&a, &id).rev, rev);
}

#[test]
fn text_typed_before_the_update_never_replaces_what_came_since() {
    for (now, edits, title, body) in [
        // A title changed since stays, a description is merged.
        (
            json!({"title": "Newer", "body": "Eggs\nMilk"}),
            vec![
                ("title", "Groceries", "Mine"),
                ("body", "Milk", "Milk\nBread"),
            ],
            "Newer",
            "Eggs\nMilk\nBread",
        ),
        // Both stored after all, then only the first.
        (
            json!({"body": "Milk and bread"}),
            vec![
                ("body", "Milk", "Milk and"),
                ("body", "Milk and", "Milk and bread"),
            ],
            "Groceries",
            "Milk and bread",
        ),
        (
            json!({"body": "Milk and"}),
            vec![
                ("body", "Milk", "Milk and"),
                ("body", "Milk and", "Milk and bread"),
            ],
            "Groceries",
            "Milk and bread",
        ),
        // From the text it was typed over, not from a failed edit before it.
        (
            json!({"body": "Juice\nMilk\nRemote"}),
            vec![
                ("body", "Milk", "Milk\nEggs"),
                ("body", "Milk\nRemote", "Milk\nRemote\nBread"),
            ],
            "Groceries",
            "Juice\nMilk\nRemote\nBread",
        ),
    ] {
        let (_, a) = setup();
        let id = groceries(&a, now);
        typed(&a, &id, &edits);
        run(restore(&a)).unwrap();
        assert_eq!(value(&a, &id, "title"), title);
        assert_eq!(value(&a, &id, "body"), body);
        assert!(!waits(&a));
    }
}

#[test]
fn text_that_cant_be_written_now_waits_and_isnt_merged_twice() {
    let (_, a) = setup();
    let id = groceries(&a, json!({"body": "Milk\nRemote"}));
    let other = groceries(&a, json!({}));
    typed(&a, &id, &[("body", "Milk", "Milk\nEggs")]);
    let mut pages: Value = serde_json::from_str(&a.storage.m.borrow()[TYPED_EDITS]).unwrap();
    let more = json!([{"id": other, "field": "title", "from": "Groceries", "to": "Shop"}]);
    pages.as_array_mut().unwrap().push(more);
    let all = pages.to_string();
    a.storage.m.borrow_mut().insert(TYPED_EDITS.into(), all);
    *a.storage.refuses.borrow_mut() = Some(id.clone());
    run(restore(&a)).unwrap_err();
    // The other one's is written all the same.
    assert_eq!(value(&a, &other, "title"), "Shop");
    assert_eq!(value(&a, &id, "body"), "Milk\nRemote");
    // The app was closed right after the write went through: what's noted is what it became.
    let noted = a.storage.m.borrow()[TYPED_EDITS].clone();
    *a.storage.refuses.borrow_mut() = None;
    for _ in 0..2 {
        a.storage
            .m
            .borrow_mut()
            .insert(TYPED_EDITS.into(), noted.clone());
        run(restore(&a)).unwrap();
        assert_eq!(value(&a, &id, "body"), "Milk\nRemote\nEggs");
        assert!(!waits(&a));
    }
}

#[test]
fn text_typed_for_a_task_that_is_gone_is_dropped_and_an_unreadable_note_stays() {
    let (_, a) = setup();
    typed(&a, &uuid(5), &[("title", "Groceries", "Mine")]);
    run(restore(&a)).unwrap();
    assert!(!waits(&a));
    let broken = "no JSON".to_owned();
    a.storage.m.borrow_mut().insert(TYPED_EDITS.into(), broken);
    run(restore(&a)).unwrap_err();
    assert!(waits(&a));
}

/// This space's key record here.
fn key_record(e: &Eng, space: &str) -> LocalRecord {
    let of_space = |r: &LocalRecord| {
        (r.payload.as_ref()).is_some_and(|p| p["type"] == "key" && p["spaceId"] == space)
    };
    let mut all = run(e.storage.all()).unwrap().into_iter().filter(of_space);
    let found = all.next().unwrap();
    assert!(all.next().is_none(), "two key records");
    found
}
/// The IDs of what waits here to be sent.
fn waiting(e: &Eng) -> Vec<String> {
    let dirty = run(e.storage.dirty()).unwrap();
    dirty.into_iter().map(|r| r.id).collect()
}
fn named(e: &Eng, space: &str, name: &str) {
    run(update_profile(
        e,
        space,
        &[("name".into(), Some(json!(name)))],
    ))
    .unwrap();
}

/// Another device's key of the profile comes with a sync just as this device makes one: it stays.
/// Written over, it would be gone here for good, and neither this device's key nor the profile
/// would ever go out (signing out then says two changes haven't reached the server).
#[test]
fn a_key_that_comes_while_one_is_made_stays() {
    let (srv, phone) = setup();
    let tablet = device(&srv);
    let space = uuid(0x9f0);
    named(&phone, &space, "Ana");
    sync(&phone);
    let key = key_record(&phone, &space);
    assert!(key.seq > 0 && !key.dirty);

    // Read once to see whether there's a key, and once more right before it's stored.
    *tablet.storage.arrives.borrow_mut() = Some((2, key.clone()));
    run(ensure_profile(&tablet, &space)).unwrap();
    assert!(tablet.storage.arrives.borrow().is_none(), "it came");
    assert_eq!(key_record(&tablet, &space), key);

    sync(&tablet);
    assert_eq!(waiting(&tablet), [""; 0]);
    assert_eq!(value(&tablet, &space, "name"), "Ana");
}

/// A device on which that happened before this was fixed: it takes the server's key with the next
/// sync, reads the profile, and what was changed in it here goes out.
#[test]
fn a_key_written_over_here_gives_way_to_the_servers() {
    let (srv, phone) = setup();
    let tablet = device(&srv);
    let space = uuid(0x9f0);
    named(&phone, &space, "Ana");
    sync(&phone);
    let key = key_record(&phone, &space);
    named(&tablet, &space, "Ana Maria");
    let mut over = key_record(&tablet, &space);
    over.seq = key.seq;
    assert!(over.dirty && over.payload != key.payload);
    (tablet.storage.r.borrow_mut()).insert(over.id.clone(), over);

    sync(&tablet);
    assert_eq!(key_record(&tablet, &space).payload, key.payload);
    assert_eq!(waiting(&tablet), [""; 0]);
    sync(&phone);
    assert_eq!(value(&phone, &space, "name"), "Ana Maria");
}

/// The same with a list's key: another device's copy of it comes just as this device stores it.
#[test]
fn a_lists_key_that_comes_while_it_is_stored_stays() {
    let (srv, phone) = setup();
    let tablet = device(&srv);
    let (l, k) = list(&phone, "Home");
    sync(&phone);
    let key = key_record(&phone, &l);
    *tablet.storage.arrives.borrow_mut() = Some((1, key.clone()));
    run(store_space_key(&tablet, &l, 1, &to_base64(&k), &[])).unwrap();
    assert!(tablet.storage.arrives.borrow().is_none(), "it came");
    assert_eq!(key_record(&tablet, &l), key);

    sync(&tablet);
    let t = task(&tablet, &l, json!({"title": "milk", "order": "a0"}));
    sync(&tablet);
    sync(&phone);
    assert_eq!(value(&phone, &t, "title"), "milk");
}

/// A device on which a list's key was written over before, with the same key or another one: the
/// server's is back with the next sync, and what was written in the list here goes out.
#[test]
fn a_lists_key_written_over_here_gives_way_to_the_servers() {
    for other in [false, true] {
        let (srv, phone) = setup();
        let tablet = device(&srv);
        let (l, _) = list(&phone, "Home");
        sync(&phone);
        sync(&tablet);
        let key = key_record(&tablet, &l);
        assert!(key.seq > 0 && !key.dirty);
        let mut over = key.clone();
        over.dirty = true;
        if other {
            over.payload.as_mut().unwrap()["key"] = json!(to_base64(&[9u8; 32]));
        }
        (tablet.storage.r.borrow_mut()).insert(over.id.clone(), over);
        let t = task(&tablet, &l, json!({"title": "milk", "order": "a0"}));

        sync(&tablet);
        let now = key_record(&tablet, &l);
        assert_eq!(now.payload, key.payload);
        assert!(!now.dirty);
        // Only the history may wait: it's sent later on purpose.
        for id in waiting(&tablet) {
            assert_eq!(payload(&tablet, &id).unwrap()["type"], "log");
        }
        sync(&phone);
        assert_eq!(value(&phone, &t, "title"), "milk", "another key: {other}");
    }
}

fn routine(e: &Eng, list: Option<&str>, name: &str) -> String {
    let values = obj(json!({"name": name, "order": "a0", "startDate": "2025-12-01"}));
    run(create_habit(e, &values, list)).unwrap()
}
fn check_in(e: &Eng, habit: &str, day: &str) {
    run(set_checkin(e, habit, day, &obj(json!({"count": 1})))).unwrap();
}
fn habit_ids(e: &Eng) -> Vec<String> {
    let all = e.storage.r.borrow();
    let habit = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "habit");
    all.values().filter(habit).map(|r| r.id.clone()).collect()
}
/// The routines here: where each is, its name and the days checked in.
fn routines(e: &Eng) -> Vec<(String, String, Vec<String>)> {
    let ids: Vec<(String, String)> = {
        let all = e.storage.r.borrow();
        let habit = |r: &&LocalRecord| r.payload.as_ref().is_some_and(|p| p["type"] == "habit");
        let at = |r: &LocalRecord| (r.space_id.clone(), r.id.clone());
        all.values().filter(habit).map(at).collect()
    };
    ids.into_iter()
        .map(|(space, id)| {
            let h = run(habit_of(e, &id)).unwrap().unwrap();
            let days = h["data"]["checkins"].as_object();
            let days = days.map(|d| d.keys().cloned().collect());
            let name = value(e, &id, "name").as_str().unwrap().to_owned();
            (space, name, days.unwrap_or_default())
        })
        .collect()
}
fn restored(e: &Eng, id: &str) -> String {
    run(restore_draft(e, id, "", "2025-12-23T10:00:00.000Z")).unwrap()
}
fn all_shown(e: &Eng) -> Vec<drafts::Draft> {
    let all = run(e.storage.all()).unwrap();
    drafts::drafts(&drafts(e), &all)
}
const DAY: &str = "2025-12-22";

#[test]
fn a_routine_made_in_a_list_one_is_no_longer_in_is_a_draft() {
    for check in [false, true] {
        let (srv, a) = setup();
        let (l, _) = list(&a, "L");
        sync(&a);
        let h = routine(&a, Some(&l), "Stretch");
        if check {
            check_in(&a, &h, DAY);
        }
        srv.borrow_mut().spaces.get_mut(&l).unwrap().remove(&me());
        sync(&a);
        assert_eq!(routines(&a), []);
        let list = all_shown(&a);
        assert_eq!(list.len(), 1);
        assert_eq!((list[0].kind.as_str(), &list[0].id), ("habit", &h));
        assert_eq!(list[0].title, Some(json!("Stretch")));
        let changes = if check {
            json!([{"what": "other"}])
        } else {
            json!([])
        };
        assert_eq!(json!(list[0].changes), changes);
        // Signing out asks first: it's nowhere else.
        assert_eq!(run(unsynced_changes(&a.storage)).unwrap(), 1);

        let again = restored(&a, &h);
        assert_ne!(again, h);
        let days = if check { vec![DAY.to_owned()] } else { vec![] };
        let own = [(me(), "Stretch".to_owned(), days)];
        assert_eq!(routines(&a), own);
        assert!(drafts(&a).is_empty());
        sync(&a);
        settled(&srv, &[&a]);
        assert_eq!(run(unsynced_changes(&a.storage)).unwrap(), 0);
        let b = device(&srv);
        sync(&b);
        sync(&b);
        assert_eq!(routines(&b), own);
    }
}

#[test]
fn a_routine_changed_here_and_deleted_elsewhere_goes_back_where_it_was() {
    for shared in [false, true] {
        let (srv, a) = setup();
        let (l, _) = list(&a, "L");
        let h = routine(&a, shared.then_some(l.as_str()), "Read");
        check_in(&a, &h, "2025-12-20");
        sync(&a);
        run(update_habit(&a, &h, &obj(json!({"name": "Read more"})))).unwrap();
        check_in(&a, &h, DAY);
        let space = if shared { l.clone() } else { me() };
        srv.borrow_mut().put(&space, &h, "", None);
        sync(&a);
        let list = all_shown(&a);
        assert_eq!(list.len(), 1, "shared: {shared}");
        assert_eq!(list[0].title, Some(json!("Read more")));
        assert_eq!(list[0].changes[0]["what"], "title");

        restored(&a, &h);
        // (The check-ins are still here as records of their own, and follow with the next sync.)
        sync(&a);
        let here = routines(&a);
        assert_eq!(here.len(), 1, "shared: {shared}");
        assert_eq!((&here[0].0, here[0].1.as_str()), (&space, "Read more"));
        assert_eq!(here[0].2, ["2025-12-20", DAY], "shared: {shared}");
        assert!(drafts(&a).is_empty());
        settled(&srv, &[&a]);
        let b = device(&srv);
        sync(&b);
        sync(&b);
        assert_eq!(routines(&b), here);
    }
}

/// Check-ins alone are kept for 30 days, for the copy a move made; a draft waits for the user.
#[test]
fn a_kept_routine_keeps_its_check_ins_however_long_it_waits() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    sync(&a);
    let h = routine(&a, Some(&l), "Stretch");
    check_in(&a, &h, DAY);
    srv.borrow_mut().spaces.get_mut(&l).unwrap().remove(&me());
    sync(&a);
    let mut kept = json!(drafts(&a));
    for k in kept.as_array_mut().unwrap() {
        k["at"] = json!(NOW - 40 * 86_400_000);
    }
    run(a.storage.set_meta(meta::RESCUED, &kept.to_string())).unwrap();
    sync(&a);
    settled(&srv, &[&a]);
    restored(&a, &h);
    let own = [(me(), "Stretch".to_owned(), vec![DAY.to_owned()])];
    assert_eq!(routines(&a), own);
}

#[test]
fn a_kept_routine_let_go_takes_its_check_ins_along() {
    let (srv, a) = setup();
    let (l, _) = list(&a, "L");
    sync(&a);
    let h = routine(&a, Some(&l), "Stretch");
    check_in(&a, &h, DAY);
    srv.borrow_mut().spaces.get_mut(&l).unwrap().remove(&me());
    sync(&a);
    run(let_go_draft(&a, &h)).unwrap();
    assert!(drafts(&a).is_empty());
    assert_eq!(routines(&a), []);
    settled(&srv, &[&a]);
}

/// A restore cut off before the draft was forgotten: the next sync sees that the routine is there
/// again, and it's one, with each check-in once. (Restored again before that sync, there are two, as
/// with a task: nothing says yet that the first is it.)
#[test]
fn a_restore_of_a_kept_routine_cut_off_makes_one_routine() {
    for again in [false, true] {
        let (srv, a) = setup();
        let (l, _) = list(&a, "L");
        sync(&a);
        let h = routine(&a, Some(&l), "Stretch");
        assert_eq!(value(&a, &h, "mode"), "together");
        check_in(&a, &h, DAY);
        srv.borrow_mut().spaces.get_mut(&l).unwrap().remove(&me());
        sync(&a);
        let a = killed_at(&srv, &a, meta::RESCUED, async |a| {
            restore_draft(a, &h, "", "2025-12-23T10:00:00.000Z")
                .await
                .unwrap();
        });
        assert_eq!((routines(&a).len(), all_shown(&a).len()), (1, 1));
        if again {
            restored(&a, &h);
        }
        sync(&a);
        sync(&a);
        let b = device(&srv);
        sync(&b);
        sync(&b);
        for e in [&a, &b] {
            let here = routines(e);
            for (space, name, days) in &here {
                assert_eq!((space, name.as_str()), (&me(), "Stretch"));
                assert_eq!(days, &[DAY]);
            }
            assert_eq!(here.len(), if again { 2 } else { 1 });
            for id in habit_ids(e) {
                let of = run(habit_of(e, &id)).unwrap().unwrap();
                assert_eq!(of["data"]["checkins"][DAY]["count"].as_f64(), Some(1.0));
            }
        }
        assert!(drafts(&a).is_empty());
        settled(&srv, &[&a, &b]);
    }
}

// ---- marks to go out again, in a list that can only be viewed ----

/// A list this user is in with `role`: a task and a routine another member took into the trash and
/// restored, each with something on it: a comment, and a check-in of the other one's.
struct Back {
    srv: Rc<RefCell<Srv>>,
    a: Eng,
    /// The other member's times.
    o: Eng,
    l: String,
    k: Vec<u8>,
    t: String,
    /// The other member's comment and check-ins.
    on: [String; 2],
    /// The user's own comment: written, sent, then changed and sent again.
    mine: String,
}

const GONE: &str = "2025-12-23T10:00:00.000Z";

impl Back {
    fn new(role: SpaceRole) -> Self {
        let (srv, a) = setup();
        let (l, k, t) = one_task(&srv, &a);
        let o = device(&srv);
        sync(&o);
        let h = routine(&a, Some(&l), "Stretch");
        let who = uuid(0xb0b);
        let key = run(a.list_id_key(&l, false)).unwrap().unwrap();
        let on = [
            uuid(3),
            record_ids::habit_log(&key, &h, &who, 2025).unwrap(),
        ];
        sync(&a);
        let comment = json!({"item": t, "body": "hi", "author": who, "createdAt": GONE});
        put(&srv, &l, &on[0], &k, &record(&o, "comment", comment));
        let days = json!({"2025-12-20": {"t": o.now(), "fields": {"count": 1}}});
        let log = json!({"habit": h, "user": who, "year": 2025, "days": days});
        put(&srv, &l, &on[1], &k, &record(&o, "habitLog", log));
        let mine = self::comment(&a, &t, "first");
        sync(&a);
        run(edit_comment(&a, &mine, "mine".into(), GONE.into(), None)).unwrap();
        sync(&a);
        set_role(&srv, &l, role);
        sync(&a);
        let back = Self {
            srv,
            a,
            o,
            l,
            k,
            t: t.clone(),
            on,
            mine,
        };
        for gone in [true, false] {
            let at = json!(gone.then_some(GONE));
            for id in [&t, &h] {
                back.theirs(id, "deletedAt", at.clone(), gone);
            }
            if gone {
                for id in back.on.iter().chain([&back.mine]) {
                    back.mark(id);
                }
            }
            sync(&back.a);
        }
        back
    }

    /// The other member changes a field.
    fn theirs(&self, id: &str, name: &str, to: Value, trashed: bool) {
        let at = (self.l.clone(), id.to_owned());
        let data = self.srv.borrow().rows[&at].data.clone().unwrap();
        let mut p = obj(open(&self.l, id, &self.k, &data).unwrap());
        p["fields"][name] = to;
        let ts = p.entry("ts").or_insert(json!({}));
        ts[name] = json!(self.o.now());
        put(&self.srv, &self.l, id, &self.k, &p);
        self.srv.borrow_mut().rows.get_mut(&at).unwrap().trashed = Some(trashed);
    }

    /// The server has it in the trash with its task or routine.
    fn mark(&self, id: &str) {
        let mut s = self.srv.borrow_mut();
        s.seq += 1;
        let seq = s.seq;
        let row = s.rows.get_mut(&(self.l.clone(), id.to_owned())).unwrap();
        (row.seq, row.trashed) = (seq, Some(true));
    }

    fn on_server(&self, id: &str) -> Obj {
        let row = &self.srv.borrow().rows[&(self.l.clone(), id.to_owned())];
        obj(open(&self.l, id, &self.k, row.data.as_ref().unwrap()).unwrap())
    }

    fn marked(&self, id: &str) -> bool {
        self.srv.borrow().rows[&(self.l.clone(), id.to_owned())].trashed == Some(true)
    }

    /// As an app from before left what's on them: to be sent again, unchanged.
    fn waits(&self) {
        let mut all = self.a.storage.r.borrow_mut();
        for id in &self.on {
            let r = all.get_mut(id).unwrap();
            r.dirty = true;
            r.rev += 1;
        }
    }

    fn unsent(&self) -> usize {
        run(unsynced_changes(&self.a.storage)).unwrap()
    }

    /// The user is taken out of the list.
    fn leaves(&self) {
        let mut s = self.srv.borrow_mut();
        s.spaces.get_mut(&self.l).unwrap().remove(&me());
        drop(s);
        sync(&self.a);
    }
}

#[test]
fn nothing_waits_to_be_sent_in_a_list_that_can_only_be_viewed_when_a_task_is_restored() {
    let b = Back::new(SpaceRole::Viewer);
    for id in b.on.iter().chain([&b.mine]) {
        assert!(!local(&b.a, id).dirty);
    }
    assert_eq!(b.unsent(), 0);
    settled(&b.srv, &[&b.a]);
    b.leaves();
    assert!(drafts(&b.a).is_empty());

    // Who may write there takes them out of the trash too, as ever.
    let b = Back::new(SpaceRole::Editor);
    for id in b.on.iter().chain([&b.mine]) {
        assert!(!b.marked(id));
        assert!(!local(&b.a, id).dirty);
    }
    settled(&b.srv, &[&b.a]);
}

/// The marks a viewer couldn't clear go out once they may write there, or the server would empty
/// what's on the restored task from the trash; nothing older than what's there goes along.
#[test]
fn who_may_write_in_a_list_again_takes_what_was_restored_out_of_the_trash() {
    // What an app from before left to be sent, and what this one noted.
    for waits in [true, false] {
        let b = Back::new(SpaceRole::Viewer);
        if waits {
            b.waits();
        }
        sync(&b.a);
        let [c, log] = &b.on;
        assert!(b.marked(c) && b.marked(log), "waits: {waits}");
        b.theirs(c, "body", json!("newer"), true);
        set_role(&b.srv, &b.l, SpaceRole::Editor);
        sync(&b.a);
        assert!(!b.marked(c) && !b.marked(log), "waits: {waits}");
        assert_eq!(value(&b.a, c, "body"), "newer");
        assert_eq!(b.on_server(c)["fields"]["body"], "newer");
        settled(&b.srv, &[&b.a]);
        // Once: nothing is left to do.
        let before = b.srv.borrow().seq;
        sync(&b.a);
        assert_eq!(b.srv.borrow().seq, before);
    }

    // The same pull says that the task is back and that the user may write.
    let b = Back::new(SpaceRole::Viewer);
    let [c, _] = &b.on;
    b.theirs(&b.t, "deletedAt", json!(GONE), true);
    sync(&b.a);
    b.theirs(&b.t, "deletedAt", json!(null), false);
    set_role(&b.srv, &b.l, SpaceRole::Editor);
    sync(&b.a);
    assert!(!b.marked(c));
    settled(&b.srv, &[&b.a]);
}

#[test]
fn what_waited_unchanged_in_a_list_that_can_only_be_viewed_is_no_change() {
    // With a sync before the user is taken out, and without.
    for synced in [true, false] {
        let b = Back::new(SpaceRole::Viewer);
        b.waits();
        assert_eq!(b.unsent(), 2);
        if synced {
            sync(&b.a);
            assert_eq!(b.unsent(), 0);
        }
        b.leaves();
        assert!(drafts(&b.a).is_empty(), "synced: {synced}");
        assert_eq!(b.unsent(), 0);
    }

    // Who may write there sends it.
    let b = Back::new(SpaceRole::Editor);
    b.on.iter().for_each(|id| b.mark(id));
    b.waits();
    sync(&b.a);
    for id in b.on.iter().chain([&b.mine]) {
        assert!(!b.marked(id));
        assert!(!local(&b.a, id).dirty);
    }
}

#[test]
fn what_was_changed_in_a_list_that_can_only_be_viewed_stays_a_change() {
    // Also when someone changed something else in it later: its newest time is the synced one then.
    for later in [false, true] {
        let b = Back::new(SpaceRole::Viewer);
        let [c, log] = &b.on;
        b.waits();
        run(update_fields(
            &b.a,
            "comment",
            c,
            obj(json!({"body": "mine"})),
        ))
        .unwrap();
        if later {
            let here = b.a.now();
            while b.o.now() <= here {}
            b.theirs(c, "editedAt", json!(GONE), false);
        }
        sync(&b.a);
        sync(&b.a);
        assert_eq!(value(&b.a, c, "body"), "mine", "later: {later}");
        assert!(local(&b.a, c).dirty, "later: {later}");
        assert!(!local(&b.a, log).dirty);
        assert_eq!(b.unsent(), 1);
        b.leaves();
        let kept = drafts(&b.a);
        let mine = kept.iter().find(|k| k.id == *c).unwrap();
        assert_eq!(mine.payload["fields"]["body"], "mine", "later: {later}");
        assert!(!kept.iter().any(|k| k.id == *log));
    }
}

/// The user took someone else's comment into the trash on another device of theirs (a move brings
/// it over), and it changed there later: that wasn't sent, though its time looks like the author's.
#[test]
fn a_comment_deleted_in_a_list_that_can_only_be_viewed_stays_a_change() {
    let b = Back::new(SpaceRole::Viewer);
    let [c, _] = &b.on;
    let old = b.o.now();
    b.theirs(c, "editedAt", json!(GONE), false);
    sync(&b.a);
    let mut all = b.a.storage.r.borrow_mut();
    let r = all.get_mut(c).unwrap();
    let p = r.payload.as_mut().unwrap();
    p["fields"]["deletedAt"] = json!(GONE);
    p["ts"]["deletedAt"] = json!(old);
    r.dirty = true;
    drop(all);
    sync(&b.a);
    assert!(local(&b.a, c).dirty);
    assert_eq!(b.unsent(), 1);
}

/// The user's own check-ins, all sent, don't wait when the routine is restored elsewhere. Some that
/// weren't sent stay a change, also those another device of theirs wrote (a move brings them over):
/// they look like someone else's by their time alone.
#[test]
fn check_ins_of_the_user_in_a_list_that_can_only_be_viewed_wait_only_if_they_were_not_sent() {
    let b = Back::new(SpaceRole::Viewer);
    let [_, log] = &b.on;
    // Long before anything else.
    let old = b.o.now().replacen(|_: char| true, "0", 1);
    let mut row = b.on_server(log);
    row["fields"]["user"] = json!(me());
    row["fields"]["days"]["2025-12-18"] = json!({"t": old, "fields": {"count": 1}});
    put(&b.srv, &b.l, log, &b.k, &row);
    sync(&b.a);
    let h = row["fields"]["habit"].as_str().unwrap();
    for gone in [Some(GONE), None] {
        b.theirs(h, "deletedAt", json!(gone), gone.is_some());
        sync(&b.a);
    }
    assert_eq!(b.unsent(), 0);

    let mut all = b.a.storage.r.borrow_mut();
    let r = all.get_mut(log).unwrap();
    let days = &mut r.payload.as_mut().unwrap()["fields"]["days"];
    days["2025-12-19"] = json!({"t": old, "fields": {"count": 1}});
    r.dirty = true;
    drop(all);
    sync(&b.a);
    assert!(local(&b.a, log).dirty);
    assert_eq!(b.unsent(), 1);
}

/// The comment of a task restored here goes out with it once the user may write there again:
/// the server would else empty it from the trash.
#[test]
fn what_follows_a_task_restored_here_goes_out_with_it_once_the_list_can_be_edited_again() {
    let b = Back::new(SpaceRole::Editor);
    let [c, _] = &b.on;
    b.theirs(&b.t, "deletedAt", json!(GONE), true);
    b.mark(c);
    b.mark(&b.mine);
    sync(&b.a);
    edit(&b.a, &b.t, json!({"deletedAt": null}));
    set_role(&b.srv, &b.l, SpaceRole::Viewer);
    sync(&b.a);
    sync(&b.a);
    assert!(b.marked(c));
    // What the user did themselves counts, and their own changed comment: its time could be of a
    // change that wasn't sent.
    assert!(!local(&b.a, c).dirty);
    assert_eq!(b.unsent(), 2);
    set_role(&b.srv, &b.l, SpaceRole::Editor);
    sync(&b.a);
    assert!([c, &b.t, &b.mine].iter().all(|id| !b.marked(id)));
    settled(&b.srv, &[&b.a]);
}

/// Putting the marks right only tidies up: a device that has no room for it still syncs, and does it
/// once it has.
#[test]
fn a_full_device_syncs_though_it_cannot_put_the_marks_right() {
    for role in [SpaceRole::Viewer, SpaceRole::Editor] {
        for note in [true, false] {
            let b = Back::new(SpaceRole::Viewer);
            let [c, log] = &b.on;
            let (other, _) = list(&b.a, "Other");
            if role == SpaceRole::Viewer {
                b.waits();
            }
            set_role(&b.srv, &b.l, role);
            let refuses = |yes: bool| {
                let s = &b.a.storage;
                *s.refuses_meta.borrow_mut() = (yes && note).then(|| meta::OWED_MARKS.into());
                *s.refuses.borrow_mut() = (yes && !note).then(|| c.clone());
            };
            refuses(true);
            for title in ["one", "two"] {
                let t = task(&b.a, &other, json!({"title": title, "order": "a0"}));
                sync(&b.a);
                assert!(!local(&b.a, &t).dirty, "{role:?}, note: {note}");
            }
            if role == SpaceRole::Viewer {
                assert_eq!(b.unsent(), 2);
            }
            refuses(false);
            sync(&b.a);
            assert_eq!(b.unsent(), 0);
            let viewer = role == SpaceRole::Viewer;
            assert_eq!([c, log].map(|id| b.marked(id)), [viewer; 2]);
            settled(&b.srv, &[&b.a]);
            // What waited still goes out later.
            set_role(&b.srv, &b.l, SpaceRole::Editor);
            sync(&b.a);
            assert!(!b.marked(c) && !b.marked(log));
        }
    }
}

#[test]
fn an_app_killed_while_it_puts_the_marks_right_does_it_the_next_time() {
    // Noted, but still to be sent.
    let mut b = Back::new(SpaceRole::Viewer);
    b.waits();
    let first = b.on.iter().min().unwrap().clone();
    b.a = killed_at(&b.srv, &b.a, &first, async |a| {
        a.sync().await.unwrap();
    });
    assert_eq!(b.unsent(), 2);
    let noted = run(b.a.storage.get_meta(meta::OWED_MARKS))
        .unwrap()
        .unwrap();
    assert!(b.on.iter().all(|id| noted.contains(id)));
    sync(&b.a);
    assert_eq!(b.unsent(), 0);
    settled(&b.srv, &[&b.a]);

    // To be sent, but still noted.
    set_role(&b.srv, &b.l, SpaceRole::Editor);
    b.a = killed_at(&b.srv, &b.a, meta::OWED_MARKS, async |a| {
        a.sync().await.unwrap();
    });
    assert!(b.on.iter().all(|id| b.marked(id) && local(&b.a, id).dirty));
    sync(&b.a);
    for id in b.on.iter().chain([&b.mine]) {
        assert!(!b.marked(id));
        assert!(!local(&b.a, id).dirty);
    }
    let noted = run(b.a.storage.get_meta(meta::OWED_MARKS))
        .unwrap()
        .unwrap();
    assert_eq!(noted, "[]");
    settled(&b.srv, &[&b.a]);
}
