//! The account and its data: sign-in (keys from the password), the lists and tasks as the app
//! shows them, edits as new payload versions, and sync (pull, decrypt, merge, encrypt, push).

use crate::api::{Api, ApiError, PushRecord, ServerRecord};
use crate::crypto::{self, b64, unb64};
use crate::hlc::Hlc;
use crate::order::order_between;
use crate::payload::{self, canonical};
use crate::store::{LocalRecord, Store};
use serde_json::{json, Map, Value};
use std::collections::HashMap;

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("{0}")]
    Api(#[from] ApiError),
    #[error("storage: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("crypto: {0}")]
    Crypto(#[from] crypto::CryptoError),
    #[error("{0}")]
    Other(String),
}
type R<T> = Result<T, EngineError>;

pub struct Account {
    pub server: String,
    pub email: String,
    pub user_id: String,
    pub token: String,
    pub master: Vec<u8>,
    pub id_key: Vec<u8>,
}

pub struct Engine {
    pub store: Store,
    pub hlc: Hlc,
    pub account: Option<Account>,
    /// key id ("master", "<space>:<version>") → key
    keys: HashMap<String, Vec<u8>>,
}

#[derive(Default, Debug, Clone)]
pub struct SyncStats {
    pub pulled: u32,
    pub pushed: u32,
    pub conflicts: u32,
    pub unreadable: u32,
}

pub fn now_iso() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

const RECOVERY_ALPHABET: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

fn crockford(bytes: &[u8]) -> String {
    let (mut out, mut acc, mut bits) = (String::new(), 0u32, 0u32);
    for &b in bytes {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(RECOVERY_ALPHABET[((acc >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(RECOVERY_ALPHABET[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join("-")
}

fn parse(p: &Option<String>) -> Option<Value> {
    p.as_deref().and_then(|s| serde_json::from_str(s).ok())
}

impl Engine {
    pub fn open(path: &str) -> R<Self> {
        let store = Store::open(path)?;
        let device = match store.meta("device") {
            Some(d) => d,
            None => {
                let d = crypto::new_device_id();
                store.set_meta("device", Some(&d))?;
                d
            }
        };
        let mut e = Engine { store, hlc: Hlc::new(device), account: None, keys: HashMap::new() };
        if let Some(t) = e.store.meta("hlc") {
            e.hlc.receive(&t);
        }
        e.load_account()?;
        Ok(e)
    }

    fn load_account(&mut self) -> R<()> {
        let s = &self.store;
        if let (Some(server), Some(email), Some(user_id), Some(token), Some(mk)) =
            (s.meta("server"), s.meta("email"), s.meta("user"), s.meta("token"), s.meta("mk"))
        {
            let master = unb64(&mk)?;
            let id_key = crypto::id_key(&master);
            self.account = Some(Account { server, email, user_id, token, master, id_key });
            self.load_keys()?;
        }
        Ok(())
    }

    /// The list keys from the key records of the personal space (engine.ts keyFor).
    fn load_keys(&mut self) -> R<()> {
        let Some(a) = &self.account else { return Ok(()) };
        self.keys.clear();
        self.keys.insert("master".into(), a.master.clone());
        for r in self.store.of_kind("key")? {
            if r.space_id != a.user_id {
                continue;
            }
            let Some(p) = parse(&r.payload) else { continue };
            if let (Some(space), Some(v), Some(k)) = (p["spaceId"].as_str(), p["version"].as_u64(), p["key"].as_str()) {
                let key = unb64(k)?;
                if key.len() == 32 {
                    self.keys.insert(format!("{space}:{v}"), key);
                }
            }
        }
        Ok(())
    }

    fn acct(&self) -> R<&Account> {
        self.account.as_ref().ok_or_else(|| EngineError::Other("not signed in".into()))
    }

    fn api(&self) -> R<Api> {
        let a = self.acct()?;
        Ok(Api::new(&a.server, Some(a.token.clone())))
    }

    // ---- sign-in ----

    /// Password sign-in (or sign-up with `create`): login keys, token, the master key from the
    /// key blob (a new account makes it), then a first sync.
    pub fn sign_in(&mut self, server: &str, email: &str, password: &str, create: bool) -> R<Option<String>> {
        let email = email.trim().to_lowercase();
        let api = Api::new(server, None);
        let (ops, mem) = api.login_params(&email)?;
        let keys = crypto::login_keys(&email, password, ops, mem)?;
        let token = if create { api.signup(&email, &keys.auth_key, ops, mem)? } else { api.login(&email, &keys.auth_key)? };
        let api = Api::new(server, Some(token.clone()));
        let me = api.me()?;
        let user_id = me["id"].as_str().ok_or_else(|| EngineError::Other("no user id".into()))?.to_string();
        let mut recovery = None;
        let master = match api.keys()? {
            Some((blob, _)) => {
                let slot = &blob["passphrase"];
                if slot["login"] != json!(true) || slot["labels"] != json!(2) {
                    return Err(EngineError::Other("this account's key slot isn't a current password slot (spike: unsupported)".into()));
                }
                crypto::open(&keys.wrap_key, &unb64(slot["nonce"].as_str().unwrap_or(""))?, &unb64(slot["ciphertext"].as_str().unwrap_or(""))?, crypto::AAD_LOGIN)
                    .map_err(|_| EngineError::Other("the password doesn't open this account's keys".into()))?
            }
            None => {
                let mk = crypto::random::<32>().to_vec();
                let (n, c) = crypto::seal(&keys.wrap_key, &mk, crypto::AAD_LOGIN);
                let mut login = json!({ "login": true, "nonce": b64(&n), "ciphertext": b64(&c), "labels": 2 });
                if (ops, mem) != (3, 64 << 20) {
                    login["kdf"] = json!({ "alg": "argon2id13", "opslimit": ops, "memlimit": mem });
                }
                let rk = crypto::random::<20>();
                let rwrap = crypto::generichash(32, &rk, Some(b"ensydo recovery key v1"));
                let (rn, rc) = crypto::seal(&rwrap, &mk, crypto::AAD_RECOVERY);
                let blob = json!({ "v": 2, "passphrase": login, "recovery": { "nonce": b64(&rn), "ciphertext": b64(&rc), "labels": 2 } });
                api.put_keys(&blob, 0)?;
                recovery = Some(crockford(&rk));
                mk
            }
        };
        self.store.wipe()?;
        self.store.set_meta("device", Some(&self.hlc.device))?;
        for (k, v) in [("server", server), ("email", &email), ("user", &user_id), ("token", &token), ("mk", &b64(&master))] {
            self.store.set_meta(k, Some(v))?;
        }
        if let Some(r) = &recovery {
            self.store.set_meta("recovery", Some(r))?;
        }
        self.load_account()?;
        self.sync()?;
        if self.lists()?.iter().all(|l| !l.inbox) {
            self.create_list_inner("Inbox", true)?;
            self.sync()?;
        }
        Ok(recovery)
    }

    pub fn sign_out(&mut self) -> R<()> {
        let device = self.hlc.device.clone();
        self.store.wipe()?;
        self.store.set_meta("device", Some(&device))?;
        self.account = None;
        self.keys.clear();
        Ok(())
    }

    // ---- reading ----

    fn payloads(&self, kind: &str) -> R<Vec<(LocalRecord, Value)>> {
        Ok(self.store.of_kind(kind)?.into_iter().filter_map(|r| parse(&r.payload).map(|p| (r, p))).collect())
    }

    pub fn lists(&self) -> R<Vec<ListView>> {
        let items = self.payloads("item")?;
        let mut open: HashMap<String, u32> = HashMap::new();
        for (r, p) in &items {
            let f = &p["fields"];
            if f["deletedAt"].is_string() || f["completedAt"].is_string() || f["kind"] == "note" {
                continue;
            }
            *open.entry(r.space_id.clone()).or_default() += 1;
        }
        let mut lists: Vec<ListView> = self
            .payloads("list")?
            .into_iter()
            .filter(|(r, p)| r.space_id == r.id && !p["fields"]["deletedAt"].is_string() && !p["fields"]["archivedAt"].is_string())
            .map(|(r, p)| {
                let f = &p["fields"];
                let s = |k: &str| f[k].as_str().map(str::to_string);
                ListView {
                    open_count: open.get(&r.id).copied().unwrap_or(0),
                    id: r.id,
                    name: s("name").unwrap_or_default(),
                    order: s("order").unwrap_or_default(),
                    inbox: f["inbox"] == json!(true),
                    is_area: f["kind"] == "area",
                    parent: s("parent"),
                    color: s("color"),
                    icon: s("icon"),
                }
            })
            .collect();
        lists.sort_by(|a, b| (!a.inbox, &a.order, &a.id).cmp(&(!b.inbox, &b.order, &b.id)));
        Ok(lists)
    }

    fn task_view(r: &LocalRecord, p: &Value) -> Option<TaskView> {
        let f = &p["fields"];
        if f["deletedAt"].is_string() || f["kind"] == "note" {
            return None;
        }
        let s = |k: &str| f[k].as_str().map(str::to_string);
        let start = if f["start"].is_object() { &f["start"] } else { &f["due"] };
        Some(TaskView {
            id: r.id.clone(),
            list_id: r.space_id.clone(),
            title: s("title").unwrap_or_default(),
            notes: s("body").unwrap_or_default(),
            done: f["completedAt"].is_string(),
            completed_at: s("completedAt"),
            date: start["date"].as_str().map(str::to_string),
            time: start["time"].as_str().map(str::to_string),
            priority: f["priority"].as_u64().unwrap_or(0) as u8,
            tags: f["tags"].as_array().map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect()).unwrap_or_default(),
            order: s("order").unwrap_or_default(),
            parent: s("parent"),
            checklist_total: f["checklist"].as_object().map(|c| c.len() as u32).unwrap_or(0),
            checklist_done: f["checklist"].as_object().map(|c| c.values().filter(|e| e["fields"]["done"].is_string()).count() as u32).unwrap_or(0),
        })
    }

    fn all_tasks(&self) -> R<Vec<TaskView>> {
        Ok(self.payloads("item")?.iter().filter_map(|(r, p)| Self::task_view(r, p)).collect())
    }

    fn sort(mut v: Vec<TaskView>) -> Vec<TaskView> {
        v.sort_by(|a, b| {
            a.done.cmp(&b.done).then_with(|| {
                if a.done {
                    b.completed_at.cmp(&a.completed_at)
                } else {
                    (&a.order, &a.id).cmp(&(&b.order, &b.id))
                }
            })
        });
        v
    }

    pub fn tasks(&self, list_id: &str) -> R<Vec<TaskView>> {
        Ok(Self::sort(self.all_tasks()?.into_iter().filter(|t| t.list_id == list_id && t.parent.is_none()).collect()))
    }

    /// Open tasks dated today or earlier (`today` = the device's local date, YYYY-MM-DD).
    pub fn today(&self, today: &str) -> R<Vec<TaskView>> {
        let mut v: Vec<TaskView> = self
            .all_tasks()?
            .into_iter()
            .filter(|t| !t.done && t.date.as_deref().is_some_and(|d| d <= today))
            .collect();
        v.sort_by(|a, b| (&a.date, &a.time, &a.order).cmp(&(&b.date, &b.time, &b.order)));
        Ok(v)
    }

    pub fn search(&self, query: &str) -> R<Vec<TaskView>> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return Ok(vec![]);
        }
        Ok(Self::sort(
            self.all_tasks()?
                .into_iter()
                .filter(|t| t.title.to_lowercase().contains(&q) || t.notes.to_lowercase().contains(&q) || t.tags.iter().any(|g| g.to_lowercase().contains(&q)))
                .collect(),
        ))
    }

    pub fn task(&self, id: &str) -> R<Option<TaskView>> {
        Ok(self.payloads("item")?.iter().find(|(r, _)| r.id == id).and_then(|(r, p)| Self::task_view(r, p)))
    }

    // ---- writing ----

    fn current_key_id(&self, list_id: &str) -> R<String> {
        let prefix = format!("{list_id}:");
        self.keys
            .keys()
            .filter_map(|k| k.strip_prefix(&prefix).and_then(|v| v.parse::<u32>().ok()))
            .max()
            .map(|v| format!("{list_id}:{v}"))
            .ok_or_else(|| EngineError::Other("no key for this list".into()))
    }

    /// Writes a new version of a record (engine.write): stored, marked to push.
    fn write(&mut self, space_id: &str, id: &str, key_id: &str, f: impl FnOnce(Option<Value>, &mut Hlc) -> Value) -> R<()> {
        let cur = self.store.get(space_id, id)?;
        let old = cur.as_ref().and_then(|r| parse(&r.payload));
        let next = f(old, &mut self.hlc);
        let rec = LocalRecord {
            space_id: space_id.into(),
            id: id.into(),
            key_id: cur.as_ref().map(|r| r.key_id.clone()).unwrap_or_else(|| key_id.into()),
            seq: cur.as_ref().map(|r| r.seq).unwrap_or(0),
            payload: Some(canonical(&next)),
            raw: None,
            base: cur.and_then(|r| r.base),
            dirty: true,
        };
        self.store.put(&rec)?;
        self.save_clock()
    }

    fn save_clock(&mut self) -> R<()> {
        let t = self.hlc.now();
        self.store.set_meta("hlc", Some(&t))?;
        Ok(())
    }

    fn update_item(&mut self, id: &str, changes: Vec<(&str, Option<Value>)>) -> R<()> {
        let r = self.store.of_kind("item")?.into_iter().find(|r| r.id == id).ok_or_else(|| EngineError::Other("no such task".into()))?;
        self.write(&r.space_id, id, &r.key_id, |old, hlc| {
            let old = old.expect("an item");
            let mut clock = hlc.edit_clock();
            payload::set_fields(&old, &changes, &mut clock)
        })
    }

    pub fn add_task(&mut self, list_id: &str, title: &str, date: Option<String>) -> R<String> {
        let me = self.acct()?.user_id.clone();
        let key_id = self.current_key_id(list_id)?;
        // New tasks go first (the app adds at the top).
        let first = self.tasks(list_id)?.into_iter().filter(|t| !t.done).map(|t| t.order).min();
        let order = order_between(None, first.as_deref());
        let id = crypto::new_id();
        self.write(list_id, &id, &key_id, |_, hlc| {
            let mut f = Map::new();
            f.insert("title".into(), json!(title));
            f.insert("order".into(), json!(order));
            if let Some(d) = date {
                f.insert("start".into(), json!({ "date": d, "time": null }));
            }
            f.insert("createdBy".into(), json!(me));
            payload::fresh("item", &hlc.now(), f)
        })?;
        Ok(id)
    }

    pub fn set_done(&mut self, id: &str, done: bool) -> R<()> {
        let me = self.acct()?.user_id.clone();
        if done {
            self.update_item(id, vec![("completedAt", Some(json!(now_iso()))), ("completedBy", Some(json!(me)))])
        } else {
            self.update_item(id, vec![("completedAt", Some(Value::Null)), ("completedBy", Some(Value::Null))])
        }
    }

    pub fn edit_task(&mut self, id: &str, title: &str, notes: &str, date: Option<String>) -> R<()> {
        let start = date.map(|d| json!({ "date": d, "time": null })).unwrap_or(Value::Null);
        self.update_item(id, vec![("title", Some(json!(title))), ("body", Some(json!(notes))), ("start", Some(start))])
    }

    pub fn delete_task(&mut self, id: &str) -> R<()> {
        self.update_item(id, vec![("deletedAt", Some(json!(now_iso())))])
    }

    pub fn create_list(&mut self, name: &str) -> R<String> {
        self.create_list_inner(name, false)
    }

    /// repo/lists.ts createList: a key record (personal space), the list record (id = space id,
    /// with its id key), its owner record.
    fn create_list_inner(&mut self, name: &str, inbox: bool) -> R<String> {
        let (me, id_key) = {
            let a = self.acct()?;
            (a.user_id.clone(), a.id_key.clone())
        };
        let space = crypto::new_id();
        let key = crypto::random::<32>().to_vec();
        let last = self.lists()?.into_iter().map(|l| l.order).max();
        let order = order_between(last.as_deref(), None);
        let t = self.hlc.now();
        let key_payload = json!({ "type": "key", "schema": payload::SCHEMA, "spaceId": space, "version": 1, "key": b64(&key), "t": t });
        self.write(&me, &crypto::key_record_id(&id_key, &space, 1), "master", |_, _| key_payload)?;
        self.keys.insert(format!("{space}:1"), key);
        let mut f = Map::new();
        f.insert("name".into(), json!(name));
        f.insert("order".into(), json!(order));
        if inbox {
            f.insert("inbox".into(), json!(true));
        }
        f.insert("idKey".into(), json!(b64(&crypto::list_id_key(&id_key, &space))));
        f.insert("forRoutine".into(), json!(false));
        let list = payload::fresh("list", &t, f);
        self.write(&space, &space, &format!("{space}:1"), |_, _| list)?;
        let owner_t = self.hlc.now();
        let mut of = Map::new();
        of.insert("list".into(), json!(space));
        of.insert("user".into(), json!(me));
        let owner = payload::fresh("owner", &owner_t, of);
        self.write(&me, &crypto::owner_record_id(&id_key, &space), "master", |_, _| owner)?;
        Ok(space)
    }

    // ---- sync ----

    pub fn sync(&mut self) -> R<SyncStats> {
        let mut stats = SyncStats::default();
        self.pull(&mut stats)?;
        self.push(&mut stats)?;
        stats.unreadable = self.store.unreadable()?.len() as u32;
        Ok(stats)
    }

    fn pull(&mut self, stats: &mut SyncStats) -> R<()> {
        let api = self.api()?;
        let mut restarted = false;
        loop {
            let cursors = self.store.cursors()?;
            let epoch = self.store.meta("epoch");
            let res = api.pull(&cursors, epoch.as_deref())?;
            let new_epoch = res.epoch.clone();
            if res.restart == Some(true) || (epoch.is_some() && new_epoch.is_some() && epoch != new_epoch) {
                if restarted {
                    return Err(EngineError::Other("the server keeps restarting the pull".into()));
                }
                restarted = true;
                self.store.clear_cursors()?;
                self.store.set_meta("epoch", new_epoch.as_deref())?;
                continue;
            }
            // Key records first: they open the rest.
            let (keys, rest): (Vec<_>, Vec<_>) = res.records.into_iter().partition(|r| r.key_id == "master");
            for r in keys.into_iter().chain(rest) {
                self.receive(r)?;
                stats.pulled += 1;
            }
            for p in res.purged {
                if self.store.get(&p.space_id, &p.id)?.is_some_and(|r| !r.dirty) {
                    self.store.delete(&p.space_id, &p.id)?;
                }
            }
            self.store.set_cursors(&res.cursors)?;
            if let Some(e) = new_epoch {
                self.store.set_meta("epoch", Some(&e))?;
            }
            if !res.more {
                break;
            }
        }
        // Records whose key came later.
        for r in self.store.unreadable()? {
            if let Some(raw) = r.raw.clone() {
                self.receive(ServerRecord { space_id: r.space_id, id: r.id, key_id: r.key_id, seq: r.seq, ciphertext: raw, trashed: None })?;
            }
        }
        self.save_clock()
    }

    /// A record from the server (pulled, or a push conflict): decrypted and merged with a local edit.
    fn receive(&mut self, r: ServerRecord) -> R<()> {
        let local = self.store.get(&r.space_id, &r.id)?;
        let Some(key) = self.keys.get(&r.key_id).cloned() else {
            if !local.as_ref().is_some_and(|l| l.dirty) {
                self.store.put(&LocalRecord { space_id: r.space_id, id: r.id, key_id: r.key_id, seq: r.seq, payload: None, raw: Some(r.ciphertext), base: None, dirty: false })?;
            }
            return Ok(());
        };
        let remote: Value = match crypto::decrypt_record(&r.space_id, &r.id, &r.key_id, &key, &r.ciphertext)
            .ok()
            .and_then(|j| serde_json::from_str(&j).ok())
        {
            Some(v) => v,
            None => {
                log::warn!("can't read {}/{}", r.space_id, r.id);
                return Ok(());
            }
        };
        if remote["schema"] != json!(payload::SCHEMA) {
            // Another schema: kept, never shown or written back (schema.ts UnsupportedSchemaError).
            self.store.put(&LocalRecord { space_id: r.space_id, id: r.id, key_id: r.key_id, seq: r.seq, payload: None, raw: Some(r.ciphertext), base: None, dirty: false })?;
            return Ok(());
        }
        for t in std::iter::once(remote["t"].as_str()).chain(remote["ts"].as_object().into_iter().flat_map(|m| m.values().map(Value::as_str))).flatten() {
            self.hlc.receive(t);
        }
        let remote_s = canonical(&remote);
        let rec = match local.filter(|l| l.dirty) {
            Some(l) if l.payload.is_some() => {
                let mine = parse(&l.payload).unwrap();
                let merged = payload::merge(&mine, &remote, parse(&l.base).as_ref());
                let merged_s = canonical(&merged);
                LocalRecord { dirty: merged_s != remote_s, payload: Some(merged_s), base: Some(remote_s), seq: r.seq, raw: None, ..l }
            }
            _ => LocalRecord { space_id: r.space_id, id: r.id, key_id: r.key_id, seq: r.seq, payload: Some(remote_s.clone()), raw: None, base: Some(remote_s), dirty: false },
        };
        let is_key = remote["type"] == "key";
        self.store.put(&rec)?;
        if is_key {
            self.load_keys()?;
        }
        Ok(())
    }

    /// The key record that holds `key_id` has reached the server (engine.ts keyOnServer).
    fn key_on_server(&self, key_id: &str) -> R<bool> {
        if key_id == "master" {
            return Ok(true);
        }
        let a = self.acct()?;
        let Some((space, v)) = key_id.rsplit_once(':') else { return Ok(false) };
        let id = crypto::key_record_id(&a.id_key, space, v.parse().unwrap_or(0));
        Ok(self.store.get(&a.user_id, &id)?.is_some_and(|r| r.seq > 0))
    }

    fn push(&mut self, stats: &mut SyncStats) -> R<()> {
        let api = self.api()?;
        for _round in 0..6 {
            let mut batch = Vec::new();
            for r in self.store.dirty()? {
                if batch.len() >= 400 || !self.key_on_server(&r.key_id)? {
                    continue;
                }
                let (Some(p), Some(key)) = (parse(&r.payload), self.keys.get(&r.key_id)) else { continue };
                let json = serde_json::to_string(&p).unwrap();
                batch.push(PushRecord {
                    ciphertext: crypto::encrypt_record(&r.space_id, &r.id, &r.key_id, key, &json),
                    create_only: (p["type"] == "key").then_some(true),
                    trashed: p["fields"]["deletedAt"].is_string().then_some(true),
                    space_id: r.space_id,
                    id: r.id,
                    key_id: r.key_id,
                    base_seq: r.seq,
                });
            }
            if batch.is_empty() {
                break;
            }
            let res = api.push(&batch)?;
            for a in &res.accepted {
                if let Some(mut r) = self.store.get(&a.space_id, &a.id)? {
                    r.seq = a.seq;
                    r.dirty = false;
                    r.base = r.payload.clone();
                    self.store.put(&r)?;
                    stats.pushed += 1;
                }
            }
            for c in res.conflicts {
                stats.conflicts += 1;
                self.receive(c)?;
            }
            for (what, ids) in [("refused", &res.refused), ("paused", &res.paused), ("full", &res.full)] {
                if let Some(ids) = ids.as_ref().filter(|v| !v.is_empty()) {
                    return Err(EngineError::Other(format!("push {what}: {}", ids.join(", "))));
                }
            }
        }
        Ok(())
    }

    pub fn pending(&self) -> R<u32> {
        Ok(self.store.dirty()?.len() as u32)
    }
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ListView {
    pub id: String,
    pub name: String,
    pub order: String,
    pub inbox: bool,
    pub is_area: bool,
    pub parent: Option<String>,
    pub color: Option<String>,
    pub icon: Option<String>,
    pub open_count: u32,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct TaskView {
    pub id: String,
    pub list_id: String,
    pub title: String,
    pub notes: String,
    pub done: bool,
    pub completed_at: Option<String>,
    pub date: Option<String>,
    pub time: Option<String>,
    pub priority: u8,
    pub tags: Vec<String>,
    pub order: String,
    pub parent: Option<String>,
    pub checklist_total: u32,
    pub checklist_done: u32,
}
