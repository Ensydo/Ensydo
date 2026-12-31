//! The attachment flows: attaching a file to a task, opening one, removing and restoring it,
//! recording the text read from it, moving a task with its files, and the sweep of removed files.
//! Mirrors the web's `TaskAttachments.svelte` (`remove`), `edit-attached.ts` (the restore),
//! `attachments.ts` (opening), `attachment-text.ts` (recording the text it read) and
//! `sync-loop.svelte.ts` ("removed files"), on the kernel's `repo/attachments.rs` and
//! `repo/items.rs` (`moveTree`, the core of the web workspace's move in `actions.svelte.ts`).
//!
//! Like the account flows these are futures on the core's executor
//! ([`crate::features::sync::Host`]) that run on the open engine: they wait for it to be open
//! (an engine that never opened, or was closed by signing out, fails them with `not_open`).
//! Their file calls are [`crate::ServerOp::Fetch`] requests ([`crate::features::sync::host::HostFiles`]),
//! with [`crate::ServerOp::Wait`] between the tries of an upload. Each event ends with one
//! notification, [`FilesOp::Done`], holding its [`Outcome`].
//!
//! The server's refusals come back as [`Failure`] codes (the account flows' type): `quota`,
//! `too_large`, `too_many_files` (413, the body's `error`), `sync_paused` (402), `no_access`
//! (403), `unreachable` (the network, a timeout, an overloaded server), else the body's `error`
//! or `http_<status>`. This device's own failures: `file_io` (the shell couldn't read or write a
//! file: [`crate::Answer::FileFailed`] and [`crate::Answer::Failed`] to a file op, never tried
//! again), `incomplete` (a download cut short) and `corrupt` (one that doesn't open).
//!
//! Attachments stream: the core never holds a whole file. The shell does all the file and HTTP
//! I/O as streams ([`crate::TransferOp`]) and the core seals or opens one piece at a time
//! (at most 1 MiB plus tags in memory), so a 100 MB file doesn't block the core's thread.
//! `Attach` reads the picked file (`source`) in pieces (a read may return fewer bytes than asked;
//! only one of 0 bytes is the end), seals each into the temporary
//! `"<transfer>.sealed"`, uploads that file (a retry sends it again, it doesn't read the source
//! again), discards it and records the attachment. `Open` downloads into `"<transfer>.sealed"`,
//! opens it piece by piece into `"<transfer>.plain"` and answers with that file, which the shell
//! shows or moves and then discards. [`Event::Cancel`] stops a transfer at its next step.
//! [`FilesOp::Progress`] reports plaintext bytes in 10% steps; the network's own progress during
//! the upload or download is the shell's, which owns the stream.
//!
//! File names never reach `Debug` ([`FileName`] shows nothing), and neither do the bytes of a
//! piece ([`crate::boundary::Bytes`] shows its length); neither reaches a log. They are in
//! events and outcomes as they are, which a trace of a session holds (traces are for tests).
//!
//! A profile without a server ([`Event::Local`]) keeps the sealed files on this device instead,
//! as `"<id>.local"`: stored in place of the upload, opened in place of the download.
//!
//! Not here: the sweep that uploads files the server lost (`restoreFiles` needs the device's
//! copies of the encrypted files, which the shell's file cache holds: a storage request for
//! them comes with that cache). `Attach`, `Open`, `Remove` and `Restore` take a comment's id as
//! they take a task's.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::future::Future;
use std::rc::Rc;

use ensydo_kernel::file_types::type_by_name;
use ensydo_kernel::files::{FILE_CHUNK, FileError, FileOpener, FileSealer};
use ensydo_kernel::ids::new_id;
use ensydo_kernel::js::truthy;
use ensydo_kernel::repo::attachments::{
    AttachmentRef, delete_removed_files, record_attachment, restore_files_with,
    set_attachment_deleted, set_attachment_text,
};
#[cfg(feature = "screens")]
use ensydo_kernel::repo::attachments::{attachment_refs, missing_files};
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{Moved, RandomIds, move_tree};
use ensydo_kernel::sodium::secretstream::{ABYTES, HEADER_BYTES};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::storage::{LocalRecord, StorageAdapter};
use ensydo_kernel::sync::transport::{
    FileTransport, HttpRequest, TransportError, get_request, put_request, sent, transient,
};
#[cfg(feature = "screens")]
use ensydo_kernel::sync::{engine::FileCheck, transport::FileRef};
#[cfg(feature = "screens")]
use ensydo_types::protocol::{SpaceKind, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Answer, Bytes, Effect, SyncOp, TransferOp};
use crate::feature::Effects;
use crate::features::account::api::Failure;
use crate::features::sync::host::{Bridge, Expects};
use crate::features::sync::{Engine, History, Host};

/// The largest file local mode keeps (the web's `LOCAL_FILES.maxFileBytes`): 100 MiB.
#[cfg(feature = "screens")]
const LOCAL_MAX_BYTES: u64 = 100 * 1024 * 1024;
/// How much plaintext one read of the source takes: 16 chunks.
const READ: usize = 16 * FILE_CHUNK;
/// How much of the downloaded file one read takes: 16 sealed chunks.
const SEALED_READ: usize = 16 * (FILE_CHUNK + ABYTES);

/// A file's name (decrypted content): a plain string in events and outcomes, never in `Debug`.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct FileName(pub String);

impl std::fmt::Debug for FileName {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FileName(..)")
    }
}

/// Text read from a file (decrypted content): a plain string in events and outcomes, never in
/// `Debug`.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct FileText(pub String);

impl std::fmt::Debug for FileText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "FileText({} bytes)", self.0.len())
    }
}

/// A picked file's handle as the shell names it (a path, a document URI): a plain string in
/// events, never in `Debug`, since it can name the user's file.
#[derive(Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(transparent)]
pub struct FileSource(pub String);

impl std::fmt::Debug for FileSource {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("..")
    }
}

/// What the shell asks of the attachments. Each carries the time (ms).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Attaches a file to a task or comment (`addAttachment`), streamed: reads `source` in
    /// pieces ([`TransferOp::Read`]), seals them into `"<transfer>.sealed"`, uploads that file
    /// (tries again after a transient failure, without reading `source` again), hands it to the
    /// shell's cache as this device's sealed copy ([`TransferOp::Keep`]) and records the
    /// attachment on `item` with the size it counted. On any failure or cancel the temporary
    /// file (or the kept copy) is discarded first.
    Attach {
        /// The time.
        now: i64,
        /// The task or comment.
        item: String,
        /// This transfer's name, unique among the running ones; the temporary files and
        /// [`FilesOp::Progress`] carry it, and [`Event::Cancel`] names it. A temporary file left
        /// under the name (an app killed mid-transfer) is discarded first.
        transfer: String,
        /// The picked file, as the shell names it in [`TransferOp::Read`].
        source: FileSource,
        /// Its size as the shell knows it (what [`FilesOp::Progress`] measures against; the
        /// entry gets the size the core counted).
        size: u64,
        /// The file's name.
        name: FileName,
        /// Its MIME type; empty: by the name's ending.
        #[serde(default)]
        kind: String,
        /// When it was picked (ISO), so several picked together keep their order; else `now`.
        #[serde(default)]
        added_at: Option<String>,
        /// An import's file, which `added_at` names: one the item has already (removed since,
        /// too) isn't brought again, and it ends as attached.
        #[serde(default)]
        once: bool,
    },
    /// Downloads and decrypts an attachment (`readAttachment`), streamed: the sealed file goes
    /// to `"<transfer>.sealed"` ([`TransferOp::Download`]), is opened piece by piece into
    /// `"<transfer>.plain"`, which [`Outcome::Opened`] hands to the shell (to show or move, then
    /// [`TransferOp::Discard`]). A file cut short fails `incomplete`, one that doesn't open
    /// `corrupt`, both temporaries discarded.
    Open {
        /// The time.
        now: i64,
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
        /// This transfer's name, as for [`Event::Attach`].
        transfer: String,
    },
    /// Cancels a running [`Event::Attach`] or [`Event::Open`]: ends at once with
    /// [`Outcome::Cancelled`] (a transfer that isn't running is fine too). The transfer itself
    /// notices at its next step, discards its temporary files and ends with `Failed` code
    /// `cancelled`, never trying again. One that sent its file (and so may have stored it on the
    /// server) makes a best-effort delete of it first.
    Cancel {
        /// The time.
        now: i64,
        /// The transfer.
        transfer: String,
    },
    /// Removes an attachment (`setAttachmentDeleted`): only the entry is marked deleted, its file
    /// stays on the server so that [`Event::Restore`] can bring it back. The sweep
    /// [`Event::Tidy`] deletes the file once the removal is an hour old (the shell runs it, e.g.
    /// after a sync). An id the item doesn't have fails `not_found`, writing nothing.
    Remove {
        /// The time.
        now: i64,
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
    },
    /// Takes a removed attachment back (`setAttachmentDeleted(…, null)`): its file is still
    /// there, as [`Event::Remove`] leaves it for [`Event::Tidy`], an hour after the removal at
    /// the earliest. An id the item doesn't have fails `not_found`.
    Restore {
        /// The time.
        now: i64,
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
    },
    /// Records the text read from an attachment (`setAttachmentText`), so search finds what's in
    /// the file: tidied (one space for runs of spaces, at most one empty line, no blanks at the
    /// ends) and capped at 24 KiB per file and 128 KiB per record with its other files.
    /// [`Outcome::TextSet`] holds the text kept. The shell reads the text from the decrypted
    /// file; the core does no extraction. An id the item doesn't have fails `not_found`, writing
    /// nothing.
    ///
    /// The web's checks before it writes (`attachment-text.ts` `read`, inside `data.edit`): a
    /// removed attachment (`deletedAt`) or one another device got further on is left as it is,
    /// with [`Outcome::TextUnchanged`]. Further is a higher stored `textV`; for a `mark` (written
    /// before OCR starts) an equal one too. A `mark` without text keeps the stored text; the
    /// text after OCR with the stored `textV` and nothing read keeps it as well.
    SetText {
        /// The time.
        now: i64,
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
        /// The text found (`""`: none).
        text: FileText,
        /// What was tried (the entry's `textV`): the web's `OWN_TEXT` 1 (the file's own text)
        /// or `OCR_TEXT` 2 (OCR too).
        text_v: u32,
        /// The mark before OCR starts, with the text found so far (a PDF's text layer), so the
        /// file is searchable at once and a crash isn't repeated; the text after OCR follows
        /// without it.
        #[serde(default)]
        mark: bool,
    },
    /// Moves a task with its subtasks to another list (`moveTree`, the web's move without its UI
    /// steps: a task moved into a notebook stays a task, the shell turns it into a note):
    /// each record is copied with a new id and its files are copied to the new list (keeping
    /// their ids), the subtasks under their parent's copy; the old records are purged once all
    /// are copied, and if a copy fails (a file the server won't copy, the quota, offline) the
    /// copies made so far are purged instead and nothing moved. Until an items feature owns
    /// moves. The outcome holds the copies' ids, which the shell uses from now on.
    MoveItem {
        /// The time.
        now: i64,
        /// The task.
        item: String,
        /// The list it goes to.
        to_list: String,
        /// The task it goes under there; none: the top.
        #[serde(default)]
        parent: Option<String>,
        /// The user ids of the list's members (`Core::members`), when the shell knows them: an
        /// assignee who isn't one is dropped (`moveItem`'s `members`); none keeps assignees.
        #[serde(default)]
        members: Option<Vec<String>>,
    },
    /// The sweep of removed files (`deleteRemovedFiles`): deletes the files of attachments
    /// removed more than an hour ago, which the web does daily with the sync.
    Tidy {
        /// The time.
        now: i64,
    },
    /// Uploads again the attachments the server may have lost (`restoreFiles`, which the web
    /// runs after each sync): after a restart (a restored database), every file the server has
    /// no record of; after a push of records that waited, their files. Each goes up streamed from
    /// this device's sealed copy (`"<id>.kept"`, [`TransferOp::Keep`]); one the shell no longer
    /// keeps is skipped. A 5xx keeps the file for the next round, a 402 stops this one, no
    /// answer fails `unreachable` with everything kept for the next round. Cancellable as a
    /// transfer ([`Event::Cancel`]); ends with [`Outcome::FilesRestored`] (zeros when there was
    /// nothing to do).
    RestoreFiles {
        /// The time.
        now: i64,
        /// This round's name, as for [`Event::Attach`] (it holds no temporaries).
        transfer: String,
    },
    /// Sends a comment by the user on task `task_id` with files (`createComment` with
    /// `values.files`, `TaskComments.svelte` `send`): uploads each picked file under the new
    /// comment's id, streamed as [`Event::Attach`] does, then writes the comment with their
    /// entries, so nobody sees it without them. One `transfer` for them all, its
    /// [`FilesOp::Progress`] over their declared sizes together. A failure or a cancel takes back
    /// what was uploaded (as far as that works) and writes nothing: the shell keeps the text and
    /// the files. A comment without files is [`crate::features::comments`]' `Add`.
    #[cfg(feature = "screens")]
    Comment {
        /// The time: its `createdAt`, and the files' `addedAt` (one ms apart, in order).
        now: i64,
        /// The task.
        task_id: String,
        /// The transfer's name, as for [`Event::Attach`].
        transfer: String,
        /// What it says (Markdown; trimmed, may be empty).
        #[serde(default)]
        body: String,
        /// The picked files, in order.
        files: Vec<Picked>,
    },
    /// Puts an edited picture in the place of attachment `id` (`edit-attached.ts`): attaches
    /// `source` as [`Event::Attach`] does, with the old one's `addedAt` so it keeps its place,
    /// and marks the old one removed in the same write, as [`Event::Remove`] does. A failure or a
    /// cancel leaves the old one as it is. Ends with [`Outcome::Replaced`]; [`Event::PutBack`]
    /// undoes it.
    #[cfg(feature = "screens")]
    Replace {
        /// The time.
        now: i64,
        /// The task or comment.
        item: String,
        /// The attachment replaced.
        id: String,
        /// The transfer's name, as for [`Event::Attach`].
        transfer: String,
        /// The edited file, as the shell names it in [`TransferOp::Read`].
        source: FileSource,
        /// Its size as the shell knows it.
        size: u64,
        /// Its name.
        name: FileName,
        /// Its MIME type; empty: by the name's ending.
        #[serde(default)]
        kind: String,
    },
    /// Undoes an [`Event::Replace`]: takes `old` back, then removes `id`, the edited one. An id
    /// the item doesn't have fails `not_found`, writing nothing.
    #[cfg(feature = "screens")]
    PutBack {
        /// The time.
        now: i64,
        /// The task or comment.
        item: String,
        /// The edited attachment ([`Outcome::Replaced`]'s `id`).
        id: String,
        /// The one it replaced.
        old: String,
    },
    /// This profile has no server (local mode, the web's `noServer`): from now on its
    /// attachments' sealed files are kept on this device as the only copy (the web's
    /// `localFiles`), `"<id>.local"` ([`TransferOp::Store`]), instead of going to a server.
    /// `Attach` and `Comment` store them, `Open` reads them there, and the engine's file calls
    /// (`MoveItem`'s copies, `Tidy`'s deletes) act on them; `RestoreFiles` has nothing to do.
    /// The account's `StartLocal` and `OpenBackup` set it themselves; a shell may send it too.
    /// Ends with [`Outcome::Local`].
    #[cfg(feature = "screens")]
    Local {
        /// The time.
        now: i64,
    },
    /// The attachments a backup takes along (the web's `makeBackup` with its files on): each
    /// file's sealed copy as this device keeps it (`"<id>.kept"`), else, with `fetch`,
    /// downloaded from the server into `"<transfer>.sealed"` and kept ([`TransferOp::Keep`]),
    /// as the web caches what a backup fetched. [`Outcome::BackupFiles`] lists the ones kept,
    /// which the shell zips as `files/<space>/<id>/<item>` after the records; the others are
    /// `missing` (a failed download, a removed file; after the first download with no answer
    /// the rest aren't tried). Cancellable as a transfer.
    #[cfg(feature = "screens")]
    BackupFiles {
        /// The time.
        now: i64,
        /// This round's name, as for [`Event::Attach`].
        transfer: String,
        /// Download the files this device doesn't keep (an account; a local profile has no
        /// server).
        #[serde(default)]
        fetch: bool,
        /// Only the lists the user owns (the web's `keepFilesBeforeDeletion`): what the server
        /// deletes after a trial that ended without a plan ([`super::plan::PlanView::deletes`]).
        /// The shell then holds the copies out of its cache.
        #[serde(default)]
        own: bool,
    },
    /// One attachment of a backup being restored (the web's `restoreFrom`, `file`), which the
    /// shell unzipped into `"<transfer>.sealed"` after the account's `restoreBackup`: it goes to
    /// the list and task they became (`spaces`, `items`: that restore's maps) and only if
    /// that task is in that list here (not a list left out) and has that file. Then it's kept
    /// as this device's sealed copy (a copy kept here already stays, and this one is
    /// discarded) and, with `upload`, uploaded from the kept copy (a 409: the server has it).
    /// A file for no restored task is discarded ([`Outcome::BackupFileRestored`] `kept`
    /// false); one that can't go up fails with the upload's code, kept.
    #[cfg(feature = "screens")]
    RestoreBackupFile {
        /// The time.
        now: i64,
        /// This file's transfer: its temporary is `"<transfer>.sealed"`.
        transfer: String,
        /// The backup's list of it.
        space: String,
        /// The file's id.
        id: String,
        /// The backup's task or comment of it.
        item: String,
        /// Upload it (an account whose records reached the server).
        #[serde(default)]
        upload: bool,
        /// The backup's list ids to the ones they got here.
        #[serde(default)]
        spaces: BTreeMap<String, String>,
        /// The backup's records that got new ids here.
        #[serde(default)]
        items: BTreeMap<String, String>,
    },
    /// The attachments of a profile that lived on this device only, into the account its records
    /// moved to and were synced with (`sync.start`): of `files`, those the server lacks are
    /// uploaded from their stored copies (`"<id>.local"`), which stay. Ends with
    /// [`Outcome::FilesMoved`]; the shell removes the copies once none is `left`. No answer
    /// fails `unreachable`, a paused sync `sync_paused`, an account not all here yet (its first
    /// sync) `not_pulled`: everything stays for another round.
    #[cfg(feature = "screens")]
    MoveFiles {
        /// The time.
        now: i64,
        /// This round's name, as for [`Event::Attach`] (it holds no temporaries).
        transfer: String,
        /// The ids of the stored copies on this device.
        files: Vec<String>,
    },
}

/// A file picked for [`Event::Comment`].
#[cfg(feature = "screens")]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Picked {
    /// The picked file, as the shell names it in [`TransferOp::Read`].
    pub source: FileSource,
    /// Its size as the shell knows it.
    pub size: u64,
    /// Its name.
    pub name: FileName,
    /// Its MIME type; empty: by the name's ending.
    #[serde(default)]
    pub kind: String,
}

#[cfg(feature = "screens")]
mod comment;
#[cfg(feature = "screens")]
mod move_in;

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Attach { now, .. }
            | Self::Open { now, .. }
            | Self::Cancel { now, .. }
            | Self::Remove { now, .. }
            | Self::Restore { now, .. }
            | Self::SetText { now, .. }
            | Self::MoveItem { now, .. }
            | Self::Tidy { now }
            | Self::RestoreFiles { now, .. } => *now,
            #[cfg(feature = "screens")]
            Self::Comment { now, .. }
            | Self::Replace { now, .. }
            | Self::PutBack { now, .. }
            | Self::Local { now } => *now,
            #[cfg(feature = "screens")]
            Self::BackupFiles { now, .. }
            | Self::RestoreBackupFile { now, .. }
            | Self::MoveFiles { now, .. } => *now,
        }
    }

    fn call(&self) -> Call {
        match self {
            Self::Attach { item, transfer, .. } => Call::Attach {
                item: item.clone(),
                transfer: transfer.clone(),
            },
            Self::Open {
                item, id, transfer, ..
            } => Call::Open {
                item: item.clone(),
                id: id.clone(),
                transfer: transfer.clone(),
            },
            Self::Cancel { transfer, .. } => Call::Cancel {
                transfer: transfer.clone(),
            },
            Self::Remove { item, id, .. } => Call::Remove {
                item: item.clone(),
                id: id.clone(),
            },
            Self::Restore { item, id, .. } => Call::Restore {
                item: item.clone(),
                id: id.clone(),
            },
            Self::SetText { item, id, .. } => Call::SetText {
                item: item.clone(),
                id: id.clone(),
            },
            Self::MoveItem { item, .. } => Call::MoveItem { item: item.clone() },
            Self::Tidy { .. } => Call::Tidy,
            Self::RestoreFiles { transfer, .. } => Call::RestoreFiles {
                transfer: transfer.clone(),
            },
            #[cfg(feature = "screens")]
            Self::Comment {
                task_id, transfer, ..
            } => Call::Comment {
                task_id: task_id.clone(),
                transfer: transfer.clone(),
            },
            #[cfg(feature = "screens")]
            Self::Replace {
                item, id, transfer, ..
            } => Call::Replace {
                item: item.clone(),
                id: id.clone(),
                transfer: transfer.clone(),
            },
            #[cfg(feature = "screens")]
            Self::PutBack { item, id, old, .. } => Call::PutBack {
                item: item.clone(),
                id: id.clone(),
                old: old.clone(),
            },
            #[cfg(feature = "screens")]
            Self::Local { .. } => Call::Local,
            #[cfg(feature = "screens")]
            Self::BackupFiles { transfer, .. } => Call::BackupFiles {
                transfer: transfer.clone(),
            },
            #[cfg(feature = "screens")]
            Self::RestoreBackupFile { transfer, id, .. } => Call::RestoreBackupFile {
                transfer: transfer.clone(),
                id: id.clone(),
            },
            #[cfg(feature = "screens")]
            Self::MoveFiles { transfer, .. } => Call::MoveFiles {
                transfer: transfer.clone(),
            },
        }
    }
}

/// Which event a [`FilesOp::Done`] is for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "call",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Call {
    /// [`Event::Attach`]
    Attach {
        /// The task or comment.
        item: String,
        /// The transfer.
        transfer: String,
    },
    /// [`Event::Open`]
    Open {
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
        /// The transfer.
        transfer: String,
    },
    /// [`Event::Cancel`]
    Cancel {
        /// The transfer.
        transfer: String,
    },
    /// [`Event::Remove`]
    Remove {
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
    },
    /// [`Event::Restore`]
    Restore {
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
    },
    /// [`Event::SetText`]
    SetText {
        /// The task or comment.
        item: String,
        /// The attachment.
        id: String,
    },
    /// [`Event::MoveItem`]
    MoveItem {
        /// The task.
        item: String,
    },
    /// [`Event::Tidy`]
    Tidy,
    /// [`Event::RestoreFiles`]
    RestoreFiles {
        /// The round's transfer name.
        transfer: String,
    },
    /// [`Event::Comment`]
    #[cfg(feature = "screens")]
    Comment {
        /// The task.
        task_id: String,
        /// The transfer.
        transfer: String,
    },
    /// [`Event::Replace`]
    #[cfg(feature = "screens")]
    Replace {
        /// The task or comment.
        item: String,
        /// The attachment replaced.
        id: String,
        /// The transfer.
        transfer: String,
    },
    /// [`Event::PutBack`]
    #[cfg(feature = "screens")]
    PutBack {
        /// The task or comment.
        item: String,
        /// The edited attachment.
        id: String,
        /// The one it replaced.
        old: String,
    },
    /// [`Event::Local`].
    #[cfg(feature = "screens")]
    Local,
    /// [`Event::BackupFiles`]
    #[cfg(feature = "screens")]
    BackupFiles {
        /// The round's transfer name.
        transfer: String,
    },
    /// [`Event::RestoreBackupFile`]
    #[cfg(feature = "screens")]
    RestoreBackupFile {
        /// The file's transfer name.
        transfer: String,
        /// The file's id.
        id: String,
    },
    /// [`Event::MoveFiles`]
    #[cfg(feature = "screens")]
    MoveFiles {
        /// The round's transfer name.
        transfer: String,
    },
}

/// How a files flow ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// Uploaded and recorded.
    Attached {
        /// The attachment's id.
        id: String,
    },
    /// Downloaded and decrypted into the temporary file `file` (`"<transfer>.plain"`), which the
    /// shell shows or moves and then discards ([`TransferOp::Discard`]).
    Opened {
        /// The plaintext file, in the shell's namespace.
        file: String,
        /// Its name.
        name: FileName,
        /// Its MIME type.
        kind: String,
        /// Its size in bytes.
        size: u64,
    },
    /// [`Event::Cancel`] was taken: the transfer ends by itself, at its next step.
    Cancelled,
    /// Removed (its file stays until a sweep).
    Removed,
    /// Taken back.
    Restored,
    /// The text recorded.
    TextSet {
        /// The text kept (tidied and capped).
        text: FileText,
    },
    /// [`Event::SetText`] wrote nothing: the attachment was removed, or another device got
    /// further (its `textV`), or the text stored stays.
    TextUnchanged,
    /// Moved.
    Moved {
        /// The task's new id.
        id: String,
        /// Each moved task's id before and after (`moveTree`'s `moved`), the task first, then
        /// its subtasks: what the shell had open or selected follows them.
        #[serde(default)]
        moved: Vec<MovedTask>,
    },
    /// The sweep ran.
    Tidied {
        /// How many files it deleted.
        deleted: u32,
    },
    /// [`Event::RestoreFiles`] ran (`restoreFiles`' counts).
    FilesRestored {
        /// Uploaded again.
        uploaded: u32,
        /// Refused (no longer allowed, over the quota) or failed.
        failed: u32,
    },
    /// [`Event::Comment`]: the comment is written, with its files.
    #[cfg(feature = "screens")]
    Commented {
        /// The comment's id.
        id: String,
    },
    /// [`Event::Replace`]: the edited file is in the old one's place.
    #[cfg(feature = "screens")]
    Replaced {
        /// The edited attachment's id.
        id: String,
    },
    /// [`Event::Local`] was taken: files are kept on this device from now on.
    #[cfg(feature = "screens")]
    Local,
    /// [`Event::BackupFiles`]: the files to zip, each this device's copy (`file`), in the
    /// records' order.
    #[cfg(feature = "screens")]
    BackupFiles {
        /// The files kept here.
        files: Vec<BackupFile>,
        /// Those that couldn't be had.
        missing: u32,
    },
    /// [`Event::RestoreBackupFile`] ended.
    #[cfg(feature = "screens")]
    BackupFileRestored {
        /// It belongs to a restored task and is kept here (else it was discarded).
        kept: bool,
        /// It went up (or the server had it).
        uploaded: bool,
    },
    /// [`Event::MoveFiles`] ended.
    #[cfg(feature = "screens")]
    FilesMoved {
        /// Uploaded now.
        uploaded: u32,
        /// Those the server still lacks (refused, or their copy couldn't be read), by its own
        /// answer after the uploads: 0 only when it has them all.
        left: u32,
    },
    /// It failed; nothing of it stayed, unless the code says so (an upload that stored its file
    /// and then failed to record it leaves the file, which the server's sweep or the user's
    /// quota meets later).
    Failed(Failure),
}

/// An attachment a backup takes along ([`Outcome::BackupFiles`]): its zip entry is
/// `files/<space>/<id>/<item>`, its bytes this device's copy `file`.
#[cfg(feature = "screens")]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupFile {
    /// Its list.
    pub space: String,
    /// The file's id.
    pub id: String,
    /// Its task or comment.
    pub item: String,
    /// This device's copy, which the shell zips: `"<id>.kept"`, or in a profile without a
    /// server its stored `"<id>.local"`. Only in [`Outcome::BackupFiles`].
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub file: String,
}

/// The files flows' notifications.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FilesOp {
    /// An event's flow ended.
    Done {
        /// The event.
        call: Call,
        /// How.
        result: Outcome,
    },
    /// How far a transfer is, in plaintext bytes: at most once per 10% of `total` (the declared
    /// size for [`Event::Attach`], the entry's for [`Event::Open`]), never per chunk. The
    /// network's own progress during the upload or download is the shell's.
    Progress {
        /// The transfer.
        transfer: String,
        /// Bytes sealed (attach) or opened (open) so far.
        done: u64,
        /// The total.
        total: u64,
    },
}

impl FilesOp {
    /// The records the flow that ended here wrote: the screens read them again, and they're
    /// pushed soon. Empty when it wrote none.
    #[must_use]
    pub fn wrote(&self) -> Vec<String> {
        let Self::Done { call, result } = self else {
            return Vec::new();
        };
        match (call, result) {
            (Call::Attach { item, .. }, Outcome::Attached { .. })
            | (Call::Remove { item, .. }, Outcome::Removed)
            | (Call::Restore { item, .. }, Outcome::Restored)
            | (Call::SetText { item, .. }, Outcome::TextSet { .. }) => vec![item.clone()],
            #[cfg(feature = "screens")]
            (Call::Comment { .. }, Outcome::Commented { id }) => vec![id.clone()],
            #[cfg(feature = "screens")]
            (Call::Replace { item, .. }, Outcome::Replaced { .. } | Outcome::Attached { .. })
            | (Call::PutBack { item, .. }, Outcome::Restored) => vec![item.clone()],
            // Each task is gone under its old id and there under its new one.
            (Call::MoveItem { .. }, Outcome::Moved { moved, .. }) => moved
                .iter()
                .flat_map(|m| [m.from.clone(), m.to.clone()])
                .collect(),
            _ => Vec::new(),
        }
    }
}

/// Tells the shell a flow ended, and first that a push is due when it wrote something.
fn ended(call: Call, result: Outcome, tell: impl Fn(Effect)) {
    let done = FilesOp::Done { call, result };
    if !done.wrote().is_empty() {
        tell(Effect::Sync(SyncOp::PushSoon));
    }
    tell(Effect::Files(done));
}

/// The running transfers and whether each was cancelled: what [`Event::Cancel`] reaches the
/// flow through. An entry lives while its flow does.
#[derive(Debug, Default)]
pub struct State {
    transfers: Rc<RefCell<BTreeMap<String, bool>>>,
}

impl State {
    /// Registers a transfer; `None` when one of that name runs already.
    fn begin(&self, transfer: &str) -> Option<Live> {
        let mut transfers = self.transfers.borrow_mut();
        if transfers.contains_key(transfer) {
            return None;
        }
        transfers.insert(transfer.to_owned(), false);
        Some(Live {
            transfers: Rc::clone(&self.transfers),
            transfer: transfer.to_owned(),
        })
    }

    fn cancel(&self, transfer: &str) {
        if let Some(cancelled) = self.transfers.borrow_mut().get_mut(transfer) {
            *cancelled = true;
        }
    }
}

/// A registered transfer, unregistered when its flow ends.
struct Live {
    transfers: Rc<RefCell<BTreeMap<String, bool>>>,
    transfer: String,
}

impl Live {
    fn cancelled(&self) -> bool {
        self.transfers
            .borrow()
            .get(&self.transfer)
            .copied()
            .unwrap_or(false)
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        self.transfers.borrow_mut().remove(&self.transfer);
    }
}

/// What a flow does its I/O through: the bridge, with a check for [`Event::Cancel`] before every
/// request and after every answer.
struct Io {
    bridge: Rc<Bridge>,
    live: Live,
}

fn cancelled() -> Failure {
    Failure::code("cancelled")
}

impl Io {
    /// Whether the files are kept on this device, without a server ([`Event::Local`]).
    fn local(&self) -> bool {
        #[cfg(feature = "screens")]
        {
            self.bridge.local.get()
        }
        #[cfg(not(feature = "screens"))]
        {
            false
        }
    }

    /// This device's copy of attachment `id`: the stored file in local mode, else the cache's.
    fn copy_of(&self, id: &str) -> String {
        #[cfg(feature = "screens")]
        if self.local() {
            return crate::features::sync::host::local_file(id);
        }
        format!("{id}.kept")
    }

    /// Hands a sealed temporary that went up to the shell's cache ([`Io::keep`]); in local mode
    /// it's stored already.
    async fn keep_sent(&self, file: &str, id: &str) {
        if !self.local() {
            self.keep(file, id).await;
        }
    }

    fn live(&self) -> Result<(), Failure> {
        if self.live.cancelled() {
            Err(cancelled())
        } else {
            Ok(())
        }
    }

    /// One transfer request and its answer, unless cancelled before or after it. The shell's
    /// failure (`file_io`) carries its message, for developers.
    async fn ask(&self, op: TransferOp, expects: Expects) -> Result<Answer, Failure> {
        self.live()?;
        let answer = self.bridge.ask(Effect::Transfer(op), expects).await;
        self.live()?;
        match answer {
            Answer::Failed { message } => Err(Failure {
                message: Some(message),
                ..Failure::code("file_io")
            }),
            answer => Ok(answer),
        }
    }

    async fn read(&self, file: &str, offset: u64, len: usize) -> Result<Vec<u8>, Failure> {
        let len = u32::try_from(len).map_err(|_| Failure::code("failed"))?;
        let op = TransferOp::Read {
            file: file.to_owned(),
            offset,
            len,
        };
        match self.ask(op, Expects::Chunk).await? {
            Answer::Chunk { bytes } => Ok(bytes.0),
            _ => Err(Failure::code("failed")),
        }
    }

    async fn append(&self, file: &str, bytes: Vec<u8>) -> Result<(), Failure> {
        let op = TransferOp::Append {
            file: file.to_owned(),
            bytes: Bytes(bytes),
        };
        self.ask(op, Expects::Done).await.map(drop)
    }

    /// Hands a sealed temporary to the shell's cache as `"<id>.kept"` (the shell may keep
    /// nothing); one it couldn't move is discarded, so no temporary stays.
    async fn keep(&self, file: &str, id: &str) {
        let op = TransferOp::Keep {
            file: file.to_owned(),
            id: id.to_owned(),
        };
        let answer = self.bridge.ask(Effect::Transfer(op), Expects::Done).await;
        if answer != Answer::Done {
            self.discard(file).await;
        }
    }

    /// Deletes a temporary file, whatever happened (also after a cancel); its answer doesn't
    /// matter.
    async fn discard(&self, file: &str) {
        let op = TransferOp::Discard {
            file: file.to_owned(),
        };
        self.bridge.ask(Effect::Transfer(op), Expects::Done).await;
    }

    fn progress(&self, done: u64, total: u64) {
        self.bridge.tell(Effect::Files(FilesOp::Progress {
            transfer: self.live.transfer.clone(),
            done,
            total,
        }));
    }
}

/// When [`FilesOp::Progress`] is due: each time `done` crosses the next tenth of `total`.
struct Pace {
    total: u64,
    next: u64,
}

impl Pace {
    fn new(total: u64) -> Self {
        Self { total, next: 1 }
    }

    fn crossed(&mut self, done: u64) -> bool {
        let mut crossed = false;
        while self.next <= 10 && done.saturating_mul(10) >= self.total.saturating_mul(self.next) {
            self.next += 1;
            crossed = true;
        }
        crossed
    }
}

/// Handles an event: starts its flow on the host's executor and runs it as far as it goes.
pub fn update(host: &mut Host, state: &State, event: Event, fx: &mut Effects<'_>) {
    host.set_now(event.now());
    let call = event.call();
    match event {
        Event::Cancel { .. } => {
            if let Call::Cancel { transfer } = &call {
                state.cancel(transfer);
            }
            fx.tell(Effect::Files(FilesOp::Done {
                call,
                result: Outcome::Cancelled,
            }));
        }
        Event::Attach {
            now,
            item,
            transfer,
            source,
            size,
            name,
            kind,
            added_at,
            once,
        } => spawn_transfer(host, state, &transfer, call, fx, move |engine, io| {
            let file = Upload {
                item,
                source,
                size,
                name,
                kind,
                added_at,
                once,
                replaces: Vec::new(),
            };
            attach(engine, io, file, now)
        }),
        Event::Open {
            item, id, transfer, ..
        } => spawn_transfer(host, state, &transfer, call, fx, move |engine, io| {
            open(engine, io, item, id)
        }),
        Event::RestoreFiles { transfer, .. } => {
            spawn_transfer(host, state, &transfer, call, fx, restore_files_kept);
        }
        #[cfg(feature = "screens")]
        Event::Comment {
            now,
            task_id,
            transfer,
            body,
            files,
        } => spawn_transfer(host, state, &transfer, call, fx, move |engine, io| {
            comment::send(engine, io, task_id, body, files, now)
        }),
        #[cfg(feature = "screens")]
        Event::Replace {
            now,
            item,
            id,
            transfer,
            source,
            size,
            name,
            kind,
        } => spawn_transfer(host, state, &transfer, call, fx, move |engine, io| {
            let file = Upload {
                item,
                source,
                size,
                name,
                kind,
                added_at: None,
                once: false,
                replaces: Vec::new(),
            };
            replace(engine, io, file, id, now)
        }),
        #[cfg(feature = "screens")]
        Event::Local { .. } => {
            host.bridge().local.set(true);
            fx.tell(Effect::Files(FilesOp::Done {
                call,
                result: Outcome::Local,
            }));
        }
        #[cfg(feature = "screens")]
        Event::BackupFiles {
            transfer,
            fetch,
            own,
            ..
        } => spawn_transfer(host, state, &transfer, call, fx, move |engine, io| {
            backup_files(engine, io, fetch, own)
        }),
        #[cfg(feature = "screens")]
        Event::RestoreBackupFile {
            transfer,
            space,
            id,
            item,
            upload,
            spaces,
            items,
            ..
        } => spawn_transfer(host, state, &transfer, call, fx, move |engine, io| {
            let space = spaces.get(&space).cloned().unwrap_or(space);
            let item = items.get(&item).cloned().unwrap_or(item);
            let file = BackupFile {
                space,
                id,
                item,
                file: String::new(),
            };
            restore_backup_file(engine, io, file, upload)
        }),
        #[cfg(feature = "screens")]
        Event::MoveFiles {
            transfer, files, ..
        } => spawn_transfer(host, state, &transfer, call, fx, move |engine, io| {
            move_in::send(engine, io, files)
        }),
        event => {
            let bridge = host.bridge();
            let (gate, slot) = host.engine_handle();
            host.spawn_task(async move {
                gate.wait().await;
                let engine = slot.borrow().clone();
                let history = History::of(engine.as_ref());
                let result = match engine {
                    Some(engine) => run(&engine, event).await.unwrap_or_else(Outcome::Failed),
                    None => Outcome::Failed(Failure::code("not_open")),
                };
                ended(call, result, |e| bridge.tell(e));
                history.store().await;
            });
            host.run_tasks(fx);
        }
    }
}

/// Starts a transfer's flow: registered under its name for the length of the flow (a name that
/// runs already fails `transfer_in_use`), on the open engine.
fn spawn_transfer<F, Fut>(
    host: &mut Host,
    state: &State,
    transfer: &str,
    call: Call,
    fx: &mut Effects<'_>,
    flow: F,
) where
    F: FnOnce(Rc<Engine>, Io) -> Fut + 'static,
    Fut: Future<Output = Result<Outcome, Failure>> + 'static,
{
    let Some(live) = state.begin(transfer) else {
        fx.tell(Effect::Files(FilesOp::Done {
            call,
            result: Outcome::Failed(Failure::code("transfer_in_use")),
        }));
        return;
    };
    let bridge = host.bridge();
    let (gate, slot) = host.engine_handle();
    host.spawn_task(async move {
        gate.wait().await;
        let engine = slot.borrow().clone();
        let history = History::of(engine.as_ref());
        let io = Io {
            bridge: Rc::clone(&bridge),
            live,
        };
        let result = match engine {
            Some(engine) => flow(engine, io).await.unwrap_or_else(Outcome::Failed),
            None => Outcome::Failed(Failure::code("not_open")),
        };
        ended(call, result, |e| bridge.tell(e));
        history.store().await;
    });
    host.run_tasks(fx);
}

/// An event's time as the kernel takes it (a JS number).
#[expect(clippy::cast_precision_loss, reason = "times in ms are far below 2^53")]
fn millis(now: i64) -> f64 {
    now as f64
}

/// The failure of an engine call: what the server refused, in the shell's words, else the
/// account flows' own mapping ([`Failure::from_engine`]).
#[must_use]
pub fn failure_of(err: &EngineError) -> Failure {
    let EngineError::Transport(err) = err else {
        return Failure::from_engine(err);
    };
    match err {
        TransportError::Http { status, code } => {
            let code = match *status {
                402 => "sync_paused".to_owned(),
                403 => "no_access".to_owned(),
                _ if transient(err) => "unreachable".to_owned(),
                _ => code
                    .clone()
                    .filter(|c| !c.is_empty())
                    .unwrap_or_else(|| format!("http_{status}")),
            };
            Failure {
                status: Some(*status),
                ..Failure::code(&code)
            }
        }
        TransportError::Network(_) => Failure::code("unreachable"),
        TransportError::Other(message) => Failure {
            message: Some(message.clone()),
            ..Failure::code("failed")
        },
    }
}

async fn run(engine: &Rc<Engine>, event: Event) -> Result<Outcome, Failure> {
    let shown = |e: EngineError| failure_of(&e);
    match event {
        Event::Attach { .. }
        | Event::Open { .. }
        | Event::Cancel { .. }
        | Event::RestoreFiles { .. } => {
            // Their own flows ([`spawn_transfer`]).
            Err(Failure::code("failed"))
        }
        #[cfg(feature = "screens")]
        Event::Comment { .. } | Event::Replace { .. } | Event::Local { .. } => {
            Err(Failure::code("failed"))
        }
        #[cfg(feature = "screens")]
        Event::PutBack { now, item, id, old } => {
            attachment_entry(engine, &item, &id).await?;
            attachment_entry(engine, &item, &old).await?;
            let at = iso_string(millis(now)).map_err(shown)?;
            // The old one first: if the second write fails, both are there and none is lost.
            set_attachment_deleted(engine, &item, &old, None, millis(now))
                .await
                .map_err(shown)?;
            set_attachment_deleted(engine, &item, &id, Some(&at), millis(now))
                .await
                .map_err(shown)?;
            Ok(Outcome::Restored)
        }
        #[cfg(feature = "screens")]
        Event::BackupFiles { .. } | Event::RestoreBackupFile { .. } | Event::MoveFiles { .. } => {
            Err(Failure::code("failed"))
        }
        Event::Remove { now, item, id } => {
            attachment_entry(engine, &item, &id).await?;
            let at = iso_string(millis(now)).map_err(shown)?;
            set_attachment_deleted(engine, &item, &id, Some(&at), millis(now))
                .await
                .map_err(shown)?;
            Ok(Outcome::Removed)
        }
        Event::Restore { now, item, id } => {
            attachment_entry(engine, &item, &id).await?;
            set_attachment_deleted(engine, &item, &id, None, millis(now))
                .await
                .map_err(shown)?;
            Ok(Outcome::Restored)
        }
        Event::SetText {
            now,
            item,
            id,
            text,
            text_v,
            mark,
        } => {
            let (_, entry) = attachment_entry(engine, &item, &id).await?;
            let stored = entry.get("textV").and_then(Value::as_f64).unwrap_or(0.0);
            let further = stored.total_cmp(&f64::from(text_v));
            let skip = truthy(entry.get("deletedAt"))
                || if mark {
                    further.is_ge()
                } else {
                    further.is_gt() || (further.is_eq() && text.0.is_empty())
                };
            if skip {
                return Ok(Outcome::TextUnchanged);
            }
            // The mark's `text || a.text`.
            let text = match entry.get("text") {
                Some(Value::String(kept)) if mark && text.0.is_empty() => kept.clone(),
                _ => text.0,
            };
            let text =
                set_attachment_text(engine, &item, &id, &text, f64::from(text_v), millis(now))
                    .await
                    .map_err(shown)?;
            Ok(Outcome::TextSet {
                text: FileText(text),
            })
        }
        Event::MoveItem {
            item,
            to_list,
            parent,
            members,
            ..
        } => {
            let mut moved = Pairs(Vec::new());
            let id = move_tree(
                engine,
                &item,
                &to_list,
                parent.as_deref(),
                &mut moved,
                members.as_deref(),
                &mut RandomIds(&engine.shell),
            )
            .await
            .map_err(shown)?;
            Ok(Outcome::Moved { id, moved: moved.0 })
        }
        Event::Tidy { now } => {
            let deleted = delete_removed_files(engine, millis(now))
                .await
                .map_err(shown)?;
            Ok(Outcome::Tidied { deleted })
        }
    }
}

/// `restoreFiles` (`attachments.ts`) with this device's sealed copies streamed up
/// ([`restore_files_with`]): each missing file goes up from `"<id>.kept"` with the upload's
/// tries; a copy the shell no longer keeps ([`Answer::FileFailed`]) is skipped, as `read`
/// finding nothing is. Unlike the web, whose `read` throwing ends the round and keeps the mark,
/// a kept copy that can't be read is skipped too: the next round couldn't read it either. No
/// answer from the network ends the round (`unreachable`), the engine's mark and list kept for
/// the next.
async fn restore_files_kept(engine: Rc<Engine>, io: Io) -> Result<Outcome, Failure> {
    // Local mode has no server to lose a file.
    if io.local() {
        return Ok(Outcome::FilesRestored {
            uploaded: 0,
            failed: 0,
        });
    }
    let stop = || EngineError::Transport(TransportError::Other("cancelled".to_owned()));
    let files = engine.files().map_err(|e| failure_of(&e))?;
    let restored = restore_files_with(&engine, async |r: &AttachmentRef| {
        if io.live().is_err() {
            return Err(stop());
        }
        let kept = format!("{}.kept", r.id);
        let request = put_request(&r.space, &r.id, &r.item, Vec::new());
        let went_out = Cell::new(false);
        let file_failed = RefCell::new(None);
        let sent = files
            .tries(|| io.upload_try(&kept, &request, &went_out, &file_failed))
            .await;
        if io.live().is_err() {
            return Err(stop());
        }
        if file_failed.borrow().is_some() {
            return Ok(None);
        }
        Ok(Some(sent))
    })
    .await;
    match restored {
        Ok(restored) => {
            let restored = restored.unwrap_or_default();
            Ok(Outcome::FilesRestored {
                uploaded: restored.uploaded,
                failed: restored.failed,
            })
        }
        Err(_) if io.live().is_err() => Err(cancelled()),
        Err(e) => Err(failure_of(&e)),
    }
}

/// [`Event::BackupFiles`]: every attachment's sealed copy (with `own`, only of the user's own
/// lists), kept here or downloaded and kept.
#[cfg(feature = "screens")]
async fn backup_files(
    engine: Rc<Engine>,
    io: Io,
    fetch: bool,
    own: bool,
) -> Result<Outcome, Failure> {
    let all = engine
        .storage
        .all()
        .await
        .map_err(|e| failure_of(&e.into()))?;
    let mut refs = attachment_refs(&all);
    drop(all);
    if own {
        let spaces = engine.spaces().await.map_err(|e| failure_of(&e))?;
        refs.retain(|r| {
            spaces
                .iter()
                .any(|s| s.id == r.space && s.kind == SpaceKind::List && s.role == SpaceRole::Owner)
        });
    }
    let sealed = format!("{}.sealed", io.live.transfer);
    let (mut files, mut missing) = (Vec::new(), 0u32);
    // After a download with no answer the rest aren't tried (the web's `reachable`). A profile
    // without a server has nothing to download: its stored copies are the only ones.
    let mut reachable = fetch && !io.local();
    for r in refs {
        io.live()?;
        let kept = io.copy_of(&r.id);
        let mut file = BackupFile {
            space: r.space,
            id: r.id,
            item: r.item,
            file: kept.clone(),
        };
        if is_kept(&io, &kept).await? {
            files.push(file);
            continue;
        }
        // Still on its way into the account ([`Event::MoveFiles`]): the stored copy.
        let stored = crate::features::sync::host::local_file(&file.id);
        if !io.local() && is_kept(&io, &stored).await? {
            file.file = stored;
            files.push(file);
            continue;
        }
        if !reachable {
            missing += 1;
            continue;
        }
        io.discard(&sealed).await;
        let request = get_request(&file.space, &file.id);
        let op = TransferOp::Download {
            path: request.path.clone(),
            headers: headers_of(&request),
            file: sealed.clone(),
        };
        let got = match io.ask_net(op).await {
            Ok((status, body)) => sent(status, &body).is_ok(),
            Err(f) if f.code == "cancelled" => {
                io.discard(&sealed).await;
                return Err(f);
            }
            Err(f) => {
                reachable &= f.code != "unreachable";
                false
            }
        };
        if !got {
            io.discard(&sealed).await;
            missing += 1;
            continue;
        }
        // Into the cache, where the zip takes it from (the shell may keep nothing).
        io.keep(&sealed, &file.id).await;
        if is_kept(&io, &kept).await? {
            files.push(file);
        } else {
            missing += 1;
        }
    }
    Ok(Outcome::BackupFiles { files, missing })
}

/// Whether this device keeps `kept` (a read of its first byte gives one).
#[cfg(feature = "screens")]
async fn is_kept(io: &Io, kept: &str) -> Result<bool, Failure> {
    match io.read(kept, 0, 1).await {
        Ok(bytes) => Ok(!bytes.is_empty()),
        Err(f) if f.code == "cancelled" => Err(f),
        Err(_) => Ok(false),
    }
}

/// Where the attachment `id` is, if its task (or the task its comment is on) went to another list,
/// as a subtask follows its parent with the sync of a restore.
#[cfg(feature = "screens")]
async fn moved_with(engine: &Engine, id: &str) -> Result<Option<AttachmentRef>, EngineError> {
    let fields = |r: &LocalRecord| r.payload.as_ref()?.get("fields").cloned();
    let went = |r: &LocalRecord| {
        fields(r).is_some_and(|f| {
            f.get("formerIds")
                .and_then(Value::as_array)
                .is_some_and(|ids| !ids.is_empty())
        })
    };
    let all = engine.storage.all().await?;
    for r in &all {
        let Some(at) = attachment_refs(std::slice::from_ref(r))
            .into_iter()
            .find(|a| a.id == id)
        else {
            continue;
        };
        let on = fields(r).and_then(|f| Some(f.get("item")?.as_str()?.to_owned()));
        if went(r) || all.iter().any(|t| Some(&t.id) == on.as_ref() && went(t)) {
            return Ok(Some(at));
        }
    }
    Ok(None)
}

/// [`Event::RestoreBackupFile`]: the file `"<transfer>.sealed"` of `file` (the ids it has here),
/// kept for a restored task and uploaded with `upload`.
#[cfg(feature = "screens")]
async fn restore_backup_file(
    engine: Rc<Engine>,
    io: Io,
    file: BackupFile,
    upload: bool,
) -> Result<Outcome, Failure> {
    let sealed = format!("{}.sealed", io.live.transfer);
    // (A task deleted for good meanwhile came back under a new ID.)
    let item = engine.restored_as(&file.item, &file.space).await;
    let moved = match &item {
        Ok(None) => moved_with(&engine, &file.id).await,
        _ => Ok(None),
    };
    let (item, moved) = match (item, moved) {
        (Ok(item), Ok(moved)) => (item, moved),
        (Err(e), _) | (_, Err(e)) => {
            io.discard(&sealed).await;
            return Err(failure_of(&e));
        }
    };
    let file = match &moved {
        Some(at) => BackupFile {
            space: at.space.clone(),
            item: at.item.clone(),
            ..file
        },
        None => BackupFile {
            item: item.unwrap_or(file.item),
            ..file
        },
    };
    let here = engine
        .storage
        .get(&file.item)
        .await
        .map_err(|e| failure_of(&e.into()));
    // Only for what was restored (not a list left out, say), and only a file that task has.
    let restored = match here {
        Ok(record) => record.is_some_and(|r| {
            r.space_id == file.space
                && attachment_refs(std::slice::from_ref(&r))
                    .iter()
                    .any(|a| a.id == file.id)
        }),
        Err(f) => {
            io.discard(&sealed).await;
            return Err(f);
        }
    };
    if !restored || io.live().is_err() {
        io.discard(&sealed).await;
        io.live()?;
        return Ok(Outcome::BackupFileRestored {
            kept: false,
            uploaded: false,
        });
    }
    let kept = io.copy_of(&file.id);
    // A copy kept here already stays: the zip's may be damaged, and in a profile without a
    // server the stored one is the only one.
    match is_kept(&io, &kept).await {
        // A profile without a server stores it as its only copy, out of the cache.
        Ok(false) if io.local() => {
            let op = TransferOp::Store {
                file: sealed.clone(),
                to: kept.clone(),
            };
            if let Err(f) = io.ask(op, Expects::Done).await {
                io.discard(&sealed).await;
                return Err(f);
            }
        }
        Ok(false) => io.keep(&sealed, &file.id).await,
        Ok(true) => io.discard(&sealed).await,
        Err(f) => {
            io.discard(&sealed).await;
            return Err(f);
        }
    }
    // A profile without a server has none to send it to.
    if io.local() {
        return Ok(Outcome::BackupFileRestored {
            kept: true,
            uploaded: false,
        });
    }
    if !upload {
        look_for_later(&engine, &file).await;
        return Ok(Outcome::BackupFileRestored {
            kept: true,
            uploaded: false,
        });
    }
    // The server has a moved one there, or takes none from here (a list only viewed).
    if let Some(at) = moved
        && missing_files(&engine, Some(vec![at]))
            .await
            .is_ok_and(|lacks| lacks.is_empty())
    {
        return Ok(Outcome::BackupFileRestored {
            kept: true,
            uploaded: true,
        });
    }
    let request = put_request(&file.space, &file.id, &file.item, Vec::new());
    let files = engine.files().map_err(|e| failure_of(&e))?;
    let went_out = Cell::new(false);
    let file_failed = RefCell::new(None);
    let sent_up = files
        .tries(|| io.upload_try(&kept, &request, &went_out, &file_failed))
        .await;
    let failed = match sent_up {
        // 409: the server has it already.
        Ok(()) | Err(TransportError::Http { status: 409, .. }) => {
            return Ok(Outcome::BackupFileRestored {
                kept: true,
                uploaded: true,
            });
        }
        Err(e) => e,
    };
    look_for_later(&engine, &file).await;
    if io.live().is_err() {
        return Err(cancelled());
    }
    Err(match file_failed.take() {
        Some(message) => Failure {
            message: Some(message),
            ..Failure::code("file_io")
        },
        None => failure_of(&EngineError::Transport(failed)),
    })
}

/// A restored file that isn't on the server: [`Event::RestoreFiles`] uploads the copy kept here
/// after a later sync, however new the file is. Not being able to note that fails nothing: the
/// file is kept, and the backup has it.
#[cfg(feature = "screens")]
async fn look_for_later(engine: &Engine, file: &BackupFile) {
    let check = FileCheck {
        file: FileRef {
            space: file.space.clone(),
            id: file.id.clone(),
        },
        item: file.item.clone(),
        since: None,
        give: false,
    };
    let _ = engine.look_for_files(vec![check]).await;
}

/// A task a move gave a new id.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MovedTask {
    /// Its id before.
    pub from: String,
    /// Its id now.
    pub to: String,
}

/// `moveTree`'s `moved`, collected.
struct Pairs(Vec<MovedTask>);

impl Moved for Pairs {
    async fn moved(&mut self, from: &str, to: &str) -> ensydo_kernel::repo::Result<()> {
        self.0.push(MovedTask {
            from: from.to_owned(),
            to: to.to_owned(),
        });
        Ok(())
    }
}

/// The record of `item` and its attachment entry `id` (its `fields`), else `not_found`.
async fn attachment_entry(
    engine: &Engine,
    item: &str,
    id: &str,
) -> Result<(LocalRecord, serde_json::Map<String, Value>), Failure> {
    let record = engine
        .storage
        .get(item)
        .await
        .map_err(|e| failure_of(&e.into()))?
        .ok_or_else(|| Failure::code("not_found"))?;
    let entry = record
        .payload
        .as_ref()
        .and_then(|p| p.get("fields")?.get("attachments")?.get(id)?.get("fields"))
        .and_then(Value::as_object)
        .cloned()
        .ok_or_else(|| Failure::code("not_found"))?;
    Ok((record, entry))
}

/// What [`Event::Attach`] brings, less the transfer.
struct Upload {
    item: String,
    source: FileSource,
    size: u64,
    name: FileName,
    kind: String,
    added_at: Option<String>,
    /// Not when the item has a file with that `added_at`.
    once: bool,
    /// The attachments it takes the place of ([`replace`]).
    replaces: Vec<String>,
}

/// The file of the item with `file`'s `added_at`, a removed one too.
async fn added_before(engine: &Engine, file: &Upload) -> Result<Option<String>, Failure> {
    let record = engine
        .storage
        .get(&file.item)
        .await
        .map_err(|e| failure_of(&e.into()))?;
    let id = record
        .as_ref()
        .and_then(|r| {
            let fields = r.payload.as_ref()?.get("fields")?;
            fields.get("attachments")?.as_object()
        })
        .into_iter()
        .flatten()
        .find(|(_, a)| {
            let at = a.get("fields").and_then(|f| f.get("addedAt"));
            at.is_some() && at.and_then(Value::as_str) == file.added_at.as_deref()
        })
        .map(|(id, _)| id.clone());
    Ok(id)
}

/// `addAttachment`, streamed: seals `source` into `"<transfer>.sealed"` piece by piece, uploads
/// that file, discards it, records the attachment. Whatever happens, the temporary file is gone
/// when this ends.
async fn attach(
    engine: Rc<Engine>,
    io: Io,
    mut file: Upload,
    now: i64,
) -> Result<Outcome, Failure> {
    file.item = id_here(&engine, &file.item)
        .await
        .map_err(|e| failure_of(&e))?;
    if file.once
        && let Some(id) = added_before(&engine, &file).await?
    {
        return Ok(Outcome::Attached { id });
    }
    let sealed = format!("{}.sealed", io.live.transfer);
    let mut pace = Pace::new(file.size);
    let stored = match owner_space(&engine, &file.item).await {
        Ok(space) => seal_and_upload(&engine, &io, &file, &space, &sealed, &mut pace, 0).await,
        Err(failure) => Err(failure),
    };
    let (id, space, key, counted) = match stored {
        Ok(stored) => stored,
        Err(failure) => {
            io.discard(&sealed).await;
            return Err(failure);
        }
    };
    // Stored: this device's sealed copy, for `RestoreFiles` (the web's `cachingUploads`).
    io.keep_sent(&sealed, &id).await;
    let kept = io.copy_of(&id);
    // Stored, then cancelled: take the file back off the server, as far as that works.
    if io.live().is_err() {
        io.discard(&kept).await;
        if let Ok(files) = engine.files() {
            let _ = files.delete(&space, &id).await;
        }
        return Err(cancelled());
    }
    let recorded = record_attachment(
        &engine,
        &space,
        &file.item,
        &id,
        &file.name.0,
        &file.kind,
        counted,
        &key,
        file.added_at,
        &file.replaces,
        millis(now),
    )
    .await;
    if let Err(e) = recorded {
        io.discard(&kept).await;
        return Err(failure_of(&e));
    }
    Ok(Outcome::Attached { id })
}

/// `editAttached` (`edit-attached.ts`): [`attach`]es the edited `file` with the `addedAt` of
/// `old`, which the same write marks removed: nobody sees both, or neither.
#[cfg(feature = "screens")]
async fn replace(
    engine: Rc<Engine>,
    io: Io,
    mut file: Upload,
    old: String,
    now: i64,
) -> Result<Outcome, Failure> {
    let (_, entry) = attachment_entry(&engine, &file.item, &old).await?;
    file.added_at = entry
        .get("addedAt")
        .and_then(Value::as_str)
        .map(str::to_owned);
    file.replaces = vec![old];
    match attach(engine, io, file, now).await? {
        Outcome::Attached { id } => Ok(Outcome::Replaced { id }),
        _ => Err(Failure::code("failed")),
    }
}

/// The new file's id, its space, its key and the plaintext bytes counted.
type Stored = (String, String, zeroize::Zeroizing<String>, u64);

/// The space of task or comment `item`, which its files go to.
async fn owner_space(engine: &Engine, item: &str) -> Result<String, Failure> {
    let record = engine
        .storage
        .get(item)
        .await
        .map_err(|e| failure_of(&e.into()))?;
    let is_item = record
        .as_ref()
        .and_then(|r| r.payload.as_ref())
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str)
        .is_some_and(|t| t == "item" || t == "comment");
    match record.filter(|_| is_item) {
        Some(record) => Ok(record.space_id),
        None => Err(failure_of(&EngineError::Other(format!("No item {item}")))),
    }
}

/// Reads `file.source` in pieces of [`READ`], seals them (the last chunk held back until the
/// source has ended, so that it carries the final tag) into `sealed`, and uploads it to `space`
/// under `file.item`. `pace` measures from `before` (the bytes of earlier files of one transfer).
async fn seal_and_upload(
    engine: &Engine,
    io: &Io,
    file: &Upload,
    space: &str,
    sealed: &str,
    pace: &mut Pace,
    before: u64,
) -> Result<Stored, Failure> {
    let shown = |e: EngineError| failure_of(&e);
    // Local mode's limit (the web's `LOCAL_FILES`); a server says its own.
    #[cfg(feature = "screens")]
    if io.local() && file.size > LOCAL_MAX_BYTES {
        return Err(Failure::code("too_large"));
    }
    let id = new_id(&mut ShellRandom(&engine.shell));
    let (mut sealer, key, header) = FileSealer::new(&mut ShellRandom(&engine.shell))
        .map_err(|e| shown(EngineError::Other(e.to_string())))?;
    let sealing = |e: ensydo_kernel::sodium::SodiumError| Failure {
        message: Some(e.to_string()),
        ..Failure::code("failed")
    };
    // Appends create the file: one left by an earlier run under the same name (an app killed
    // mid-transfer) must not end up in front of this one.
    io.discard(sealed).await;
    io.append(sealed, header).await?;
    let (mut offset, mut held): (u64, Vec<u8>) = (0, Vec::new());
    loop {
        let piece = io.read(&file.source.0, offset, READ).await?;
        let ended = piece.is_empty();
        offset += piece.len() as u64;
        // The declared size may be wrong (a provider that doesn't know it says 0).
        #[cfg(feature = "screens")]
        if io.local() && offset > LOCAL_MAX_BYTES {
            return Err(Failure::code("too_large"));
        }
        held.extend_from_slice(&piece);
        drop(piece);
        // A read may be short: whole chunks only, and the last chunk stays until a read of 0
        // bytes says the source ended, so that the final tag lands on the real last chunk.
        let tail = match held.len() % FILE_CHUNK {
            0 if !held.is_empty() => FILE_CHUNK,
            rest => rest,
        };
        let whole = held.len() - tail;
        if whole > 0 {
            let out = sealer
                .push(held.get(..whole).unwrap_or_default(), false)
                .map_err(sealing)?;
            held.drain(..whole);
            io.append(sealed, out).await?;
        }
        if ended {
            io.append(sealed, sealer.push(&held, true).map_err(sealing)?)
                .await?;
            held.clear();
        }
        if pace.crossed(before + offset) {
            io.progress(before + offset, pace.total);
        }
        if ended {
            break;
        }
    }
    // Local mode: the sealed file is kept here, the only copy.
    #[cfg(feature = "screens")]
    if io.local() {
        let op = TransferOp::Store {
            file: sealed.to_owned(),
            to: io.copy_of(&id),
        };
        io.ask(op, Expects::Done).await?;
        return Ok((id, space.to_owned(), key, offset));
    }
    let request = put_request(space, &id, &file.item, Vec::new());
    let files = engine.files().map_err(shown)?;
    let went_out = Cell::new(false);
    let file_failed = RefCell::new(None);
    let sent_up = files
        .tries(|| io.upload_try(sealed, &request, &went_out, &file_failed))
        .await;
    match sent_up {
        Ok(()) => Ok((id, space.to_owned(), key, offset)),
        Err(_) if io.live().is_err() => {
            // Cancelled after a try went out: the server may hold the file (an answer lost, or
            // refused only because of the cancel), so take it back off as far as that works.
            if went_out.get() {
                let _ = files.delete(space, &id).await;
            }
            Err(cancelled())
        }
        Err(_) if file_failed.borrow().is_some() => {
            // An earlier try may have stored the file before its answer was lost.
            if went_out.get() {
                let _ = files.delete(space, &id).await;
            }
            Err(Failure {
                message: file_failed.take(),
                ..Failure::code("file_io")
            })
        }
        Err(e) => Err(shown(EngineError::Transport(e))),
    }
}

impl Io {
    /// One try of an upload ([`TransferOp::Upload`] of `file` with `request`'s method, path and
    /// headers), noting in `went_out` that one was sent. A cancel ends the tries at once (a
    /// refusal that [`transient`] doesn't retry), except that a stored file stays stored: the
    /// caller takes it back off.
    async fn upload_try(
        &self,
        file: &str,
        request: &HttpRequest,
        went_out: &Cell<bool>,
        file_failed: &RefCell<Option<String>>,
    ) -> Result<(), TransportError> {
        let stop = || TransportError::Other("cancelled".to_owned());
        if self.live().is_err() {
            return Err(stop());
        }
        let op = TransferOp::Upload {
            file: file.to_owned(),
            method: request.method,
            path: request.path.clone(),
            headers: headers_of(request),
        };
        let before = went_out.replace(true);
        let answer = self
            .bridge
            .ask(Effect::Transfer(op), Expects::Transfer)
            .await;
        let result = match answer {
            Answer::Response { status, body } => sent(status, &body),
            Answer::Failed { message } => Err(TransportError::Network(message)),
            // Not the network's: no more tries (`Other` isn't transient).
            Answer::FileFailed { message } => {
                // This try never left: only an earlier one may have stored the file.
                went_out.set(before);
                *file_failed.borrow_mut() = Some(message.clone());
                Err(TransportError::Other(message))
            }
            _ => Err(TransportError::Other("the wrong kind of answer".to_owned())),
        };
        if result.is_err() && self.live().is_err() {
            return Err(stop());
        }
        result
    }
}

fn headers_of(request: &HttpRequest) -> Vec<(String, String)> {
    request
        .headers
        .iter()
        .map(|(k, v)| ((*k).to_owned(), v.clone()))
        .collect()
}

/// `readAttachment`, streamed, for the entry `id` of `item`: downloads into
/// `"<transfer>.sealed"`, opens it into `"<transfer>.plain"` and discards the sealed file; the
/// plain one is the outcome's. A failure discards both.
async fn open(engine: Rc<Engine>, io: Io, item: String, id: String) -> Result<Outcome, Failure> {
    let (record, entry) = attachment_entry(&engine, &item, &id).await?;
    let text = |key: &str| entry.get(key).and_then(Value::as_str).unwrap_or_default();
    let key = text("key");
    if key.is_empty() {
        return Err(Failure::code("not_found"));
    }
    let name = text("name").to_owned();
    let kind = match text("type") {
        "" => type_by_name(&name).to_owned(),
        kind => kind.to_owned(),
    };
    let size = entry.get("size").and_then(Value::as_u64);
    let transfer = io.live.transfer.clone();
    let (sealed, plain) = (format!("{transfer}.sealed"), format!("{transfer}.plain"));
    let request = get_request(&record.space_id, &id);
    // Appends create the plain file: one left under the same name must not end up in front.
    io.discard(&plain).await;
    let result = if io.local() {
        // Local mode: opened from the stored file, which stays.
        open_sealed(&io, key, size, &io.copy_of(&id), &plain).await
    } else {
        let result = download_and_open(&io, &request, key, size, &sealed, &plain).await;
        // A file that opened is kept as this device's sealed copy (the web's `getFile` caches
        // what it downloads); anything else goes.
        if result.is_ok() {
            io.keep(&sealed, &id).await;
        } else {
            io.discard(&sealed).await;
        }
        #[cfg(feature = "screens")]
        let result = match result {
            Err(failure) if failure.code != "cancelled" => {
                // Still on its way into the account ([`Event::MoveFiles`]): its stored copy.
                let stored = crate::features::sync::host::local_file(&id);
                if is_kept(&io, &stored).await? {
                    io.discard(&plain).await;
                    open_sealed(&io, key, size, &stored, &plain).await
                } else {
                    Err(failure)
                }
            }
            result => result,
        };
        result
    };
    match result {
        Ok(size) => Ok(Outcome::Opened {
            file: plain,
            name: FileName(name),
            kind,
            size,
        }),
        Err(failure) => {
            io.discard(&plain).await;
            Err(failure)
        }
    }
}

/// The download and its opening; the plaintext size.
async fn download_and_open(
    io: &Io,
    request: &HttpRequest,
    key: &str,
    size: Option<u64>,
    sealed: &str,
    plain: &str,
) -> Result<u64, Failure> {
    let op = TransferOp::Download {
        path: request.path.clone(),
        headers: headers_of(request),
        file: sealed.to_owned(),
    };
    let (status, body) = io.ask_net(op).await?;
    sent(status, &body).map_err(|e| failure_of(&EngineError::Transport(e)))?;
    open_sealed(io, key, size, sealed, plain).await
}

/// Opens the sealed file `sealed` piece by piece into `plain`; the plaintext size.
async fn open_sealed(
    io: &Io,
    key: &str,
    size: Option<u64>,
    sealed: &str,
    plain: &str,
) -> Result<u64, Failure> {
    // A file cut short is `incomplete` (`decryptFile`'s "The file is incomplete"), so the shell
    // can say "try again" rather than "damaged": no chunk tagged final, not even a header, or a
    // last chunk that doesn't open in a file shorter than its entry's size makes
    // (`encryptedSize`, which both sealers fill exactly; without a size, `corrupt`). A chunk
    // that doesn't open with more after it is `corrupt`.
    let corrupt = |_: FileError| Failure::code("corrupt");
    let at_end = |e: FileError, sealed_size: u64| match e {
        FileError::Incomplete => Failure::code("incomplete"),
        _ if size.is_some_and(|size| sealed_size < encrypted_size(size)) => {
            Failure::code("incomplete")
        }
        _ => Failure::code("corrupt"),
    };
    // The header may come in short reads too.
    let mut header = Vec::with_capacity(HEADER_BYTES);
    while header.len() < HEADER_BYTES {
        let more = io
            .read(sealed, header.len() as u64, HEADER_BYTES - header.len())
            .await?;
        if more.is_empty() {
            return Err(Failure::code("incomplete"));
        }
        header.extend_from_slice(&more);
    }
    let mut opener = FileOpener::new(key, &header).map_err(corrupt)?;
    let total = size.unwrap_or(0);
    // The plain file exists even when the file is empty.
    io.append(plain, Vec::new()).await?;
    let mut pace = Pace::new(total);
    let (mut offset, mut written) = (HEADER_BYTES as u64, 0u64);
    let mut held: Vec<u8> = Vec::new();
    loop {
        let piece = io.read(sealed, offset, SEALED_READ).await?;
        // A read may be short, and only one of 0 bytes is the end: whole chunks are opened as
        // they come, the rest (the file's short last chunk) when the file has ended.
        let ended = piece.is_empty();
        offset += piece.len() as u64;
        held.extend_from_slice(&piece);
        drop(piece);
        let whole = if ended {
            held.len()
        } else {
            held.len() / (FILE_CHUNK + ABYTES) * (FILE_CHUNK + ABYTES)
        };
        let opened = opener
            .pull(held.get(..whole).unwrap_or_default())
            .map_err(|e| if ended { at_end(e, offset) } else { corrupt(e) })?;
        held.drain(..whole);
        if !opened.is_empty() {
            written += opened.len() as u64;
            io.append(plain, opened).await?;
            if pace.crossed(written) {
                io.progress(written, total);
            }
        }
        if ended {
            break;
        }
    }
    opener.finish().map_err(|e| at_end(e, offset))?;
    Ok(written)
}

/// `encryptedSize` (`files.ts`; the kernel's in JS numbers) in whole bytes: the header, the
/// size and a tag per chunk (at least one).
fn encrypted_size(size: u64) -> u64 {
    let chunk = FILE_CHUNK as u64;
    let chunks = size.div_ceil(chunk).max(1);
    (HEADER_BYTES as u64)
        .saturating_add(size)
        .saturating_add(chunks.saturating_mul(ABYTES as u64))
}

impl Io {
    /// A [`TransferOp::Download`]'s answer: the status and the error body (empty for a 2xx);
    /// no answer at all is the network's failure.
    async fn ask_net(&self, op: TransferOp) -> Result<(u16, Vec<u8>), Failure> {
        self.live()?;
        let answer = self
            .bridge
            .ask(Effect::Transfer(op), Expects::Transfer)
            .await;
        self.live()?;
        match answer {
            Answer::Response { status, body } => Ok((status, body)),
            Answer::Failed { .. } => Err(Failure::code("unreachable")),
            Answer::FileFailed { message } => Err(Failure {
                message: Some(message),
                ..Failure::code("file_io")
            }),
            _ => Err(Failure::code("failed")),
        }
    }
}
