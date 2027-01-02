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

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode};
use deadpool_postgres::Pool;
use ensydo_server::auth::create_password_user;
use ensydo_server::config::{FilesConfig, S3Config};
use ensydo_server::data_key::DataKey;
use ensydo_server::db;
use ensydo_server::error::ApiError;
use ensydo_server::files::{
    Copy, Files, Upload, clean_up_files, copy_file_to, delete_file, forget_removed, get_file,
    missing_files, put_file, used_bytes,
};
use ensydo_server::storage::Look;
use http_body_util::BodyExt as _;
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use tokio_postgres::types::ToSql;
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

    /// The server has this record: there, or deleted for good.
    async fn record(&self, space: Uuid, id: Uuid, there: bool) {
        self.exec(
            "insert into records (space_id, id, key_id, seq, ciphertext)
             values ($1, $2, case when $3 then 'k' end, 1, case when $3 then 'sealed'::bytea end)
             on conflict (space_id, id) do update
               set key_id = excluded.key_id, ciphertext = excluded.ciphertext",
            &[&space, &id, &there],
        )
        .await;
    }

    async fn exec(&self, sql: &str, params: &[&(dyn ToSql + Sync)]) {
        let db = self.pool.get().await.unwrap();
        db.execute(sql, params).await.unwrap();
    }

    /// The files' last upload or copy was `ago`.
    async fn age(&self, ago: &str) {
        let sql = "update files set created_at = now() - $1::text::interval";
        self.exec(sql, &[&ago]).await;
    }

    async fn clean(&self, files: &Files) -> usize {
        let mut db = self.pool.get().await.unwrap();
        clean_up_files(&mut db, files, 24).await.unwrap()
    }

    /// Which records the file stands for: the one its row names, and the others.
    async fn stands_for(&self, space: Uuid, id: Uuid) -> (Uuid, Vec<Uuid>) {
        let db = self.pool.get().await.unwrap();
        let sql = "select item_id, also_for from files where space_id = $1 and id = $2";
        let row = db.query_one(sql, &[&space, &id]).await.unwrap();
        (row.get(0), row.get(1))
    }

    /// Returns once a statement in this database waits for a row another one holds.
    async fn waiting_for_a_row(&self) {
        let db = self.pool.get().await.unwrap();
        let sql = "select 1 from pg_stat_activity
                   where datname = current_database() and wait_event_type = 'Lock'";
        while db.query_opt(sql, &[]).await.unwrap().is_none() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// Returns once `task` waits for what `tx` holds, or is done without waiting.
    async fn blocked_or_done<T>(
        &self,
        task: &tokio::task::JoinHandle<T>,
        tx: &deadpool_postgres::Transaction<'_>,
    ) {
        let sql = "select pg_backend_pid()";
        let holder: i32 = tx.query_one(sql, &[]).await.unwrap().get(0);
        let db = self.pool.get().await.unwrap();
        let sql = "select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))";
        while !task.is_finished() && db.query_opt(sql, &[&holder]).await.unwrap().is_none() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    async fn used(&self, user: Uuid) -> i64 {
        let db = self.pool.get().await.unwrap();
        used_bytes(&**db, user).await.unwrap()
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
fn files() -> (Arc<Files>, PathBuf) {
    files_in(None)
}

/// As [`files`], in a bucket when given one.
fn files_in(s3: Option<S3Config>) -> (Arc<Files>, PathBuf) {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("files-{}", new_id()));
    let files = Files::new(FilesConfig {
        dir: dir.to_str().unwrap().to_owned(),
        s3,
        max_file_bytes: 1000,
        quota_bytes: 10_000,
        trial_quota_bytes: None,
        max_files: None,
        max_lists: None,
    })
    .unwrap();
    (Arc::new(files), dir)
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
    // Their items were never pushed; while those may still come they stay.
    assert_eq!(clean_up_files(&mut conn, &files, 24).await.unwrap(), 0);
    conn.execute(
        "update files set created_at = now() - interval '31 days'",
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
    Arc::get_mut(&mut files).unwrap().cfg.quota_bytes = 1500;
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
        used_bytes(&**conn, ann).await.unwrap()
    };
    // 900 more don't fit: nothing changes, the file neither.
    assert!(copy_file_to(&db.pool, &files, copy).await.is_err());
    assert_eq!(used().await, 902);
    let at = dir.join(list.to_string()).join(id.to_string());
    assert_eq!(std::fs::read(&at).unwrap().len(), 2);

    Arc::get_mut(&mut files).unwrap().cfg.quota_bytes = 1800;
    copy_file_to(&db.pool, &files, copy).await.unwrap();
    assert_eq!(used().await, 1800);
    assert_eq!(std::fs::read(&at).unwrap().len(), 900);
    // Again (Undo) needs no more room, even over the quota.
    Arc::get_mut(&mut files).unwrap().cfg.quota_bytes = 1000;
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
        // Its task went on to the other list: the row is free to take.
        db.record(space, up.item, space == other).await;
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
        delete_file(&db.pool, &files, list, id, None, ann)
            .await
            .unwrap();
    };
    let (copied, ()) = tokio::join!(copy, delete);
    copied.unwrap();
    assert!(db.rows(list).await.is_empty());
    assert!(!dir.join(list.to_string()).join(id.to_string()).exists());
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A delete takes the file first, then its row: a copy that's stored in between goes too, instead
/// of staying without a row.
#[tokio::test]
async fn a_copy_stored_while_a_delete_ends_goes_with_it() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let m = Moved::new(&db, &files).await;
    copy_file_to(&db.pool, &files, m.to(new_id()))
        .await
        .unwrap();
    let stored = format!("/files/{}/{}", m.list, m.file);
    assert!(bucket.stored.lock().unwrap().contains(&stored));
    bucket.go.add_permits(1);

    let gate = Arc::new(Semaphore::new(0));
    *bucket.on_put.lock().unwrap() = Some(gate.clone());
    let (pool, again) = (db.pool.clone(), m.to(new_id()));
    let store = files.clone();
    let copy = tokio::spawn(async move { copy_file_to(&pool, &store, again).await });
    bucket.putting.acquire().await.unwrap().forget();
    // The delete has taken the file, and its row is about to go.
    let mut conn = db.pool.get().await.unwrap();
    let delete = conn.transaction().await.unwrap();
    delete
        .execute("delete from files where space_id = $1", &[&m.list])
        .await
        .unwrap();
    bucket.stored.lock().unwrap().remove(&stored);
    gate.add_permits(1);
    db.blocked_or_done(&copy, &delete).await;
    delete.commit().await.unwrap();
    copy.await.unwrap().unwrap();
    assert!(db.rows(m.list).await.is_empty());
    assert!(!bucket.stored.lock().unwrap().contains(&stored));
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The same for an upload that's refused once it's stored: the file that came another way is being
/// deleted, so nothing stays.
#[tokio::test]
async fn a_refused_upload_stored_while_a_delete_ends_goes_with_it() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let bob = db.user("bob@example.com").await;
    let list = db.list(ann).await;
    db.member(list, bob, "editor").await;
    let (files, dir) = files();
    let up = upload(list, new_id(), bob);
    let stored = dir.join(list.to_string()).join(up.id.to_string());

    // Bob's upload is stored and waits to be recorded.
    let mut conn = db.pool.get().await.unwrap();
    let hold = conn.transaction().await.unwrap();
    hold.execute("delete from space_members where user_id = $1", &[&bob])
        .await
        .unwrap();
    hold.execute("select 1 from users where id = $1 for update", &[&bob])
        .await
        .unwrap();
    let (pool, store) = (db.pool.clone(), files.clone());
    let put = tokio::spawn(async move { put_file(&pool, &store, up, Body::from("sealed")).await });
    db.waiting_for_a_row().await;
    assert!(stored.exists());
    let mut other = db.pool.get().await.unwrap();
    other
        .execute(
            "insert into files (space_id, id, item_id, size) values ($1, $2, $2, 6)",
            &[&list, &up.id],
        )
        .await
        .unwrap();
    let delete = other.transaction().await.unwrap();
    delete
        .execute("delete from files where space_id = $1", &[&list])
        .await
        .unwrap();
    hold.commit().await.unwrap();
    db.blocked_or_done(&put, &delete).await;
    delete.commit().await.unwrap();
    assert!(put.await.unwrap().is_err());
    assert!(db.rows(list).await.is_empty());
    assert!(!stored.exists());
    drop((conn, other));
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
    let asked = [(list, id)];
    let missing = missing_files(&db.pool, &files, ann, &asked).await;
    assert_eq!(missing.unwrap(), asked);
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
    let old = "update files set created_at = now() - interval '31 days', waiting = true";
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
    delete_file(&db.pool, &files, list, id, None, ann)
        .await
        .unwrap();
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
        missing_files(&db.pool, &files, user, &[(list, new_id())])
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
        assert!(
            delete_file(&db.pool, &files, list, id, None, user)
                .await
                .is_err()
        );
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
    Arc::get_mut(&mut files).unwrap().cfg.quota_bytes = 1500;
    Arc::get_mut(&mut files).unwrap().cfg.max_files = Some(2);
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

    // The stored file is gone: the app is told, and that it's missing, to upload it again. The
    // others stay.
    std::fs::remove_file(dir.join(home.to_string()).join(one.1.to_string())).unwrap();
    assert!(copy(one, one, next).await.is_err());
    let all: Vec<_> = want.iter().map(|row| (row.0, row.1)).collect();
    let missing = missing_files(&db.pool, &files, ann, &all).await;
    assert_eq!(missing.unwrap(), [one]);
    assert_eq!(whose().await, want);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A task with a file, moved from `other` to `list` on two devices, each of which gave its copy an
/// ID of its own: the file is stored once in `list`, for both.
struct Moved {
    list: Uuid,
    other: Uuid,
    file: Uuid,
    user: Uuid,
}

impl Moved {
    async fn new(db: &Db, files: &Files) -> Self {
        let user = db.user("ann@example.com").await;
        let (list, other) = (db.list(user).await, db.list(user).await);
        let file = new_id();
        let up = upload(other, file, user);
        db.record(other, up.item, true).await;
        put_file(&db.pool, files, up, Body::from("sealed"))
            .await
            .unwrap();
        Self {
            list,
            other,
            file,
            user,
        }
    }

    fn to(&self, item: Uuid) -> Copy {
        Copy {
            from: self.other,
            source: self.file,
            space: self.list,
            id: self.file,
            item,
            user: self.user,
        }
    }
}

#[tokio::test]
async fn a_file_copied_for_two_records_stays_while_either_is_there() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    // Whichever is pushed, and whether that is before or after the other's copy; the other one
    // never comes, or was deleted for good.
    for (first_comes, before, other_purged) in [
        (true, true, false),
        (true, false, false),
        (false, false, false),
        (true, true, true),
        (true, false, true),
        (false, false, true),
    ] {
        let (first, second) = (new_id(), new_id());
        let (comes, gone) = if first_comes {
            (first, second)
        } else {
            (second, first)
        };
        copy_file_to(&db.pool, &files, m.to(first)).await.unwrap();
        if before {
            db.record(m.list, comes, true).await;
        }
        copy_file_to(&db.pool, &files, m.to(second)).await.unwrap();
        if other_purged {
            db.record(m.list, gone, false).await;
        }
        if !before {
            db.record(m.list, comes, true).await;
        }
        for ago in ["2 days", "31 days"] {
            db.age(ago).await;
            assert_eq!(db.clean(&files).await, 0);
            assert_eq!(db.rows(m.list).await, [m.file]);
        }
        // The row names the one that's there, and no other any more.
        assert_eq!(db.stands_for(m.list, m.file).await, (comes, vec![]));
        db.record(m.list, comes, false).await;
        assert_eq!(db.clean(&files).await, 1);
        assert!(db.rows(m.list).await.is_empty());
        assert_eq!(db.rows(m.other).await, [m.file]);
    }
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A task moved to the same list on two devices before they heard of each other is there twice,
/// and both name the same file. It stays while either is there, whichever goes first.
#[tokio::test]
async fn the_file_of_a_task_moved_twice_stays_while_either_copy_is_there() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    // Both at once, or one after the other's was pushed; and which copy is deleted first.
    for (at_once, first) in [(true, 0), (true, 1), (false, 0), (false, 1)] {
        let copies = [new_id(), new_id()];
        let moved = async |item| {
            copy_file_to(&db.pool, &files, m.to(item)).await.unwrap();
            db.record(m.list, item, true).await;
        };
        if at_once {
            tokio::join!(moved(copies[0]), moved(copies[1]));
        } else {
            moved(copies[0]).await;
            moved(copies[1]).await;
            // The last one has the row, and it goes on standing for the first.
            let stands_for = db.stands_for(m.list, m.file).await;
            assert_eq!(stands_for, (copies[1], vec![copies[0]]));
        }
        db.age("25 hours").await;
        assert_eq!(db.clean(&files).await, 0);
        db.record(m.list, copies[first], false).await;
        assert_eq!(db.clean(&files).await, 0, "{at_once} {first}");
        let there = get_file(&db.pool, &files, m.list, m.file, m.user).await;
        assert!(there.is_ok());
        db.record(m.list, copies[1 - first], false).await;
        assert_eq!(db.clean(&files).await, 1);
        assert!(db.rows(m.list).await.is_empty());
        assert_eq!(db.rows(m.other).await, [m.file]);
    }
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// Two devices move a task at the same moment: whichever answer comes when, the file the server
/// says it has stands for both copies.
#[tokio::test]
async fn copies_at_the_same_moment_all_count() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    for round in 0..300 {
        let items = [new_id(), new_id(), new_id(), new_id()];
        let copies = items.map(|item| copy_file_to(&db.pool, &files, m.to(item)));
        for copied in futures_util::future::join_all(copies).await {
            copied.unwrap();
        }
        let (names, mut stands) = db.stands_for(m.list, m.file).await;
        stands.push(names);
        for item in items {
            assert!(stands.contains(&item), "round {round}: one doesn't count");
        }
        db.exec("delete from files where space_id = $1", &[&m.list])
            .await;
    }
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn a_file_goes_with_the_last_of_its_records() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let items = [new_id(), new_id()];
    for item in items {
        copy_file_to(&db.pool, &files, m.to(item)).await.unwrap();
        db.record(m.list, item, true).await;
    }
    db.age("2 days").await;
    // Removed from one of them: the request can't mean the other's.
    delete_file(&db.pool, &files, m.list, m.file, None, m.user)
        .await
        .unwrap();
    assert_eq!(db.clean(&files).await, 0);
    assert!(
        get_file(&db.pool, &files, m.list, m.file, m.user)
            .await
            .is_ok()
    );
    // A record of the same ID in another list is not one of its records.
    db.record(m.list, items[1], false).await;
    db.record(m.other, items[1], true).await;
    assert_eq!(db.clean(&files).await, 0);
    delete_file(&db.pool, &files, m.list, m.file, None, m.user)
        .await
        .unwrap();
    assert!(db.rows(m.list).await.is_empty());
    assert!(
        !dir.join(m.list.to_string())
            .join(m.file.to_string())
            .exists()
    );

    copy_file_to(&db.pool, &files, m.to(items[0]))
        .await
        .unwrap();
    db.record(m.list, items[0], false).await;
    db.record(m.other, items[0], true).await;
    db.age("2 days").await;
    assert_eq!(db.clean(&files).await, 1);
    assert_eq!(db.rows(m.other).await, [m.file]);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The next release notes when a file was removed (`removed_at`); after going back to this one
/// nothing else would clear that.
#[tokio::test]
async fn the_cleanup_forgets_marks_of_a_newer_release() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let marked = async || {
        let c = db.pool.get().await.unwrap();
        let sql = "select count(*) from files where removed_at is not null";
        c.query_one(sql, &[]).await.unwrap().get::<_, i64>(0)
    };
    let forget = async || {
        let c = db.pool.get().await.unwrap();
        forget_removed(&**c).await
    };
    // No release before has the column: nothing to do.
    assert_eq!(forget().await.unwrap(), 0);

    db.exec("alter table files add column removed_at timestamptz", &[])
        .await;
    assert_eq!(forget().await.unwrap(), 0);
    let mark = "update files set removed_at = now()";
    // Again in every run: a newer server that is stopping writes some after this one's start.
    for _ in 0..2 {
        db.exec(mark, &[]).await;
        assert!(marked().await > 0);
        assert_eq!(db.clean(&files).await, 0);
        assert_eq!(marked().await, 0);
        assert!(
            get_file(&db.pool, &files, m.other, m.file, m.user)
                .await
                .is_ok()
        );
    }

    // One that can't be cleared doesn't keep the cleanup from the rest.
    db.exec(mark, &[]).await;
    db.exec(
        "create function refuse() returns trigger language plpgsql
         as $$ begin raise exception 'refused'; end $$",
        &[],
    )
    .await;
    db.exec(
        "create trigger refuse before update of removed_at on files
         for each row execute function refuse()",
        &[],
    )
    .await;
    let gone = new_id();
    db.exec(
        "insert into files (space_id, id, item_id, size, created_at)
         values ($1, $2, $3, 1, now() - interval '31 days')",
        &[&m.other, &gone, &new_id()],
    )
    .await;
    assert!(forget().await.is_err());
    assert_eq!(db.clean(&files).await, 1);
    assert!(!db.rows(m.other).await.contains(&gone));
    assert!(marked().await > 0);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn a_file_waits_30_days_for_a_record_that_has_not_come() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let item = new_id();
    copy_file_to(&db.pool, &files, m.to(item)).await.unwrap();
    assert_eq!(db.used(m.user).await, 12);
    db.age("29 days 23 hours").await;
    assert_eq!(db.clean(&files).await, 0);
    assert_eq!(db.used(m.user).await, 6, "the one that waits doesn't count");
    // Copied again: another 30 days, and a day in which it counts.
    copy_file_to(&db.pool, &files, m.to(item)).await.unwrap();
    assert_eq!(db.used(m.user).await, 12);
    db.age("29 days 23 hours").await;
    assert_eq!(db.clean(&files).await, 0);
    // Its record comes: a file like any other.
    db.record(m.list, item, true).await;
    db.age("1 year").await;
    assert_eq!(db.clean(&files).await, 0);
    assert_eq!(db.used(m.user).await, 12);
    assert_eq!(db.rows(m.list).await, [m.file]);
    // Deleted for good: at once, as before.
    db.record(m.list, item, false).await;
    assert_eq!(db.clean(&files).await, 1);
    // One that never comes goes in the end.
    copy_file_to(&db.pool, &files, m.to(new_id()))
        .await
        .unwrap();
    db.age("30 days 1 minute").await;
    assert_eq!(db.clean(&files).await, 1);
    assert!(db.rows(m.list).await.is_empty());
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn files_that_wait_leave_the_quota_free_but_are_no_more_than_it() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let (mut files, dir) = files();
    Arc::get_mut(&mut files).unwrap().cfg.quota_bytes = 1000;
    let put = async |id: Uuid, bytes: usize| {
        let up = upload(list, id, ann);
        put_file(&db.pool, &files, up, Body::from(vec![1; bytes])).await
    };
    let full = async || match put(new_id(), 400).await {
        Err(ApiError::Refused { code, .. }) => code == "quota",
        _ => false,
    };
    // Two rounds that ended before their records were pushed.
    let ids: Vec<Uuid> = (1..=5).map(Uuid::from_u128).collect();
    put(ids[0], 400).await.unwrap();
    put(ids[1], 400).await.unwrap();
    assert!(full().await, "within their day they count");
    // A cancelled upload is taken back by the app: free at once.
    delete_file(&db.pool, &files, list, ids[1], None, ann)
        .await
        .unwrap();
    assert_eq!(db.used(ann).await, 400);
    put(ids[1], 400).await.unwrap();
    db.age("3 days").await;
    assert_eq!(db.clean(&files).await, 0);
    assert_eq!(db.used(ann).await, 0);
    put(ids[2], 400).await.unwrap();
    put(ids[3], 400).await.unwrap();
    assert!(full().await);
    let sql = "update files set created_at = now() - interval '2 days' where id = any($1)";
    db.exec(sql, &[&&ids[2..4]]).await;
    // 1600 wait: the newest 800 stay, the others go before their time.
    assert_eq!(db.clean(&files).await, 2);
    assert_eq!(db.rows(list).await, ids[2..4]);
    // As many as an account may have, too.
    Arc::get_mut(&mut files).unwrap().cfg.max_files = Some(1);
    assert_eq!(db.clean(&files).await, 1);
    let up = upload(list, ids[4], ann);
    put_file(&db.pool, &files, up, Body::from("x"))
        .await
        .unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn a_file_stands_for_no_more_than_64_other_records() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let items: Vec<Uuid> = (0..66).map(|_| new_id()).collect();
    for item in &items[..65] {
        copy_file_to(&db.pool, &files, m.to(*item)).await.unwrap();
    }
    // None of them is given up for another.
    let before = db.stands_for(m.list, m.file).await;
    assert_eq!(before.1.len(), 64);
    assert!(
        copy_file_to(&db.pool, &files, m.to(items[65]))
            .await
            .is_err()
    );
    assert_eq!(db.stands_for(m.list, m.file).await, before);
    // Again for one it stands for already is no other.
    copy_file_to(&db.pool, &files, m.to(items[3]))
        .await
        .unwrap();
    // One deleted for good makes room.
    db.record(m.list, items[7], false).await;
    copy_file_to(&db.pool, &files, m.to(items[65]))
        .await
        .unwrap();
    let (names, others) = db.stands_for(m.list, m.file).await;
    assert_eq!((names, others.len()), (items[65], 64));
    assert!(!others.contains(&items[7]));
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// Two devices' copies at the same moment, with the cleanup running all the while: the file stands
/// for both, and is there.
#[tokio::test]
async fn copies_for_two_records_at_once_count_both_while_the_cleanup_runs() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    for round in 0..40 {
        // Every other round finds a row whose record is gone, for the cleanup to take.
        if round % 2 == 0 {
            let old = new_id();
            copy_file_to(&db.pool, &files, m.to(old)).await.unwrap();
            db.record(m.list, old, false).await;
            db.exec(
                "update files set created_at = now() - interval '2 days' where space_id = $1",
                &[&m.list],
            )
            .await;
        }
        let (one, two) = (new_id(), new_id());
        let (a, b, _) = tokio::join!(
            copy_file_to(&db.pool, &files, m.to(one)),
            copy_file_to(&db.pool, &files, m.to(two)),
            db.clean(&files),
        );
        a.unwrap();
        b.unwrap();
        let (names, mut stands) = db.stands_for(m.list, m.file).await;
        stands.push(names);
        assert!(stands.contains(&one) && stands.contains(&two));
        let at = dir.join(m.list.to_string()).join(m.file.to_string());
        assert_eq!(std::fs::read(at).unwrap(), b"sealed");
        for item in [one, two] {
            db.record(m.list, item, false).await;
        }
        if round % 2 == 1 {
            db.age("2 days").await;
            assert_eq!(db.clean(&files).await, 1);
        }
    }
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

#[tokio::test]
async fn a_file_removed_from_one_record_stays_for_the_others() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let delete = |item| delete_file(&db.pool, &files, m.list, m.file, item, m.user);
    let (removed, coming) = (new_id(), new_id());
    db.record(m.list, removed, true).await;
    // The row knows only the record it was copied for, which hasn't come yet.
    copy_file_to(&db.pool, &files, m.to(coming)).await.unwrap();
    delete(Some(removed)).await.unwrap();
    assert_eq!(db.stands_for(m.list, m.file).await, (coming, vec![]));
    // It knows both: only the other one is left, and the file goes with that.
    copy_file_to(&db.pool, &files, m.to(removed)).await.unwrap();
    assert_eq!(db.stands_for(m.list, m.file).await, (removed, vec![coming]));
    delete(Some(removed)).await.unwrap();
    assert_eq!(db.stands_for(m.list, m.file).await, (coming, vec![]));
    delete(Some(coming)).await.unwrap();
    assert!(db.rows(m.list).await.is_empty());
    let stored = dir.join(m.list.to_string()).join(m.file.to_string());
    assert!(!stored.exists());
    delete(Some(coming)).await.unwrap();
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// After a restored database a device uploads what's missing: once for the first record, and is
/// told it's there for the second.
#[tokio::test]
async fn an_upload_that_is_there_already_stands_for_its_record_too() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let id = new_id();
    let ups = [upload(list, id, ann), upload(list, id, ann)];
    for up in ups {
        db.record(list, up.item, true).await;
    }
    let put = |up| put_file(&db.pool, &files, up, Body::from("sealed"));
    put(ups[0]).await.unwrap();
    assert!(put(ups[1]).await.is_err());
    db.record(list, ups[0].item, false).await;
    db.age("31 days").await;
    assert_eq!(db.clean(&files).await, 0);
    assert_eq!(db.stands_for(list, id).await, (ups[1].item, vec![]));
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A deleted task restored on two devices at once is there twice in its list, and both name the
/// same files: its own, its subtask's and its comment's. They stay while either copy is there.
#[tokio::test]
async fn the_files_of_a_task_restored_twice_stay_while_either_copy_is_there() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    // Whether the files are still stored when the devices ask, and which copy is deleted first.
    for (stored, first) in [(true, 0), (true, 1), (false, 0), (false, 1)] {
        let ids = [new_id(), new_id(), new_id()];
        let copies = [(); 2].map(|()| ids.map(|id| upload(list, id, ann)));
        if stored {
            for id in ids {
                let up = upload(list, id, ann);
                put_file(&db.pool, &files, up, Body::from("sealed"))
                    .await
                    .unwrap();
                db.record(list, up.item, false).await;
            }
        }
        let restore = async |ups: [Upload; 3]| {
            for up in ups {
                let copy = Copy {
                    from: list,
                    source: up.id,
                    space: list,
                    id: up.id,
                    item: up.item,
                    user: ann,
                };
                if copy_file_to(&db.pool, &files, copy).await.is_err() {
                    // Not stored any more: from the device. The other one's may have come first.
                    let _ = put_file(&db.pool, &files, up, Body::from("sealed")).await;
                }
            }
            for up in ups {
                db.record(list, up.item, true).await;
            }
        };
        tokio::join!(restore(copies[0]), restore(copies[1]));
        db.age("25 hours").await;
        assert_eq!(db.clean(&files).await, 0);
        for up in copies[first] {
            db.record(list, up.item, false).await;
        }
        assert_eq!(db.clean(&files).await, 0, "{stored} {first}");
        for id in ids {
            assert!(get_file(&db.pool, &files, list, id, ann).await.is_ok());
        }
        for up in copies[1 - first] {
            db.record(list, up.item, false).await;
        }
        assert_eq!(db.clean(&files).await, 3);
        assert!(db.rows(list).await.is_empty());
    }
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A file is uploaded again while it's being deleted: it's stored anew, not answered as there.
#[tokio::test]
async fn an_upload_while_the_file_is_deleted_stores_it_anew() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let up = upload(list, new_id(), ann);
    let stored = dir.join(list.to_string()).join(up.id.to_string());
    let put = || put_file(&db.pool, &files, up, Body::from("sealed"));
    put().await.unwrap();
    let mut conn = db.pool.get().await.unwrap();
    let tx = conn.transaction().await.unwrap();
    tx.execute("delete from files where space_id = $1", &[&list])
        .await
        .unwrap();
    std::fs::remove_file(&stored).unwrap();
    let deleted = async {
        // Until the upload waits for the row.
        db.waiting_for_a_row().await;
        tx.commit().await.unwrap();
    };
    let (again, ()) = tokio::join!(put(), deleted);
    again.unwrap();
    assert_eq!(db.rows(list).await, [up.id]);
    assert!(stored.exists());
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A record's file is copied while the same file is deleted for another record: whichever is
/// first, a row never names a file that isn't stored.
#[tokio::test]
async fn a_copy_while_the_file_is_deleted_keeps_its_bytes() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let stored = dir.join(m.list.to_string()).join(m.file.to_string());
    for _ in 0..60 {
        let (gone, comes) = (new_id(), new_id());
        copy_file_to(&db.pool, &files, m.to(gone)).await.unwrap();
        db.record(m.list, gone, false).await;
        let (copied, deleted) = tokio::join!(
            copy_file_to(&db.pool, &files, m.to(comes)),
            delete_file(&db.pool, &files, m.list, m.file, Some(gone), m.user)
        );
        copied.unwrap();
        deleted.unwrap();
        assert_eq!(db.rows(m.list).await, [m.file]);
        assert!(stored.exists());
    }
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The cleanup read the row, then a device asked again for a record that had waited long.
#[tokio::test]
async fn a_record_asked_for_again_while_the_cleanup_runs_waits_anew() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let (there, waits) = (new_id(), new_id());
    copy_file_to(&db.pool, &files, m.to(waits)).await.unwrap();
    copy_file_to(&db.pool, &files, m.to(there)).await.unwrap();
    db.record(m.list, there, true).await;
    db.age("31 days").await;
    let mut conn = db.pool.get().await.unwrap();
    let tx = conn.transaction().await.unwrap();
    let again = "update files set created_at = now() where space_id = $1";
    tx.execute(again, &[&m.list]).await.unwrap();
    let copied = async {
        // Until the cleanup waits for the row.
        db.waiting_for_a_row().await;
        tx.commit().await.unwrap();
    };
    let (deleted, ()) = tokio::join!(db.clean(&files), copied);
    assert_eq!(deleted, 0);
    let (names, others) = db.stands_for(m.list, m.file).await;
    assert_eq!((names, others), (there, vec![waits]));
    drop(conn);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// Thousands of files in one list the database has no statistics about yet: the cleanup looks each
/// file's records up instead of reading the whole list for every file.
#[tokio::test]
async fn the_cleanup_is_quick_in_a_big_list_the_database_knows_nothing_about() {
    let Some(db) = Db::new().await else { return };
    let (files, _) = files();
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    for table in ["records", "files"] {
        let no_statistics = format!("alter table {table} set (autovacuum_enabled = off)");
        db.exec(&no_statistics, &[]).await;
    }
    db.exec(
        "insert into records (space_id, id, key_id, seq, ciphertext)
         select $1, md5('r' || n)::uuid, 'k', n, 'sealed' from generate_series(1, 20000) n",
        &[&list],
    )
    .await;
    // Each stands for two records that are there.
    db.exec(
        "insert into files (space_id, id, item_id, size, created_at, also_for)
         select $1, md5('f' || n)::uuid, md5('r' || n)::uuid, 1, now() - interval '40 days',
           array[md5('r' || n % 20000 + 1)::uuid]
         from generate_series(1, 20000) n",
        &[&list],
    )
    .await;
    // About a second; a minute when it reads the list for every file.
    let cleaned = tokio::time::timeout(Duration::from_secs(15), db.clean(&files)).await;
    assert_eq!(cleaned.expect("it's quick"), 0);
    db.finish().await;
}

/// A bucket whose deletes wait until they may go on.
#[derive(Clone)]
struct SlowBucket {
    /// Deletes that came.
    came: Arc<Semaphore>,
    /// Deletes that may go on.
    go: Arc<Semaphore>,
    /// What's in it, by path.
    stored: Arc<Mutex<BTreeSet<String>>>,
    /// Uploads that came.
    putting: Arc<Semaphore>,
    /// When set: uploads that may go on.
    on_put: Arc<Mutex<Option<Arc<Semaphore>>>>,
    /// When set, it refuses to say what's in it, or to hand it out (403).
    refuses: Arc<AtomicBool>,
}

impl SlowBucket {
    async fn new() -> (Self, S3Config) {
        let bucket = Self {
            came: Arc::new(Semaphore::new(0)),
            go: Arc::new(Semaphore::new(0)),
            stored: Arc::default(),
            putting: Arc::new(Semaphore::new(0)),
            on_put: Arc::default(),
            refuses: Arc::default(),
        };
        let app = Router::new()
            .fallback(Self::answer)
            .with_state(bucket.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let config = S3Config {
            endpoint: format!("http://127.0.0.1:{port}").parse().unwrap(),
            bucket: "files".into(),
            region: "auto".into(),
            access_key_id: "AKIDEXAMPLE".into(),
            secret_access_key: "secret".into(),
            session_token: None,
        };
        (bucket, config)
    }

    async fn answer(State(bucket): State<Self>, req: Request) -> StatusCode {
        let path = req.uri().path().to_owned();
        match *req.method() {
            Method::PUT => {
                let from = req.headers().get("x-amz-copy-source");
                if from.is_some_and(|from| {
                    !(bucket.stored.lock().unwrap()).contains(from.to_str().unwrap())
                }) {
                    return StatusCode::NOT_FOUND;
                }
                let gate = bucket.on_put.lock().unwrap().clone();
                if let Some(gate) = gate {
                    bucket.putting.add_permits(1);
                    gate.acquire().await.unwrap().forget();
                }
                bucket.stored.lock().unwrap().insert(path);
            }
            Method::DELETE => {
                // Goes on whatever the one who asked does, as a real one.
                let done = tokio::spawn(async move {
                    bucket.came.add_permits(1);
                    bucket.go.acquire().await.unwrap().forget();
                    bucket.stored.lock().unwrap().remove(&path);
                });
                done.await.unwrap();
                return StatusCode::NO_CONTENT;
            }
            _ if bucket.refuses.load(Ordering::SeqCst) => return StatusCode::FORBIDDEN,
            _ if !bucket.stored.lock().unwrap().contains(&path) => {
                return StatusCode::NOT_FOUND;
            }
            _ => {}
        }
        StatusCode::OK
    }

    fn holds(&self) -> usize {
        self.stored.lock().unwrap().len()
    }
}

/// A delete was cut off once the file was gone, before its row was (the server stopped): an upload
/// of it, from a restored backup say, stores it again, on the disk and in a bucket. Another one
/// then finds it there.
#[tokio::test]
async fn an_upload_stores_a_file_again_whose_row_outlived_it() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let (bucket, s3) = SlowBucket::new().await;
    for s3 in [None, Some(s3)] {
        let in_bucket = s3.is_some();
        let (files, dir) = files_in(s3);
        let list = db.list(ann).await;
        let (first, second) = (upload(list, new_id(), ann), new_id());
        let again = Upload {
            item: second,
            ..first
        };
        let put = |up| put_file(&db.pool, &files, up, Body::from("sealed"));
        put(first).await.unwrap();
        if in_bucket {
            bucket.go.add_permits(1);
        }
        files.store.delete(list, first.id).await.unwrap();
        assert!(!holds(&files, list, first.id).await);

        put(again).await.unwrap();
        // (The bucket here keeps no bytes.)
        let size = if in_bucket { 0 } else { 6 };
        let got = bytes(&db, &files, list, first.id, ann).await;
        assert_eq!(got, Some(size));
        assert_eq!(db.rows(list).await, [first.id]);
        assert_eq!(db.stands_for(list, first.id).await.0, second);
        let err = put(again).await.unwrap_err();
        assert!(
            matches!(err, ApiError::Refused { code: "exists", .. }),
            "{err:?}"
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
    db.finish().await;
}

/// The size of a file as a member gets it, read to its end.
async fn bytes(db: &Db, files: &Files, list: Uuid, id: Uuid, user: Uuid) -> Option<usize> {
    let file = get_file(&db.pool, files, list, id, user).await.ok()?;
    let body = file.stream.collect().await.unwrap();
    Some(body.to_bytes().len())
}

/// A delete was cut off with the file gone and its row left, and a restored task names the file
/// again, so the cleanup never takes the row: the file is listed as missing, as one without a row
/// is, and a device that has it uploads it. The row goes on for every record it stood for.
#[tokio::test]
async fn a_file_whose_row_outlived_it_is_asked_for_again() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let (one, other) = (new_id(), new_id());
    for item in [one, other] {
        db.record(m.list, item, true).await;
        copy_file_to(&db.pool, &files, m.to(item)).await.unwrap();
    }
    let here = upload(m.list, new_id(), m.user);
    db.record(m.list, here.item, true).await;
    put_file(&db.pool, &files, here, Body::from("sealed"))
        .await
        .unwrap();
    let asked = [(m.list, m.file), (m.list, here.id), (m.other, m.file)];
    let missing = async || {
        let all = missing_files(&db.pool, &files, m.user, &asked).await;
        all.unwrap()
    };
    assert!(missing().await.is_empty());

    files.store.delete(m.list, m.file).await.unwrap();
    db.age("40 days").await;
    assert_eq!(db.clean(&files).await, 0);
    assert_eq!(bytes(&db, &files, m.list, m.file, m.user).await, None);
    assert_eq!(missing().await, [(m.list, m.file)]);

    let stands = db.stands_for(m.list, m.file).await;
    let up = Upload {
        item: one,
        ..upload(m.list, m.file, m.user)
    };
    let put = || put_file(&db.pool, &files, up, Body::from("sealed"));
    // Two devices that have it at once: both are right to take it for stored.
    for done in <[_; 2]>::from(tokio::join!(put(), put())) {
        assert!(
            matches!(done, Ok(()) | Err(ApiError::Refused { code: "exists", .. })),
            "{done:?}"
        );
    }
    assert_eq!(bytes(&db, &files, m.list, m.file, m.user).await, Some(6));
    assert_eq!(db.stands_for(m.list, m.file).await, stands);
    assert!(missing().await.is_empty());
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A copy into a list where only the file's row is left stores the file, also when the row goes on
/// for its own record. With the source gone too, the app hears that there's no file.
#[tokio::test]
async fn a_copy_stores_a_file_again_whose_row_outlived_it() {
    let Some(db) = Db::new().await else { return };
    let (files, dir) = files();
    let m = Moved::new(&db, &files).await;
    let (one, next) = (new_id(), new_id());
    db.record(m.list, one, true).await;
    // (As a duplicate: a move back under the same ID always takes the row.)
    let copy = Copy {
        id: new_id(),
        ..m.to(one)
    };
    copy_file_to(&db.pool, &files, copy).await.unwrap();
    let again = Copy { item: next, ..copy };
    files.store.delete(m.list, copy.id).await.unwrap();

    copy_file_to(&db.pool, &files, again).await.unwrap();
    assert_eq!(bytes(&db, &files, m.list, copy.id, m.user).await, Some(6));
    assert_eq!(db.stands_for(m.list, copy.id).await, (one, vec![next]));
    // There already: nothing is copied, so the source isn't needed.
    files.store.delete(m.other, m.file).await.unwrap();
    copy_file_to(&db.pool, &files, again).await.unwrap();

    files.store.delete(m.list, copy.id).await.unwrap();
    let err = copy_file_to(&db.pool, &files, again).await.unwrap_err();
    let not_found = |err: &ApiError| {
        matches!(
            err,
            ApiError::Refused {
                code: "not_found",
                ..
            }
        )
    };
    assert!(not_found(&err), "{err:?}");
    let asked = [(m.list, copy.id)];
    let missing = missing_files(&db.pool, &files, m.user, &asked).await;
    assert_eq!(missing.unwrap(), asked);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The store fails to say whether a file is there: nobody hears that it is, and nothing is stored
/// over it. The app keeps it and tries again.
#[tokio::test]
async fn a_file_the_store_says_nothing_about_is_not_taken_for_there() {
    let Some(db) = Db::new().await else { return };
    let (_, mut s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3.clone()));
    let ann = db.user("ann@example.com").await;
    let up = upload(db.list(ann).await, new_id(), ann);
    let put = |files| put_file(&db.pool, files, up, Body::from("sealed"));
    put(&files).await.unwrap();
    // Nothing listens there.
    s3.endpoint = "http://127.0.0.1:1".parse().unwrap();
    let (down, down_dir) = files_in(Some(s3));
    let err = put(&down).await.unwrap_err();
    assert!(!matches!(err, ApiError::Refused { .. }), "{err:?}");
    let asked = [(up.space, up.id)];
    let missing = missing_files(&db.pool, &down, ann, &asked).await;
    assert_eq!(missing.unwrap(), asked);
    for dir in [dir, down_dir] {
        let _ = std::fs::remove_dir_all(dir);
    }
    db.finish().await;
}

/// Whether the store has the file.
async fn holds(files: &Files, space: Uuid, id: Uuid) -> bool {
    matches!(files.store.look(space, id).await.unwrap(), Look::There)
}

/// What a bucket answers to a look decides: 200, the file is there; 404, it's gone and is stored
/// again; 403 (its key may not list), nobody knows, so all goes by the file's row: nothing is
/// stored over it, and no device is asked for it.
#[tokio::test]
async fn a_bucket_that_refuses_a_look_has_not_lost_the_file() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let ann = db.user("ann@example.com").await;
    let (list, other) = (db.list(ann).await, db.list(ann).await);
    for status in [200, 404, 403] {
        let up = upload(list, new_id(), ann);
        let source = upload(other, new_id(), ann);
        let put = |up| put_file(&db.pool, &files, up, Body::from("sealed"));
        put(source).await.unwrap();
        put(up).await.unwrap();
        // Its own record is there, so the row goes on for it.
        db.record(list, up.item, true).await;
        let path = |up: Upload| format!("/files/{}/{}", up.space, up.id);
        let lose = |up| bucket.stored.lock().unwrap().remove(&path(up));
        let holds = |up| bucket.stored.lock().unwrap().contains(&path(up));
        let copy = |from: Upload| {
            let copy = Copy {
                from: from.space,
                source: from.id,
                space: list,
                id: up.id,
                item: new_id(),
                user: ann,
            };
            copy_file_to(&db.pool, &files, copy)
        };
        let missing = async || {
            let asked = [(list, up.id)];
            let missing = missing_files(&db.pool, &files, ann, &asked).await;
            missing.unwrap().len()
        };
        // (The file is gone with the 403 too: the worst case.)
        let gone = status != 200;
        bucket.refuses.store(status == 403, Ordering::SeqCst);
        let lost = || gone.then(|| lose(up));

        lost();
        assert_eq!(missing().await, usize::from(status == 404), "{status}");

        let sent = put(up).await;
        if status == 404 {
            sent.unwrap();
        } else {
            let err = sent.unwrap_err();
            assert!(
                matches!(&err, ApiError::Refused { code: "exists", .. }),
                "{status}: {err:?}"
            );
        }
        assert_eq!(holds(up), status != 403, "{status}");

        lost();
        copy(source).await.unwrap();
        assert_eq!(holds(up), status != 403, "{status}");

        // Onto itself it's only a look.
        lost();
        let onto_itself = copy(up).await;
        assert_eq!(onto_itself.is_ok(), status != 404, "{status}");
        assert_eq!(holds(up), status == 200, "{status}");

        // The source gone as well: a file nobody knows of stays as its row says.
        lose(source);
        assert_eq!(copy(source).await.is_ok(), status != 404, "{status}");
        assert!(db.rows(list).await.contains(&up.id), "{status}");
        // A row whose own record isn't there goes on for the new one, which takes a file that's
        // known to be there: onto itself, a refused look fails, and the log names the status.
        bucket.refuses.store(false, Ordering::SeqCst);
        let up = upload(list, new_id(), ann);
        put(up).await.unwrap();
        bucket.refuses.store(status == 403, Ordering::SeqCst);
        if gone {
            lose(up);
        }
        let copy = Copy {
            from: list,
            source: up.id,
            space: list,
            id: up.id,
            item: new_id(),
            user: ann,
        };
        match (status, copy_file_to(&db.pool, &files, copy).await) {
            (200, Ok(())) => {}
            (404, Err(ApiError::Refused { code, .. })) => assert_eq!(code, "not_found"),
            (403, Err(ApiError::Internal(m))) => assert!(m.contains("403"), "{m}"),
            (_, other) => panic!("{status}: {other:?}"),
        }
        assert!(db.rows(list).await.contains(&up.id), "{status}");
        bucket.refuses.store(false, Ordering::SeqCst);
    }
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A copy whose source is gone leaves the file here as its row says, where the bucket won't say
/// whether it's there.
#[tokio::test]
async fn a_copy_without_its_source_goes_by_the_row_where_the_bucket_refuses_a_look() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let ann = db.user("ann@example.com").await;
    let up = upload(db.list(ann).await, new_id(), ann);
    let source = upload(db.list(ann).await, new_id(), ann);
    for up in [up, source] {
        let sent = put_file(&db.pool, &files, up, Body::from("sealed")).await;
        sent.unwrap();
    }
    // (The row's own record isn't there, so it goes on for the new one, and the file is copied.)
    bucket.stored.lock().unwrap().clear();
    bucket.refuses.store(true, Ordering::SeqCst);
    let copy = Copy {
        from: source.space,
        source: source.id,
        space: up.space,
        id: up.id,
        item: new_id(),
        user: ann,
    };
    copy_file_to(&db.pool, &files, copy).await.unwrap();
    assert_eq!(db.rows(up.space).await, [up.id]);
    bucket.refuses.store(false, Ordering::SeqCst);
    let again = copy_file_to(&db.pool, &files, copy).await;
    assert!(again.is_err(), "{again:?}");
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A lost file that was stored again counts as sent only when the bucket says it's there: the app
/// keeps its copy otherwise, and tries again.
#[tokio::test]
async fn a_lost_file_stored_again_is_not_taken_for_there_where_the_bucket_refuses_a_look() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let ann = db.user("ann@example.com").await;
    let up = upload(db.list(ann).await, new_id(), ann);
    let put = || put_file(&db.pool, &files, up, Body::from("sealed"));
    put().await.unwrap();
    bucket.stored.lock().unwrap().clear();
    let gate = Arc::new(Semaphore::new(0));
    *bucket.on_put.lock().unwrap() = Some(gate.clone());
    let refuses = async {
        bucket.putting.acquire().await.unwrap().forget();
        bucket.refuses.store(true, Ordering::SeqCst);
        gate.add_permits(1);
    };
    let (sent, ()) = tokio::join!(put(), refuses);
    let err = sent.unwrap_err();
    assert!(
        matches!(&err, ApiError::Refused { code: "busy", .. }),
        "{err:?}"
    );
    assert_eq!(db.rows(up.space).await, [up.id]);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The row of a lost file counts toward the quota already, so the file fits when it's stored
/// again, even in an account over its quota by now, but not a larger one.
#[tokio::test]
async fn a_lost_file_stored_again_counts_once() {
    let Some(db) = Db::new().await else { return };
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let (mut files, dir) = files();
    let size = 900;
    let store = async |files: &Files, up, size: usize| {
        put_file(&db.pool, files, up, Body::from(vec![1; size])).await
    };
    let ups: Vec<_> = (0..11).map(|_| upload(list, new_id(), ann)).collect();
    for up in &ups {
        store(&files, *up, size).await.unwrap();
    }
    files.store.delete(list, ups[0].id).await.unwrap();
    assert!(store(&files, ups[0], size + 101).await.is_err());
    assert!(!holds(&files, list, ups[0].id).await);
    Arc::get_mut(&mut files).unwrap().cfg.quota_bytes = 5000;
    store(&files, ups[0], size).await.unwrap();
    assert!(holds(&files, list, ups[0].id).await);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A lost file is uploaded again while another device deletes it: the upload is never taken for
/// done when the file is gone.
#[tokio::test]
async fn a_lost_file_deleted_while_it_is_stored_again_is_sent_again() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let up = upload(list, new_id(), ann);
    let put = || put_file(&db.pool, &files, up, Body::from("sealed"));
    put().await.unwrap();
    bucket.stored.lock().unwrap().clear();
    *bucket.on_put.lock().unwrap() = Some(Arc::new(Semaphore::new(0)));
    let gate = bucket.on_put.lock().unwrap().clone().unwrap();
    let delete = async {
        // The upload is past its checks and on its way to the store.
        bucket.putting.acquire().await.unwrap().forget();
        let delete = delete_file(&db.pool, &files, list, up.id, Some(up.item), ann);
        let go = async {
            bucket.came.acquire().await.unwrap().forget();
            // The file arrives before the store deletes it, its row is still being deleted.
            gate.add_permits(1);
            db.waiting_for_a_row().await;
            bucket.go.add_permits(1);
        };
        let (deleted, ()) = tokio::join!(delete, go);
        deleted.unwrap();
    };
    let both = async { tokio::join!(put(), delete) };
    let (stored, ()) = tokio::time::timeout(Duration::from_secs(10), both)
        .await
        .expect("the upload goes to the store, and the delete waits for its turn");
    let there = holds(&files, list, up.id).await;
    assert!(!there, "the delete came last");
    let err = stored.unwrap_err();
    assert!(
        matches!(err, ApiError::Refused { code: "busy", .. }),
        "{err:?}"
    );
    // Whatever became of its row, the next try stores it.
    *bucket.on_put.lock().unwrap() = None;
    let asked = [(list, up.id)];
    let missing = missing_files(&db.pool, &files, ann, &asked).await;
    assert_eq!(missing.unwrap(), asked);
    put().await.unwrap();
    assert!(holds(&files, list, up.id).await);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// A phone asks to delete a file and hangs up while the store is at it: the file is gone, so its
/// row must be too, else nobody is asked to upload it again.
#[tokio::test]
async fn a_delete_goes_on_when_the_client_hangs_up() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let up = upload(list, new_id(), ann);
    put_file(&db.pool, &files, up, Body::from("sealed"))
        .await
        .unwrap();
    assert_eq!(bucket.holds(), 1);
    {
        let delete = delete_file(&db.pool, &files, list, up.id, Some(up.item), ann);
        tokio::select! {
            _ = delete => panic!("the store hasn't answered"),
            came = bucket.came.acquire() => came.unwrap().forget(),
        }
    }
    bucket.go.add_permits(1);
    let gone = async {
        while bucket.holds() > 0 || !db.rows(list).await.is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(10), gone)
        .await
        .expect("the file and its row are gone");
    let asked = vec![(list, up.id)];
    let missing = missing_files(&db.pool, &files, ann, &asked).await;
    assert_eq!(missing.unwrap(), asked);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The store is deleting a file when the same one is copied for another record: the copy waits
/// and stores it anew, instead of having it deleted under its row.
#[tokio::test]
async fn a_copy_waits_for_the_store_to_delete_the_same_file() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let m = Moved::new(&db, &files).await;
    let (gone, comes) = (new_id(), new_id());
    copy_file_to(&db.pool, &files, m.to(gone)).await.unwrap();
    assert_eq!(bucket.holds(), 2);
    let delete = delete_file(&db.pool, &files, m.list, m.file, Some(gone), m.user);
    let copy = async {
        bucket.came.acquire().await.unwrap().forget();
        copy_file_to(&db.pool, &files, m.to(comes)).await
    };
    let go = async {
        // Time for a copy that doesn't wait to be through.
        let waits = tokio::time::timeout(Duration::from_secs(10), db.waiting_for_a_row());
        let waited = waits.await.is_ok();
        bucket.go.add_permits(1);
        waited
    };
    let (deleted, copied, waited) = tokio::join!(delete, copy, go);
    deleted.unwrap();
    copied.unwrap();
    assert!(waited);
    assert_eq!(db.rows(m.list).await, [m.file]);
    assert_eq!(bucket.holds(), 2);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}

/// The store hangs, and more files are deleted than there are database connections: everything
/// else goes on.
#[tokio::test]
async fn deletes_a_store_does_not_answer_leave_connections_for_others() {
    let Some(db) = Db::new().await else { return };
    let (bucket, s3) = SlowBucket::new().await;
    let (files, dir) = files_in(Some(s3));
    let ann = db.user("ann@example.com").await;
    let list = db.list(ann).await;
    let mut deletes = JoinSet::new();
    let ups: Vec<Upload> = (0..12).map(|_| upload(list, new_id(), ann)).collect();
    for up in &ups {
        put_file(&db.pool, &files, *up, Body::from("sealed"))
            .await
            .unwrap();
    }
    for up in ups {
        let (pool, files) = (db.pool.clone(), Arc::clone(&files));
        deletes.spawn(
            async move { delete_file(&pool, &files, list, up.id, Some(up.item), ann).await },
        );
    }
    // Two are at it; the others get time to take what they'd take.
    bucket.came.acquire_many(2).await.unwrap().forget();
    tokio::time::sleep(Duration::from_millis(200)).await;
    let other = tokio::time::timeout(Duration::from_secs(5), db.rows(list));
    assert_eq!(other.await.expect("answers at once").len(), 12);
    // The others give up in the end, and their files stay.
    for _ in 0..10 {
        let refused = deletes.join_next().await.unwrap().unwrap().unwrap_err();
        assert!(refused.to_string().starts_with("busy (503"), "{refused}");
    }
    bucket.go.add_permits(2);
    while let Some(deleted) = deletes.join_next().await {
        deleted.unwrap().unwrap();
    }
    assert_eq!(db.rows(list).await.len(), 10);
    assert_eq!(bucket.holds(), 10);
    std::fs::remove_dir_all(dir).unwrap();
    db.finish().await;
}
