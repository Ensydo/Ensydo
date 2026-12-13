//! What the engine asks of the app around it, besides storage and the server: the clock,
//! randomness, opening records off the main thread, and the callbacks of `SyncEngineOptions`
//! (`packages/core/src/sync/engine.ts`). Errors from the shell's callbacks are its own business:
//! like TS's `try { onReceived(…) } catch { console.warn }`, they don't fail a sync.

use crate::sync::open::{OpenJob, OpenResult};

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
    /// `onReceived`
    fn on_received(&self, records: &[Received]);
    /// `onPaused`
    fn on_paused(&self, space_ids: &[String]);
    /// `onFull`
    fn on_full(&self, space_ids: &[String]);
    /// `console.warn`: what the engine tells developers (never content or keys).
    fn warn(&self, message: &str);
    /// `openRecords`: decrypts and validates records, maybe in a worker. The default opens them
    /// here ([`crate::sync::open::open_records`]).
    async fn open_records(&self, jobs: Vec<OpenJob>) -> Vec<OpenResult> {
        crate::sync::open::open_records(&jobs, self.wall())
    }
    /// `beforeMerge`: awaited before merging what a sync brought, and between steps.
    async fn before_merge(&self, held_ms: i64);
    /// `pauseForPage`: lets the app's main thread draw between steps of a big merge.
    async fn pause_for_page(&self);
    /// `repo/moved.ts` `rejoinMoved(engine, ids)`: brings what a move left behind over to where
    /// it went. The repo layer's, so the shell's (it calls the engine back). `ids`: only around
    /// these (`None`: everything).
    async fn rejoin_moved(&self, ids: Option<&[String]>) -> Result<(), String>;
}

/// [`Shell::fill_random`] as the kernel's [`crate::random::Random`].
pub struct ShellRandom<'s, S: Shell + ?Sized>(pub &'s S);

impl<S: Shell + ?Sized> crate::random::Random for ShellRandom<'_, S> {
    fn fill(&mut self, dest: &mut [u8]) {
        self.0.fill_random(dest);
    }
}
