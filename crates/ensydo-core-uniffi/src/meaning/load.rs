//! The model's files: the one place they are read, checked, kept and opened (rOhEQvBu). Every
//! byte the runtime gets comes through [`read_checked`]: the file's size is checked first, then
//! the whole file is read into memory (never more than its size) and its SHA-256 compared with
//! the constants built into the core (`ensydo_core::meaning::model::MODEL`, the one place they're
//! written), and only those bytes are handed on. That happens at every load, so a file changed on
//! the disk after it was kept is refused, not run, and deleted ([`read_kept`]), so the next
//! download fetches it again. A download is written to a temporary file by the app, checked the
//! same way by [`keep_download`] (hashed in pieces, not held: nothing is run from it there), and
//! only then renamed into place. The directory holds only the model's files: anything else (an
//! earlier model's) is deleted ([`sweep`]).
//!
//! The runtime ([`open_runtime`], with the `meaning` feature): ONNX Runtime linked into this
//! library, our own minimal build (dev/onnxruntime), which reads only ONNX Runtime's format
//! (`.ort`). The model is opened from the checked bytes in memory, read in place: the bytes are
//! owned with the session and outlive it ([`Runtime`]), and are never mapped from the file (which
//! could change after the check). From memory it can't name external data files. No custom
//! operators are registered, no execution providers but the CPU, no profiling; ONNX Runtime's log
//! goes nowhere (a logger that drops every message, the session at errors only) and its telemetry
//! is off. The tokenizer is read the same way ([`super::tokenizer`]).

use std::io::Read as _;
use std::path::{Path, PathBuf};

use ensydo_core::meaning::model::{EmbeddingModel, ModelFile};
use sha2::{Digest as _, Sha256};

use super::MeaningError;

/// Where a model file is kept: `<dir>/<its SHA-256>`.
#[must_use]
pub fn path_of(dir: &Path, file: &ModelFile) -> PathBuf {
    dir.join(file.sha256)
}

/// Every file of `model` is in `dir` with its size (the hash is checked when it's read).
#[must_use]
pub fn present(dir: &Path, model: &EmbeddingModel) -> bool {
    model.files.iter().all(|f| present_file(dir, f))
}

/// `file` is in `dir` with its size.
#[must_use]
pub fn present_file(dir: &Path, file: &ModelFile) -> bool {
    std::fs::metadata(path_of(dir, file)).is_ok_and(|m| m.is_file() && m.len() == file.size)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::with_capacity(64), |mut s, b| {
        use std::fmt::Write as _;
        let _ = write!(s, "{b:02x}");
        s
    })
}

fn mismatch(what: &str) -> MeaningError {
    MeaningError::Mismatch {
        reason: what.to_owned(),
    }
}

/// The file at `path`, whole, if it is exactly `file`: its size, then its SHA-256 over every byte
/// read. Never reads more than `file.size` (plus one byte, to see a longer file).
///
/// # Errors
/// [`MeaningError::Absent`] when there's no such file, [`MeaningError::Mismatch`] when its size or
/// hash differ, [`MeaningError::Failed`] when it can't be read.
#[expect(
    clippy::disallowed_types,
    reason = "the model's files are on the disk: read here, in the shell, never in the core"
)]
pub fn read_checked(path: &Path, file: &ModelFile) -> Result<Vec<u8>, MeaningError> {
    let mut f = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(MeaningError::Absent),
        Err(e) => return Err(MeaningError::failed(&e)),
    };
    let len = f.metadata().map_err(|e| MeaningError::failed(&e))?.len();
    if len != file.size {
        return Err(mismatch("its size"));
    }
    let cap = usize::try_from(file.size).map_err(|_| mismatch("its size"))?;
    let mut bytes = Vec::with_capacity(cap);
    (&mut f)
        .take(file.size.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| MeaningError::failed(&e))?;
    if bytes.len() != cap {
        return Err(mismatch("its size"));
    }
    if hex(&Sha256::digest(&bytes)) != file.sha256 {
        return Err(mismatch("its SHA-256"));
    }
    Ok(bytes)
}

/// The kept file `file` in `dir`, as [`read_checked`] reads it; a file there that isn't `file`
/// (its size or SHA-256 differ) is deleted, so [`present_file`] no longer sees it and the next
/// download fetches it again.
///
/// # Errors
/// As [`read_checked`].
#[expect(
    clippy::disallowed_methods,
    reason = "the model's files are on the disk"
)]
pub fn read_kept(dir: &Path, file: &ModelFile) -> Result<Vec<u8>, MeaningError> {
    let path = path_of(dir, file);
    let read = read_checked(&path, file);
    if matches!(read, Err(MeaningError::Mismatch { .. })) {
        let _ = std::fs::remove_file(&path);
    }
    read
}

/// The file of `model` whose SHA-256 is `sha256`.
///
/// # Errors
/// [`MeaningError::Mismatch`] when `model` has no such file.
pub fn file_of<'m>(model: &'m EmbeddingModel, sha256: &str) -> Result<&'m ModelFile, MeaningError> {
    model
        .files
        .iter()
        .find(|f| f.sha256 == sha256)
        .ok_or_else(|| mismatch("no file of the model has this hash"))
}

/// Bytes hashed at a time by [`check_streamed`]: what a check holds of a file.
const PIECE: usize = 64 * 1024;

/// The SHA-256 (hex) of what `input` gives, and how many bytes that was: read [`PIECE`] bytes at
/// a time, never more than `limit` bytes in all.
///
/// # Errors
/// `input` failed.
fn sha256_in_pieces(input: impl std::io::Read, limit: u64) -> std::io::Result<(u64, String)> {
    let mut input = input.take(limit);
    let mut hash = Sha256::new();
    let mut piece = vec![0_u8; PIECE];
    let mut read = 0_u64;
    loop {
        let n = match input.read(&mut piece) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        let part = piece
            .get(..n)
            .ok_or_else(|| std::io::Error::other("read past its buffer"))?;
        hash.update(part);
        read += n as u64;
    }
    Ok((read, hex(&hash.finalize())))
}

/// Whether the file at `path` is exactly `file`, as [`read_checked`] decides it (its size, then
/// its SHA-256 over every byte), without holding it: hashed in pieces of [`PIECE`] bytes.
///
/// # Errors
/// As [`read_checked`].
#[expect(
    clippy::disallowed_types,
    reason = "the model's files are on the disk: read here, in the shell, never in the core"
)]
pub fn check_streamed(path: &Path, file: &ModelFile) -> Result<(), MeaningError> {
    let f = match std::fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(MeaningError::Absent),
        Err(e) => return Err(MeaningError::failed(&e)),
    };
    let len = f.metadata().map_err(|e| MeaningError::failed(&e))?.len();
    if len != file.size {
        return Err(mismatch("its size"));
    }
    // One byte more than the model's file, to see a file that grew since.
    let (read, sha256) =
        sha256_in_pieces(f, file.size.saturating_add(1)).map_err(|e| MeaningError::failed(&e))?;
    if read != file.size {
        return Err(mismatch("its size"));
    }
    if sha256 != file.sha256 {
        return Err(mismatch("its SHA-256"));
    }
    Ok(())
}

/// Keeps a downloaded file: `tmp` (written by the app, size capped) is checked as
/// [`read_checked`] checks it, in pieces ([`check_streamed`]: the 98 MB model isn't held for it),
/// then renamed to [`path_of`] in `dir`. A file that doesn't match is deleted.
///
/// # Errors
/// As [`read_checked`]; or the rename failed.
#[expect(
    clippy::disallowed_methods,
    reason = "the model's files are on the disk"
)]
pub fn keep_download(dir: &Path, tmp: &Path, file: &ModelFile) -> Result<(), MeaningError> {
    if let Err(e) = check_streamed(tmp, file) {
        let _ = std::fs::remove_file(tmp);
        return Err(e);
    }
    std::fs::rename(tmp, path_of(dir, file)).map_err(|e| MeaningError::failed(&e))
}

/// Deletes the model's files from `dir`, and any other file there (an older model's, a download
/// cut off): the directory holds only the model.
///
/// # Errors
/// The directory can't be read, or a file can't be deleted.
#[expect(
    clippy::disallowed_methods,
    reason = "the model's files are on the disk"
)]
pub fn remove_all(dir: &Path) -> Result<(), MeaningError> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(MeaningError::failed(&e)),
    };
    for entry in entries {
        let path = entry.map_err(|e| MeaningError::failed(&e))?.path();
        if path.is_file() {
            std::fs::remove_file(&path).map_err(|e| MeaningError::failed(&e))?;
        }
    }
    Ok(())
}

/// The name a download of `file` is written to before [`keep_download`] keeps it (the app's
/// `ModelFetch`): `<its SHA-256>.part`.
fn part_of(file: &ModelFile) -> String {
    format!("{}.part", file.sha256)
}

/// Deletes every file in `dir` that isn't one of `model`'s: an earlier model's files, anything
/// else. `parts`: a download of one of `model`'s files cut off ([`part_of`]) goes too; only while
/// nothing writes one (the app holds its writer lock, `ModelFetch.writing`). Without it those stay:
/// a download may be writing one now.
///
/// # Errors
/// The directory can't be read, or a file can't be deleted.
#[expect(
    clippy::disallowed_methods,
    reason = "the model's files are on the disk"
)]
pub fn sweep(dir: &Path, model: &EmbeddingModel, parts: bool) -> Result<(), MeaningError> {
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(MeaningError::failed(&e)),
    };
    for entry in entries {
        let entry = entry.map_err(|e| MeaningError::failed(&e))?;
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let name = entry.file_name();
        let keep = name.to_str().is_some_and(|n| {
            model
                .files
                .iter()
                .any(|f| n == f.sha256 || (!parts && n == part_of(f)))
        });
        if !keep {
            std::fs::remove_file(entry.path()).map_err(|e| MeaningError::failed(&e))?;
        }
    }
    Ok(())
}

/// The model opened in ONNX Runtime, with its tokenizer. The session reads the model's bytes in
/// place (`session.use_ort_model_bytes_directly` and `_for_initializers`: no copy of the 98 MB):
/// they're the bytes [`read_checked`] checked, owned here, never changed or handed out, and
/// dropped after the session (fields drop in the order they're declared: `model` is last).
#[cfg(feature = "meaning")]
pub struct Runtime {
    /// The session: borrows `model`'s bytes, so it's declared (and dropped) first.
    pub(super) session: ort::session::Session,
    /// The tokenizer.
    pub(super) tokenizer: super::tokenizer::Tokenizer,
    /// Tokens per text at most.
    pub(super) max_tokens: usize,
    /// The vectors' length.
    pub(super) dims: usize,
    /// The model's bytes, as checked: the session reads them until it's dropped.
    #[expect(
        dead_code,
        reason = "only kept: ONNX Runtime reads them through the session"
    )]
    model: Vec<u8>,
}

/// ONNX Runtime's environment: one per process (ONNX Runtime allows no second), made at the first
/// load and kept; a session is what holds the model, and is dropped to free it.
#[cfg(feature = "meaning")]
static ENV: std::sync::OnceLock<Result<ort::environment::Environment, String>> =
    std::sync::OnceLock::new();

#[cfg(feature = "meaning")]
fn environment() -> Result<ort::environment::Environment, MeaningError> {
    ENV.get_or_init(|| {
        let drop_all: ort::logging::LoggerFunction = std::sync::Arc::new(|_, _, _, _, _| {});
        ort::init()
            .with_name("ensydo")
            .with_telemetry(false)
            .with_logger(drop_all)
            .build()
            .map_err(|e| e.to_string())
    })
    .clone()
    .map_err(|reason| MeaningError::Failed { reason })
}

/// Opens `model` from `dir`: both files read with [`read_kept`], the tokenizer from its
/// compact file ([`super::tokenizer`]), the session from the model's bytes in memory, which it
/// keeps reading ([`Runtime`]). The model must be ONNX Runtime's format (`.ort`): our build reads
/// no other.
///
/// # Errors
/// A file is absent or doesn't match, or the tokenizer or ONNX Runtime refuse it.
#[cfg(feature = "meaning")]
pub fn open_runtime(dir: &Path, model: &EmbeddingModel) -> Result<Runtime, MeaningError> {
    use ort::session::Session;

    use ensydo_core::meaning::model::Role;

    let file = |role| {
        model
            .file(role)
            .ok_or_else(|| mismatch("a file is missing"))
    };
    let tok = file(Role::Tokenizer)?;
    let tokenizer = super::tokenizer::Tokenizer::from_bytes(read_kept(dir, tok)?)
        .map_err(|e| MeaningError::failed(&e))?;
    let m = file(Role::Model)?;
    let bytes = read_kept(dir, m)?;
    let env = environment()?;
    let fail = |e: &dyn std::fmt::Display| MeaningError::failed(e);
    let session = Session::builder(&env)
        .map_err(|e| fail(&e))?
        .with_log_level(ort::logging::LogLevel::Error)
        .map_err(|e| fail(&e))?
        // Two threads: indexing runs in the background on phones with little to spare.
        .with_intra_threads(2)
        .map_err(|e| fail(&e))?
        .with_inter_threads(1)
        .map_err(|e| fail(&e))?
        .with_intra_op_spinning(false)
        .map_err(|e| fail(&e))?
        // The model's bytes read in place, its weights included: `Runtime` keeps them.
        .with_config_entry("session.use_ort_model_bytes_directly", "1")
        .map_err(|e| fail(&e))?
        .with_config_entry("session.use_ort_model_bytes_for_initializers", "1")
        .map_err(|e| fail(&e))?
        .commit_from_memory(&bytes)
        .map_err(|e| fail(&e))?;
    Ok(Runtime {
        session,
        tokenizer,
        max_tokens: model.max_tokens,
        dims: model.dims,
        model: bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bytes `i % 251`, `len` of them, read through `read` as asked; the largest ask is noted.
    struct Counting {
        at: u64,
        len: u64,
        largest: usize,
    }

    impl std::io::Read for Counting {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.largest = self.largest.max(buf.len());
            let left = usize::try_from(self.len - self.at).unwrap_or(usize::MAX);
            let n = left.min(buf.len());
            for (i, b) in buf.iter_mut().take(n).enumerate() {
                *b = u8::try_from((self.at + i as u64) % 251).map_err(std::io::Error::other)?;
            }
            self.at += n as u64;
            Ok(n)
        }
    }

    fn bytes(len: u64) -> Vec<u8> {
        (0..len).map(|i| u8::try_from(i % 251).unwrap()).collect()
    }

    #[test]
    fn a_download_is_hashed_in_pieces_never_whole() {
        let len = 5 * PIECE as u64 + 3;
        let mut input = Counting {
            at: 0,
            len,
            largest: 0,
        };
        let (read, sha256) = sha256_in_pieces(&mut input, len + 1).unwrap();
        assert_eq!(read, len);
        assert_eq!(sha256, hex(&Sha256::digest(bytes(len))));
        assert!(
            input.largest <= PIECE,
            "asked {} bytes at once",
            input.largest
        );
    }

    #[test]
    fn hashing_stops_one_byte_past_the_files_size() {
        let mut input = Counting {
            at: 0,
            len: 10 * PIECE as u64,
            largest: 0,
        };
        let (read, _) = sha256_in_pieces(&mut input, PIECE as u64 + 1).unwrap();
        assert_eq!(read, PIECE as u64 + 1);
        assert_eq!(input.at, PIECE as u64 + 1);
    }
}
