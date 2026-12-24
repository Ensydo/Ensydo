//! [`super::Event::MoveFiles`]: the attachments of a profile that lived on this device only, sent
//! into the account its records moved to (`sync.start`, the web's `uploadMissing` from the move's
//! backup). Their sealed copies, `"<id>.local"`, are the only ones until the server has them: this
//! only reads them, and the shell removes them once it answers that none is left.

use std::cell::{Cell, RefCell};
use std::collections::BTreeSet;
use std::rc::Rc;

use ensydo_kernel::repo::attachments::{AttachmentRef, attachment_refs, missing_files};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::TransportError;
use ensydo_types::protocol::SpaceRole;

use super::{Engine, Failure, Io, Outcome, cancelled, failure_of, put_request};
use crate::features::sync::host::local_file;

/// Which of `files` the account's tasks and comments have, where they are now: those in lists the
/// user may add files to, and how many can't be told: those in other lists (the server says nothing
/// about them, so they're never taken for there), and those no task has while a record here isn't
/// opened yet (its list's key is still on its way), which may be the one that has them.
async fn here(
    engine: &Engine,
    files: &BTreeSet<String>,
) -> Result<(Vec<AttachmentRef>, usize), Failure> {
    let all = engine.storage.all().await;
    let all = all.map_err(|e| failure_of(&e.into()))?;
    let spaces = engine.spaces().await.map_err(|e| failure_of(&e))?;
    let own = engine.personal_space();
    let mut refs = attachment_refs(&all);
    refs.retain(|r| files.contains(&r.id));
    let unknown = if all
        .iter()
        .any(|r| r.payload.is_none() || r.pending.is_some())
    {
        let found: BTreeSet<&str> = refs.iter().map(|r| r.id.as_str()).collect();
        files.iter().filter(|f| !found.contains(f.as_str())).count()
    } else {
        0
    };
    let (refs, others): (Vec<_>, Vec<_>) = refs.into_iter().partition(|r| {
        r.space == own
            || spaces
                .iter()
                .any(|s| s.id == r.space && matches!(s.role, SpaceRole::Owner | SpaceRole::Editor))
    });
    Ok((refs, others.len().saturating_add(unknown)))
}

/// The flow: what the server lacks of `files` goes up, one after the other, then the server is
/// asked again. `left` counts what it still lacks. No answer (`unreachable`), a paused sync
/// (`sync_paused`) or an account not all here yet (`not_pulled`) ends it with everything kept.
pub(super) async fn send(
    engine: Rc<Engine>,
    io: Io,
    files: Vec<String>,
) -> Result<Outcome, Failure> {
    // In the profile itself they stay where they are.
    if io.local() {
        return Err(Failure::code("local"));
    }
    // A file whose task isn't here yet would pass for one no task has.
    if !engine.pulled_all().await.map_err(|e| failure_of(&e))? {
        return Err(Failure::code("not_pulled"));
    }
    let files: BTreeSet<String> = files.into_iter().collect();
    let missing = async || {
        let (refs, others) = here(&engine, &files).await?;
        let missing = missing_files(&engine, Some(refs)).await;
        io.live()?;
        Ok::<_, Failure>((missing.map_err(|e| failure_of(&e))?, others))
    };
    let transport = engine.files().map_err(|e| failure_of(&e))?;
    let mut uploaded = 0u32;
    for r in missing().await?.0 {
        let request = put_request(&r.space, &r.id, &r.item, Vec::new());
        let (went_out, file_failed) = (Cell::new(false), RefCell::new(None));
        let stored = local_file(&r.id);
        let sent = transport
            .tries(|| io.upload_try(&stored, &request, &went_out, &file_failed))
            .await;
        if io.live().is_err() {
            return Err(cancelled());
        }
        match sent {
            Ok(()) => uploaded += 1,
            // 409: there already. A copy that can't be read, or one refused (over the quota, too
            // large), is counted by the question below; the others still go.
            Err(TransportError::Http { status, .. }) if status != 402 && status < 500 => {}
            Err(_) if file_failed.borrow().is_some() => {}
            Err(e) => return Err(failure_of(&EngineError::Transport(e))),
        }
    }
    let (lacking, others) = missing().await?;
    let left = u32::try_from(lacking.len().saturating_add(others)).unwrap_or(u32::MAX);
    Ok(Outcome::FilesMoved { uploaded, left })
}
