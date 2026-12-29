//! Port of the TS core's `sync/transport.ts`: what the engine asks of the server
//! ([`Transport`]) and of file storage ([`FileTransport`]), and `fetchTransport` as data: the
//! requests it sends ([`HttpRequest`]), how it reads their answers ([`sync_answer`],
//! [`missing_answer`]), which failures pass by themselves ([`transient`]) and how a file upload
//! tries again ([`Upload`]). The shell sends the requests and waits (`fetch`, timers); the
//! decisions are here. Tested by `sync/transport.test.ts` and `sync/engine.test.ts` on the WASM
//! shim (`fake-server.ts` stays TS).

use ensydo_types::js::Record;
use ensydo_types::protocol::{
    ForgetRecord, ForgetRequest, ForgetResponse, PullRequest, PullResponse, Purge, PushRecord,
    PushRequest, PushResponse, SYNC_PROTOCOL,
};
use ensydo_types::wire::{WIRE_TYPE, WireError, decode_answer, encode_wire};
use serde::de::DeserializeOwned;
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
    /// What may pass by itself without the server refusing anything: the network (fetch's
    /// `TypeError`), a timeout or an abort (`TimeoutError`, `AbortError`), with its message.
    #[error("{0}")]
    Network(String),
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
    /// `pull`. `pushed`: pushes whose answer never came, asked about (`PullResponse.pushed`).
    async fn pull(
        &self,
        cursors: &[(String, u64)],
        epoch: Option<&str>,
        pushed: &[String],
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

/// How much of an upload is up (0 to 1): `put`'s `onProgress`, the app's (a progress bar).
pub type Progress = std::rc::Rc<dyn Fn(f64)>;

/// `FileTransport`. `put`, `get` and `delete` are the attachments' (`repo/attachments.rs`); a
/// transport that leaves them out refuses them (the engine itself only copies and asks).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait FileTransport {
    /// `put`: uploads a file (encrypted) of `item`; `progress` hears how much is up, where the
    /// transport can tell.
    async fn put(
        &self,
        space: &str,
        id: &str,
        item: &str,
        data: &[u8],
        progress: Option<Progress>,
    ) -> Result<(), TransportError> {
        let _ = (space, id, item, data, progress);
        Err(TransportError::Other("No file uploads here".into()))
    }
    /// `get`: a file's bytes (encrypted).
    async fn get(&self, space: &str, id: &str) -> Result<Vec<u8>, TransportError> {
        let _ = (space, id);
        Err(TransportError::Other("No file downloads here".into()))
    }
    /// `delete`
    async fn delete(&self, space: &str, id: &str) -> Result<(), TransportError> {
        let _ = (space, id);
        Err(TransportError::Other("No file deletes here".into()))
    }
    /// `copy`: a file to another space or task.
    async fn copy(
        &self,
        from: &FileRef,
        to_space: &str,
        to_item: &str,
        to_id: Option<&str>,
    ) -> Result<(), TransportError>;
    /// Whether this transport has `missing` at all (TS `files.missing?`), asked before any work
    /// that only feeds it. Where it's `true` and `missing` still answers `None`, callers treat it
    /// as absent all the same.
    fn has_missing(&self) -> bool {
        true
    }
    /// `missing`, where the server has it: which of these it doesn't have.
    async fn missing(&self, files: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>>;
}

/// `UPLOAD_RETRIES`: how long a failed file upload waits before each try again, in ms: a dropped
/// connection or a proxy's 502 mid-upload shouldn't lose the file (jDxp17T8).
pub const UPLOAD_RETRIES: [u64; 3] = [1_000, 4_000, 15_000];
/// `UPLOAD_PAUSE`: after an upload spent its retries, how long the next ones get one try only,
/// in ms.
pub const UPLOAD_PAUSE: i64 = 60_000;

/// `transient`: a failure that may pass by itself (the network, a timeout, an overloaded or
/// unreachable server), not a refusal (413, 403, 402 and other 4xx).
#[must_use]
pub fn transient(err: &TransportError) -> bool {
    match err {
        TransportError::Network(_) => true,
        TransportError::Http { status, .. } => *status >= 500 || *status == 408 || *status == 429,
        TransportError::Other(_) => false,
    }
}

/// An HTTP method `fetchTransport` uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Method {
    /// `GET` (fetch's default: no `method` set)
    Get,
    /// `POST`
    Post,
    /// `PUT`
    Put,
    /// `DELETE`
    Delete,
}

impl Method {
    /// The method's name.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Put => "PUT",
            Self::Delete => "DELETE",
        }
    }
}

/// A request's body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Body {
    /// None (a GET or DELETE).
    None,
    /// Bytes: MessagePack (`wire.ts`) or a file's.
    Bytes(Vec<u8>),
    /// JSON text.
    Text(String),
}

/// One request of `fetchTransport`'s, as data: the shell sends it (`fetch`, with
/// `credentials: 'same-origin'`; an upload with progress through `UploadLike`) and answers with
/// the status and the body's bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    /// The method.
    pub method: Method,
    /// The path under the API's base (`/sync/pull`), the base's own business.
    pub path: String,
    /// The headers, in TS's order.
    pub headers: Vec<(&'static str, String)>,
    /// The body.
    pub body: Body,
}

/// `encodeURIComponent`: everything but `A–Z a–z 0–9 - _ . ! ~ * ' ( )` as `%XX` of its UTF-8
/// bytes.
#[must_use]
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A sync request: POST, MessagePack both ways.
fn sync_request(path: &str, body: Vec<u8>) -> HttpRequest {
    HttpRequest {
        method: Method::Post,
        path: path.to_owned(),
        headers: vec![
            ("content-type", WIRE_TYPE.to_owned()),
            ("accept", WIRE_TYPE.to_owned()),
        ],
        body: Body::Bytes(body),
    }
}

/// `pull(cursors, epoch, pushed)`: `{ protocol, cursors, epoch?, pushed? }` to `/sync/pull` (an empty epoch is
/// none, as TS's `epoch ? …`).
///
/// # Errors
/// When the body doesn't encode (it can't).
pub fn pull_request(
    cursors: &[(String, u64)],
    epoch: Option<&str>,
    pushed: &[String],
) -> Result<HttpRequest, WireError> {
    let body = PullRequest {
        protocol: Some(SYNC_PROTOCOL),
        cursors: Record(cursors.to_vec()),
        epoch: epoch.filter(|e| !e.is_empty()).map(str::to_owned),
        pushed: pushed.to_vec(),
    };
    Ok(sync_request("/sync/pull", encode_wire(&body)?))
}

/// `{ ...request, protocol }` for a push: the request's keys, then `protocol` (TS's order).
#[derive(Serialize)]
struct PushBody<'r> {
    records: &'r [PushRecord],
    #[serde(skip_serializing_if = "Option::is_none")]
    purges: Option<&'r [Purge]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    delete_spaces: Option<&'r [String]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    push_id: Option<&'r str>,
    protocol: u32,
}

/// `push(request)`: the request with `protocol`, to `/sync/push`.
///
/// `PushRequest` reads an absent `purges` or `delete_spaces` as empty, so both empty means
/// the engine's records push (`engine.ts` `push({ records })`), which leaves them out; its
/// deletions push (`pushDeletions`) has one of them, and sends both.
///
/// # Errors
/// When the body doesn't encode (it can't).
pub fn push_request(request: &PushRequest) -> Result<HttpRequest, WireError> {
    let deletions = !request.purges.is_empty() || !request.delete_spaces.is_empty();
    let body = PushBody {
        records: &request.records,
        purges: deletions.then_some(request.purges.as_slice()),
        delete_spaces: deletions.then_some(request.delete_spaces.as_slice()),
        push_id: request.push_id.as_deref(),
        protocol: SYNC_PROTOCOL,
    };
    Ok(sync_request("/sync/push", encode_wire(&body)?))
}

/// `{ ...request, protocol }` for a forget.
#[derive(Serialize)]
struct ForgetBody<'r> {
    records: &'r [ForgetRecord],
    #[serde(skip_serializing_if = "Option::is_none")]
    tombstones: Option<u64>,
    protocol: u32,
}

/// `forget(request)`: the request with `protocol`, to `/sync/forget`.
///
/// # Errors
/// When the body doesn't encode (it can't).
pub fn forget_request(request: &ForgetRequest) -> Result<HttpRequest, WireError> {
    let body = ForgetBody {
        records: &request.records,
        tombstones: request.tombstones,
        protocol: SYNC_PROTOCOL,
    };
    Ok(sync_request("/sync/forget", encode_wire(&body)?))
}

/// `failure`: an `HttpError` for a failed answer, with the `error` of its JSON body if it's a
/// string (none when the body isn't JSON).
#[must_use]
pub fn failure(status: u16, body: &[u8]) -> TransportError {
    let code = serde_json::from_slice::<serde_json::Value>(body)
        .ok()
        .and_then(|b| b.get("error")?.as_str().map(str::to_owned));
    TransportError::Http { status, code }
}

/// Whether a status is `res.ok` (200–299).
#[must_use]
pub fn ok(status: u16) -> bool {
    (200..300).contains(&status)
}

/// A sync request's answer: its MessagePack body as `T`, or the [`failure`].
///
/// # Errors
/// The failure, or [`TransportError::Other`] when the body doesn't decode (`decodeWire` throws).
pub fn sync_answer<T: DeserializeOwned>(status: u16, body: &[u8]) -> Result<T, TransportError> {
    if !ok(status) {
        return Err(failure(status, body));
    }
    decode_answer(body).map_err(|e| TransportError::Other(e.to_string()))
}

/// A plain request's answer (`send`): `Ok` for 2xx, else the [`failure`].
///
/// # Errors
/// The failure.
pub fn sent(status: u16, body: &[u8]) -> Result<(), TransportError> {
    if ok(status) {
        Ok(())
    } else {
        Err(failure(status, body))
    }
}

/// `/spaces/<space>/files/<id>`.
fn file_path(space: &str, id: &str) -> String {
    format!(
        "/spaces/{}/files/{}",
        encode_uri_component(space),
        encode_uri_component(id)
    )
}

/// `files.put`: one try of an upload. With progress, the shell sends it through `UploadLike`.
#[must_use]
pub fn put_request(space: &str, id: &str, item: &str, data: Vec<u8>) -> HttpRequest {
    HttpRequest {
        method: Method::Put,
        path: format!(
            "{}?item={}",
            file_path(space, id),
            encode_uri_component(item)
        ),
        headers: vec![("content-type", "application/octet-stream".to_owned())],
        body: Body::Bytes(data),
    }
}

/// `files.get`; its answer is the file's bytes ([`sent`] for the status).
#[must_use]
pub fn get_request(space: &str, id: &str) -> HttpRequest {
    HttpRequest {
        method: Method::Get,
        path: file_path(space, id),
        headers: Vec::new(),
        body: Body::None,
    }
}

/// `files.delete`; its answer: [`sent`].
#[must_use]
pub fn delete_request(space: &str, id: &str) -> HttpRequest {
    HttpRequest {
        method: Method::Delete,
        path: file_path(space, id),
        headers: Vec::new(),
        body: Body::None,
    }
}

/// `{ from, item, source? }`: `source` only for a new ID.
#[derive(Serialize)]
struct CopyBody<'a> {
    from: &'a str,
    item: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<&'a str>,
}

/// `files.copy(from, to)`: a file to another space or item, or under a new ID `to_id`; its
/// answer: [`sent`].
///
/// # Errors
/// When the body doesn't encode (it can't).
pub fn copy_request(
    from: &FileRef,
    to_space: &str,
    to_item: &str,
    to_id: Option<&str>,
) -> Result<HttpRequest, serde_json::Error> {
    let id = to_id.unwrap_or(&from.id);
    let body = CopyBody {
        from: &from.space,
        item: to_item,
        source: (id != from.id).then_some(from.id.as_str()),
    };
    Ok(HttpRequest {
        method: Method::Post,
        path: format!("{}/copy", file_path(to_space, id)),
        headers: vec![("content-type", "application/json".to_owned())],
        body: Body::Text(serde_json::to_string(&body)?),
    })
}

/// `{ files }`
#[derive(Serialize)]
struct MissingBody<'a> {
    files: &'a [FileRef],
}

/// `files.missing(files)`, to `/files/missing`.
///
/// # Errors
/// When the body doesn't encode (it can't).
pub fn missing_request(files: &[FileRef]) -> Result<HttpRequest, serde_json::Error> {
    Ok(HttpRequest {
        method: Method::Post,
        path: "/files/missing".to_owned(),
        headers: vec![("content-type", "application/json".to_owned())],
        body: Body::Text(serde_json::to_string(&MissingBody { files })?),
    })
}

/// `{ missing }`
#[derive(Deserialize)]
struct MissingAnswer {
    missing: Vec<FileRef>,
}

/// The answer to [`missing_request`]: the files the server has no record of. An older server
/// (404) can't tell: all of them, then.
///
/// # Errors
/// `HttpError` with the status only (TS reads no code here), or [`TransportError::Other`] when
/// the body isn't `{ missing }`.
pub fn missing_answer(
    status: u16,
    body: &[u8],
    files: &[FileRef],
) -> Result<Vec<FileRef>, TransportError> {
    if status == 404 {
        return Ok(files.to_vec());
    }
    if !ok(status) {
        return Err(TransportError::Http { status, code: None });
    }
    serde_json::from_slice::<MissingAnswer>(body)
        .map(|a| a.missing)
        .map_err(|e| TransportError::Other(e.to_string()))
}

/// The uploads of one transport: until when they fail at once (`failingUntil`). One that spent
/// its retries leaves the next ones a try each, for [`UPLOAD_PAUSE`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Uploads {
    /// The time (ms) until which a failed upload doesn't try again.
    pub failing_until: i64,
}

/// What an upload does after a try.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UploadStep {
    /// It's up: progress to 1, and it resolves.
    Stored,
    /// It fails with this error (the try's own, as TS rethrows it).
    Fail(TransportError),
    /// Progress back to 0, wait this many ms, then try again.
    Wait(u64),
}

/// One `files.put`'s tries ([`put_request`] each time): the retry loop of `fetchTransport`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Upload {
    retry: usize,
}

impl Upload {
    /// After a try: `outcome` is its result, `now` the time (ms), `offline` whether the device
    /// says it has no connection (a browser's `navigator.onLine === false`).
    pub fn after(
        &mut self,
        uploads: &mut Uploads,
        outcome: Result<(), TransportError>,
        now: i64,
        offline: bool,
    ) -> UploadStep {
        let err = match outcome {
            Ok(()) => return self.stored(uploads),
            Err(err) => err,
        };
        // An earlier attempt stored it, but its answer was lost: the file is up (its ID is new
        // for each attachment, so it's these bytes).
        if self.retry > 0 && matches!(err, TransportError::Http { status: 409, .. }) {
            return self.stored(uploads);
        }
        if !transient(&err) {
            return UploadStep::Fail(err);
        }
        // Spent, or another upload just spent its retries: a loop over many files doesn't wait
        // for each.
        let wait = UPLOAD_RETRIES.get(self.retry).copied();
        let Some(wait) = wait.filter(|_| now >= uploads.failing_until) else {
            uploads.failing_until = now.saturating_add(UPLOAD_PAUSE);
            return UploadStep::Fail(err);
        };
        // Offline: no use waiting, the caller says so at once.
        if offline {
            return UploadStep::Fail(err);
        }
        self.retry += 1;
        UploadStep::Wait(wait)
    }

    fn stored(&self, uploads: &mut Uploads) -> UploadStep {
        uploads.failing_until = 0;
        UploadStep::Stored
    }
}
