//! Where attachments (ciphertext) are kept, by key `<space>/<file>`: FILES_DIR on the server's
//! disk, or an S3-compatible bucket (FILES_S3_*), which several server instances share. A port of
//! storage.ts. Uploads are first written to a local file under FILES_DIR (counted and limited
//! there), then [`Store::put`].

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::body::{Body, Bytes};
use futures_util::Stream;
use http::{Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use tokio::io::AsyncReadExt;
use uuid::Uuid;

use crate::config::{FilesConfig, S3Config};
use crate::error::ApiError;

/// How much of a file is read at a time when it's sent.
const CHUNK: usize = 64 * 1024;
/// `TRIES`: tries per S3 request; server errors and throttling (5xx, 429) are tried again with a
/// backoff.
const TRIES: u32 = 3;
/// How long a signed S3 request may take to start (rusty-s3 signs in the query). Expiry only
/// gates the start, so a slow upload that started in time finishes.
const SIGNED_FOR: Duration = Duration::from_secs(5 * 60);
/// How long one S3 request may take to send its body and get the answer's head: a whole upload
/// (up to the file size limit) on a slow link. storage.ts sets none; this ends a request to a
/// bucket that stopped answering. A download's body is streamed on, unbounded, as in TS.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// How long a look whether files are there may take.
pub(crate) const LOOK_TIMEOUT: Duration = Duration::from_secs(20);

/// What the store says of a file ([`Store::look`]).
#[derive(Debug)]
pub enum Look {
    /// It's there.
    There,
    /// It isn't.
    Gone,
    /// The bucket won't say: its 403, as the error. A key that may not list the bucket gets that
    /// for a file that isn't there, so it's neither.
    Refused(ApiError),
}

/// A stored file: its size and its bytes as they're read.
pub struct StoredFile {
    /// Its size.
    pub size: u64,
    /// Its bytes.
    pub stream: Body,
}

/// `FileStore`: the disk or a bucket.
pub enum Store {
    /// `DiskStore`
    Disk(PathBuf),
    /// `S3Store`
    S3(Box<S3>),
}

fn io(err: &std::io::Error) -> ApiError {
    ApiError::Internal(format!("files: {err}"))
}

fn s3_failed(what: &str, detail: &str) -> ApiError {
    ApiError::Internal(format!("S3 {what} failed: {detail}"))
}

/// `rm(path, { force: true })`.
pub async fn remove(path: &Path) {
    if let Err(err) = tokio::fs::remove_file(path).await
        && err.kind() != ErrorKind::NotFound
    {
        tracing::warn!("couldn't remove {}: {err}", path.display());
    }
}

/// A file's bytes, a chunk at a time.
fn read_chunks(file: tokio::fs::File) -> impl Stream<Item = std::io::Result<Bytes>> {
    futures_util::stream::unfold(Some(file), |file| async move {
        let mut file = file?;
        let mut buf = vec![0u8; CHUNK];
        match file.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok(Bytes::from(buf)), Some(file)))
            }
            Err(err) => Some((Err(err), None)),
        }
    })
}

/// `partialOf`: a temporary name per upload in FILES_DIR, so concurrent uploads of one file ID
/// don't share a file.
#[must_use]
pub fn partial_of(dir: &Path, space: Uuid, id: Uuid) -> PathBuf {
    let tag: String = crate::random::bytes::<6>()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    dir.join(space.to_string())
        .join(format!("{id}.{tag}.partial"))
}

impl Store {
    /// `storeOf`: the store a files config describes.
    ///
    /// # Errors
    /// The bucket's settings don't make a bucket, or the system's CA roots can't be read.
    pub fn of(cfg: &FilesConfig) -> Result<Self, String> {
        Ok(match &cfg.s3 {
            Some(s3) => Self::S3(Box::new(S3::new(s3, "FILES_S3")?)),
            None => Self::Disk(PathBuf::from(&cfg.dir)),
        })
    }

    /// `put`: moves a finished upload (a local file of `size` bytes) to its key.
    ///
    /// # Errors
    /// The disk or the bucket fails.
    pub async fn put(
        &self,
        space: Uuid,
        id: Uuid,
        local: &Path,
        size: u64,
    ) -> Result<(), ApiError> {
        match self {
            Self::Disk(dir) => {
                let path = disk_path(dir, space, id);
                if let Some(parent) = path.parent() {
                    tokio::fs::create_dir_all(parent)
                        .await
                        .map_err(|e| io(&e))?;
                }
                tokio::fs::rename(local, path).await.map_err(|e| io(&e))
            }
            Self::S3(s3) => {
                s3.put(&key_of(space, id), local, size).await?;
                remove(local).await;
                Ok(())
            }
        }
    }

    /// `get`: the file, or `None` when it isn't there. On the disk, as `stat(path).catch(() =>
    /// null)`: a file that can't be opened or measured (`ENOENT`, `ENOTDIR`, `EACCES`, ...) is
    /// one that isn't there, a 404.
    ///
    /// # Errors
    /// The bucket fails.
    pub async fn get(&self, space: Uuid, id: Uuid) -> Result<Option<StoredFile>, ApiError> {
        match self {
            Self::Disk(dir) => Ok(disk_get(&disk_path(dir, space, id)).await),
            Self::S3(s3) => s3.get(&key_of(space, id)).await,
        }
    }

    /// Whether the file is there. [`Look::Gone`] only for one that isn't, not for one the server
    /// fails to look at: the caller stores it anew.
    ///
    /// # Errors
    /// The disk or the bucket fails; `busy` when it doesn't answer within [`LOOK_TIMEOUT`].
    pub async fn look(&self, space: Uuid, id: Uuid) -> Result<Look, ApiError> {
        let look = async {
            match self {
                Self::Disk(dir) => match tokio::fs::metadata(disk_path(dir, space, id)).await {
                    Ok(_) => Ok(Look::There),
                    Err(err) if err.kind() == ErrorKind::NotFound => Ok(Look::Gone),
                    Err(err) => Err(io(&err)),
                },
                Self::S3(s3) => s3.look(&key_of(space, id)).await,
            }
        };
        tokio::time::timeout(LOOK_TIMEOUT, look)
            .await
            .map_err(|_| ApiError::refused(StatusCode::SERVICE_UNAVAILABLE, "busy"))?
    }

    /// `copy`: false when `from` isn't there.
    ///
    /// # Errors
    /// The disk or the bucket fails.
    pub async fn copy(&self, from: (Uuid, Uuid), to: (Uuid, Uuid)) -> Result<bool, ApiError> {
        // Onto itself (S3 refuses that): there's nothing to copy, only to say whether it's there.
        if from == to {
            return match self.look(from.0, from.1).await? {
                Look::There => Ok(true),
                Look::Gone => Ok(false),
                Look::Refused(err) => Err(err),
            };
        }
        match self {
            Self::Disk(dir) => disk_copy(dir, from, to).await,
            Self::S3(s3) => s3.copy(&key_of(from.0, from.1), &key_of(to.0, to.1)).await,
        }
    }

    /// `delete`: gone, whether or not it was there.
    ///
    /// # Errors
    /// The disk or the bucket fails.
    pub async fn delete(&self, space: Uuid, id: Uuid) -> Result<(), ApiError> {
        match self {
            Self::Disk(dir) => match tokio::fs::remove_file(disk_path(dir, space, id)).await {
                Err(err) if err.kind() != ErrorKind::NotFound => Err(io(&err)),
                _ => Ok(()),
            },
            Self::S3(s3) => s3.delete(&key_of(space, id)).await,
        }
    }
}

/// `keyOf`
fn key_of(space: Uuid, id: Uuid) -> String {
    format!("{space}/{id}")
}

/// `DiskStore.path`
fn disk_path(dir: &Path, space: Uuid, id: Uuid) -> PathBuf {
    dir.join(space.to_string()).join(id.to_string())
}

/// `DiskStore.get`: the file at `path` with its size, or `None` if it can't be opened or measured.
async fn disk_get(path: &Path) -> Option<StoredFile> {
    let file = tokio::fs::File::open(path).await.ok()?;
    let size = file.metadata().await.ok()?.len();
    Some(StoredFile {
        size,
        stream: Body::from_stream(read_chunks(file)),
    })
}

/// `DiskStore.copy`: through a temporary name, so a half-copied file is never there under its
/// key.
async fn disk_copy(dir: &Path, from: (Uuid, Uuid), to: (Uuid, Uuid)) -> Result<bool, ApiError> {
    let target = disk_path(dir, to.0, to.1);
    if let Some(parent) = target.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| io(&e))?;
    }
    let partial = partial_of(dir, to.0, to.1);
    if let Err(err) = tokio::fs::copy(disk_path(dir, from.0, from.1), &partial).await {
        remove(&partial).await;
        return if err.kind() == ErrorKind::NotFound {
            Ok(false)
        } else {
            Err(io(&err))
        };
    }
    if let Err(err) = tokio::fs::rename(&partial, &target).await {
        remove(&partial).await;
        return Err(io(&err));
    }
    Ok(true)
}

/// `S3Store`: an S3-compatible bucket (AWS, Cloudflare R2, MinIO, ...), path-style, its requests
/// signed by rusty-s3 (SigV4 in the query, the payload unsigned, so uploads stream).
pub struct S3 {
    bucket: Bucket,
    credentials: Credentials,
    client: crate::outbound::Client,
}

/// Which request: rusty-s3's actions are typed, so each is signed where it's made.
#[derive(Clone, Copy)]
enum Action<'a> {
    Put,
    Get,
    Head,
    Delete,
    /// A PUT that copies this source (`/<bucket>/<key>`).
    Copy(&'a str),
}

impl S3 {
    /// The bucket `cfg` describes; `env` names its settings in an error (`FILES_S3`).
    ///
    /// # Errors
    /// The endpoint makes no bucket, or the system's CA roots can't be read.
    pub(crate) fn new(cfg: &S3Config, env: &str) -> Result<Self, String> {
        let bucket = Bucket::new(
            cfg.endpoint.clone(),
            UrlStyle::Path,
            cfg.bucket.clone(),
            cfg.region.clone(),
        )
        .map_err(|e| format!("{env}_ENDPOINT: {e}"))?;
        let credentials = match &cfg.session_token {
            Some(token) => {
                Credentials::new_with_token(&cfg.access_key_id, &cfg.secret_access_key, token)
            }
            None => Credentials::new(&cfg.access_key_id, &cfg.secret_access_key),
        };
        Ok(Self {
            bucket,
            credentials,
            client: crate::outbound::Client::trusted().map_err(|e| e.to_string())?,
        })
    }

    /// The signed URL and method of `action` on `key`.
    fn signed(&self, action: Action<'_>, key: &str) -> (Method, url::Url) {
        let creds = Some(&self.credentials);
        match action {
            Action::Put => (
                Method::PUT,
                self.bucket.put_object(creds, key).sign(SIGNED_FOR),
            ),
            Action::Copy(source) => {
                let mut put = self.bucket.put_object(creds, key);
                // Every x-amz-* header must be signed (AWS refuses one that isn't).
                put.headers_mut().insert("x-amz-copy-source", source);
                (Method::PUT, put.sign(SIGNED_FOR))
            }
            Action::Get => (
                Method::GET,
                self.bucket.get_object(creds, key).sign(SIGNED_FOR),
            ),
            Action::Head => (
                Method::HEAD,
                self.bucket.head_object(creds, key).sign(SIGNED_FOR),
            ),
            Action::Delete => (
                Method::DELETE,
                self.bucket.delete_object(creds, key).sign(SIGNED_FOR),
            ),
        }
    }

    /// `request`: a signed request, tried again on a server error or throttling. `local`: the
    /// file to send as the body (opened anew for each try), with its size.
    async fn request(
        &self,
        action: Action<'_>,
        key: &str,
        local: Option<(&Path, u64)>,
    ) -> Result<http::Response<Body>, ApiError> {
        let mut tries = 1;
        loop {
            let (method, url) = self.signed(action, key);
            let mut req = Request::builder().method(method).uri(url.as_str());
            if let Action::Copy(source) = action {
                req = req.header("x-amz-copy-source", source);
            }
            let body = match local {
                Some((path, size)) => {
                    let file = tokio::fs::File::open(path).await.map_err(|e| io(&e))?;
                    req = req.header(header::CONTENT_LENGTH, size);
                    Body::from_stream(read_chunks(file))
                }
                None => Body::empty(),
            };
            let req = req
                .body(body)
                .map_err(|e| s3_failed("request", &e.to_string()))?;
            let deadline = tokio::time::Instant::now() + REQUEST_TIMEOUT;
            let res = self
                .client
                .send(req, deadline)
                .await
                .map_err(|e| s3_failed("request", &e.to_string()))?;
            let status = res.status();
            if tries == TRIES
                || (!status.is_server_error() && status != StatusCode::TOO_MANY_REQUESTS)
            {
                return Ok(res);
            }
            drop(res.into_body().collect().await);
            // 100 ms, 400 ms, … with ±50 % jitter.
            let base = 100 * 4u64.pow(tries - 1);
            let jitter = 500 + u64::from(crate::random::below(1000));
            tokio::time::sleep(Duration::from_millis(base * jitter / 1000)).await;
            tries += 1;
        }
    }

    /// `fail`: the status and the start of the body, as the error.
    async fn fail(res: http::Response<Body>, what: &str) -> ApiError {
        let status = res.status();
        let text = text_of(res).await;
        let start: String = text.chars().take(200).collect();
        s3_failed(what, &format!("{} {start}", status.as_u16()))
    }

    async fn put(&self, key: &str, local: &Path, size: u64) -> Result<(), ApiError> {
        let res = self.request(Action::Put, key, Some((local, size))).await?;
        if !res.status().is_success() {
            return Err(Self::fail(res, "put").await);
        }
        drop(res.into_body().collect().await);
        Ok(())
    }

    /// `presign`: a GET of `key` signed in its query (SigV4) that the bucket takes for
    /// `valid`: the holder downloads it without our credentials. Expiry only gates the
    /// request's start, so a slow download that started in time finishes.
    pub(crate) fn presign_get(&self, key: &str, valid: Duration) -> url::Url {
        self.bucket
            .get_object(Some(&self.credentials), key)
            .sign(valid)
    }

    /// `get`: the object at `key` as a stream, None when the bucket has none.
    ///
    /// # Errors
    /// The bucket can't be reached or answers an error.
    pub(crate) async fn get(&self, key: &str) -> Result<Option<StoredFile>, ApiError> {
        let res = self.request(Action::Get, key, None).await?;
        if res.status() == StatusCode::NOT_FOUND {
            drop(res.into_body().collect().await);
            return Ok(None);
        }
        if !res.status().is_success() {
            return Err(Self::fail(res, "get").await);
        }
        let size = res
            .headers()
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .unwrap_or(0);
        Ok(Some(StoredFile {
            size,
            stream: res.into_body(),
        }))
    }

    /// Whether the bucket has an object at `key`, without fetching it.
    async fn look(&self, key: &str) -> Result<Look, ApiError> {
        let res = self.request(Action::Head, key, None).await?;
        Ok(match res.status() {
            StatusCode::NOT_FOUND => Look::Gone,
            StatusCode::FORBIDDEN => Look::Refused(Self::fail(res, "head").await),
            status if status.is_success() => Look::There,
            _ => return Err(Self::fail(res, "head").await),
        })
    }

    async fn copy(&self, from: &str, to: &str) -> Result<bool, ApiError> {
        let source = format!("/{}/{from}", self.bucket.name());
        let res = self.request(Action::Copy(&source), to, None).await?;
        if res.status() == StatusCode::NOT_FOUND {
            drop(res.into_body().collect().await);
            return Ok(false);
        }
        if !res.status().is_success() {
            return Err(Self::fail(res, "copy").await);
        }
        // A copy can fail with a 200 whose body is an error.
        let body = text_of(res).await;
        if body.contains("<Error>") {
            let start: String = body.chars().take(200).collect();
            return Err(s3_failed("copy", &start));
        }
        Ok(true)
    }

    async fn delete(&self, key: &str) -> Result<(), ApiError> {
        let res = self.request(Action::Delete, key, None).await?;
        if !res.status().is_success() && res.status() != StatusCode::NOT_FOUND {
            return Err(Self::fail(res, "delete").await);
        }
        drop(res.into_body().collect().await);
        Ok(())
    }
}

async fn text_of(res: http::Response<Body>) -> String {
    match res.into_body().collect().await {
        Ok(body) => String::from_utf8_lossy(&body.to_bytes()).into_owned(),
        Err(_) => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s3() -> S3 {
        S3::new(
            &S3Config {
                endpoint: "https://s3.example.test/base/".parse().unwrap(),
                bucket: "files".into(),
                region: "auto".into(),
                access_key_id: "key".into(),
                secret_access_key: "secret".into(),
                session_token: None,
            },
            "FILES_S3",
        )
        .unwrap()
    }

    #[test]
    fn requests_are_path_style_under_the_endpoint() {
        let s3 = s3();
        let (method, url) = s3.signed(Action::Get, "a/b");
        assert_eq!(method, Method::GET);
        assert_eq!(url.path(), "/base/files/a/b");
        assert!(url.query().unwrap().contains("X-Amz-Signature="));
    }

    #[test]
    fn presigned_links_sign_a_get_in_the_query() {
        let url = s3().presign_get("models/x.gz", Duration::from_secs(60));
        assert_eq!(url.path(), "/base/files/models/x.gz");
        let q: std::collections::BTreeMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(q["X-Amz-Algorithm"], "AWS4-HMAC-SHA256");
        assert!(q["X-Amz-Credential"].starts_with("key/"));
        assert!(q["X-Amz-Credential"].ends_with("/auto/s3/aws4_request"));
        assert_eq!(q["X-Amz-Expires"], "60");
        assert_eq!(q["X-Amz-SignedHeaders"], "host");
        assert_eq!(q["X-Amz-Signature"].len(), 64);
        assert!(!q.contains_key("X-Amz-Security-Token"));
        assert!(!url.as_str().contains("secret"));
        let with_token = S3::new(
            &S3Config {
                endpoint: "https://s3.example.test/".parse().unwrap(),
                bucket: "downloads".into(),
                region: "eu-1".into(),
                access_key_id: "key".into(),
                secret_access_key: "secret".into(),
                session_token: Some("token".into()),
            },
            "DOWNLOADS_S3",
        )
        .unwrap()
        .presign_get("models/x.gz", Duration::from_secs(60));
        let q: std::collections::BTreeMap<_, _> = with_token.query_pairs().into_owned().collect();
        assert_eq!(q["X-Amz-Security-Token"], "token");
    }

    #[test]
    fn copies_sign_their_source() {
        let (method, url) = s3().signed(Action::Copy("/files/a/b"), "c/d");
        assert_eq!(method, Method::PUT);
        assert!(
            url.as_str()
                .contains("X-Amz-SignedHeaders=host%3Bx-amz-copy-source")
        );
    }

    #[test]
    fn disk_paths_are_ids_only() {
        let dir = Path::new("/data/files");
        let (space, id) = (Uuid::nil(), Uuid::max());
        assert_eq!(
            disk_path(dir, space, id),
            dir.join("00000000-0000-0000-0000-000000000000")
                .join("ffffffff-ffff-ffff-ffff-ffffffffffff")
        );
        let partial = partial_of(dir, space, id);
        assert!(partial.starts_with("/data/files/00000000-0000-0000-0000-000000000000"));
        assert!(partial.to_string_lossy().ends_with(".partial"));
    }

    #[tokio::test]
    async fn a_file_the_disk_cannot_open_is_not_there() {
        let dir = std::env::temp_dir().join(format!("ensydo-storage-{}", std::process::id()));
        let store = Store::Disk(dir.clone());
        let (space, id) = (Uuid::nil(), Uuid::max());
        tokio::fs::create_dir_all(&dir).await.unwrap();
        // ENOENT: nothing under the space.
        assert!(store.get(space, id).await.unwrap().is_none());
        // ENOTDIR: the space's directory is a file.
        tokio::fs::write(dir.join(space.to_string()), b"x")
            .await
            .unwrap();
        assert!(store.get(space, id).await.unwrap().is_none());
        tokio::fs::remove_file(dir.join(space.to_string()))
            .await
            .unwrap();
        // A file that's there.
        tokio::fs::create_dir_all(dir.join(space.to_string()))
            .await
            .unwrap();
        tokio::fs::write(disk_path(&dir, space, id), b"abc")
            .await
            .unwrap();
        assert_eq!(store.get(space, id).await.unwrap().unwrap().size, 3);
        tokio::fs::remove_dir_all(&dir).await.unwrap();
    }
}
