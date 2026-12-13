//! Port of `packages/core/src/sync/transport.ts`'s interfaces: what the engine asks of the
//! server ([`Transport`]) and of file storage ([`FileTransport`]). The HTTP client is the
//! shell's. Tested by `sync/engine.test.ts` on the WASM shim (its `fake-server.ts` stays TS).

use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse,
};
use serde::{Deserialize, Serialize};

/// What a transport call failed with: `HttpError` (a status, and the server's `error` where it
/// sent one), or anything else the shell threw (offline, a timeout).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum TransportError {
    /// `HttpError`, with its message.
    #[error("{}", http_message(*status, code.as_deref()))]
    Http {
        /// The HTTP status.
        status: u16,
        /// The server's `error`, e.g. `storage_full`.
        code: Option<String>,
    },
    /// Anything else, with its message.
    #[error("{0}")]
    Other(String),
}

fn http_message(status: u16, code: Option<&str>) -> String {
    match code {
        // TS's `code ? … : …`: an empty code is none.
        Some(code) if !code.is_empty() => format!("HTTP {status} {code}"),
        _ => format!("HTTP {status}"),
    }
}

/// `FileRef`: a file of a record.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileRef {
    /// Its space.
    pub space: String,
    /// The file's ID.
    pub id: String,
}

/// `Transport`: the sync endpoints.
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait Transport {
    /// `pull`
    async fn pull(
        &self,
        cursors: &[(String, u64)],
        epoch: Option<&str>,
    ) -> Result<PullResponse, TransportError>;
    /// `push`
    async fn push(&self, request: &PushRequest) -> Result<PushResponse, TransportError>;
    /// `forget`, where the server has it (`None`: it hasn't).
    async fn forget(
        &self,
        request: &ForgetRequest,
    ) -> Option<Result<ForgetResponse, TransportError>>;
    /// The shell's file storage.
    type Files: FileTransport;
    /// `files`, where there's file storage.
    fn files(&self) -> Option<&Self::Files>;
}

/// `FileTransport`: the engine's part of it (the apps upload and download themselves).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait FileTransport {
    /// `copy`: a file to another space or task.
    async fn copy(
        &self,
        from: &FileRef,
        to_space: &str,
        to_item: &str,
        to_id: Option<&str>,
    ) -> Result<(), TransportError>;
    /// `missing`, where the server has it: which of these it doesn't have.
    async fn missing(&self, files: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>>;
}
