//! Attachments (files.rs) against a real database and a disk: what an upload holds while its body
//! comes in, and the hourly cleanup. The routes are ts-tests/api/files.test.ts'.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::disallowed_methods,
    reason = "the tests play the disk the files are on"
)]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::path::PathBuf;
use std::time::Duration;

use axum::body::{Body, Bytes};
use deadpool_postgres::Pool;
use ensydo_server::auth::create_password_user;
use ensydo_server::config::FilesConfig;
use ensydo_server::data_key::DataKey;
use ensydo_server::db;
use ensydo_server::files::{
    Copy, Files, Upload, clean_up_files, copy_file_to, delete_file, get_file, missing_files,
    put_file,
};
use uuid::Uuid;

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
        let name = format!("ensydo_files_{}", new_id().simple());
        admin_exec(&admin, &format!("create database {name}")).await;
        let url = match admin.rsplit_once('/') {
            Some((base, _)) => format!("{base}/{name}"),
            None => panic!("TEST_DATABASE_URL has no database"),
        };
        let pool = db::connect(&url).unwrap();
        db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
        Some(Self { admin, name, pool })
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

    /// A list `owner` owns.
    async fn list(&self, owner: Uuid) -> Uuid {
        let id = new_id();
        let db = self.pool.get().await.unwrap();
        db.execute("insert into spaces (id, kind) values ($1, 'list')", &[&id])
            .await
            .unwrap();
        db.execute(
            "insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')",
            &[&id, &owner],
        )
        .await
        .unwrap();
        id
    }

    async fn member(&self, space: Uuid, user: Uuid, role: &str) {
        let db = self.pool.get().await.unwrap();
        db.execute(
            "insert into space_members (space_id, user_id, role) values ($1, $2, $3)",
            &[&space, &user, &role],
        )
        .await
        .unwrap();
    }

    /// The rows of the list's files.
    async fn rows(&self, space: Uuid) -> Vec<Uuid> {
        self.pool
            .get()
            .await
            .unwrap()
            .query(
                "select id from files where space_id = $1 order by id",
                &[&space],
            )
            .await
            .unwrap()
            .iter()
            .map(|r| r.get("id"))
            .collect()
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

/// Attachments in a directory of their own.
fn files() -> (Files, PathBuf) {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("files-{}", new_id()));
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
    (files, dir)
}

fn upload(space: Uuid, id: Uuid, user: Uuid) -> Upload {
    Upload {
        space,
        id,
        item: new_id(),
        user,
        length: None,
    }
}

#[tokio::test]
async fn an_upload_holds_no_connection_while_its_body_comes_in() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let (files, dir) = files();
    // With every connection of the pool but one taken, the body gets that one while it's read.
    let mut taken = Vec::new();
    for _ in 1..db.pool.status().max_size {
        taken.push(db.pool.get().await.unwrap());
    }
    let pool = db.pool.clone();
    let body = Body::from_stream(futures_util::stream::once(async move {
        match tokio::time::timeout(Duration::from_secs(5), pool.get()).await {
            Ok(Ok(_)) => Ok(Bytes::from_static(b"sealed")),
            _ => Err("no connection left while the body comes in"),
        }
    }));
    let id = new_id();
    put_file(&db.pool, &files, upload(list, id, ann), body)
        .await
        .unwrap();
    drop(taken);
    assert_eq!(db.rows(list).await, [id]);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn the_cleanup_goes_past_a_file_it_cannot_delete_and_tries_it_again() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let (files, dir) = files();
    let (stuck, gone) = (Uuid::from_u128(1), Uuid::from_u128(2));
    for id in [stuck, gone] {
        put_file(
            &db.pool,
            &files,
            upload(list, id, ann),
            Body::from("sealed"),
        )
        .await
        .unwrap();
    }
    // A directory where the file was: deleting it fails.
    let at = dir.join(list.to_string()).join(stuck.to_string());
    std::fs::remove_file(&at).unwrap();
    std::fs::create_dir(&at).unwrap();
    let mut conn = db.pool.get().await.unwrap();
    // Their items were never pushed; within the grace hours they stay.
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 0);
    conn.execute(
        "update files set created_at = now() - interval '2 days'",
        &[],
    )
    .await
    .unwrap();
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 1);
    assert_eq!(db.rows(list).await, [stuck]);
    assert!(!dir.join(list.to_string()).join(gone.to_string()).exists());

    std::fs::remove_dir(&at).unwrap();
    std::fs::write(&at, "sealed").unwrap();
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 1);
    assert!(db.rows(list).await.is_empty());
    assert!(!at.exists());
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn a_move_back_brings_the_bytes_where_the_cleanup_stopped_before_the_row() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (list, other) = (db.list(ann).await, db.list(ann).await);
    let (files, dir) = files();
    let id = new_id();
    for space in [list, other] {
        put_file(
            &db.pool,
            &files,
            upload(space, id, ann),
            Body::from("sealed"),
        )
        .await
        .unwrap();
    }
    // The cleanup got as far as the file in the first list: its row is still there.
    let at = dir.join(list.to_string()).join(id.to_string());
    std::fs::remove_file(&at).unwrap();
    copy_file_to(
        &db.pool,
        &files,
        Copy {
            from: other,
            source: id,
            space: list,
            id,
            item: new_id(),
            user: ann,
        },
    )
    .await
    .unwrap();
    assert_eq!(db.rows(list).await, [id]);
    assert_eq!(std::fs::read(&at).unwrap(), b"sealed");
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn a_copy_over_a_smaller_file_counts_its_size_within_the_quota() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (list, other) = (db.list(ann).await, db.list(ann).await);
    let (mut files, dir) = files();
    files.cfg.quota_bytes = 1500;
    let id = new_id();
    for (space, body) in [(list, vec![3; 2]), (other, vec![3; 900])] {
        let up = upload(space, id, ann);
        put_file(&db.pool, &files, up, Body::from(body))
            .await
            .unwrap();
    }
    let copy = Copy {
        from: other,
        source: id,
        space: list,
        id,
        item: new_id(),
        user: ann,
    };
    let used = async || {
        let conn = db.pool.get().await.unwrap();
        ensydo_server::files::used_bytes(&**conn, ann)
            .await
            .unwrap()
    };
    // 900 more don't fit: nothing changes, the file neither.
    assert!(copy_file_to(&db.pool, &files, copy).await.is_err());
    assert_eq!(used().await, 902);
    let at = dir.join(list.to_string()).join(id.to_string());
    assert_eq!(std::fs::read(&at).unwrap().len(), 2);

    files.cfg.quota_bytes = 1800;
    copy_file_to(&db.pool, &files, copy).await.unwrap();
    assert_eq!(used().await, 1800);
    assert_eq!(std::fs::read(&at).unwrap().len(), 900);
    // Again (Undo) needs no more room, even over the quota.
    files.cfg.quota_bytes = 1000;
    copy_file_to(&db.pool, &files, copy).await.unwrap();
    assert_eq!(used().await, 1800);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn the_cleanup_takes_a_deleted_lists_files_at_once() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (list, other) = (db.list(ann).await, db.list(ann).await);
    let (files, dir) = files();
    let id = new_id();
    for space in [list, other] {
        let up = upload(space, id, ann);
        put_file(&db.pool, &files, up, Body::from("sealed"))
            .await
            .unwrap();
    }
    let mut conn = db.pool.get().await.unwrap();
    let tx = conn.transaction().await.unwrap();
    ensydo_server::sync::delete_list_space(&*tx, list)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 1);
    assert!(db.rows(list).await.is_empty());
    assert!(!dir.join(list.to_string()).join(id.to_string()).exists());
    assert_eq!(db.rows(other).await, [id], "within its day");
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn a_file_deleted_while_it_is_copied_again_leaves_nothing_stored() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (list, other) = (db.list(ann).await, db.list(ann).await);
    let (files, dir) = files();
    let id = new_id();
    for space in [list, other] {
        let up = upload(space, id, ann);
        put_file(&db.pool, &files, up, Body::from("sealed"))
            .await
            .unwrap();
    }
    // Large, so the copy is still running when the file is deleted.
    let source = dir.join(other.to_string()).join(id.to_string());
    std::fs::write(&source, vec![7; 300_000_000]).unwrap();
    let item = new_id();
    let copy = copy_file_to(
        &db.pool,
        &files,
        Copy {
            from: other,
            source: id,
            space: list,
            id,
            item,
            user: ann,
        },
    );
    let delete = async {
        let conn = db.pool.get().await.unwrap();
        let taken = "select 1 from files where space_id = $1 and item_id = $2";
        while conn
            .query_opt(taken, &[&list, &item])
            .await
            .unwrap()
            .is_none()
        {}
        delete_file(&db.pool, &files, list, id, ann).await.unwrap();
    };
    let (copied, ()) = tokio::join!(copy, delete);
    copied.unwrap();
    assert!(db.rows(list).await.is_empty());
    assert!(!dir.join(list.to_string()).join(id.to_string()).exists());
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The same file came another way while an upload was being recorded, and the upload is refused: the
/// file that is on the list stays.
#[tokio::test]
async fn a_refused_upload_leaves_the_file_that_came_another_way() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let bob = db.user("bob@example.com").await;
    let list = db.list(ann).await;
    db.member(list, bob, "editor").await;
    let (files, dir) = files();
    let [kept, dropped] = [1, 2].map(Uuid::from_u128);
    let stored = |id: Uuid| dir.join(list.to_string()).join(id.to_string());

    // Bob's uploads are stored and wait to be recorded.
    let mut conn = db.pool.get().await.unwrap();
    let hold = conn.transaction().await.unwrap();
    hold.execute("select 1 from users where id = $1 for update", &[&bob])
        .await
        .unwrap();
    let put = |id| {
        put_file(
            &db.pool,
            &files,
            upload(list, id, bob),
            Body::from("sealed"),
        )
    };
    let meanwhile = async {
        let both = async {
            while !(stored(kept).exists() && stored(dropped).exists()) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        };
        tokio::time::timeout(Duration::from_secs(10), both)
            .await
            .expect("both uploads are stored");
        hold.execute(
            "insert into files (space_id, id, item_id, size) values ($1, $2, $2, 6)",
            &[&list, &kept],
        )
        .await
        .unwrap();
        hold.execute("delete from space_members where user_id = $1", &[&bob])
            .await
            .unwrap();
        hold.commit().await.unwrap();
    };
    let (one, two, ()) = tokio::join!(put(kept), put(dropped), meanwhile);
    assert!(one.is_err() && two.is_err());
    assert_eq!(db.rows(list).await, [kept]);
    assert_eq!(std::fs::read(stored(kept)).unwrap(), b"sealed");
    assert!(!stored(dropped).exists());
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A task restored from a backup after it was deleted for good goes on under a new ID, in the same
/// list, with the file the server still has (zrVb0iBW).
#[tokio::test]
async fn a_file_goes_on_with_its_items_new_id_in_the_same_list() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let (files, dir) = files();
    let id = new_id();
    let up = upload(list, id, ann);
    put_file(&db.pool, &files, up, Body::from("sealed"))
        .await
        .unwrap();
    let item = new_id();
    let to_item = || Copy {
        from: list,
        source: id,
        space: list,
        id,
        item,
        user: ann,
    };
    copy_file_to(&db.pool, &files, to_item()).await.unwrap();
    let at = dir.join(list.to_string()).join(id.to_string());
    assert_eq!(std::fs::read(&at).unwrap(), b"sealed");
    let row = "select 1 from files where space_id = $1 and id = $2 and item_id = $3";
    let conn = db.pool.get().await.unwrap();
    assert!(
        conn.query_opt(row, &[&list, &id, &item])
            .await
            .unwrap()
            .is_some()
    );
    drop(conn);
    // The server can't look at it (here: its folder is a file): that isn't missing.
    let (folder, aside) = (dir.join(list.to_string()), dir.join("aside"));
    std::fs::rename(&folder, &aside).unwrap();
    std::fs::write(&folder, "").unwrap();
    assert!(copy_file_to(&db.pool, &files, to_item()).await.is_err());
    assert_eq!(db.rows(list).await.len(), 1);
    std::fs::remove_file(&folder).unwrap();
    std::fs::rename(&aside, &folder).unwrap();
    // The cleanup deleted the file and stopped before its row: missing, so the app uploads it.
    std::fs::remove_file(&at).unwrap();
    assert!(copy_file_to(&db.pool, &files, to_item()).await.is_err());
    assert!(db.rows(list).await.is_empty());
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The hourly cleanup may only take files nobody has any more: the attachment of a task that's
/// still there stays, however old it is.
#[tokio::test]
async fn the_cleanup_keeps_the_files_of_items_that_are_still_there() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (list, other) = (db.list(ann).await, db.list(ann).await);
    let (files, dir) = files();
    let (kept, purged, elsewhere) = (new_id(), new_id(), new_id());
    let mut items = Vec::new();
    for id in [kept, purged, elsewhere] {
        let up = upload(list, id, ann);
        items.push(up.item);
        put_file(&db.pool, &files, up, Body::from("sealed"))
            .await
            .unwrap();
    }
    let mut conn = db.pool.get().await.unwrap();
    let sealed: Option<&[u8]> = Some(b"sealed");
    // One item is there, one was deleted for good, one moved to the other list.
    for (seq, (space, item, content)) in [
        (list, items[0], sealed),
        (list, items[1], None),
        (other, items[2], sealed),
    ]
    .into_iter()
    .enumerate()
    {
        conn.execute(
            "insert into records (space_id, id, key_id, seq, ciphertext)
             values ($1, $2, case when $4::bytea is null then null else 'k' end, $3, $4)",
            &[&space, &item, &i64::try_from(seq).unwrap(), &content],
        )
        .await
        .unwrap();
    }
    conn.execute(
        "update files set created_at = now() - interval '1 year'",
        &[],
    )
    .await
    .unwrap();
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 2);
    assert_eq!(db.rows(list).await, [kept]);
    let folder = dir.join(list.to_string());
    assert_eq!(
        std::fs::read(folder.join(kept.to_string())).unwrap(),
        b"sealed"
    );
    assert!(!folder.join(purged.to_string()).exists());
    assert!(!folder.join(elsewhere.to_string()).exists());
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The cleanup deletes one file after the other, which can take minutes: a task that comes back
/// meanwhile (an Undo, a move back) still has its attachment.
#[tokio::test]
async fn the_cleanup_leaves_a_file_whose_task_comes_back_while_it_runs() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let (files, dir) = files();
    // In the order the cleanup takes them.
    let [first, undone, moved_back] = [1, 2, 3].map(Uuid::from_u128);
    let mut items = Vec::new();
    for id in [first, undone, moved_back] {
        let up = upload(list, id, ann);
        items.push(up.item);
        put_file(&db.pool, &files, up, Body::from("sealed"))
            .await
            .unwrap();
    }
    let mut conn = db.pool.get().await.unwrap();
    let old = "update files set created_at = now() - interval '2 days'";
    conn.execute(old, &[]).await.unwrap();

    // It stops at the first one, the others on its list already.
    let hold = conn.transaction().await.unwrap();
    hold.execute("select 1 from files where id = $1 for update", &[&first])
        .await
        .unwrap();
    let pool = db.pool.clone();
    let cleanup = tokio::spawn(async move {
        let mut conn = pool.get().await.unwrap();
        clean_up_files(&mut conn, &files, 24).await.unwrap()
    });
    let other = db.pool.get().await.unwrap();
    let waiting = "select exists (select 1 from pg_stat_activity
                   where datname = current_database() and wait_event_type = 'Lock')";
    let stops = async {
        while !other
            .query_one(waiting, &[])
            .await
            .unwrap()
            .get::<_, bool>(0)
        {
            assert!(!cleanup.is_finished());
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(20), stops)
        .await
        .expect("the cleanup stops at the first file");
    other
        .execute(
            "insert into records (space_id, id, key_id, seq, ciphertext)
             values ($1, $2, 'k', 1, 'sealed')",
            &[&list, &items[1]],
        )
        .await
        .unwrap();
    let again = "update files set created_at = now() where id = $1";
    other.execute(again, &[&moved_back]).await.unwrap();
    hold.rollback().await.unwrap();

    let cleaned = tokio::time::timeout(Duration::from_secs(20), cleanup)
        .await
        .expect("the cleanup goes on");
    assert_eq!(cleaned.unwrap(), 1);
    assert_eq!(db.rows(list).await, [undone, moved_back]);
    let folder = dir.join(list.to_string());
    assert!(!folder.join(first.to_string()).exists());
    for id in [undone, moved_back] {
        let stored = std::fs::read(folder.join(id.to_string())).unwrap();
        assert_eq!(stored, b"sealed");
    }
    drop((conn, other));
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A task keeps its files' IDs when it moves, so two lists can hold the same one: deleting it in
/// one leaves the other list's alone, and the list's other files.
#[tokio::test]
async fn deleting_a_file_leaves_every_other_file() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (list, other) = (db.list(ann).await, db.list(ann).await);
    let (files, dir) = files();
    let id = new_id();
    for space in [list, other] {
        let up = upload(space, id, ann);
        put_file(&db.pool, &files, up, Body::from("sealed"))
            .await
            .unwrap();
    }
    let next = upload(list, new_id(), ann);
    put_file(&db.pool, &files, next, Body::from("sealed"))
        .await
        .unwrap();
    delete_file(&db.pool, &files, list, id, ann).await.unwrap();
    assert_eq!(db.rows(list).await, [next.id]);
    assert_eq!(db.rows(other).await, [id]);
    assert!(dir.join(other.to_string()).join(id.to_string()).exists());
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// Whoever may only look at a list changes none of its files, and nobody reaches the files of a
/// list they aren't in, or of one that was deleted.
#[tokio::test]
async fn only_who_may_write_a_list_changes_its_files() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let viewer = db.user("viewer@example.com").await;
    let stranger = db.user("stranger@example.com").await;
    let list = db.list(ann).await;
    db.member(list, viewer, "viewer").await;
    let (files, dir) = files();
    let id = new_id();
    let up = upload(list, id, ann);
    put_file(&db.pool, &files, up, Body::from("sealed"))
        .await
        .unwrap();
    let missing = async |user: Uuid| {
        let conn = db.pool.get().await.unwrap();
        missing_files(&**conn, user, &[(list, new_id())])
            .await
            .unwrap()
            .len()
    };
    let copy = |from: Uuid, space: Uuid, user: Uuid| Copy {
        from,
        source: id,
        space,
        id: new_id(),
        item: new_id(),
        user,
    };
    for user in [viewer, stranger] {
        let own = db.list(user).await;
        let up = upload(own, id, user);
        put_file(&db.pool, &files, up, Body::from("mine"))
            .await
            .unwrap();
        // Neither a new one nor over the one that's there.
        for file in [new_id(), id] {
            let up = upload(list, file, user);
            assert!(
                put_file(&db.pool, &files, up, Body::from("x"))
                    .await
                    .is_err()
            );
        }
        assert!(delete_file(&db.pool, &files, list, id, user).await.is_err());
        assert!(
            copy_file_to(&db.pool, &files, copy(own, list, user))
                .await
                .is_err()
        );
        assert_eq!(missing(user).await, 0);
        // Reading is what sets the two apart.
        let reads = user == viewer;
        let read = get_file(&db.pool, &files, list, id, user).await;
        assert_eq!(read.is_ok(), reads);
        let taken = copy_file_to(&db.pool, &files, copy(list, own, user)).await;
        assert_eq!(taken.is_ok(), reads);
    }
    assert_eq!(db.rows(list).await, [id]);
    let at = dir.join(list.to_string()).join(id.to_string());
    assert_eq!(std::fs::read(&at).unwrap(), b"sealed");
    assert_eq!(missing(ann).await, 1);

    let mut conn = db.pool.get().await.unwrap();
    let tx = conn.transaction().await.unwrap();
    ensydo_server::sync::delete_list_space(&*tx, list)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    drop(conn);
    // Even with a membership left over.
    let left = db.pool.get().await.unwrap();
    left.execute(
        "insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')
         on conflict do nothing",
        &[&list, &ann],
    )
    .await
    .unwrap();
    drop(left);
    assert!(get_file(&db.pool, &files, list, id, ann).await.is_err());
    let up = upload(list, new_id(), ann);
    assert!(
        put_file(&db.pool, &files, up, Body::from("x"))
            .await
            .is_err()
    );
    assert_eq!(missing(ann).await, 0);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// What others store doesn't use up my space: neither their own lists' files nor those in a list
/// they share with me.
#[tokio::test]
async fn only_the_files_of_my_own_lists_count_for_me() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let bob = db.user("bob@example.com").await;
    let (theirs, mine) = (db.list(ann).await, db.list(bob).await);
    db.member(theirs, bob, "editor").await;
    let (mut files, dir) = files();
    files.cfg.quota_bytes = 1500;
    files.cfg.max_files = Some(2);
    let put = async |space: Uuid, user: Uuid, size: usize| {
        let up = upload(space, new_id(), user);
        put_file(&db.pool, &files, up, Body::from(vec![3; size])).await
    };
    // Bob's upload into Ann's list counts for her too.
    put(theirs, ann, 700).await.unwrap();
    put(theirs, bob, 700).await.unwrap();
    assert!(put(theirs, bob, 1).await.is_err());
    // His own two still fit, by number and by size; the third is one too many.
    put(mine, bob, 700).await.unwrap();
    put(mine, bob, 700).await.unwrap();
    assert!(put(mine, bob, 1).await.is_err());
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A list made offline can get its file before its first record: the upload makes the list, for
/// whoever sent it. An agent makes no lists, this way neither.
#[tokio::test]
async fn a_file_may_come_before_its_new_list_but_not_from_an_agent() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let agent = db.user("agent@example.com").await;
    let conn = db.pool.get().await.unwrap();
    conn.execute(
        "update users set owner_id = $1 where id = $2",
        &[&ann, &agent],
    )
    .await
    .unwrap();
    // Someone else's list, so the server does know some.
    db.list(db.user("bob@example.com").await).await;
    let (files, dir) = files();
    let (list, id) = (new_id(), new_id());
    let up = upload(list, id, agent);
    assert!(
        put_file(&db.pool, &files, up, Body::from("sealed"))
            .await
            .is_err()
    );
    assert!(!dir.join(list.to_string()).join(id.to_string()).exists());
    let up = upload(list, id, ann);
    put_file(&db.pool, &files, up, Body::from("sealed"))
        .await
        .unwrap();
    assert_eq!(db.rows(list).await, [id]);
    let owner: Uuid = conn
        .query_one(
            "select user_id from space_members where space_id = $1 and role = 'owner'",
            &[&list],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(owner, ann);
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The row of a file says whose attachment it is, and the cleanup goes by it: a copy that took
/// the row from a task that's still there would delete that task's attachment with the copy.
#[tokio::test]
async fn a_copy_takes_no_file_away_from_a_task_that_still_has_it() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (home, trip) = (db.list(ann).await, db.list(ann).await);
    let (files, dir) = files();
    let record = async |space: Uuid, item: Uuid, content: Option<&[u8]>| {
        let conn = db.pool.get().await.unwrap();
        conn.execute(
            "insert into records (space_id, id, key_id, seq, ciphertext)
             values ($1, $2, case when $3::bytea is null then null else 'k' end,
               (select count(*) from records), $3)
             on conflict (space_id, id) do update
               set ciphertext = excluded.ciphertext, key_id = excluded.key_id",
            &[&space, &item, &content],
        )
        .await
        .unwrap();
    };
    // Three tasks at home with a file each, and one on the trip.
    let mut ups = Vec::new();
    for space in [home, home, home, trip] {
        let up = upload(space, new_id(), ann);
        put_file(&db.pool, &files, up, Body::from("sealed"))
            .await
            .unwrap();
        record(space, up.item, Some(b"sealed")).await;
        ups.push(up);
    }
    let whose = async || {
        let conn = db.pool.get().await.unwrap();
        let rows = conn
            .query("select space_id, id, item_id from files", &[])
            .await
            .unwrap();
        let mut all: Vec<(Uuid, Uuid, Uuid)> = rows
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect();
        all.sort();
        all
    };
    let copy = async |from: (Uuid, Uuid), to: (Uuid, Uuid), item: Uuid| {
        let copy = Copy {
            from: from.0,
            source: from.1,
            space: to.0,
            id: to.1,
            item,
            user: ann,
        };
        copy_file_to(&db.pool, &files, copy).await
    };
    let before = whose().await;
    let one = (home, ups[0].id);
    // Onto itself, from another file of the list, from one on another list.
    for from in [one, (home, ups[1].id), (trip, ups[3].id)] {
        copy(from, one, new_id()).await.unwrap();
        assert_eq!(whose().await, before);
    }

    // The first task is deleted for good (another list has a task with its ID, as after a move):
    // now the file goes to the copy, and only that file.
    record(home, ups[0].item, None).await;
    record(trip, ups[0].item, Some(b"sealed")).await;
    let next = new_id();
    copy(one, one, next).await.unwrap();
    let mut want = before.clone();
    for row in &mut want {
        if (row.0, row.1) == one {
            row.2 = next;
        }
    }
    assert_eq!(whose().await, want);

    // A task moved away and back (Undo) finds its file: only that one becomes the new task's.
    let two = (home, ups[1].id);
    let away = Upload {
        item: new_id(),
        ..upload(trip, two.1, ann)
    };
    put_file(&db.pool, &files, away, Body::from("sealed"))
        .await
        .unwrap();
    want.push((trip, two.1, away.item));
    copy((trip, two.1), two, next).await.unwrap();
    want.iter_mut()
        .filter(|row| (row.0, row.1) == two)
        .for_each(|row| row.2 = next);
    want.sort();
    assert_eq!(whose().await, want);

    // The stored file is gone: so is its row, for the app to upload it again. The others stay.
    std::fs::remove_file(dir.join(home.to_string()).join(one.1.to_string())).unwrap();
    assert!(copy(one, one, next).await.is_err());
    want.retain(|row| (row.0, row.1) != one);
    assert_eq!(whose().await, want);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}
