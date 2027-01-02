//! The periodic jobs (jobs.rs) and the usage counters (migration 065) against a real database:
//! the trash purge, the usage, handshake and feedback sweeps, the stats report, the reconcile, and
//! the record quota reading the counters.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use deadpool_postgres::Pool;
use ensydo_server::accounts::{DeleteOptions, ListChoice, delete_account_with};
use ensydo_server::auth::create_password_user;
use ensydo_server::config::FilesConfig;
use ensydo_server::data_key::DataKey;
use ensydo_server::db;
use ensydo_server::files::{Files, Upload, clean_up_files, put_file};
use ensydo_server::jobs::{self, TRASH_DAYS, TrashPurged};
use ensydo_server::sync::{Growth, RecordQuota, push};
use ensydo_types::protocol::{Purge, PushRecord, PushRequest, PushResponse};
use uuid::Uuid;

const DAY_MS: i64 = 24 * 60 * 60 * 1000;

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

/// A fresh, migrated database of its own; dropped by [`Db::finish`].
struct Db {
    admin: String,
    name: String,
    pool: Pool,
}

impl Db {
    async fn new() -> Option<Self> {
        let admin = admin_url()?;
        let name = format!("ensydo_jobs_{}", new_id().simple());
        admin_exec(&admin, &format!("create database {name}")).await;
        let url = match admin.rsplit_once('/') {
            Some((base, _)) => format!("{base}/{name}"),
            None => panic!("TEST_DATABASE_URL has no database"),
        };
        let pool = db::connect(&url).unwrap();
        db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
        Some(Self { admin, name, pool })
    }

    async fn exec(&self, sql: &str, params: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> u64 {
        self.pool
            .get()
            .await
            .unwrap()
            .execute(sql, params)
            .await
            .unwrap()
    }

    async fn int(&self, sql: &str, params: &[&(dyn tokio_postgres::types::ToSql + Sync)]) -> i64 {
        self.pool
            .get()
            .await
            .unwrap()
            .query_one(sql, params)
            .await
            .unwrap()
            .get(0)
    }

    async fn user(&self, email: &str) -> Uuid {
        let key = DataKey::new(&[7; 32]).unwrap();
        create_password_user(
            &**self.pool.get().await.unwrap(),
            &key,
            email,
            "not-a-hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap()
    }

    /// A space of `kind` that `owner` owns, with its seq at `seq`.
    async fn space(&self, kind: &str, owner: Uuid, seq: i64) -> Uuid {
        let id = new_id();
        self.exec(
            "insert into spaces (id, kind, seq) values ($1, $2, $3)",
            &[&id, &kind, &seq],
        )
        .await;
        self.exec(
            "insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')",
            &[&id, &owner],
        )
        .await;
        id
    }

    /// A record of `len` bytes, trashed `days_ago` days before now (none: not trashed).
    async fn record(&self, space: Uuid, id: Uuid, seq: i64, len: usize, days_ago: Option<i64>) {
        let ct = vec![1_u8; len];
        self.exec(
            "insert into records (space_id, id, key_id, seq, ciphertext, trashed_at)
             values ($1, $2, 'k', $3, $4, now() - $5::int8 * interval '1 day')",
            &[&space, &id, &seq, &ct, &days_ago],
        )
        .await;
    }

    /// Puts a record in the trash `ago` before now (an interval), whatever it was before.
    async fn trashed(&self, space: Uuid, id: Uuid, ago: &str) {
        let n = self
            .exec(
                "update records set trashed_at = now() - $3::text::interval
                 where space_id = $1 and id = $2",
                &[&space, &id, &ago],
            )
            .await;
        assert_eq!(n, 1);
    }

    /// What a device of `user` pushes for a record on top of `base`, in the trash or out of it.
    async fn push(
        &self,
        user: Uuid,
        (space, id): (Uuid, Uuid),
        base: u64,
        trashed: Option<bool>,
        anew: Option<bool>,
    ) -> PushResponse {
        let req = PushRequest {
            push_id: None,
            protocol: None,
            records: vec![PushRecord {
                space_id: space.to_string(),
                id: id.to_string(),
                key_id: format!("{space}:1"),
                ciphertext: vec![3, 1, 2],
                base_seq: base,
                create_only: None,
                trashed,
                trashed_anew: anew,
            }],
            purges: vec![],
            delete_spaces: vec![],
        };
        let mut db = self.pool.get().await.unwrap();
        push(&mut db, user, None, &req, &RecordQuota::default(), 100)
            .await
            .unwrap_or_else(|_| panic!("push"))
            .res
    }

    /// Which of these still have their content.
    async fn left(&self, ids: &[Uuid]) -> Vec<bool> {
        let mut left = Vec::new();
        for id in ids {
            let sql = "select count(*) from records where id = $1 and ciphertext is not null";
            left.push(self.int(sql, &[id]).await == 1);
        }
        left
    }

    async fn usage(&self, space: Uuid) -> (i64, i64) {
        let row = self
            .pool
            .get()
            .await
            .unwrap()
            .query_opt(
                "select records, bytes from space_usage where space_id = $1",
                &[&space],
            )
            .await
            .unwrap();
        row.map_or((0, 0), |r| (r.get(0), r.get(1)))
    }

    async fn markers(&self, space: Uuid) -> i64 {
        self.int(
            "select coalesce(sum(markers), 0)::bigint from space_usage where space_id = $1",
            &[&space],
        )
        .await
    }

    async fn finish(self) {
        self.pool.close();
        admin_exec(
            &self.admin,
            &format!("drop database {} with (force)", self.name),
        )
        .await;
    }
}

/// As the apps make them (version 4): bytes without a version sometimes look like an old derived
/// ID, which the server refuses.
fn new_id() -> Uuid {
    uuid::Builder::from_random_bytes(ensydo_server::random::bytes()).into_uuid()
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

#[tokio::test]
async fn trash_purge_deletes_lists_and_tombstones_records_past_30_days() {
    let Some(db) = Db::new().await else { return };
    let owner = db.user("purge@example.com").await;
    let personal = db.space("personal", owner, 10).await;
    let old = TRASH_DAYS + 1;
    let (gone1, gone2, gone3) = (new_id(), new_id(), new_id());
    let (recent, kept) = (new_id(), new_id());
    db.record(personal, gone1, 1, 10, Some(old)).await;
    db.record(personal, gone2, 2, 10, Some(old)).await;
    db.record(personal, gone3, 3, 10, Some(old)).await;
    db.record(personal, recent, 4, 10, Some(TRASH_DAYS - 1))
        .await;
    db.record(personal, kept, 5, 10, None).await;
    // A list whose own record is trashed: all of it goes; another one stays.
    let list = db.space("list", owner, 2).await;
    db.record(list, list, 1, 7, Some(old)).await;
    db.record(list, new_id(), 2, 7, None).await;
    let other = db.space("list", owner, 1).await;
    db.record(other, other, 1, 7, Some(TRASH_DAYS - 1)).await;

    // Batches of 2: the loop goes round more than once.
    let n = jobs::purge_trash(&db.pool, now_ms(), 2).await.unwrap();
    assert_eq!(
        n,
        TrashPurged {
            lists: 1,
            records: 3,
            ..TrashPurged::default()
        }
    );

    // Tombstones with the next seqs of their space, in id order; the counter moved on.
    let mut ids = [gone1, gone2, gone3];
    ids.sort();
    for (i, &id) in ids.iter().enumerate() {
        let seq = db
            .int(
                "select seq from records where space_id = $1 and id = $2
                   and ciphertext is null and key_id is null and trashed_at is null",
                &[&personal, &id],
            )
            .await;
        assert!(seq > 5, "{id}: {seq}");
        if i == 2 {
            assert_eq!(seq, 13);
        }
    }
    assert_eq!(
        db.int("select seq from spaces where id = $1", &[&personal])
            .await,
        13
    );
    for id in [recent, kept] {
        assert_eq!(
            db.int(
                "select count(*) from records where id = $1 and ciphertext is not null",
                &[&id]
            )
            .await,
            1
        );
    }
    assert_eq!(
        db.int(
            "select count(*) from spaces where id = $1 and deleted_at is not null",
            &[&list]
        )
        .await,
        1
    );
    assert_eq!(
        db.int("select count(*) from records where space_id = $1", &[&list])
            .await,
        0
    );
    assert_eq!(
        db.int(
            "select count(*) from spaces where id = $1 and deleted_at is null",
            &[&other]
        )
        .await,
        1
    );
    // The counters followed: 2 records left in the personal space, none in the deleted list.
    assert_eq!(db.usage(personal).await, (2, 20));
    assert_eq!(db.usage(list).await, (0, 0));
    // Again: nothing more to do.
    let again = jobs::purge_trash(&db.pool, now_ms(), 2).await.unwrap();
    assert_eq!(again, TrashPurged::default());
    // Later, the recent ones are due too.
    let later = jobs::purge_trash(&db.pool, now_ms() + 2 * DAY_MS, 500)
        .await
        .unwrap();
    assert_eq!(
        later,
        TrashPurged {
            lists: 1,
            records: 1,
            ..TrashPurged::default()
        }
    );
    db.finish().await;
}

#[tokio::test]
async fn what_goes_from_the_trash_makes_way_for_its_copy() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (task, other, kept) = (new_id(), new_id(), new_id());
    // One task goes alone, one with its whole list, one stays; a second list has all three.
    let list = db.space("list", ann, 2).await;
    db.record(list, task, 1, 10, Some(31)).await;
    db.record(list, kept, 2, 10, None).await;
    let whole = db.space("list", ann, 2).await;
    db.record(whole, whole, 1, 10, Some(31)).await;
    db.record(whole, other, 2, 10, None).await;
    let second = db.space("list", ann, 3).await;
    for (seq, id) in [(1, task), (2, other), (3, kept)] {
        db.record(second, id, seq, 10, None).await;
    }
    db.exec(
        "update records set shadowed = true where space_id = $1",
        &[&second],
    )
    .await;

    jobs::purge_trash(&db.pool, now_ms(), 500).await.unwrap();
    // New to everyone who had read the second list: after all it had before, the list first.
    for (id, seq) in [(kept, 3), (other, 4), (task, 5)] {
        let now = "select seq from records where space_id = $1 and id = $2
                     and ciphertext is not null";
        assert_eq!(db.int(now, &[&second, &id]).await, seq);
    }
    let counted = "select seq from spaces where id = $1";
    assert_eq!(db.int(counted, &[&second]).await, 5);
    // Another night changes nothing.
    jobs::purge_trash(&db.pool, now_ms(), 500).await.unwrap();
    assert_eq!(db.int(counted, &[&second]).await, 5);
    db.finish().await;
}

/// Copies of a task in lists of people who never were in the task's own list: nothing was held back
/// from them, so nothing changes there, and the purge doesn't wait for those lists.
#[tokio::test]
async fn copies_in_lists_of_others_neither_change_nor_hold_up_the_purge() {
    let Some(db) = Db::new().await else { return };
    let (ann, eve) = (
        db.user("ann@example.com").await,
        db.user("eve@example.com").await,
    );
    let (task, whole) = (new_id(), db.space("list", ann, 1).await);
    db.record(whole, whole, 1, 10, Some(31)).await;
    let list = db.space("list", ann, 1).await;
    db.record(list, task, 1, 10, Some(31)).await;
    // A thousand lists of eve's, with a copy each of the task and of the list's own record.
    db.exec(
        "with made as (
           insert into spaces (id, kind, seq)
           select gen_random_uuid(), 'list', 2 from generate_series(1, 1000) returning id
         ), owned as (
           insert into space_members (space_id, user_id, role) select id, $1, 'owner' from made
         )
         insert into records (space_id, id, key_id, seq, ciphertext, shadowed)
         select made.id, c.id, 'k', c.n, 'x', true
         from made, unnest($2::uuid[]) with ordinality as c (id, n)",
        &[&eve, &vec![task, whole]],
    )
    .await;
    // All of them are busy meanwhile.
    let mut other = db.pool.get().await.unwrap();
    let busy = other.transaction().await.unwrap();
    let eves = "select 1 from spaces s join space_members m on m.space_id = s.id
                where m.user_id = $1 and s.kind = 'list' for update of s";
    assert_eq!(busy.query(eves, &[&eve]).await.unwrap().len(), 1000);

    let purge = jobs::purge_trash(&db.pool, now_ms(), 500);
    let n = tokio::time::timeout(std::time::Duration::from_secs(20), purge)
        .await
        .expect("waits for lists of others")
        .unwrap();
    assert_eq!(
        n,
        TrashPurged {
            lists: 1,
            records: 1,
            raised: vec![]
        }
    );
    busy.rollback().await.unwrap();
    let moved = "select count(*) from spaces s join space_members m on m.space_id = s.id
                 where m.user_id = $1 and s.kind = 'list' and s.seq <> 2";
    assert_eq!(db.int(moved, &[&eve]).await, 0);
    drop(other);
    db.finish().await;
}

/// Two lists that each hold a copy of something in the other, and both go at once: by a push each,
/// with the trash purge and an account's deletion between them. Nobody waits for another in a
/// circle.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn deletions_that_cross_don_t_wait_for_each_other() {
    let Some(db) = Db::new().await else { return };
    let (ann, bob) = (
        db.user("ann@example.com").await,
        db.user("bob@example.com").await,
    );
    let gone = async |user: Uuid, space: Uuid, ids: &[Uuid], whole: bool| {
        let req = PushRequest {
            push_id: None,
            protocol: None,
            records: vec![],
            purges: ids
                .iter()
                .filter(|_| !whole)
                .map(|id| Purge {
                    space_id: space.to_string(),
                    id: id.to_string(),
                    base_seq: None,
                })
                .collect(),
            delete_spaces: if whole {
                vec![space.to_string()]
            } else {
                vec![]
            },
        };
        let mut conn = db.pool.get().await.unwrap();
        push(&mut conn, user, None, &req, &RecordQuota::default(), 100)
            .await
            .unwrap_or_else(|err| panic!("push: {err:?}"))
    };
    for round in 0..60 {
        let cy = db.user(&format!("cy{round}@example.com")).await;
        let lists = [
            db.space("list", ann, 20).await,
            db.space("list", bob, 20).await,
            db.space("list", cy, 20).await,
        ];
        let tasks: Vec<Uuid> = (0..18).map(|_| new_id()).collect();
        for list in lists {
            for user in [ann, bob, cy] {
                db.exec(
                    "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')
                     on conflict do nothing",
                    &[&list, &user],
                )
                .await;
            }
        }
        // Each list has six first records; the others hold copies of them.
        for (at, list) in lists.iter().enumerate() {
            db.exec(
                "insert into records (space_id, id, key_id, seq, ciphertext, shadowed, trashed_at)
                 select $1, c.id, 'k', c.n, 'x', (c.n - 1) / 6 <> $3,
                   case when (c.n - 1) / 6 = $3 and c.n % 6 = 0 then now() - interval '31 days' end
                 from unnest($2::uuid[]) with ordinality as c (id, n)",
                &[list, &tasks, &i64::try_from(at).unwrap()],
            )
            .await;
        }
        let whole = round % 2 == 1;
        let goes = [ListChoice {
            list: lists[2],
            to: None,
        }];
        let cys = async {
            let mut conn = db.pool.get().await.unwrap();
            delete_account_with(&mut conn, None, cy, &goes, &DeleteOptions::default()).await
        };
        let all = async {
            tokio::join!(
                gone(ann, lists[0], &tasks[..6], whole),
                gone(bob, lists[1], &tasks[6..12], whole),
                jobs::purge_trash(&db.pool, now_ms(), 500),
                cys,
            )
        };
        let (a, b, trash, account) = tokio::time::timeout(std::time::Duration::from_secs(20), all)
            .await
            .expect("none of them waits for ever");
        trash.unwrap();
        assert_eq!(account.unwrap().unwrap().deleted_lists, [lists[2]]);
        // The later of the two no longer finds copies in a list that went whole before it.
        assert!(!a.raised.is_empty() || !b.raised.is_empty());
    }
    db.finish().await;
}

#[tokio::test]
async fn trash_goes_after_30_days_to_the_minute() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let personal = db.space("personal", ann, 10).await;
    let ages = [
        "29 days",
        "29 days 23 hours 59 minutes",
        "30 days 1 minute",
        "31 days",
    ];
    let (mut tasks, mut lists) = (Vec::new(), Vec::new());
    for (n, ago) in ages.into_iter().enumerate() {
        let (task, seq) = (new_id(), i64::try_from(n).unwrap() + 1);
        db.record(personal, task, seq, 10, None).await;
        db.trashed(personal, task, ago).await;
        tasks.push(task);
        let list = db.space("list", ann, 2).await;
        db.record(list, list, 1, 10, None).await;
        db.trashed(list, list, ago).await;
        // In use to the last: it goes with its list all the same, as the apps do it.
        db.record(list, new_id(), 2, 10, None).await;
        lists.push(list);
    }
    let n = jobs::purge_trash(&db.pool, now_ms(), 500).await.unwrap();
    assert_eq!(
        n,
        TrashPurged {
            lists: 2,
            records: 2,
            ..TrashPurged::default()
        }
    );
    assert_eq!(db.left(&tasks).await, [true, true, false, false]);
    assert_eq!(db.left(&lists).await, [true, true, false, false]);
    for (list, records) in lists.iter().zip([2, 2, 0, 0]) {
        assert_eq!(db.usage(*list).await.0, records);
    }
    db.finish().await;
}

#[tokio::test]
async fn what_was_taken_out_of_the_trash_in_time_stays() {
    let Some(db) = Db::new().await else { return };
    let (ann, bob) = (
        db.user("ann@example.com").await,
        db.user("bob@example.com").await,
    );
    let list = db.space("list", ann, 0).await;
    db.exec(
        "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
        &[&list, &bob],
    )
    .await;
    let (restored, by_editor, anew, edited, kept) =
        (new_id(), new_id(), new_id(), new_id(), new_id());
    let all = [list, restored, by_editor, anew, edited, kept];
    let mut seqs = Vec::new();
    for id in all {
        let res = db.push(ann, (list, id), 0, None, None).await;
        seqs.push(res.accepted[0].seq);
    }
    // A minute before they'd go, all but `kept` in the trash.
    for id in [list, restored, by_editor, anew, edited] {
        db.trashed(list, id, "29 days 23 hours 59 minutes").await;
    }
    let trashed = Some(true);
    for (user, n, mark, again) in [
        // The list and a task taken out by its owner, a task by an editor.
        (ann, 0, None, None),
        (ann, 1, None, None),
        (bob, 2, None, None),
        // Taken out and put back in between two syncs, and one edited in the trash.
        (bob, 3, trashed, trashed),
        (bob, 4, trashed, None),
    ] {
        let res = db.push(user, (list, all[n]), seqs[n], mark, again).await;
        assert_eq!(res.accepted.len(), 1, "{n}");
        seqs[n] = res.accepted[0].seq;
    }
    let tomorrow = now_ms() + DAY_MS;
    let n = jobs::purge_trash(&db.pool, tomorrow, 500).await.unwrap();
    assert_eq!(
        n,
        TrashPurged {
            lists: 0,
            records: 1,
            ..TrashPurged::default()
        }
    );
    assert_eq!(db.left(&all).await, [true, true, true, true, false, true]);
    let members = "select count(*) from space_members where space_id = $1";
    assert_eq!(db.int(members, &[&list]).await, 2, "still shared");
    // Restored on a device that was offline for weeks: too late, so the server refuses it and
    // the device keeps its own copy (restored-list.test.ts, purged-restore.test.ts).
    let late = db.push(ann, (list, edited), seqs[4], None, None).await;
    assert!(late.accepted.is_empty());
    assert_eq!(late.purged.len(), 1);
    assert_eq!(late.purged[0].id, edited.to_string());
    // Back in the trash, the list's 30 days start then.
    db.push(ann, (list, list), seqs[0], trashed, None).await;
    let almost = now_ms() + TRASH_DAYS * DAY_MS - 60_000;
    let n = jobs::purge_trash(&db.pool, almost, 500).await.unwrap();
    assert_eq!(n.lists, 0);
    let n = jobs::purge_trash(&db.pool, almost + 120_000, 500)
        .await
        .unwrap();
    assert_eq!(n.lists, 1);
    db.finish().await;
}

/// The hourly job itself. After a restored dump nothing goes before devices had time to push what
/// they took out of the trash since the dump.
#[tokio::test]
async fn the_trash_waits_for_devices_after_a_restored_dump() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let own = db.space("personal", ann, 1).await;
    let old = new_id();
    db.exec(
        "insert into records (id, space_id, seq, key_id, ciphertext, trashed_at)
         values ($1, $2, 1, 'k', '\\x01', now() - interval '31 days')",
        &[&old, &own],
    )
    .await;
    let none = TrashPurged::default();
    // The dump has no epoch: the job runs before any device has pulled.
    assert_eq!(db.int("select count(*) from sync_epoch", &[]).await, 0);
    assert_eq!(jobs::empty_trash(&db.pool).await.unwrap(), none);
    let began = "update sync_epoch set created_at = now() - $1::text::interval";
    db.exec(began, &[&"2 days 23 hours"]).await;
    assert_eq!(jobs::empty_trash(&db.pool).await.unwrap(), none);
    db.exec(began, &[&"3 days 1 minute"]).await;
    assert_eq!(
        jobs::empty_trash(&db.pool).await.unwrap(),
        TrashPurged {
            lists: 0,
            records: 1,
            ..TrashPurged::default()
        }
    );
    db.finish().await;
}

#[tokio::test]
async fn attachments_stay_as_long_as_their_task() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let list = db.space("list", ann, 5).await;
    let gone = db.space("list", ann, 5).await;
    let dir = std::path::PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("j-{}", new_id()));
    let files = Files::new(FilesConfig {
        dir: dir.to_str().unwrap().to_owned(),
        s3: None,
        max_file_bytes: 1000,
        quota_bytes: 10_000,
        trial_quota_bytes: None,
        max_files: None,
        max_lists: None,
    })
    .unwrap();
    db.record(gone, gone, 1, 10, None).await;
    db.trashed(gone, gone, "30 days 1 minute").await;
    let mut ids = Vec::new();
    for (n, (space, ago)) in [
        (list, "29 days 23 hours 59 minutes"),
        (list, "30 days 1 minute"),
        (gone, "1 day"),
    ]
    .into_iter()
    .enumerate()
    {
        let (task, id) = (new_id(), new_id());
        db.record(space, task, i64::try_from(n).unwrap() + 2, 10, None)
            .await;
        db.trashed(space, task, ago).await;
        let up = Upload {
            space,
            id,
            item: task,
            user: ann,
            length: None,
        };
        put_file(&db.pool, &files, up, axum::body::Body::from("sealed"))
            .await
            .unwrap();
        ids.push((space, id));
    }
    db.exec(
        "update files set created_at = now() - interval '40 days'",
        &[],
    )
    .await;
    let mut conn = db.pool.get().await.unwrap();
    let stored = || {
        ids.iter()
            .map(|(space, id)| dir.join(space.to_string()).join(id.to_string()).exists())
            .collect::<Vec<_>>()
    };
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 0);
    jobs::purge_trash(&db.pool, now_ms(), 500).await.unwrap();
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 2);
    assert_eq!(stored(), [true, false, false]);
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn usage_sweep_keeps_30_days() {
    let Some(db) = Db::new().await else { return };
    for days in [0_i32, 29, 30, 31, 90] {
        db.exec(
            "insert into usage_events (day, device, event, platform)
             values (current_date - $1::int, $2, 'open', 'web')",
            &[&days, &new_id()],
        )
        .await;
    }
    let pool = db.pool.get().await.unwrap();
    assert_eq!(jobs::sweep_usage(&**pool).await.unwrap(), 2);
    assert_eq!(db.int("select count(*) from usage_events", &[]).await, 3);
    drop(pool);
    db.finish().await;
}

#[tokio::test]
async fn what_a_session_pushed_last_goes_after_the_next_month() {
    let Some(db) = Db::new().await else { return };
    for months in [0_i32, 1, 2, 5] {
        db.exec(
            "insert into last_pushes (slot, push, record_ids, seqs, month)
             values (sha256($1::text::bytea), sha256($1::text::bytea), '{}', '{}',
               date_trunc('month', current_date) - $2::int * interval '1 month')",
            &[&months.to_string(), &months],
        )
        .await;
    }
    let pool = db.pool.get().await.unwrap();
    let went = ensydo_server::sync::sweep_last_pushes(&**pool).await;
    assert_eq!(went.unwrap(), 2);
    assert_eq!(db.int("select count(*) from last_pushes", &[]).await, 2);
    drop(pool);
    db.finish().await;
}

#[tokio::test]
async fn handshake_sweep_deletes_the_expired() {
    let Some(db) = Db::new().await else { return };
    db.exec(
        "insert into handshakes (kind, id, expires_at) values
           ('link', 'old', now() - interval '1 minute'),
           ('link', 'new', now() + interval '1 minute')",
        &[],
    )
    .await;
    let pool = db.pool.get().await.unwrap();
    assert_eq!(jobs::sweep_handshakes(&**pool).await.unwrap(), 1);
    assert_eq!(
        db.int("select count(*) from handshakes where id = 'new'", &[])
            .await,
        1
    );
    drop(pool);
    db.finish().await;
}

#[tokio::test]
async fn feedback_purge_drops_threads_quiet_past_the_keep_days() {
    let Some(db) = Db::new().await else { return };
    let days = ensydo_server::feedback::FEEDBACK_KEEP_DAYS;
    for ago in [days + 1, days - 1] {
        db.exec(
            "insert into feedback_threads (key_hash, locale, mode, last_message_at)
             values ('\\x00', 'en', 'local', now() - $1::int * interval '1 day')",
            &[&ago],
        )
        .await;
    }
    ensydo_server::feedback::purge(&db.pool.get().await.unwrap())
        .await
        .unwrap();
    assert_eq!(
        db.int("select count(*) from feedback_threads", &[]).await,
        1
    );
    db.finish().await;
}

#[tokio::test]
async fn stats_report_counts_people_and_usage() {
    let Some(db) = Db::new().await else { return };
    let a = db.user("a@example.com").await;
    db.user("b@example.com").await;
    db.exec("update users set signup_ref = 'ad' where id = $1", &[&a])
        .await;
    db.exec(
        "insert into usage_events (day, device, event, platform) values
           (current_date, $1, 'open', 'web'), (current_date, $2, 'open', 'web'),
           (current_date - 20, $1, 'open', 'web')",
        &[&new_id(), &new_id()],
    )
    .await;
    let pool = db.pool.get().await.unwrap();
    let report = jobs::stats_report(&**pool, true).await.unwrap();
    let cohorts = report["funnel"]["cohorts"].as_array().unwrap();
    let signups: i64 = cohorts.iter().map(|c| c["signups"].as_i64().unwrap()).sum();
    assert_eq!(signups, 2);
    assert!(cohorts.iter().any(|c| c["ref"] == "ad"));
    assert_eq!(report["funnel"]["weeklyActive"], 0);
    assert_eq!(report["funnel"]["retained"]["signedUp"], 0);
    let usage = report["usage"].as_array().unwrap();
    assert_eq!(usage.len(), 1, "{usage:?}");
    assert_eq!(usage[0]["devices"], 2);
    // Without USAGE_STATS: the funnel only.
    let report = jobs::stats_report(&**pool, false).await.unwrap();
    assert!(report.get("usage").is_none());
    drop(pool);
    db.finish().await;
}

#[tokio::test]
async fn counters_follow_every_write_and_the_reconcile_repairs_drift() {
    let Some(db) = Db::new().await else { return };
    let owner = db.user("count@example.com").await;
    let s = db.space("personal", owner, 0).await;
    let (r1, r2) = (new_id(), new_id());
    db.record(s, r1, 1, 100, None).await;
    db.record(s, r2, 2, 50, None).await;
    assert_eq!(db.usage(s).await, (2, 150));
    // Rewritten bigger, then a tombstone, then deleted.
    db.exec(
        "update records set ciphertext = $3 where space_id = $1 and id = $2",
        &[&s, &r1, &vec![0_u8; 120]],
    )
    .await;
    assert_eq!(db.usage(s).await, (2, 170));
    db.exec(
        "update records set ciphertext = null, key_id = null where space_id = $1 and id = $2",
        &[&s, &r2],
    )
    .await;
    assert_eq!(db.usage(s).await, (1, 120));
    assert_eq!(db.markers(s).await, 1);
    // The marker written again (an old backup), and gone once more.
    db.exec(
        "update records set ciphertext = $3, key_id = 'k' where space_id = $1 and id = $2",
        &[&s, &r2, &vec![0_u8; 5]],
    )
    .await;
    assert_eq!((db.usage(s).await, db.markers(s).await), ((2, 125), 0));
    db.exec(
        "update records set ciphertext = null, key_id = null where space_id = $1 and id = $2",
        &[&s, &r2],
    )
    .await;
    assert_eq!(db.markers(s).await, 1);
    db.exec("delete from records where space_id = $1", &[&s])
        .await;
    assert_eq!((db.usage(s).await, db.markers(s).await), ((0, 0), 0));
    // A space deleted with its records: its counter goes along.
    db.record(s, r1, 3, 10, None).await;
    db.exec("delete from spaces where id = $1", &[&s]).await;
    assert_eq!(
        db.int(
            "select count(*) from space_usage where space_id = $1",
            &[&s]
        )
        .await,
        0
    );

    // Drift (something outside the server): the reconcile recounts just those spaces.
    let t = db.space("personal", owner, 0).await;
    db.record(t, new_id(), 1, 30, None).await;
    let u = db.space("list", owner, 0).await;
    db.record(u, new_id(), 1, 5, None).await;
    db.exec(
        "update space_usage set records = 9, bytes = 9 where space_id = $1",
        &[&t],
    )
    .await;
    db.exec("delete from space_usage where space_id = $1", &[&u])
        .await;
    // One whose only drift is its markers.
    let v = db.space("list", owner, 0).await;
    db.exec(
        "insert into records (space_id, id, seq) values ($1, $2, 1)",
        &[&v, &new_id()],
    )
    .await;
    assert_eq!((db.usage(v).await, db.markers(v).await), ((0, 0), 1));
    db.exec(
        "update space_usage set markers = 7 where space_id = $1",
        &[&v],
    )
    .await;
    assert_eq!(jobs::reconcile_usage(&db.pool).await.unwrap(), 3);
    assert_eq!(db.usage(t).await, (1, 30));
    assert_eq!(db.usage(u).await, (1, 5));
    assert_eq!(db.markers(v).await, 1);
    assert_eq!(jobs::reconcile_usage(&db.pool).await.unwrap(), 0);
    db.finish().await;
}

#[tokio::test]
async fn the_record_quota_reads_the_owners_counters() {
    let Some(db) = Db::new().await else { return };
    let owner = db.user("quota@example.com").await;
    let mine = db.space("personal", owner, 0).await;
    let list = db.space("list", owner, 0).await;
    db.record(mine, new_id(), 1, 10, None).await;
    db.record(list, new_id(), 1, 10, None).await;
    // Someone else's list the owner only edits: not theirs to count.
    let other = db.user("other@example.com").await;
    let theirs = db.space("list", other, 0).await;
    db.exec(
        "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
        &[&theirs, &owner],
    )
    .await;
    for _ in 0..5 {
        db.record(theirs, new_id(), 1, 10, None).await;
    }
    let one = Growth {
        records: 1,
        bytes: 10,
    };
    let none = Growth {
        records: 0,
        bytes: 0,
    };
    let conn = db.pool.get().await.unwrap();
    // Room for 3: 2 owned, so one more fits and the next in the same push (the first not
    // written yet) doesn't.
    let quota = RecordQuota::new(3, 1_000_000, 1_000);
    assert!(quota.allows(&**conn, owner, one, none).await.unwrap());
    assert!(!quota.allows(&**conn, owner, one, one).await.unwrap());
    // The other one owns 5: over a quota of 3 already.
    assert!(!quota.allows(&**conn, other, one, none).await.unwrap());
    drop(conn);
    db.finish().await;
}

#[tokio::test]
async fn new_records_wait_once_the_owner_keeps_too_many_markers() {
    let Some(db) = Db::new().await else { return };
    let owner = db.user("markers@example.com").await;
    let mine = db.space("personal", owner, 0).await;
    let list = db.space("list", owner, 0).await;
    for space in [mine, list] {
        db.exec(
            "insert into records (space_id, id, seq) values ($1, $2, 1)",
            &[&space, &new_id()],
        )
        .await;
    }
    let one = Growth {
        records: 1,
        bytes: 10,
    };
    let edit = Growth {
        records: 0,
        bytes: 10,
    };
    let none = Growth::default();
    let conn = db.pool.get().await.unwrap();
    // Two markers over both spaces: at a limit of 2 nothing new, but edits go.
    let quota = RecordQuota::new(1_000, 1_000_000, 2);
    assert!(!quota.allows(&**conn, owner, one, none).await.unwrap());
    assert!(quota.allows(&**conn, owner, edit, none).await.unwrap());
    // Below it new ones go too.
    let quota = RecordQuota::new(1_000, 1_000_000, 3);
    assert!(quota.allows(&**conn, owner, one, none).await.unwrap());
    // Read again when near: a marker more counts at the next push, and a deleted list's go.
    db.exec(
        "insert into records (space_id, id, seq) values ($1, $2, 2)",
        &[&list, &new_id()],
    )
    .await;
    let quota = RecordQuota::new(1_000, 1_000_000, 3);
    assert!(!quota.allows(&**conn, owner, one, none).await.unwrap());
    db.exec("delete from spaces where id = $1", &[&list]).await;
    assert!(quota.allows(&**conn, owner, one, none).await.unwrap());
    drop(conn);
    db.finish().await;
}
