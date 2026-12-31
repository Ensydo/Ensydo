//! What the engine asks of the app around it, besides storage and the server: the clock,
//! randomness, opening records off the main thread, and the callbacks of `SyncEngineOptions`
//! (the TS core's `sync/engine.ts`). Errors from the shell's callbacks are its own business:
//! like TS's `try { onReceived(…) } catch { console.warn }`, they don't fail a sync. The hooks the
//! engine awaits are different: what `openRecords` or `beforeMerge` throws fails the call that
//! awaited it, as in TS ([`ShellError`], [`crate::sync::engine::EngineError::Shell`]).

use crate::sync::engine::LookOnly;
use crate::sync::open::{OpenJob, OpenResult};

/// What a hook the engine awaits threw (`openRecords`, `beforeMerge`), with its message. The
/// engine's call fails with it ([`crate::sync::engine::EngineError::Shell`]).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct ShellError(pub String);

/// `SyncStatus`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncStatus {
    /// `'idle'`
    Idle,
    /// `'syncing'`
    Syncing,
    /// `'error'`
    Error,
}

/// `Received`: a record a sync brought in, as it was before (`None`: new here) and after.
#[derive(Debug, Clone, PartialEq)]
pub struct Received {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// Before the merge.
    pub before: Option<crate::merge::Obj>,
    /// After it.
    pub after: crate::merge::Obj,
    /// The server's seq of this version.
    pub seq: Option<u64>,
}

/// The app around the engine (`SyncEngineOptions` minus storage and transport).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait Shell {
    /// `clock`: wall time in ms.
    fn wall(&self) -> i64;
    /// Random bytes (`randombytes_buf`).
    fn fill_random(&self, dest: &mut [u8]);
    /// `onStatus`
    fn on_status(&self, status: SyncStatus, error: Option<&str>);
    /// `onStatus('error', err)` for a sync that failed with [`EngineError`]: by default its
    /// message, as TS's `String(err)`. A shell that wants more of it (the server's code,
    /// [`EngineError::http_code`]) overrides this.
    fn on_failed(&self, error: &crate::sync::engine::EngineError) {
        self.on_status(SyncStatus::Error, Some(&error.to_string()));
    }
    /// `onReceived`
    fn on_received(&self, records: &[Received]);
    /// `onPaused`
    fn on_paused(&self, space_ids: &[String]);
    /// `onFull`
    fn on_full(&self, space_ids: &[String]);
    /// `onRefused`: after each sync that got through, how many records and deletions for good the
    /// server refused by themselves. They stay here and everything else syncs.
    fn on_refused(&self, _count: usize) {}
    /// After a sync, the lists the user may only look at now with changes made here that couldn't
    /// go out, until the app has told them (`SyncEngine::forget_look_only`).
    fn on_look_only(&self, _lists: &[LookOnly]) {}
    /// `console.warn`: what the engine tells developers (never content or keys).
    fn warn(&self, message: &str);
    /// `openRecords`: decrypts and validates records, maybe in a worker. The default opens them
    /// here ([`crate::sync::open::open_records`]).
    ///
    /// # Errors
    /// What the shell's hook threw: the engine's call fails with it, as TS's `await` does.
    async fn open_records(&self, jobs: Vec<OpenJob>) -> Result<Vec<OpenResult>, ShellError> {
        Ok(crate::sync::open::open_records(&jobs, self.wall()))
    }
    /// `beforeMerge`: awaited before merging what a sync brought, and between steps.
    ///
    /// # Errors
    /// What the shell's hook threw: nothing of that merge (or step) is written, and the engine's
    /// call fails with it, as TS's `await` does.
    async fn before_merge(&self, held_ms: i64) -> Result<(), ShellError>;
    /// `pauseForPage`: lets the app's main thread draw between steps of a big merge.
    async fn pause_for_page(&self);
}

/// [`Shell::fill_random`] as the kernel's [`crate::random::Random`].
pub struct ShellRandom<'s, S: Shell + ?Sized>(pub &'s S);

impl<S: Shell + ?Sized> crate::random::Random for ShellRandom<'_, S> {
    fn fill(&mut self, dest: &mut [u8]) {
        self.0.fill_random(dest);
    }
}
