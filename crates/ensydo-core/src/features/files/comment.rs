//! [`super::Event::Comment`]: a comment with files (`createComment` with `values.files`). The
//! files go up first, each streamed as an attachment does ([`super::seal_and_upload`]), under the
//! comment's id chosen ahead; then the comment is written with their entries (the kernel's
//! [`create_comment`] with `uploaded`), so nobody sees it without them.

use std::rc::Rc;

use ensydo_kernel::ids::new_id;
use ensydo_kernel::js::truthy;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::attachments::file_entry;
use ensydo_kernel::repo::comments::{CommentValues, create_comment};
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::FileTransport as _;
use serde_json::{Value, json};

use super::{
    Engine, Failure, Io, Outcome, Pace, Picked, Upload, cancelled, failure_of, millis,
    seal_and_upload,
};

/// The flow: the task must be there and not deleted (`not_found`), and there must be files
/// (`no_files`; a comment without them is `comments`' `Add`).
pub(super) async fn send(
    engine: Rc<Engine>,
    io: Io,
    task_id: String,
    body: String,
    files: Vec<Picked>,
    now: i64,
) -> Result<Outcome, Failure> {
    if files.is_empty() {
        return Err(Failure::code("no_files"));
    }
    // Moved to another list meanwhile, it's a new task there.
    let task_id = id_here(&engine, &task_id)
        .await
        .map_err(|e| failure_of(&e))?;
    let task = engine
        .storage
        .get(&task_id)
        .await
        .map_err(|e| failure_of(&e.into()))?
        .filter(|r| {
            r.payload.as_ref().is_some_and(|p| {
                p.get("type").and_then(Value::as_str) == Some("item")
                    && !truthy(p.get("fields").and_then(|f| f.get("deletedAt")))
            })
        })
        .ok_or_else(|| Failure::code("not_found"))?;
    let space = task.space_id;
    let id = new_id(&mut ShellRandom(&engine.shell));
    let created_at = iso_string(millis(now)).map_err(|e| failure_of(&e))?;
    let sealed = format!("{}.sealed", io.live.transfer);
    let mut pace = Pace::new(files.iter().map(|f| f.size).sum());
    let mut uploaded: Vec<(String, Obj)> = Vec::new();
    // `i && Number.isFinite(ms) ? new Date(ms + i).toISOString() : createdAt`: worked out before
    // anything goes up, so nothing fails between a file's upload and its entry.
    let added: Vec<String> = (0..files.len())
        .map(|i| {
            if i == 0 {
                Ok(created_at.clone())
            } else {
                #[expect(clippy::cast_precision_loss, reason = "a few files")]
                let at = iso_string(millis(now) + i as f64);
                at.map_err(|e| failure_of(&e))
            }
        })
        .collect::<Result<_, _>>()?;
    let mut before = 0;
    for (picked, added_at) in files.into_iter().zip(added) {
        let file = Upload {
            item: id.clone(),
            source: picked.source,
            size: picked.size,
            name: picked.name,
            kind: picked.kind,
            added_at: None,
            once: false,
            replaces: Vec::new(),
        };
        let stored = seal_and_upload(&engine, &io, &file, &space, &sealed, &mut pace, before).await;
        let (file_id, _, key, counted) = match stored {
            Ok(stored) => stored,
            Err(failure) => {
                io.discard(&sealed).await;
                take_back(&engine, &io, &space, &uploaded).await;
                return Err(failure);
            }
        };
        // This device's sealed copy, for `RestoreFiles`, as for an attachment.
        io.keep_sent(&sealed, &file_id).await;
        let entry = file_entry(&file.name.0, &file.kind, counted, &key, &added_at);
        uploaded.push((file_id, entry));
        before += file.size;
    }
    if io.live().is_err() {
        take_back(&engine, &io, &space, &uploaded).await;
        return Err(cancelled());
    }
    let values = CommentValues {
        body: Some(json!(body.trim())),
        author: Some(json!(engine.personal_space())),
        created_at: Some(created_at.clone()),
        id: Some(id.clone()),
        uploaded: uploaded.clone(),
        uploaded_in: Some(space.clone()),
        ..CommentValues::default()
    };
    match create_comment(&engine, &task_id, values, &created_at).await {
        Ok(id) => Ok(Outcome::Commented { id }),
        // The write can fail after the comment is stored (keeping the clock, the trash): then
        // it is there with its files, and they stay.
        Err(_) if stored_comment(&engine, &id).await => Ok(Outcome::Commented { id }),
        Err(e) => {
            take_back(&engine, &io, &space, &uploaded).await;
            Err(failure_of(&e))
        }
    }
}

/// Whether the comment `id` is in the store.
async fn stored_comment(engine: &Engine, id: &str) -> bool {
    engine
        .storage
        .get(id)
        .await
        .ok()
        .flatten()
        .is_some_and(|r| {
            r.payload
                .as_ref()
                .is_some_and(|p| p.get("type").and_then(Value::as_str) == Some("comment"))
        })
}

/// Takes the files uploaded so far back off the server, as far as that works, and lets this
/// device's copies of them go: the comment they were for isn't written.
async fn take_back(engine: &Engine, io: &Io, space: &str, uploaded: &[(String, Obj)]) {
    for (id, _) in uploaded {
        io.discard(&io.copy_of(id)).await;
        if let Ok(files) = engine.files() {
            let _ = files.delete(space, id).await;
        }
    }
}
