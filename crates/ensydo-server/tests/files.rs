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
    Copy, Files, Upload, clean_up_files, copy_file_to, delete_file, put_file,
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

fn new_id() -> Uuid {
    Uuid::from_bytes(ensydo_server::random::bytes::<16>())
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
