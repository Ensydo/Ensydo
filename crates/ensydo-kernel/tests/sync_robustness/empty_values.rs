//! Fields with an empty value (`empty_value`) of which a version says null: it's read as the empty
//! value, everywhere the same, and written as it with the record's next change, not before.

use ensydo_kernel::js::canonical_json;
use ensydo_kernel::merge::{merge_base, time_of};
use ensydo_kernel::repo::complete::complete_item;
use ensydo_kernel::sync::engine::{BackupInfo, BackupRecord, RestoreOptions};
use ensydo_kernel::sync::storage::Sent;
use ensydo_kernel::zone::Zone;
use ensydo_types::payload::{empty_value, has_null_for_empty};
use indexmap::IndexMap;

use super::*;

/// The fields of a task with an empty value, each with another value and that one's place in time.
fn table() -> Vec<(&'static str, Value)> {
    vec![
        ("kind", json!("note")),
        ("body", json!("some text")),
        ("priority", json!(2)),
        ("someday", json!(true)),
        ("evening", json!(true)),
        ("cancelled", json!(true)),
        ("checklistMode", json!(true)),
        ("reminders", json!([15])),
        ("deadlineReminders", json!([30])),
        ("tags", json!(["home"])),
    ]
}
fn empty(name: &str) -> Value {
    empty_value("item", name).unwrap()
}
/// A field here, its empty value where the record has none.
fn read_as(e: &Eng, id: &str, name: &str) -> Value {
    match value(e, id, name) {
        Value::Null => {
            let p = payload(e, id).unwrap();
            assert!(p["fields"].get(name).is_none(), "{name} is null");
            empty(name)
        }
        v => v,
    }
}
/// A payload with these fields null, set at `t`.
fn with_null(mut p: Obj, names: &[&str], t: &str) -> Obj {
    let ts = p.entry("ts").or_insert(json!({}));
    for name in names {
        ts[*name] = json!(t);
    }
    for name in names {
        p["fields"][*name] = Value::Null;
    }
    p
}
/// What a record's version says, with null for every empty value in it.
pub(super) fn as_null(space: &str, id: &str, key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut p = obj(open(space, id, key, data).unwrap());
    if p["type"] == "item" {
        for (name, v) in p["fields"].as_object_mut().unwrap() {
            if empty_value("item", name).as_ref() == Some(v) {
                *v = Value::Null;
            }
        }
    }
    seal(space, id, key, &p)
}
/// The server's version of a record.
fn there(srv: &Rc<RefCell<Srv>>, space: &str, id: &str, key: &[u8]) -> Obj {
    let row = srv.borrow().rows[&(space.to_owned(), id.to_owned())].clone();
    obj(open(space, id, key, row.data.as_ref().unwrap()).unwrap())
}
fn seq_of(srv: &Rc<RefCell<Srv>>, space: &str, id: &str) -> u64 {
    srv.borrow().rows[&(space.to_owned(), id.to_owned())].seq
}
/// Nothing of a device's waits, is null or is still to be sent (the history is sent later).
fn clean(e: &Eng) {
    for r in e.storage.r.borrow().values() {
        let kind = r.payload.as_ref().map(|p| p["type"].clone());
        assert!(r.pending.is_none(), "{kind:?} {} waits", r.id);
        assert!(!r.dirty || kind == Some(json!("log")), "{kind:?} is dirty");
        assert!(!r.payload.as_ref().is_some_and(has_null_for_empty));
    }
    assert!(drafts(e).is_empty());
}
/// Someone's version of the task with null in these fields, written after everything here.
fn put_null(srv: &Rc<RefCell<Srv>>, e: &Eng, at: (&str, &[u8], &str), names: &[&str]) {
    let (l, k, t) = at;
    let p = with_null(there(srv, l, t, k), names, &e.now());
    assert!(has_null_for_empty(&p));
    put(srv, l, t, k, &p);
}
/// Lets the server's version of a record wait on this device, as an app before this one had it:
/// pulled, not to come again.
fn left_waiting(srv: &Rc<RefCell<Srv>>, e: &Eng, space: &str, id: &str, new_here: bool) {
    let s = srv.borrow();
    let at = (space.to_owned(), id.to_owned());
    let mut all = e.storage.r.borrow_mut();
    let r = all.get_mut(id).unwrap();
    r.pending = Srv::rec(&at, &s.rows[&at]);
    if new_here {
        (r.payload, r.synced, r.seq, r.dirty) = (None, None, 0, false);
    }
    let mut meta = e.storage.m.borrow_mut();
    let cursors = meta.get_mut("cursors").unwrap();
    let mut to: Value = serde_json::from_str(cursors).unwrap();
    to[space] = json!(s.seq);
    *cursors = to.to_string();
}
fn restarted(srv: &Rc<RefCell<Srv>>, e: Eng) -> Eng {
    over(srv, e.storage, BTreeMap::new())
}
/// How many tasks a device shows, and how many records of tasks the server has.
fn tasks(e: &Eng) -> usize {
    let all = run(e.storage.all()).unwrap();
    all.iter()
        .filter(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "item"))
        .count()
}

struct Utc;
impl Zone for Utc {
    fn local_date(&self, _: f64) -> String {
        "2025-12-23".into()
    }
    fn local_ms(&self, _: &str, _: &str) -> f64 {
        1_766_500_000_000.0
    }
    fn local_time(&self, _: f64) -> String {
        "14:26".into()
    }
}

#[test]
fn a_null_is_the_fields_empty_value_on_every_device_and_nothing_is_written_for_it() {
    for (name, other) in table() {
        let (srv, a) = setup();
        let (l, k, t) = one_task(&srv, &a);
        edit(&a, &t, json!({name: other}));
        sync(&a);
        assert_eq!(value(&a, &t, name), other);
        put_null(&srv, &a, (&l, &k, &t), &[name]);
        let before = all_rows(&srv);
        let b = device(&srv);
        for e in [&a, &b] {
            sync(e);
            assert_eq!(value(e, &t, name), empty(name), "{name}");
            assert_eq!(value(e, &t, "title"), "v1", "{name}");
            clean(e);
        }
        assert_eq!(all_rows(&srv), before, "{name}: read, not written");
        // The next change of the task takes it along.
        edit(&b, &t, json!({"title": "v2"}));
        sync(&b);
        let now = there(&srv, &l, &t, &k);
        assert_eq!(now["fields"][name], empty(name), "{name}");
        sync(&a);
        assert_eq!(payload(&a, &t), payload(&b, &t), "{name}");
        settled(&srv, &[&a, &b]);
        clean(&a);
        clean(&b);
    }
}

#[test]
fn a_waiting_version_opens_by_itself_and_what_was_written_here_goes_out() {
    let stops: [fn(&Eng, &str); 3] = [
        |_, _| {},
        // The app closes before the merge, or while it's written.
        |e, _| e.shell.fails_at.set(1),
        |e, t| *e.storage.refuses.borrow_mut() = Some(t.to_owned()),
    ];
    for (name, _) in table() {
        for (i, stop) in stops.iter().enumerate() {
            let (srv, a) = setup();
            let (l, k, t) = one_task(&srv, &a);
            let field = if name == "body" { "title" } else { "body" };
            edit(&a, &t, json!({field: "written offline"}));
            put_null(&srv, &a, (&l, &k, &t), &[name]);
            left_waiting(&srv, &a, &l, &t, false);
            stop(&a, &t);
            assert_eq!(run(a.sync()).is_err(), i > 0, "{name} {i}");
            a.storage.refuses.borrow_mut().take();
            let a = restarted(&srv, a);
            sync(&a);
            assert_eq!(value(&a, &t, field), "written offline", "{name} {i}");
            assert_eq!(value(&a, &t, name), empty(name), "{name} {i}");
            let sent = there(&srv, &l, &t, &k);
            assert_eq!(sent["fields"][field], "written offline", "{name} {i}");
            assert!(!has_null_for_empty(&sent), "{name} {i}");
            let b = device(&srv);
            sync(&b);
            assert_eq!(payload(&a, &t), payload(&b, &t), "{name} {i}");
            settled(&srv, &[&a, &b]);
            for e in [&a, &b] {
                clean(e);
                assert_eq!(tasks(e), 1, "{name} {i}");
            }
        }
    }
}

#[test]
fn a_task_a_device_had_waiting_is_there_after_its_next_sync() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let names: Vec<&str> = table().into_iter().map(|(n, _)| n).collect();
    put_null(&srv, &a, (&l, &k, &t), &names);
    left_waiting(&srv, &a, &l, &t, true);
    let before = all_rows(&srv);
    let a = restarted(&srv, a);
    sync(&a);
    assert_eq!(value(&a, &t, "title"), "v1");
    for name in names {
        assert_eq!(value(&a, &t, name), empty(name));
    }
    clean(&a);
    assert_eq!(all_rows(&srv), before);
}

#[test]
fn of_a_null_and_a_value_the_later_one_stays() {
    for (name, other) in table() {
        // Texts and sets are merged by what changed in them, not by their times alone.
        let merged = matches!(name, "body" | "tags");
        for value_is_later in [true, false] {
            let (srv, a) = setup();
            let (l, k, t) = one_task(&srv, &a);
            let first = a.now();
            if !value_is_later {
                edit(&a, &t, json!({name: other}));
            }
            let at = if value_is_later { first } else { a.now() };
            if value_is_later {
                edit(&a, &t, json!({name: other}));
            }
            put(
                &srv,
                &l,
                &t,
                &k,
                &with_null(there(&srv, &l, &t, &k), &[name], &at),
            );
            sync(&a);
            let b = device(&srv);
            sync(&b);
            if value_is_later {
                assert_eq!(value(&a, &t, name), other, "{name}");
            } else if !merged {
                assert_eq!(value(&a, &t, name), empty(name), "{name}");
            }
            assert_eq!(payload(&a, &t), payload(&b, &t), "{name}");
            settled(&srv, &[&a, &b]);
            clean(&a);
            clean(&b);
        }
    }
}

/// A stored change that says null, not synced yet, merges with an earlier text as an empty one does.
#[test]
fn a_null_stored_here_merges_with_an_earlier_text_as_an_empty_one_does() {
    // What both had: no text, an empty one, a text.
    for had in [None, Some(""), Some("one line")] {
        let merged = [Value::Null, json!("")].map(|stored| {
            let (srv, a) = setup();
            let (l, k, t) = one_task(&srv, &a);
            if let Some(had) = had {
                edit(&a, &t, json!({"body": had}));
                sync(&a);
            }
            let mut other = there(&srv, &l, &t, &k);
            other["fields"]["body"] = json!("one line\nfrom elsewhere");
            other.entry("ts").or_insert(json!({}))["body"] = json!(a.now());
            put(&srv, &l, &t, &k, &other);
            {
                let mut here = with_null(payload(&a, &t).unwrap(), &["body"], &a.now());
                here["fields"]["body"] = stored.clone();
                assert!(time_of(&here, "body") > time_of(&other, "body"));
                let mut all = a.storage.r.borrow_mut();
                let r = all.get_mut(&t).unwrap();
                (r.payload, r.dirty, r.rev) = (Some(here), true, r.rev + 1);
                let synced = r.synced.as_mut().unwrap();
                if had == Some("") {
                    synced["fields"]["body"] = stored;
                }
            }
            let a = restarted(&srv, a);
            sync(&a);
            let b = device(&srv);
            sync(&b);
            assert_eq!(payload(&a, &t), payload(&b, &t), "{had:?}");
            settled(&srv, &[&a, &b]);
            for e in [&a, &b] {
                clean(e);
                assert_eq!(tasks(e), 1, "{had:?}");
            }
            assert!(!has_null_for_empty(&there(&srv, &l, &t, &k)), "{had:?}");
            value(&a, &t, "body")
        });
        assert_eq!(merged[0], merged[1], "{had:?}");
        assert!(merged[0].is_string(), "{had:?}");
    }
}

/// The server took a version whose answer never came: what's written here since was written on it.
#[test]
fn a_version_sent_with_a_null_is_known_again() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    edit(&a, &t, json!({"body": "one line"}));
    sync(&a);
    let sent = with_null(payload(&a, &t).unwrap(), &["body"], &a.now());
    put(&srv, &l, &t, &k, &sent);
    let mut version = merge_base(&sent).unwrap();
    version["fields"]["body"] = Value::Null;
    {
        let mut all = a.storage.r.borrow_mut();
        let r = all.get_mut(&t).unwrap();
        (r.payload, r.dirty) = (Some(sent), true);
        r.sent = vec![Sent {
            push: uuid(7),
            version,
        }];
    }
    edit(&a, &t, json!({"body": "one line"}));
    sync(&a);
    assert_eq!(value(&a, &t, "body"), "one line");
    settled(&srv, &[&a]);
    clean(&a);
}

#[test]
fn a_repeating_task_moves_on_and_a_moved_one_goes_along() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let day = json!({"date": "2025-12-23", "time": null});
    let repeat = json!({"freq": "daily", "interval": 1});
    edit(&a, &t, json!({"start": day, "repeat": repeat}));
    sync(&a);
    let names = ["priority", "tags", "kind", "body", "evening", "reminders"];
    put_null(&srv, &a, (&l, &k, &t), &names);
    left_waiting(&srv, &a, &l, &t, false);
    sync(&a);
    #[expect(clippy::cast_precision_loss, reason = "a test's time")]
    let now = NOW as f64;
    let done = run(complete_item(&a, &t, now, false, &Utc)).unwrap();
    assert!(done.is_some());
    assert_ne!(value(&a, &t, "start")["date"], "2025-12-23");
    sync(&a);

    put_null(&srv, &a, (&l, &k, &t), &names);
    sync(&a);
    let (l2, k2) = list(&a, "L2");
    let copy = run(move_item(&a, &t, &l2, None)).unwrap();
    sync(&a);
    let b = device(&srv);
    sync(&b);
    for e in [&a, &b] {
        assert!(payload(e, &t).is_none());
        assert_eq!(value(e, &copy, "title"), "v1");
        assert_eq!(tasks(e), 2);
    }
    assert!(!has_null_for_empty(&there(&srv, &l2, &copy, &k2)));
    settled(&srv, &[&a, &b]);
    clean(&a);
    clean(&b);
}

/// The other device moved the task on while this one had changed it.
#[test]
fn a_task_moved_elsewhere_with_a_null_keeps_what_was_written_here() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    sync(&a);
    edit(&a, &t, json!({"body": "written offline"}));
    let copy = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    let copy = record(&a, "item", copy);
    let copy = with_null(copy, &["priority", "tags"], &a.now());
    let to = moved_record_id(&t, &l2).unwrap();
    put(&srv, &l2, &to, &k2, &copy);
    srv.borrow_mut().put(&l, &t, "", None);
    sync(&a);
    sync(&a);
    let b = device(&srv);
    sync(&b);
    for e in [&a, &b] {
        assert_eq!(value(e, &to, "body"), "written offline");
        assert_eq!(value(e, &to, "priority"), 0);
        assert_eq!(tasks(e), 1);
    }
    settled(&srv, &[&a, &b]);
    clean(&a);
}

#[test]
fn a_viewer_reads_it_and_writes_nothing() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    for waits in [false, true] {
        let names: Vec<&str> = table().into_iter().map(|(n, _)| n).collect();
        put_null(&srv, &a, (&l, &k, &t), &names);
        if waits {
            left_waiting(&srv, &a, &l, &t, false);
        }
        let before = all_rows(&srv);
        for _ in 0..3 {
            sync(&a);
        }
        for name in names {
            assert_eq!(value(&a, &t, name), empty(name));
        }
        assert_eq!(all_rows(&srv), before);
        clean(&a);
    }
}

#[test]
fn its_comment_and_subtask_are_there_too() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let c = comment(&a, &t, "first");
    let sub = task(&a, &l, json!({"title": "sub", "parent": t, "order": "a0"}));
    sync(&a);
    put_null(&srv, &a, (&l, &k, &t), &["priority", "kind"]);
    put_null(&srv, &a, (&l, &k, &sub), &["tags"]);
    let b = device(&srv);
    sync(&b);
    let c2 = comment(&b, &t, "second");
    edit(&b, &sub, json!({"title": "sub 2"}));
    sync(&b);
    sync(&a);
    for e in [&a, &b] {
        assert_eq!(value(e, &c, "body"), "first");
        assert_eq!(value(e, &c2, "item"), json!(t));
        assert_eq!(value(e, &sub, "title"), "sub 2");
        assert_eq!(value(e, &sub, "parent"), json!(t));
        clean(e);
    }
    settled(&srv, &[&a, &b]);
}

/// A template with null in what it holds of its list and its task.
fn template(e: &Eng) -> Obj {
    let fields = json!({"title": "x", "order": "a0", "priority": null, "tags": null});
    let content = json!({"layout": "list", "description": null, "sections": [],
        "tasks": [{"id": uuid(9), "fields": fields}], "base": "2025-12-23"});
    record(
        e,
        "template",
        json!({"name": "T", "order": "a0", "content": content}),
    )
}
fn template_is_read(e: &Eng, id: &str) {
    let content = value(e, id, "content");
    assert_eq!(content["description"], "");
    assert_eq!(content["tasks"][0]["fields"]["priority"], 0);
    assert_eq!(content["tasks"][0]["fields"]["tags"], json!([]));
}

/// A list's description, and what a template holds of a list and its tasks.
#[test]
fn a_list_and_a_template_are_read_the_same_way() {
    let (srv, a) = setup();
    let (l, k, _) = one_task(&srv, &a);
    let named = with_null(there(&srv, &l, &l, &k), &["description"], &a.now());
    put(&srv, &l, &l, &k, &named);
    put(&srv, &me(), &uuid(8), &MASTER, &template(&a));
    let before = all_rows(&srv);
    let b = device(&srv);
    for e in [&a, &b] {
        sync(e);
        assert_eq!(value(e, &l, "name"), "L");
        assert_eq!(value(e, &l, "description"), "");
        template_is_read(e, &uuid(8));
        clean(e);
    }
    settled(&srv, &[&a, &b]);
    assert_eq!(all_rows(&srv), before);
}

#[test]
fn a_backup_with_it_is_made_and_restored() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let names: Vec<&str> = table().into_iter().map(|(n, _)| n).collect();
    put_null(&srv, &a, (&l, &k, &t), &names);
    let null = there(&srv, &l, &t, &k);
    let template = template(&a);
    put(&srv, &me(), &uuid(8), &MASTER, &template);
    let info = BackupInfo {
        user_id: me(),
        spaces: IndexMap::new(),
    };
    let restore = |on: &Eng, records: &[BackupRecord]| {
        run(on.restore_backup(records, &info, &RestoreOptions::default())).unwrap()
    };
    sync(&a);
    // Made while the version waits, after it was read, and by an app that had the null itself.
    left_waiting(&srv, &a, &l, &t, true);
    let waiting = run(a.backup_records()).unwrap().records;
    sync(&a);
    let read = run(a.backup_records()).unwrap().records;
    let mut old = read.clone();
    let of_task = old.iter_mut().find(|r| r.id == t).unwrap();
    of_task.ciphertext = seal(&l, &t, &k, &null);
    let of_template = old.iter_mut().find(|r| r.id == uuid(8)).unwrap();
    of_template.ciphertext = seal(&me(), &uuid(8), &MASTER, &template);
    for records in [waiting, read, old] {
        // Over the same task, and on a new account's device.
        let done = restore(&a, &records);
        assert_eq!((done.restored, done.skipped), (0, 0));
        sync(&a);
        clean(&a);
        let (fresh, b) = setup();
        assert_eq!(restore(&b, &records).skipped, 0);
        sync(&b);
        sync(&b);
        assert_eq!(value(&b, &t, "title"), "v1");
        assert!(!has_null_for_empty(&there(&fresh, &l, &t, &k)));
        let c = device(&fresh);
        sync(&c);
        template_is_read(&b, &uuid(8));
        template_is_read(&c, &uuid(8));
        for name in &names {
            assert_eq!(value(&b, &t, name), empty(name));
            assert_eq!(value(&c, &t, name), empty(name));
        }
        settled(&fresh, &[&b, &c]);
        clean(&b);
        clean(&c);
    }
    settled(&srv, &[&a]);
}

/// What the store and the kept drafts of an app before this one hold.
#[test]
fn a_null_stored_here_is_read_the_same_way() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    edit(&a, &t, json!({"priority": 2}));
    sync(&a);
    let null = with_null(there(&srv, &l, &t, &k), &["priority", "kind"], &a.now());
    put(&srv, &l, &t, &k, &null);
    {
        let mut all = a.storage.r.borrow_mut();
        let r = all.get_mut(&t).unwrap();
        r.payload = Some(null.clone());
        r.dirty = true;
    }
    assert_eq!(value(&a, &t, "priority"), 0);
    let a = restarted(&srv, a);
    sync(&a);
    sync(&a);
    assert_eq!(value(&a, &t, "priority"), 0);
    settled(&srv, &[&a]);
    clean(&a);

    // Kept as a draft, then restored.
    a.storage.r.borrow_mut().get_mut(&t).unwrap().dirty = true;
    srv.borrow_mut().put(&l, &t, "", None);
    sync(&a);
    let kept = a.storage.m.borrow()["rescued"].clone();
    let mut kept: Value = serde_json::from_str(&kept).unwrap();
    kept[0]["payload"]["fields"]["priority"] = Value::Null;
    (a.storage.m.borrow_mut()).insert("rescued".into(), kept.to_string());
    assert_eq!(drafts(&a)[0].payload["fields"]["priority"], 0);
    run(restore_draft(&a, &t, &l, "2025-12-23T10:00:00.000Z")).unwrap();
    sync(&a);
    assert_eq!(tasks(&a), 1);
    assert!(!on_server(&srv, &l, &k).contains("\"priority\":null"));
    settled(&srv, &[&a]);
}

/// An app before this one: it has null itself, and of two values of one time takes the one whose
/// JSON sorts last, which null does before every empty value.
struct Old<'a> {
    srv: &'a Rc<RefCell<Srv>>,
    at: (&'a str, &'a [u8], &'a str),
    fields: BTreeMap<String, (String, Value)>,
    seq: u64,
    dirty: bool,
    pushes: u32,
}
impl Old<'_> {
    fn write(&mut self, t: String, name: &str, v: Value) {
        self.fields.insert(name.into(), (t, v));
        self.dirty = true;
    }
    fn sync(&mut self) {
        let (l, k, t) = self.at;
        let seq = seq_of(self.srv, l, t);
        if seq != self.seq {
            let p = there(self.srv, l, t, k);
            let theirs = p["fields"].as_object().unwrap().iter();
            let theirs: BTreeMap<String, (String, Value)> = theirs
                .map(|(n, v)| (n.clone(), (time_of(&p, n), v.clone())))
                .collect();
            for (name, their) in &theirs {
                let rank = |v: &(String, Value)| (v.0.clone(), canonical_json(&v.1));
                let ours = self.fields.get(name);
                if ours.is_none_or(|o| rank(o) < rank(their)) {
                    self.fields.insert(name.clone(), their.clone());
                }
            }
            self.dirty = self.fields != theirs;
            self.seq = seq;
        }
        if self.dirty {
            let all = self.fields.iter();
            let fields: Obj = all.clone().map(|(n, v)| (n.clone(), v.1.clone())).collect();
            let ts: Obj = all.map(|(n, v)| (n.clone(), json!(v.0))).collect();
            let newest = self.fields.values().map(|v| v.0.clone()).max();
            let schema = ensydo_types::payload::PAYLOAD_SCHEMA;
            let p = json!({"type": "item", "schema": schema, "t": newest, "ts": ts,
                "fields": fields});
            put(self.srv, l, t, k, &obj(p));
            self.seq = seq_of(self.srv, l, t);
            self.dirty = false;
            self.pushes += 1;
        }
    }
}

#[test]
fn an_app_that_keeps_the_null_and_this_one_agree_after_one_answer() {
    for (name, other) in table() {
        for old_first in [true, false] {
            for reads_first in [true, false] {
                let (srv, a) = setup();
                let (l, k, t) = one_task(&srv, &a);
                edit(&a, &t, json!({name: other}));
                sync(&a);
                let mut old = Old {
                    srv: &srv,
                    at: (&l, &k, &t),
                    fields: BTreeMap::new(),
                    seq: 0,
                    dirty: false,
                    pushes: 0,
                };
                old.sync();
                old.write(a.now(), name, Value::Null);
                old.sync();
                assert_eq!(old.pushes, 1);
                if reads_first {
                    sync(&a);
                }
                // Both change something else.
                edit(&a, &t, json!({"title": "v2"}));
                old.write(a.now(), "duration", json!(30));
                let mut written = 0;
                for _ in 0..5 {
                    if old_first {
                        old.sync();
                    }
                    let before = seq_of(&srv, &l, &t);
                    sync(&a);
                    written += u32::from(seq_of(&srv, &l, &t) != before);
                    if !old_first {
                        old.sync();
                    }
                }
                let at = format!("{name}, old first {old_first}, reads first {reads_first}");
                // Its null, its edit with the answer or after it; here only the edit.
                assert!(old.pushes <= 3, "{at}: {} pushes", old.pushes);
                assert_eq!(written, 1, "{at}");
                assert!(!old.dirty, "{at}");
                clean(&a);
                let b = device(&srv);
                sync(&b);
                for e in [&a, &b] {
                    assert_eq!(value(e, &t, "title"), "v2", "{at}");
                    assert_eq!(value(e, &t, "duration"), 30, "{at}");
                    assert_eq!(value(e, &t, name), empty(name), "{at}");
                }
                assert_eq!(old.fields["title"].1, "v2", "{at}");
                assert_eq!(old.fields[name].1, Value::Null, "{at}");
                let rows = all_rows(&srv);
                sync(&a);
                old.sync();
                sync(&b);
                old.sync();
                assert_eq!(all_rows(&srv), rows, "{at}");
            }
        }
    }
}

/// Values set and undone on three devices, one of which sends null for each empty value.
#[test]
fn random_values_and_undos_end_the_same_everywhere() {
    for seed in 1..=60 {
        RNG.set(seed);
        let mut roll = seed;
        let mut below = |n: usize| {
            roll = roll.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            usize::try_from(roll >> 33).unwrap() % n
        };
        let (srv, a) = setup();
        let (l, k) = list(&a, "L");
        let ids = ["one", "two"].map(|n| task(&a, &l, json!({"title": n, "order": "a0"})));
        sync(&a);
        let nulls: BTreeMap<String, Vec<u8>> = [(l.clone(), k.clone())].into();
        let mut devices = [a, over(&srv, Mem::default(), nulls), device(&srv)];
        devices.iter().for_each(sync);
        let table = table();
        // The last value of each field, by its time, and what an Undo on a device puts back.
        let mut want: BTreeMap<(String, &str), (String, Value)> = BTreeMap::new();
        let mut undo: [Vec<(String, &str, Value)>; 3] = Default::default();
        for step in 0..80 {
            let d = below(3);
            let e = &devices[d];
            let id = ids[below(2)].clone();
            let (name, v) = &table[below(table.len())];
            let write = match below(10) {
                0..=3 => {
                    undo[d].push((id.clone(), *name, value(e, &id, name)));
                    Some((id, *name, v.clone()))
                }
                4..=5 => undo[d].pop(),
                6 => Some((id, "title", json!(format!("step {step}")))),
                7 => {
                    let (storage, net) = (Mem::default(), e.storage.r.borrow().clone());
                    *storage.r.borrow_mut() = net;
                    *storage.m.borrow_mut() = e.storage.m.borrow().clone();
                    let nulls = match d {
                        1 => [(l.clone(), k.clone())].into(),
                        _ => BTreeMap::new(),
                    };
                    devices[d] = over(&srv, storage, nulls);
                    None
                }
                _ => {
                    sync(e);
                    None
                }
            };
            let Some((id, name, v)) = write else {
                continue;
            };
            let e = &devices[d];
            edit(e, &id, json!({name: v}));
            let p = payload(e, &id).unwrap();
            if p["fields"].get(name).is_some() {
                let now = (time_of(&p, name), p["fields"][name].clone());
                let last = want.entry((id, name)).or_insert_with(|| now.clone());
                if last.0 < now.0 {
                    *last = now;
                }
            }
        }
        for _ in 0..3 {
            devices.iter().for_each(sync);
        }
        for ((id, name), (_, v)) in &want {
            for e in &devices {
                // Texts and sets take from both sides.
                if !matches!(*name, "body" | "tags") {
                    assert_eq!(&value(e, id, name), v, "seed {seed}: {name}");
                }
            }
        }
        for e in &devices {
            clean(e);
            assert_eq!(tasks(e), 2, "seed {seed}");
            for id in &ids {
                for (name, _) in &table {
                    let here = read_as(e, id, name);
                    assert_eq!(here, read_as(&devices[0], id, name), "seed {seed}: {name}");
                }
            }
        }
        let [a, b, c] = &devices;
        settled(&srv, &[a, b, c]);
    }
}
