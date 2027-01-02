//! What a push, a pull and a forget may touch, against a real database: who may write, purge and
//! delete what in which list, and that every other record, list and person stays as it was. The
//! wire format, the rate limits and the event stream are tests/routes.rs' and tests/limits.rs';
//! two whole apps syncing are `ensydo-sync-e2e`'s.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::collections::BTreeSet;

use ensydo_server::auth::new_token;
use ensydo_server::db;
use ensydo_server::sync::{RecordQuota, SyncError, forget, members_of, pull, push, shares_tag};
use ensydo_types::js::Record;
use ensydo_types::protocol::{
    ForgetRecord, ForgetRequest, ForgetResponse, PullResponse, Purge, PurgedRecord, PushRecord,
    PushRequest, PushResponse, ServerRecord, SpaceInfo,
};
use http::StatusCode;
use uuid::Uuid;

#[path = "common/bystanders.rs"]
mod bystanders;

#[expect(
    clippy::disallowed_methods,
    reason = "tests read where their database is"
)]
fn admin_url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL").ok();
    // On CI they must run: without a database they'd pass there doing nothing.
    assert!(
        url.is_some() || std::env::var("CI").as_deref() != Ok("true"),
        "TEST_DATABASE_URL is unset on CI (CI=true): the database tests would be skipped"
    );
    url
}

async fn admin_exec(admin: &str, sql: &str) {
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client.batch_execute(sql).await.unwrap();
}

async fn fresh_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_sync_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    admin_exec(admin, &format!("create database {name}")).await;
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    (url, name)
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (url, name) = fresh_db(&admin).await;
            let run: &dyn Fn(World) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()>>> =
                &|w| Box::pin($body(w));
            let others = bystanders::Bystanders::move_in(&url).await;
            run(World::new(&url).await).await;
            others.are_untouched().await;
            admin_exec(
                &admin,
                &format!("drop database if exists {name} with (force)"),
            )
            .await;
        }
    };
}

/// The ID that stands for a name of up to six letters. `old:` before it makes it a derived ID of
/// the first generation, `keyed:` of the second.
fn id(name: &str) -> Uuid {
    let (version, variant, name) = match name.split_once(':') {
        Some(("old", name)) => (0x80, 0x90, name),
        Some(("keyed", name)) => (0x80, 0xe0, name),
        _ => (0x40, 0x90, name),
    };
    let mut b = [0; 16];
    for (to, from) in b.iter_mut().zip(name.bytes()) {
        *to = from;
    }
    b[6] = version;
    b[8] = variant;
    Uuid::from_bytes(b)
}

/// The name of an ID made by [`id`]; anything else as it is.
fn name(word: &str) -> String {
    let Ok(id) = Uuid::parse_str(word) else {
        return word.to_owned();
    };
    let b = id.as_bytes();
    let kind = match (b[6], b[8]) {
        (0x80, 0x90) => "old:",
        (0x80, 0xe0) => "keyed:",
        _ => "",
    };
    let letters = String::from_utf8_lossy(&b[..6]);
    format!("{kind}{}", letters.trim_end_matches('\0'))
}

fn sid(name: &str) -> String {
    id(name).to_string()
}

/// A record written as `text` over version `base`, with its space's own key.
fn put(space: &str, record: &str, text: &str, base: u64) -> PushRecord {
    let personal = ["ann", "bob", "vic", "eve"].contains(&space);
    PushRecord {
        space_id: sid(space),
        id: sid(record),
        key_id: if personal {
            "master".into()
        } else {
            format!("{}:1", id(space))
        },
        ciphertext: text.into(),
        base_seq: base,
        create_only: None,
        trashed: None,
        trashed_anew: None,
    }
}

fn purge(space: &str, record: &str, base: Option<u64>) -> Purge {
    Purge {
        space_id: sid(space),
        id: sid(record),
        base_seq: base,
    }
}

fn a_push(records: Vec<PushRecord>, purges: Vec<Purge>, lists: &[&str]) -> PushRequest {
    PushRequest {
        push_id: None,
        protocol: None,
        records,
        purges,
        delete_spaces: lists.iter().map(|l| sid(l)).collect(),
    }
}

/// `space record seq text` of each record.
fn shown(records: &[ServerRecord]) -> Vec<String> {
    let one = |r: &ServerRecord| {
        let text = String::from_utf8_lossy(&r.ciphertext);
        let trashed = if r.trashed == Some(true) {
            " in the trash"
        } else {
            ""
        };
        format!(
            "{} {} {} {text}{trashed}",
            name(&r.space_id),
            name(&r.id),
            r.seq
        )
    };
    records.iter().map(one).collect()
}

fn gone(records: &[PurgedRecord]) -> Vec<String> {
    let one = |r: &PurgedRecord| format!("{} {} {}", name(&r.space_id), name(&r.id), r.seq);
    records.iter().map(one).collect()
}

fn names(ids: &[String]) -> Vec<String> {
    ids.iter().map(|id| name(id)).collect()
}

const NOTHING: [&str; 0] = [];
const LISTS: u64 = 1000;

struct World {
    db: deadpool_postgres::Object,
}

impl World {
    async fn new(url: &str) -> World {
        let pool = db::connect(url).unwrap();
        let w = World {
            db: pool.get().await.unwrap(),
        };
        w.reset().await;
        w
    }

    /// Ann owns `trip` and `shop`, where Bob edits and Vic only looks; Bob owns `den`, where Ann
    /// edits. Eve has a list of her own, `eves`, and nothing to do with them. Each list has a
    /// record under its own ID. `milk` is in both of Ann's lists, at the same version.
    async fn reset(&self) {
        let mut sql = "delete from spaces where id::text not like 'b0b0b0b0%';
             delete from users where id::text not like 'b0b0b0b0%'; begin;"
            .to_owned();
        for user in ["ann", "bob", "vic", "eve"] {
            let id = id(user);
            sql += &format!(
                "insert into users (id, email_hmac, email_verified)
                   values ('{id}', sha256('{user}'), true);
                 insert into user_keys (user_id, public_key, kem_public_key, kem_at, created_at)
                   values ('{id}', 'key of {user}', 'kem of {user}', now() - interval '9 days',
                     now() - interval '9 days');
                 insert into spaces (id, kind) values ('{id}', 'personal') on conflict do nothing;
                 insert into space_members (space_id, user_id, role)
                   values ('{id}', '{id}', 'owner') on conflict do nothing;"
            );
        }
        for (list, members) in [
            ("trip", vec!["ann", "bob", "vic"]),
            ("shop", vec!["ann", "bob", "vic"]),
            ("den", vec!["bob", "ann"]),
            ("eves", vec!["eve"]),
        ] {
            sql += &format!(
                "insert into spaces (id, kind) values ('{}', 'list');",
                id(list)
            );
            for (user, role) in members.iter().zip(["owner", "editor", "viewer"]) {
                sql += &format!(
                    "insert into space_members (space_id, user_id, role)
                       values ('{}', '{}', '{role}');",
                    id(list),
                    id(user)
                );
            }
        }
        for (space, records) in [
            ("trip", vec!["trip", "milk", "old", "gone"]),
            ("shop", vec!["shop", "milk", "eggs"]),
            ("den", vec!["den", "bed"]),
            ("eves", vec!["eves"]),
            ("ann", vec!["key", "note", "old:who", "keyed:who"]),
            ("bob", vec!["key", "note", "old:who"]),
        ] {
            for (at, record) in records.iter().enumerate() {
                let key = put(space, record, "", 0).key_id;
                sql += &format!(
                    "insert into records (space_id, id, seq, key_id, ciphertext, fixed, trashed_at)
                       select '{}', '{}', {}, case when live then '{key}' end,
                         case when live then '{record} of {space}'::bytea end, {},
                         case when {} then timestamptz '2026-01-01' end
                       from (select {} as live) x;",
                    id(space),
                    id(record),
                    at + 1,
                    *record == "key",
                    *record == "old",
                    *record != "gone",
                );
            }
            sql += &format!(
                "update spaces set seq = {} where id = '{}';",
                records.len(),
                id(space)
            );
        }
        self.sql(&(sql + "commit;")).await;
    }

    async fn sql(&self, sql: &str) {
        self.db.batch_execute(sql).await.unwrap();
    }

    /// Everything about the lists and what's in them, a line each.
    async fn lines(&self) -> Vec<String> {
        let rows = self
            .db
            .query(
                "select concat_ws(' ', space_id, id, seq,
                     coalesce(convert_from(ciphertext, 'UTF8'), 'purged'),
                     case when trashed_at < now() - interval '1 day' then '(trashed long ago)'
                       when trashed_at is not null then '(just trashed)' end,
                     case when fixed then '(fixed)' end, case when shadowed then '(shadowed)' end)
                   from records
                 union all select concat_ws(' ', 'people:', space_id, user_id, role)
                   from space_members
                 union all select concat_ws(' ', 'list:', id, 'at', seq,
                     case when deleted_at is not null then 'deleted' end) from spaces",
                &[],
            )
            .await
            .unwrap();
        let named = |line: String| line.split(' ').map(name).collect::<Vec<_>>().join(" ");
        let mut lines: Vec<_> = rows.iter().map(|r| named(r.get(0))).collect();
        lines.sort();
        lines
    }

    /// What `done` changed: lines gone (`-`) and new ones (`+`).
    async fn changed_since(&self, before: Vec<String>) -> Vec<String> {
        let mut after = self.lines().await;
        let mut changes = Vec::new();
        for line in before {
            match after.iter().position(|l| *l == line) {
                Some(at) => drop(after.remove(at)),
                None => changes.push(format!("- {line}")),
            }
        }
        changes.extend(after.into_iter().map(|l| format!("+ {l}")));
        changes
    }

    async fn push_with(
        &mut self,
        user: &str,
        req: PushRequest,
        quota: &RecordQuota,
        lists: u64,
    ) -> Result<PushResponse, SyncError> {
        let res = push(&mut self.db, id(user), None, &req, quota, lists)
            .await
            .map(|done| done.res);
        bystanders::stay_unseen("push", &format!("{res:?}"));
        res
    }

    /// Pushes, and says what that changed.
    async fn push(&mut self, user: &str, req: PushRequest) -> (PushResponse, Vec<String>) {
        let before = self.lines().await;
        let quota = RecordQuota::default();
        let res = self.push_with(user, req, &quota, LISTS).await.unwrap();
        (res, self.changed_since(before).await)
    }

    /// Pushes what is refused whole: nothing of it is written.
    async fn refused(&mut self, user: &str, req: PushRequest) -> (StatusCode, String) {
        let before = self.lines().await;
        let quota = RecordQuota::default();
        let refused = match self.push_with(user, req, &quota, LISTS).await {
            Err(SyncError::Rejected { status, message }) => (status, message),
            other => panic!("not refused: {other:?}"),
        };
        assert_eq!(self.changed_since(before).await, NOTHING);
        let words: Vec<_> = refused.1.split(' ').map(name).collect();
        (refused.0, words.join(" "))
    }

    async fn pull(&self, user: &str, cursors: &[(&str, u64)], epoch: Option<&str>) -> PullResponse {
        let since = Record(cursors.iter().map(|(l, seq)| (sid(l), *seq)).collect());
        let res = pull(&**self.db, id(user), &since, epoch, true)
            .await
            .unwrap();
        bystanders::stay_unseen("pull", &format!("{res:?}"));
        res
    }

    async fn forget(
        &mut self,
        user: &str,
        records: &[(&str, &str, u64)],
        tombstones: Option<u64>,
    ) -> (ForgetResponse, Vec<String>) {
        let before = self.lines().await;
        let req = ForgetRequest {
            protocol: None,
            records: records
                .iter()
                .map(|(space, record, seq)| ForgetRecord {
                    space_id: sid(space),
                    id: sid(record),
                    seq: *seq,
                })
                .collect(),
            tombstones,
        };
        let res = forget(&mut self.db, id(user), &req).await.unwrap();
        bystanders::stay_unseen("forget", &format!("{res:?}"));
        (res, self.changed_since(before).await)
    }

    async fn space(&self, user: &str, space: &str) -> SpaceInfo {
        let spaces = self.pull(user, &[], None).await.spaces;
        spaces.into_iter().find(|s| s.id == sid(space)).unwrap()
    }
}

with_db!(only_owners_and_editors_write, async |mut w: World| {
    for user in ["ann", "bob"] {
        w.reset().await;
        let edit = a_push(vec![put("trip", "milk", "oat milk", 2)], vec![], &[]);
        let (res, changed) = w.push(user, edit).await;
        assert_eq!(res.accepted[0].seq, 5);
        assert_eq!(
            changed,
            [
                "- list: trip at 4",
                "- trip milk 2 milk of trip",
                "+ list: trip at 5",
                "+ trip milk 5 oat milk",
            ]
        );
        let new = a_push(vec![put("trip", "tent", "tent", 0)], vec![], &[]);
        assert_eq!(
            w.push(user, new).await.1,
            [
                "- list: trip at 5",
                "+ list: trip at 6",
                "+ trip tent 6 tent"
            ]
        );
    }
    // Someone who only looks, a stranger, and into somebody's personal space; what they may write
    // in the same push isn't written either.
    for (user, space, own) in [
        ("vic", "trip", "vic"),
        ("eve", "trip", "eves"),
        ("eve", "ann", "eves"),
        ("bob", "ann", "trip"),
    ] {
        let records = vec![put(own, "tent", "tent", 0), put(space, "milk", "mine", 2)];
        assert_eq!(
            w.refused(user, a_push(records, vec![], &[])).await,
            (
                StatusCode::FORBIDDEN,
                format!("No write access to space {space}")
            )
        );
    }
    // Each space has its own key: another list's would make a record nobody can open.
    for (space, key) in [
        ("trip", format!("{}:1", id("shop"))),
        ("trip", "master".into()),
        ("trip", id("trip").to_string()),
        ("ann", format!("{}:1", id("ann"))),
    ] {
        let mut record = put(space, "tent", "tent", 0);
        record.key_id = key;
        let (status, why) = w.refused("ann", a_push(vec![record], vec![], &[])).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{why}");
    }
    // IDs the server could work out are gone from personal spaces for good.
    for record in ["old:new", "keyed:new"] {
        let old = a_push(vec![put("ann", record, "x", 0)], vec![], &[]);
        let legacy = (StatusCode::BAD_REQUEST, "legacy_id".into());
        assert_eq!(w.refused("ann", old).await, legacy);
    }
    // Who hears of a change in a list: everyone in it, once.
    let told = members_of(&**w.db, &[id("trip"), id("den")]).await.unwrap();
    let told: BTreeSet<_> = names(&told).into_iter().collect();
    assert_eq!(
        told,
        BTreeSet::from(["ann", "bob", "vic"].map(str::to_owned))
    );
    assert!(members_of(&**w.db, &[]).await.unwrap().is_empty());
});

with_db!(
    a_write_over_a_newer_version_hands_that_back,
    async |mut w: World| {
        // Bob edits an older version of one record and the current one of another.
        let both = vec![
            put("trip", "milk", "bob's", 1),
            put("trip", "old", "bob's", 3),
            put("trip", "milk", "bob's again", 1),
        ];
        let (res, changed) = w.push("bob", a_push(both, vec![], &[])).await;
        assert_eq!(shown(&res.conflicts), ["trip milk 2 milk of trip"]);
        assert_eq!(res.accepted.len(), 1);
        assert_eq!(
            changed,
            [
                "- list: trip at 4",
                "- trip old 3 old of trip (trashed long ago)",
                "+ list: trip at 5",
                "+ trip old 5 bob's",
            ]
        );
        // A record made as a new one that's there already isn't written over.
        let new = a_push(vec![put("trip", "milk", "new", 0)], vec![], &[]);
        let (res, changed) = w.push("bob", new).await;
        assert_eq!(shown(&res.conflicts), ["trip milk 2 milk of trip"]);
        assert_eq!(changed, NOTHING);
        // Twice in one push, the second over the first.
        let twice = vec![
            put("trip", "milk", "one", 2),
            put("trip", "milk", "two", 6),
            put("trip", "milk", "three", 6),
        ];
        let (res, changed) = w.push("bob", a_push(twice, vec![], &[])).await;
        assert_eq!(res.accepted.len(), 2);
        assert_eq!(shown(&res.conflicts), ["trip milk 7 two"]);
        assert!(changed.contains(&"+ trip milk 7 two".into()), "{changed:?}");
        // A note of one's own is changed like any other.
        let note = a_push(vec![put("bob", "note", "new", 2)], vec![], &[]);
        let (res, changed) = w.push("bob", note).await;
        assert!(res.conflicts.is_empty(), "{res:?}");
        assert!(
            changed
                .iter()
                .any(|l| l.starts_with("+ bob note") && l.ends_with("new")),
            "{changed:?}"
        );
        // What was deleted for good doesn't come back.
        let back = a_push(vec![put("trip", "gone", "back", 4)], vec![], &[]);
        let (res, changed) = w.push("bob", back).await;
        assert_eq!(gone(&res.purged), ["trip gone 4"]);
        assert!(res.accepted.is_empty());
        assert_eq!(changed, NOTHING);
    }
);

with_db!(a_key_is_written_once, async |mut w: World| {
    let once = |space: &str, record: &str, base: u64| {
        let mut r = put(space, record, "another key", base);
        r.create_only = Some(true);
        a_push(vec![r], vec![], &[])
    };
    // Neither as a key nor as a plain record is it written over, whatever version is named.
    for push in [
        once("ann", "key", 0),
        once("ann", "key", 1),
        a_push(vec![put("ann", "key", "another key", 1)], vec![], &[]),
    ] {
        let (res, changed) = w.push("ann", push).await;
        assert_eq!(shown(&res.conflicts), ["ann key 1 key of ann"]);
        assert_eq!(changed, NOTHING);
    }
    // A plain record isn't made a key by writing over it.
    let (res, changed) = w.push("ann", once("ann", "note", 2)).await;
    assert_eq!(shown(&res.conflicts), ["ann note 2 note of ann"]);
    assert_eq!(changed, NOTHING);
    let (_, changed) = w.push("ann", once("ann", "key2", 0)).await;
    assert_eq!(
        changed,
        [
            "- list: ann at 4",
            "+ ann key2 5 another key (fixed)",
            "+ list: ann at 5"
        ]
    );
    // Nobody freezes a record of a shared list with it.
    let (_, changed) = w.push("bob", once("trip", "milk", 2)).await;
    assert!(
        changed.contains(&"+ trip milk 5 another key".into()),
        "{changed:?}"
    );
});

with_db!(the_trash_keeps_its_time, async |mut w: World| {
    let put = |record: &str, base: u64, trashed: Option<bool>, anew: Option<bool>| {
        let mut r = put("trip", record, "x", base);
        r.trashed = trashed;
        r.trashed_anew = anew;
        a_push(vec![r], vec![], &[])
    };
    let yes = Some(true);
    for (user, push, now) in [
        // Edited in the trash, its thirty days go on; trashed again, they start again.
        (
            "bob",
            put("old", 3, yes, None),
            "old 5 x (trashed long ago)",
        ),
        ("bob", put("old", 3, yes, yes), "old 5 x (just trashed)"),
        ("bob", put("old", 3, None, None), "old 5 x"),
        ("bob", put("milk", 2, yes, None), "milk 5 x (just trashed)"),
        // The list itself: only its owner puts it in the trash.
        ("ann", put("trip", 1, yes, None), "trip 5 x (just trashed)"),
        ("bob", put("trip", 1, yes, None), "trip 5 x"),
        ("bob", put("trip", 1, yes, yes), "trip 5 x"),
    ] {
        w.reset().await;
        let (_, changed) = w.push(user, push).await;
        assert_eq!(changed.len(), 4, "{changed:?}");
        assert!(changed.contains(&format!("+ trip {now}")), "{changed:?}");
    }
    // Trashed by its owner, an editor's change doesn't make that later.
    w.reset().await;
    w.sql(&format!(
        "update records set trashed_at = '2026-01-01' where id = '{}'",
        id("trip")
    ))
    .await;
    let (_, changed) = w.push("bob", put("trip", 1, yes, yes)).await;
    assert!(
        changed.contains(&"+ trip trip 5 x (trashed long ago)".into()),
        "{changed:?}"
    );
});

with_db!(a_purge_takes_one_record, async |mut w: World| {
    let trip =
        |record: &str, base: Option<u64>| a_push(vec![], vec![purge("trip", record, base)], &[]);
    for (user, push, was) in [
        ("ann", trip("milk", None), "milk 2 milk of trip"),
        ("bob", trip("milk", Some(2)), "milk 2 milk of trip"),
        (
            "bob",
            trip("old", None),
            "old 3 old of trip (trashed long ago)",
        ),
        ("ann", trip("trip", None), "trip 1 trip of trip"),
    ] {
        w.reset().await;
        let (res, changed) = w.push(user, push).await;
        let record = was.split(' ').next().unwrap();
        assert_eq!(gone(&res.purged), [format!("trip {record} 5")]);
        assert_eq!(
            changed,
            [
                "- list: trip at 4".to_owned(),
                format!("- trip {was}"),
                "+ list: trip at 5".into(),
                format!("+ trip {record} 5 purged"),
            ]
        );
    }
    w.reset().await;
    let records = async |w: &mut World, user: &str, push: PushRequest| {
        let (res, changed) = w.push(user, push).await;
        let kept = |l: &String| !l.contains("list: ");
        (res, changed.into_iter().filter(kept).collect::<Vec<_>>())
    };
    // Edited since: it stays, and the newer version comes back, once.
    let mut stale = trip("milk", Some(1));
    stale.purges.push(purge("trip", "milk", Some(1)));
    let (res, changed) = records(&mut w, "bob", stale).await;
    assert_eq!(shown(&res.conflicts), ["trip milk 2 milk of trip"]);
    assert!(res.purged.is_empty());
    assert_eq!(changed, NOTHING);
    // Gone already, never there, or in a list that never was.
    for push in [
        trip("gone", None),
        trip("gone", Some(4)),
        trip("tent", Some(1)),
        a_push(vec![], vec![purge("nolist", "milk", None)], &[]),
    ] {
        let (res, changed) = records(&mut w, "bob", push).await;
        assert!(res.purged.is_empty() && res.conflicts.is_empty(), "{res:?}");
        assert_eq!(changed, NOTHING);
    }
    // Refused: from who only looks, from a stranger, and the list's own record from an editor
    // (that would be deleting the list). The rest of the push goes on.
    for (user, record) in [("vic", "milk"), ("eve", "milk"), ("bob", "trip")] {
        let (res, changed) = records(&mut w, user, trip(record, None)).await;
        assert_eq!(names(&res.refused.unwrap()), ["trip"]);
        assert_eq!(changed, NOTHING);
    }
    let mut some = trip("trip", None);
    some.purges.push(purge("shop", "eggs", None));
    let (res, changed) = records(&mut w, "bob", some).await;
    assert_eq!(names(&res.refused.unwrap()), ["trip"]);
    assert_eq!(
        changed,
        ["- shop eggs 3 eggs of shop", "+ shop eggs 4 purged"]
    );
    // In the personal space, an ID the server could work out goes without a trace.
    let old = a_push(vec![], vec![purge("ann", "old:who", None)], &[]);
    let (res, changed) = w.push("ann", old).await;
    assert_eq!(gone(&res.purged), ["ann old:who 3"]);
    assert_eq!(changed, ["- ann old:who 3 old:who of ann"]);
});

with_db!(only_its_owner_deletes_a_list, async |mut w: World| {
    let refused = async |w: &mut World, user: &str, list: &str| {
        let (res, changed) = w.push(user, a_push(vec![], vec![], &[list])).await;
        assert_eq!(names(&res.refused.unwrap()), [list]);
        assert!(res.deleted_spaces.is_empty());
        assert_eq!(changed, NOTHING);
    };
    for (user, list) in [
        ("bob", "trip"),
        ("vic", "trip"),
        ("eve", "trip"),
        ("ann", "den"),
    ] {
        refused(&mut w, user, list).await;
    }
    // Nobody's personal space, their own neither.
    refused(&mut w, "ann", "ann").await;
    refused(&mut w, "bob", "ann").await;

    // The list, all in it and its people; a write into it in the same push is dropped, one into
    // another list isn't.
    let records = vec![
        put("trip", "milk", "late", 2),
        put("shop", "milk", "oat", 2),
    ];
    let (res, changed) = w
        .push(
            "ann",
            a_push(records, vec![purge("trip", "old", None)], &["trip"]),
        )
        .await;
    assert_eq!(names(&res.deleted_spaces), ["trip"]);
    assert_eq!(res.accepted.len(), 1);
    assert_eq!(
        changed,
        [
            "- list: shop at 3",
            "- list: trip at 4",
            "- people: trip ann owner",
            "- people: trip bob editor",
            "- people: trip vic viewer",
            "- shop milk 2 milk of shop",
            "- trip gone 4 purged",
            "- trip milk 2 milk of trip",
            "- trip old 3 old of trip (trashed long ago)",
            "- trip trip 1 trip of trip",
            "+ list: shop at 4",
            "+ list: trip at 4 deleted",
            "+ shop milk 4 oat",
        ]
    );
    // Bob's phone, offline until now, learns it's gone and doesn't bring it back; deleting it
    // again, or one the server never had, is fine too.
    for push in [
        a_push(
            vec![put("trip", "milk", "late", 2)],
            vec![purge("trip", "old", None)],
            &[],
        ),
        a_push(vec![], vec![], &["trip"]),
    ] {
        let (res, changed) = w.push("bob", push).await;
        assert_eq!(names(&res.deleted_spaces), ["trip"]);
        assert_eq!(changed, NOTHING);
    }
    let (res, changed) = w.push("bob", a_push(vec![], vec![], &["nolist"])).await;
    assert_eq!(names(&res.deleted_spaces), ["nolist"]);
    assert_eq!(changed, NOTHING);
});

with_db!(a_new_list_is_its_maker_s, async |mut w: World| {
    let new = |list: &str| a_push(vec![put(list, list, "a list", 0)], vec![], &[]);
    let (_, changed) = w.push("vic", new("vics")).await;
    assert_eq!(
        changed,
        [
            "+ list: vics at 1",
            "+ people: vics vic owner",
            "+ vics vics 1 a list"
        ]
    );
    // As many as one may own: Ann has two. The one she's only an editor in, her personal space
    // and deleted ones don't count, and in the ones she has she goes on.
    let quota = RecordQuota::default();
    let before = w.lines().await;
    match w.push_with("ann", new("third"), &quota, 2).await {
        Err(SyncError::Rejected { status, message }) => assert_eq!(
            (status, message.as_str()),
            (StatusCode::PAYLOAD_TOO_LARGE, "too_many_lists")
        ),
        other => panic!("{other:?}"),
    }
    assert_eq!(w.changed_since(before).await, NOTHING);
    let known = a_push(vec![put("trip", "tent", "x", 0)], vec![], &[]);
    w.push_with("ann", known, &quota, 2).await.unwrap();
    let deleted = a_push(vec![], vec![], &["shop"]);
    w.push_with("ann", deleted, &quota, 2).await.unwrap();
    w.push_with("ann", new("third"), &quota, 2).await.unwrap();
    // An agent makes none, not even for its person.
    w.sql(&format!(
        "insert into users (id, owner_id) values ('{}', '{}')",
        id("bot"),
        id("ann")
    ))
    .await;
    let (status, _) = w.refused("bot", new("bots")).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
});

with_db!(
    nobody_hides_a_record_behind_a_copy_of_it,
    async |mut w: World| {
        w.push(
            "vic",
            a_push(vec![put("vics", "vics", "x", 0)], vec![], &[]),
        )
        .await;
        // Vic, who may only look at `milk`, can't put another one under its ID into a list; nor
        // where one was deleted.
        for record in ["milk", "gone"] {
            let copy = a_push(vec![put("vics", record, "vic's", 0)], vec![], &[]);
            let (res, changed) = w.push("vic", copy).await;
            assert!(
                res.accepted.is_empty() && res.conflicts.is_empty(),
                "{res:?}"
            );
            assert_eq!(changed, NOTHING);
        }
        // From a stranger or an editor it's kept, but nobody of the first list gets it.
        for (user, list, ids) in [
            ("eve", "eves", vec!["milk", "gone", "key", "tent"]),
            ("bob", "den", vec!["milk", "bag"]),
            // Vic only looks in other lists, but isn't in the one with the bed.
            ("vic", "vics", vec!["bed"]),
        ] {
            let copies = ids.iter().map(|r| put(list, r, "copy", 0)).collect();
            let (_, changed) = w.push(user, a_push(copies, vec![], &[])).await;
            let new: Vec<_> = changed.iter().filter(|l| l.contains("copy")).collect();
            assert_eq!(new.len(), ids.len(), "{new:?}");
            for line in new {
                assert_eq!(
                    line.contains("(shadowed)"),
                    line.contains(" milk ") || line.contains(" bed "),
                    "{line}"
                );
            }
        }
        // In one's own space an ID can be anything: nobody else sees it.
        let own = a_push(vec![put("eve", "milk", "copy", 0)], vec![], &[]);
        let (_, changed) = w.push("eve", own).await;
        assert!(changed.contains(&"+ eve milk 1 copy".into()), "{changed:?}");

        // Eve sees hers; Ann, who has the real one, doesn't see Bob's, until the real one is gone.
        let milk = async |w: &World, user: &str| -> Vec<String> {
            let all = shown(&w.pull(user, &[], None).await.records);
            all.into_iter().filter(|r| r.contains(" milk ")).collect()
        };
        assert_eq!(
            milk(&w, "eve").await,
            ["eve milk 1 copy", "eves milk 2 copy"]
        );
        let real = ["shop milk 2 milk of shop", "trip milk 2 milk of trip"];
        assert_eq!(milk(&w, "ann").await, real);
        let both = vec![purge("trip", "milk", None), purge("shop", "milk", None)];
        w.push("ann", a_push(vec![], both, &[])).await;
        assert_eq!(milk(&w, "ann").await, ["den milk 5 copy"]);
    }
);

with_db!(
    the_copy_comes_once_the_record_before_it_is_gone,
    async |mut w: World| {
        // Ann has read everything: what comes to her from here on is new to her.
        let news = async |w: &World, since: &[(&str, u64)]| -> Vec<String> {
            let all = shown(&w.pull("ann", since, None).await.records);
            all.into_iter().filter(|r| r.ends_with(" copy")).collect()
        };
        let copy = put("den", "milk", "copy", 0);
        w.push("bob", a_push(vec![copy], vec![], &[])).await;
        let read = [("den", 3)];
        assert_eq!(news(&w, &[]).await, Vec::<String>::new());

        // Someone who may not delete the one before it moves nothing.
        let (_, changed) = w
            .push(
                "vic",
                a_push(vec![], vec![purge("trip", "milk", None)], &[]),
            )
            .await;
        assert_eq!(changed, NOTHING);
        // Nor does a deletion that's refused: the task changed since, or the list isn't theirs.
        for (purges, lists) in [
            (vec![purge("trip", "milk", Some(0))], &[][..]),
            (vec![], &["trip"][..]),
        ] {
            let before = w.lines().await;
            let (req, quota) = (a_push(vec![], purges, lists), RecordQuota::default());
            let done = push(&mut w.db, id("bob"), None, &req, &quota, LISTS).await;
            let done = done.unwrap();
            assert!(
                done.raised.is_empty() && done.res.purged.is_empty(),
                "{done:?}"
            );
            let changed = w.changed_since(before).await;
            assert!(!changed.iter().any(|l| l.contains("den")), "{changed:?}");
        }
        // Eve is in none of these lists: a copy in hers was never held back from anyone.
        w.sql(&format!(
            "insert into records (space_id, id, key_id, seq, ciphertext, shadowed)
               values ('{0}', '{1}', 'k', 2, 'copy', true);
             update spaces set seq = 2 where id = '{0}'",
            id("eves"),
            id("milk")
        ))
        .await;
        // Milk is in two lists before this one: the copy comes when neither has it any more, also
        // when both were deleted at once and one of them was refused.
        for purges in [
            vec![purge("trip", "milk", None), purge("shop", "milk", Some(0))],
            vec![purge("shop", "milk", None)],
        ] {
            assert_eq!(news(&w, &read).await, Vec::<String>::new());
            let (res, _) = w.push("ann", a_push(vec![], purges, &[])).await;
            assert_eq!(res.purged.len(), 1);
        }
        let came = news(&w, &read).await;
        assert!(
            matches!(came.as_slice(), [one] if one.starts_with("den milk ")),
            "{came:?}"
        );
        let lines = w.lines().await;
        for same in ["eves milk 2 copy (shadowed)", "list: eves at 2"] {
            assert!(lines.iter().any(|l| l == same), "{lines:?}");
        }
    }
);

with_db!(
    a_full_account_stops_its_own_lists_only,
    async |mut w: World| {
        const PLENTY: u64 = 1_000_000;
        let new = |space: &str, record: &str| put(space, record, "tent", 0);
        let full =
            async |w: &mut World, user: &str, records: Vec<PushRecord>, quota: &RecordQuota| {
                let push = a_push(records, vec![], &[]);
                let res = w.push_with(user, push, quota, LISTS).await.unwrap();
                (names(&res.full.unwrap_or_default()), res.accepted.len())
            };
        let nothing = Vec::<String>::new();
        // Ann's: trip's three, shop's three and her personal four; not den's, nor the purged one.
        let quota = RecordQuota::new(11, PLENTY, PLENTY);
        // One more fits, in a shared list also when Bob writes it: her personal space goes first,
        // and what doesn't fit waits on the device.
        let two = vec![new("trip", "tent"), new("ann", "tent")];
        assert_eq!(
            full(&mut w, "ann", two, &quota).await,
            (vec!["trip".into()], 1)
        );
        let more = vec![new("trip", "tent"), new("den", "tent")];
        assert_eq!(
            full(&mut w, "bob", more, &quota).await,
            (vec!["trip".into()], 1)
        );
        // Changing, and what is deleted already, needs no room.
        let edits = vec![put("trip", "milk", "oat", 2), new("trip", "gone")];
        assert_eq!(
            full(&mut w, "ann", edits, &quota).await,
            (nothing.clone(), 1)
        );
        // The same quota, read again, sees what was purged.
        let mut tidy = a_push(vec![], vec![purge("shop", "eggs", None)], &[]);
        w.push_with("ann", tidy.clone(), &quota, LISTS)
            .await
            .unwrap();
        assert_eq!(
            full(&mut w, "ann", vec![new("trip", "tent")], &quota).await,
            (nothing.clone(), 1)
        );

        // By size: a little more may still be written into what's there, not into new ones.
        w.reset().await;
        let used: i64 =
            w.db.query_one(
                "select sum(octet_length(ciphertext)) from records where space_id = any($1)",
                &[&vec![id("ann"), id("trip"), id("shop")]],
            )
            .await
            .unwrap()
            .get(0);
        let used = u64::try_from(used).unwrap();
        let size =
            |record: &str, base: u64, len: usize| vec![put("trip", record, &"x".repeat(len), base)];
        for (records, stays) in [
            (size("tent", 0, 1), true),
            // (`milk of trip` is 12 long.)
            (size("milk", 2, 12 + 6), false),
            (size("milk", 2, 12 + 60), true),
            (size("milk", 2, 3), false),
        ] {
            w.reset().await;
            let quota = RecordQuota::new(PLENTY, used, PLENTY);
            let (full, _) = full(&mut w, "ann", records.clone(), &quota).await;
            assert_eq!(!full.is_empty(), stays, "{used} {records:?}");
        }

        // What goes into several lists at once is counted together: the third doesn't fit.
        w.reset().await;
        let tent = |list: &str, len: usize| put(list, "tent", &"x".repeat(len), 0);
        let quota = RecordQuota::new(PLENTY, used + 60, PLENTY);
        let three = ["shop", "trip", "ann"].map(|l| tent(l, 25)).to_vec();
        assert_eq!(
            full(&mut w, "ann", three, &quota).await,
            (vec!["trip".into()], 2)
        );
        // And push after push, also while there's plenty of room.
        w.reset().await;
        let quota = RecordQuota::new(PLENTY, used + 1000, PLENTY);
        for (record, fits) in [("a", true), ("b", true), ("c", false)] {
            let one = vec![put("trip", record, &"x".repeat(400), 0)];
            let (full, _) = full(&mut w, "ann", one, &quota).await;
            assert_eq!(full.is_empty(), fits, "{record}");
        }
        // Room made by deleting is there at once.
        let both = vec![purge("trip", "a", None), purge("trip", "b", None)];
        w.push_with("ann", a_push(vec![], both, &[]), &quota, LISTS)
            .await
            .unwrap();
        let one = vec![put("trip", "c", &"x".repeat(400), 0)];
        assert_eq!(full(&mut w, "ann", one, &quota).await, (nothing.clone(), 1));

        // Markers of what was deleted: past their number only new records wait.
        w.reset().await;
        let quota = RecordQuota::new(PLENTY, PLENTY, 1);
        let records = vec![
            new("trip", "tent"),
            new("den", "tent"),
            put("shop", "eggs", "longer eggs of shop", 3),
        ];
        assert_eq!(
            full(&mut w, "ann", records, &quota).await,
            (vec!["trip".into()], 2)
        );
        tidy.purges = vec![purge("trip", "milk", None)];
        w.push_with("ann", tidy, &quota, LISTS).await.unwrap();
        assert!(w.lines().await.contains(&"trip milk 5 purged".into()));
    }
);

with_db!(a_pull_brings_one_s_own_lists, async |w: World| {
    let epoch = w.pull("ann", &[], None).await.epoch.unwrap();
    let ids = |res: &PullResponse| res.spaces.iter().map(|s| name(&s.id)).collect::<Vec<_>>();

    // Everything one is in, one's own space first; nobody else's.
    let res = w.pull("bob", &[], None).await;
    assert_eq!(ids(&res), ["bob", "den", "shop", "trip"]);
    assert_eq!(
        shown(&res.records),
        [
            "bob key 1 key of bob",
            "bob note 2 note of bob",
            "bob old:who 3 old:who of bob",
            "den den 1 den of den",
            "den bed 2 bed of den",
            "shop shop 1 shop of shop",
            "shop milk 2 milk of shop",
            "shop eggs 3 eggs of shop",
            "trip trip 1 trip of trip",
            "trip milk 2 milk of trip",
            "trip old 3 old of trip in the trash",
        ]
    );
    assert_eq!(gone(&res.purged), ["trip gone 4"]);
    assert_eq!((res.more, res.restart.is_some()), (false, false));
    let at = |res: &PullResponse, list: &str| res.cursors.get(&sid(list)).copied();
    assert_eq!(
        ["bob", "den", "shop", "trip", "ann"].map(|l| at(&res, l)),
        [Some(3), Some(2), Some(3), Some(4), None]
    );
    let res = w
        .pull("eve", &[("trip", 0), ("eves", 0)], Some(&epoch))
        .await;
    assert_eq!(shown(&res.records), ["eves eves 1 eves of eves"]);
    assert_eq!(at(&res, "trip"), None);

    // Only what is new since, list by list.
    let known = [("bob", 3), ("den", 2), ("shop", 2), ("trip", 3)];
    let res = w.pull("bob", &known, Some(&epoch)).await;
    assert_eq!(shown(&res.records), ["shop eggs 3 eggs of shop"]);
    assert_eq!(gone(&res.purged), ["trip gone 4"]);

    // A device that saw more than the server has (it was restored from a backup) starts over and
    // sends what it has; one that comes from another server's numbers doesn't by this.
    let ahead = [("bob", 3), ("den", 2), ("shop", 3), ("trip", 5)];
    let res = w.pull("bob", &ahead, Some(&epoch)).await;
    assert!(res.restart.is_some() && res.records.is_empty());
    assert_eq!(w.pull("bob", &ahead, None).await.restart, None);
    let level = [("bob", 3), ("den", 2), ("shop", 3), ("trip", 4)];
    let res = w.pull("bob", &level, Some(&epoch)).await;
    assert!(res.restart.is_none() && res.records.is_empty() && res.purged.is_empty());
    // (Else it would ask on and on.)
    assert!(!res.more);

    // A list whose copy on the server went (its owner's plan ended): who knew it from before
    // starts over; who asks from the start gets what came since.
    w.sql(&format!(
        "update spaces set reset_seq = 2 where id = '{}'",
        id("shop")
    ))
    .await;
    let before = [("bob", 3), ("den", 2), ("shop", 1), ("trip", 4)];
    let res = w.pull("bob", &before, Some(&epoch)).await;
    assert!(res.restart.is_some());
    let res = w.pull("bob", &before, None).await;
    assert_eq!(shown(&res.records), ["shop eggs 3 eggs of shop"]);
    let after = [("bob", 3), ("den", 2), ("shop", 2), ("trip", 4)];
    let res = w.pull("bob", &after, Some(&epoch)).await;
    assert!(res.restart.is_none());

    // A deleted list isn't there any more.
    w.sql(&format!(
        "update spaces set deleted_at = now() where id = '{}'",
        id("trip")
    ))
    .await;
    let res = w.pull("vic", &[], None).await;
    assert_eq!(ids(&res), ["vic", "shop"]);
    assert!(!shown(&res.records).iter().any(|r| r.starts_with("trip")));
});

with_db!(page_by_page_every_record_comes_once, async |w: World| {
    // Many small ones, and a few big ones in another list.
    w.sql(&format!(
        "insert into records (space_id, id, key_id, seq, ciphertext)
               select '{0}', gen_random_uuid(), 'k:1', 100 + n, 'x' from generate_series(1, 4100) n;
             insert into records (space_id, id, key_id, seq, ciphertext)
               select '{1}', gen_random_uuid(), 'k:1', 100 + n,
                 convert_to(repeat('x', 2500000), 'UTF8') from generate_series(1, 5) n;
             update spaces set seq = 10000 where id in ('{0}', '{1}');",
        id("den"),
        id("shop")
    ))
    .await;
    let mut cursors = Record(vec![]);
    let mut seen = Vec::new();
    for page in 1.. {
        let res = pull(&**w.db, id("ann"), &cursors, None, true)
            .await
            .unwrap();
        let size: usize = res.records.iter().map(|r| r.ciphertext.len()).sum();
        // (A page ends with the record that takes it past 4 MiB.)
        assert!(res.records.len() <= 2000 && size < 7_000_000, "{size}");
        seen.extend(res.records.iter().map(|r| (r.space_id.clone(), r.seq)));
        cursors = res.cursors;
        if !res.more {
            break;
        }
        assert!(page < 9, "no end to it");
    }
    // Ann's personal four, den's two, shop's three, trip's three.
    assert_eq!(seen.len(), 4100 + 5 + 12);
    assert_eq!(seen.iter().collect::<BTreeSet<_>>().len(), seen.len());
});

with_db!(
    what_there_is_to_do_in_a_list_is_told_to_who_can,
    async |w: World| {
        let (trip, shop) = (id("trip"), id("shop"));
        let (ann, bob, vic, eve) = (id("ann"), id("bob"), id("vic"), id("eve"));
        let info = w.space("vic", "trip").await;
        assert_eq!((info.members, info.owner), (3, Some(sid("ann"))));
        let mine = w.space("eve", "eves").await;
        assert_eq!(
            (mine.members, mine.owner, mine.members_tag),
            (1, None, None)
        );

        // Someone's account was deleted, so a new key is due: the owner makes it.
        w.sql(&format!(
            "update spaces set rekey_at = '2026-01-01' where id = '{trip}';
             insert into deleted_members (space_id, user_id) values ('{trip}', '{eve}')"
        ))
        .await;
        for (user, list, due, left) in [
            ("ann", "trip", true, 1),
            ("bob", "trip", false, 1),
            ("ann", "shop", false, 0),
        ] {
            let info = w.space(user, list).await;
            assert_eq!(info.rekey.is_some(), due, "{user} {list}");
            assert_eq!(info.deleted.unwrap_or_default().len(), left);
        }

        // A read-only link shows in its own list, until it runs out.
        w.sql(&format!(
            "insert into view_links (id, space_id, owner_id, token_hash, sealed, expires_at)
               values ('{trip}', '{trip}', '{ann}', 'a', 'x', now() + interval '1 day'),
                 ('{shop}', '{shop}', '{ann}', 'b', 'x', now() - interval '1 day')"
        ))
        .await;
        for (list, link) in [("trip", true), ("shop", false), ("den", false)] {
            assert_eq!(w.space("bob", list).await.link.is_some(), link, "{list}");
        }

        // An invitation Eve can't open (she has new keys since) is sent again by who sent it, in
        // that list, if they still may.
        w.sql(&format!(
            "insert into space_shares (space_id, from_user, to_user, kind, sealed, created_at)
               values ('{trip}', '{bob}', '{eve}', 'invite', 'x', now() - interval '10 days'),
                 ('{shop}', '{vic}', '{eve}', 'invite', 'x', now() - interval '10 days')"
        ))
        .await;
        for (user, list, again) in [
            ("bob", "trip", true),
            ("bob", "shop", false),
            ("ann", "trip", false),
            ("vic", "shop", false),
        ] {
            let info = w.space(user, list).await;
            assert_eq!(info.resend.is_some(), again, "{user} {list}");
        }

        // Eve, invited by email, has an account now: who invited her can send her the list.
        w.sql(&format!(
            "insert into pending_shares (space_id, from_user, email_hmac, via, expires_at)
               values ('{shop}', '{bob}', sha256('eve'), 'admin', now() + interval '1 day'),
                 ('{trip}', '{bob}', sha256('nobody'), 'admin', now() + interval '1 day'),
                 ('{trip}', '{ann}', sha256('bob'), 'admin', now() + interval '1 day')"
        ))
        .await;
        for (user, list, ready) in [
            ("bob", "shop", true),
            ("ann", "shop", false),
            ("bob", "trip", false),
            // (Bob is in it already.)
            ("ann", "trip", false),
        ] {
            let info = w.space(user, list).await;
            assert_eq!(info.pending_ready.is_some(), ready, "{user} {list}");
        }

        // Who has one's profile sees its owner and themselves, not how many others there are.
        w.sql(&format!(
            "begin; insert into spaces (id, kind) values ('{0}', 'profile');
             insert into space_members (space_id, user_id, role) values
               ('{0}', '{ann}', 'owner'), ('{0}', '{bob}', 'viewer'), ('{0}', '{vic}', 'viewer'),
               ('{0}', '{eve}', 'viewer'); commit;",
            id("prof")
        ))
        .await;
        let (own, theirs) = (w.space("ann", "prof").await, w.space("bob", "prof").await);
        assert_eq!((own.members, own.members_tag.is_some()), (4, true));
        assert_eq!((theirs.members, theirs.members_tag), (2, None));
        assert_eq!(theirs.owner, None);

        // Who is in a list is asked for again when that changed, there or with one of them.
        let mut tag = w.space("vic", "trip").await.members_tag;
        for (hears, sql) in [
            (
                true,
                format!("update users set email_hmac = sha256('bob2') where id = '{bob}'"),
            ),
            (
                true,
                format!("update user_keys set public_key = 'new' where user_id = '{ann}'"),
            ),
            (
                true,
                format!(
                    "update space_members set role = 'viewer' where space_id = '{trip}' and user_id = '{bob}'"
                ),
            ),
            (
                false,
                format!("update users set email_hmac = sha256('eve2') where id = '{eve}'"),
            ),
            (
                false,
                format!("update user_keys set public_key = 'new' where user_id = '{eve}'"),
            ),
            (
                false,
                format!(
                    "update space_members set role = 'viewer' where space_id = '{shop}' and user_id = '{bob}'"
                ),
            ),
        ] {
            w.sql(&sql).await;
            let now = w.space("vic", "trip").await.members_tag;
            assert_eq!(now != tag, hears, "{sql}");
            tag = now;
        }
    }
);

with_db!(
    a_device_hears_of_changes_to_what_it_shows,
    async |w: World| {
        let (ann, bob, vic, eve) = (id("ann"), id("bob"), id("vic"), id("eve"));
        let (trip, eves, ours, hers) = (id("trip"), id("eves"), id("ours"), id("hers"));
        let sue = id("sue");
        let member = |group: Uuid, user: Uuid| {
            format!(
                "insert into group_members (group_id, user_id, sealed) values ('{group}', '{user}', 'x')"
            )
        };
        let share = |list: Uuid, to: Uuid| {
            format!(
                "insert into space_shares (space_id, from_user, to_user, kind, sealed)
                   select space_id, user_id, '{to}', 'invite', 'x' from space_members
                   where space_id = '{list}' and role = 'owner'"
            )
        };
        let mail = |target: &str, from: Uuid, to: &str| {
            let column = if ["ours", "hers"].contains(&target) {
                "group_id"
            } else {
                "space_id"
            };
            format!(
                "insert into pending_shares ({column}, from_user, email_hmac, via, expires_at)
                   values ('{}', '{from}', sha256('{to}'), 'admin', now() + interval '1 day')",
                id(target)
            )
        };
        // What Ann sees of her invitations and groups, and of nobody else's. Each step stays.
        let steps = [
            // Lists offered to her.
            (true, share(eves, ann)),
            (false, share(eves, bob)),
            (
                true,
                format!("update users set email_hmac = sha256('eve2') where id = '{eve}'"),
            ),
            (
                true,
                format!("update user_keys set public_key = 'new' where user_id = '{eve}'"),
            ),
            (
                false,
                format!("update user_keys set public_key = 'new' where user_id = '{vic}'"),
            ),
            (
                true,
                format!("update spaces set deleted_at = now() where id = '{eves}'"),
            ),
            // Her groups: Bob's, not Eve's.
            (
                false,
                format!(
                    "insert into groups (id, owner_id) values ('{ours}', '{bob}'), ('{hers}', '{eve}')"
                ),
            ),
            // (Asked into one, in none yet.)
            (
                true,
                format!(
                    "insert into group_invites (group_id, from_user, to_user, sealed) values ('{hers}', '{eve}', '{ann}', 'x')"
                ),
            ),
            (false, member(ours, bob)),
            (false, member(hers, eve)),
            (true, member(ours, ann)),
            (true, member(ours, vic)),
            (
                true,
                format!("delete from group_invites where to_user = '{ann}'"),
            ),
            (false, member(hers, vic)),
            (
                true,
                format!(
                    "update group_members set sealed = 'y' where group_id = '{ours}' and user_id = '{ann}'"
                ),
            ),
            (
                true,
                format!(
                    "insert into group_invites (group_id, from_user, to_user, sealed) values ('{ours}', '{bob}', '{eve}', 'x')"
                ),
            ),
            (
                false,
                format!(
                    "insert into group_invites (group_id, from_user, to_user, sealed) values ('{hers}', '{eve}', '{bob}', 'x')"
                ),
            ),
            // Their lists.
            (
                true,
                format!(
                    "insert into space_groups (space_id, group_id) values ('{trip}', '{ours}')"
                ),
            ),
            (
                false,
                format!(
                    "insert into space_groups (space_id, group_id) values ('{}', '{hers}')",
                    id("den")
                ),
            ),
            (true, share(trip, eve)),
            (false, share(id("shop"), eve)),
            (
                true,
                format!(
                    "delete from space_members where space_id = '{trip}' and user_id = '{vic}'"
                ),
            ),
            (
                false,
                format!(
                    "delete from space_members where space_id = '{}' and user_id = '{vic}'",
                    id("shop")
                ),
            ),
            (
                true,
                format!(
                    "insert into space_group_optouts (space_id, user_id, group_id) values ('{trip}', '{vic}', '{ours}')"
                ),
            ),
            (
                false,
                format!(
                    "insert into space_group_optouts (space_id, user_id, group_id) values ('{}', '{bob}', '{hers}')",
                    id("den")
                ),
            ),
            // Whom she invited to a group of hers by email.
            (false, mail("ours", bob, "someone")),
            (
                true,
                format!("update groups set owner_id = '{ann}' where id = '{ours}'"),
            ),
            (false, mail("hers", eve, "another")),
            (true, mail("ours", ann, "another")),
            // Who that is signs up, and can be sent the invitation once they've confirmed the
            // address and have keys.
            (
                false,
                format!(
                    "insert into users (id, email_hmac) values ('{sue}', sha256('another'));
                     insert into user_keys (user_id, public_key) values ('{sue}', 'key of sue')"
                ),
            ),
            (
                false,
                format!("update users set email_verified = true where id = '{sue}'"),
            ),
            (
                true,
                format!("update user_keys set kem_public_key = 'kem' where user_id = '{sue}'"),
            ),
            (
                true,
                format!("update users set email_verified = false where id = '{sue}'"),
            ),
            (
                false,
                format!("update groups set owner_id = '{vic}' where id = '{hers}'"),
            ),
            (
                true,
                format!("update spaces set deleted_at = now() where id = '{trip}'"),
            ),
        ];
        let mut tag = shares_tag(&**w.db, ann, true).await.unwrap();
        assert_eq!(tag, "");
        for (hears, sql) in steps {
            w.sql(&sql).await;
            let now = shares_tag(&**w.db, ann, true).await.unwrap();
            assert_eq!(now != tag, hears, "{sql}");
            tag = now;
        }

        // Without user discovery, invitations by email wait for her yes: she hears of hers.
        w.reset().await;
        let steps = [
            (true, mail("den2", eve, "ann")),
            (false, mail("eves", eve, "vic")),
            (
                true,
                format!(
                    "update pending_shares set accepted_by = '{ann}' where space_id = '{}'",
                    id("den2")
                ),
            ),
            (
                true,
                format!(
                    "update pending_shares set declined_at = now() where space_id = '{}'",
                    id("den2")
                ),
            ),
            (true, mail("eves", eve, "ann")),
            (
                true,
                format!(
                    "update pending_shares set accepted_by = '{vic}' where email_hmac = sha256('ann')"
                ),
            ),
        ];
        w.sql(&format!(
            "begin; insert into spaces (id, kind) values ('{0}', 'list');
             insert into space_members (space_id, user_id, role) values ('{0}', '{eve}', 'owner');
             commit;",
            id("den2")
        ))
        .await;
        // An invitation to a group too, while she's in none.
        w.sql(&format!(
            "insert into groups (id, owner_id) values ('{ours}', '{eve}'), ('{hers}', '{eve}')"
        ))
        .await;
        let mut tag = shares_tag(&**w.db, ann, false).await.unwrap();
        for (hears, sql) in [
            (false, mail("hers", eve, "vic")),
            (true, mail("ours", eve, "ann")),
            (
                true,
                format!("delete from pending_shares where group_id = '{ours}'"),
            ),
        ] {
            w.sql(&sql).await;
            let now = shares_tag(&**w.db, ann, false).await.unwrap();
            assert_eq!(now != tag, hears, "{sql}");
            tag = now;
        }

        assert_eq!(tag, "");
        for (hears, sql) in steps {
            w.sql(&sql).await;
            let now = shares_tag(&**w.db, ann, false).await.unwrap();
            assert_eq!(now != tag, hears, "{sql}");
            tag = now;
        }
        assert_eq!(shares_tag(&**w.db, ann, true).await.unwrap(), "");

        // Whom she invited to her group by email: that they can be sent it shows only once they
        // said yes.
        w.sql(&format!(
            "update groups set owner_id = '{ann}' where id = '{ours}'; {}; {}; {};
             insert into users (id, email_hmac, email_verified)
               values ('{sue}', sha256('sue'), true), ('{tom}', sha256('tom'), true);
             insert into user_keys (user_id, public_key)
               values ('{sue}', 'key of sue'), ('{tom}', 'key of tom');
             update pending_shares set accepted_by = '{sue}' where email_hmac = sha256('sue')",
            member(ours, ann),
            mail("ours", ann, "sue"),
            mail("ours", ann, "tom"),
            tom = id("tom"),
        ))
        .await;
        let mut tag = shares_tag(&**w.db, ann, false).await.unwrap();
        for (hears, user) in [(false, "tom"), (true, "sue")] {
            w.sql(&format!(
                "update user_keys set kem_public_key = 'kem' where user_id = '{}'",
                id(user)
            ))
            .await;
            let now = shares_tag(&**w.db, ann, false).await.unwrap();
            assert_eq!(now != tag, hears, "{user}");
            tag = now;
        }
    }
);

with_db!(
    only_moved_copies_of_one_s_own_are_forgotten,
    async |mut w: World| {
        let forgotten = |res: &ForgetResponse| {
            let one = |f: &ensydo_types::protocol::Forgotten| {
                format!("{} {}", name(&f.space_id), name(&f.id))
            };
            res.forgotten.iter().map(one).collect::<Vec<_>>()
        };
        w.sql(&format!(
            "insert into records (space_id, id, key_id, seq, ciphertext) values
               ('{0}', '{2}', 'k:1', 5, 'who of trip'), ('{0}', '{3}', 'k:1', 6, 'keyed of trip'),
               ('{1}', '{2}', 'k:1', 5, 'who of shop');
             update spaces set seq = 6 where id in ('{0}', '{1}');
             insert into records (space_id, id, seq) values
               ('{4}', '{5}', 5), ('{4}', '{6}', 6), ('{4}', '{7}', 7), ('{4}', '{8}', 8),
               ('{9}', '{5}', 5);
             update spaces set seq = 8 where id = '{4}';",
            id("trip"),
            id("shop"),
            id("old:who"),
            id("keyed:who"),
            id("ann"),
            id("old:a"),
            id("keyed:b"),
            id("plain"),
            id("old:c"),
            id("bob"),
        ))
        .await;
        // In one's own space it goes without a trace, if nobody wrote it since.
        let (res, changed) = w.forget("ann", &[("ann", "old:who", 3)], None).await;
        assert_eq!(forgotten(&res), ["ann old:who"]);
        assert_eq!(changed, ["- ann old:who 3 old:who of ann"]);
        let (res, changed) = w.forget("ann", &[("ann", "keyed:who", 3)], None).await;
        assert_eq!(forgotten(&res), NOTHING);
        assert_eq!(shown(&res.conflicts), ["ann keyed:who 4 keyed:who of ann"]);
        assert_eq!(changed, NOTHING);
        // An ordinary record isn't forgotten, nor anybody else's; another device's is done.
        let all = [
            ("ann", "note", 2),
            ("bob", "old:who", 3),
            ("eves", "old:who", 1),
            ("ann", "old:who", 3),
        ];
        let (res, changed) = w.forget("ann", &all, None).await;
        assert_eq!(forgotten(&res), ["ann old:who"]);
        assert_eq!(changed, NOTHING);
        let (res, changed) = w
            .forget(
                "vic",
                &[("trip", "old:who", 5), ("trip", "keyed:who", 6)],
                None,
            )
            .await;
        assert!(res.forgotten.is_empty() && res.conflicts.is_empty());
        assert_eq!(changed, NOTHING);

        // In a list the others must hear of it: a marker stays.
        let (res, changed) = w.forget("bob", &[("trip", "old:who", 4)], None).await;
        assert_eq!(shown(&res.conflicts), ["trip old:who 5 who of trip"]);
        assert_eq!(changed, NOTHING);
        let (res, changed) = w.forget("bob", &[("trip", "old:who", 5)], None).await;
        assert_eq!(forgotten(&res), ["trip old:who"]);
        assert_eq!(
            changed,
            [
                "- list: trip at 6",
                "- trip old:who 5 who of trip",
                "+ list: trip at 7",
                "+ trip old:who 7 purged",
            ]
        );
        let (res, changed) = w.forget("bob", &[("trip", "old:who", 5)], None).await;
        assert_eq!(forgotten(&res), ["trip old:who"]);
        assert_eq!(changed, NOTHING);

        // Two at once: each marker is a change of its own, or a device could miss one.
        w.sql(&format!(
            "insert into records (space_id, id, key_id, seq, ciphertext) values
               ('{0}', '{1}', 'k:1', 8, 'x'), ('{0}', '{2}', 'k:1', 9, 'y');
             update spaces set seq = 9 where id = '{0}'",
            id("trip"),
            id("old:x"),
            id("old:y"),
        ))
        .await;
        let two = [("trip", "old:x", 8), ("trip", "old:y", 9)];
        let (_, changed) = w.forget("bob", &two, None).await;
        assert_eq!(
            changed,
            [
                "- list: trip at 9",
                "- trip old:x 8 x",
                "- trip old:y 9 y",
                "+ list: trip at 11",
                "+ trip old:x 10 purged",
                "+ trip old:y 11 purged",
            ]
        );

        // One's own markers under such IDs, up to where the device has read.
        let (_, changed) = w.forget("ann", &[], Some(7)).await;
        assert_eq!(changed, ["- ann keyed:b 6 purged", "- ann old:a 5 purged"]);
        let (_, changed) = w.forget("ann", &[], Some(0)).await;
        assert_eq!(changed, NOTHING);
    }
);
