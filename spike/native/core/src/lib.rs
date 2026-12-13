//! Ensydo's client core in Rust (a spike): Ensydo's records, crypto and sync protocol, exposed
//! to Kotlin through UniFFI. `Core` is what the Android app calls; every call is blocking, so the
//! app calls it off the main thread.

pub mod api;
pub mod crypto;
pub mod engine;
pub mod hlc;
pub mod order;
pub mod payload;
pub mod store;

use engine::{Engine, EngineError};
pub use engine::{ListView, TaskView};
use std::sync::Mutex;

uniffi::setup_scaffolding!();

#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum CoreError {
    #[error("{0}")]
    Failed(String),
}

impl From<EngineError> for CoreError {
    fn from(e: EngineError) -> Self {
        CoreError::Failed(e.to_string())
    }
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct AccountInfo {
    pub server: String,
    pub email: String,
    pub user_id: String,
    /// The recovery key of an account made here (shown once), else None.
    pub recovery_key: Option<String>,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct SyncReport {
    pub pulled: u32,
    pub pushed: u32,
    pub conflicts: u32,
    pub unreadable: u32,
    pub pending: u32,
}

#[derive(uniffi::Object)]
pub struct Core {
    engine: Mutex<Engine>,
}

type R<T> = Result<T, CoreError>;

#[uniffi::export]
impl Core {
    #[uniffi::constructor]
    pub fn new(db_path: String) -> R<Self> {
        Ok(Core { engine: Mutex::new(Engine::open(&db_path)?) })
    }

    pub fn account(&self) -> Option<AccountInfo> {
        let e = self.engine.lock().unwrap();
        e.account.as_ref().map(|a| AccountInfo {
            server: a.server.clone(),
            email: a.email.clone(),
            user_id: a.user_id.clone(),
            recovery_key: e.store.meta("recovery"),
        })
    }

    /// Signs in (or up, with `create`), then syncs everything. Slow: Argon2id and a full pull.
    pub fn sign_in(&self, server: String, email: String, password: String, create: bool) -> R<AccountInfo> {
        self.engine.lock().unwrap().sign_in(&server, &email, &password, create)?;
        self.account().ok_or_else(|| CoreError::Failed("not signed in".into()))
    }

    pub fn sign_out(&self) -> R<()> {
        Ok(self.engine.lock().unwrap().sign_out()?)
    }

    pub fn sync(&self) -> R<SyncReport> {
        let mut e = self.engine.lock().unwrap();
        let s = e.sync()?;
        Ok(SyncReport { pulled: s.pulled, pushed: s.pushed, conflicts: s.conflicts, unreadable: s.unreadable, pending: e.pending()? })
    }

    pub fn lists(&self) -> R<Vec<ListView>> {
        Ok(self.engine.lock().unwrap().lists()?)
    }

    pub fn tasks(&self, list_id: String) -> R<Vec<TaskView>> {
        Ok(self.engine.lock().unwrap().tasks(&list_id)?)
    }

    pub fn today(&self, today: String) -> R<Vec<TaskView>> {
        Ok(self.engine.lock().unwrap().today(&today)?)
    }

    pub fn search(&self, query: String) -> R<Vec<TaskView>> {
        Ok(self.engine.lock().unwrap().search(&query)?)
    }

    pub fn task(&self, id: String) -> R<Option<TaskView>> {
        Ok(self.engine.lock().unwrap().task(&id)?)
    }

    pub fn add_task(&self, list_id: String, title: String, date: Option<String>) -> R<String> {
        Ok(self.engine.lock().unwrap().add_task(&list_id, &title, date)?)
    }

    pub fn edit_task(&self, id: String, title: String, notes: String, date: Option<String>) -> R<()> {
        Ok(self.engine.lock().unwrap().edit_task(&id, &title, &notes, date)?)
    }

    pub fn set_done(&self, id: String, done: bool) -> R<()> {
        Ok(self.engine.lock().unwrap().set_done(&id, done)?)
    }

    pub fn delete_task(&self, id: String) -> R<()> {
        Ok(self.engine.lock().unwrap().delete_task(&id)?)
    }

    pub fn create_list(&self, name: String) -> R<String> {
        Ok(self.engine.lock().unwrap().create_list(&name)?)
    }

    pub fn pending(&self) -> R<u32> {
        Ok(self.engine.lock().unwrap().pending()?)
    }
}
