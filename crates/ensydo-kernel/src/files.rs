//! `files.ts`: attachments' encryption. A random key per file, libsodium's
//! `crypto_secretstream_xchacha20poly1305` ([`secretstream`]) in 64 KiB chunks, the last one
//! tagged final so a cut-off file doesn't decrypt. The key stays in the item's attachment entry.
//! Fixtures: `fixtures/files.fixture.json` `files` and `broken` (written by
//! `packages/kernel/test/rust-files-fixtures.test.ts`).

use zeroize::Zeroizing;

use crate::encoding::{DecodeError, from_base64, to_base64};
use crate::random::Random;
use crate::sodium::SodiumError;
use crate::sodium::secretstream::{self, ABYTES, HEADER_BYTES, KEY_BYTES, TAG_FINAL, TAG_MESSAGE};

/// `FILE_CHUNK`: the plaintext of one chunk.
pub const FILE_CHUNK: usize = 64 * 1024;

/// What [`decrypt_file`] refuses, with `decryptFile`'s messages (and libsodium.js's).
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum FileError {
    /// Shorter than a header and one chunk's tag.
    #[error("Not an encrypted file")]
    NotEncrypted,
    /// A chunk after the final one.
    #[error("Data after the end of the file")]
    DataAfterEnd,
    /// A chunk didn't open: changed, or another key.
    #[error("The file could not be decrypted")]
    Undecryptable,
    /// No chunk was tagged final: cut short.
    #[error("The file is incomplete")]
    Incomplete,
    /// A chunk's plaintext runs past what `decryptFile` set aside for the file (its last chunk is
    /// shorter than a tag): TS's `Uint8Array.set` throws this `RangeError`.
    #[error("offset is out of bounds")]
    OutOfBounds,
    /// A chunk shorter than its tag (libsodium.js).
    #[error("cipher is too short")]
    TooShort,
    /// A key that isn't 32 bytes (libsodium.js).
    #[error("invalid key length")]
    KeyLength,
    /// A file sealed elsewhere whose key, size and bytes don't belong together ([`check_sealed`]).
    #[error("The sealed file doesn't match its key or size")]
    Mismatch,
    /// A key that isn't base64.
    #[error(transparent)]
    Base64(#[from] DecodeError),
}

/// `encryptedSize`: how big the ciphertext of a `size`-byte file is (the header, and a tag per
/// chunk), in JS's numbers.
#[must_use]
pub fn encrypted_size(size: f64) -> f64 {
    const CHUNK: f64 = 65_536.0;
    let chunks = (size / CHUNK).ceil().max(1.0);
    24.0 + size + chunks * 17.0
}

/// `encryptFile`'s answer: the ciphertext and its key (base64).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EncryptedFile {
    /// The key, base64.
    pub key: String,
    /// The header and the chunks.
    pub data: Vec<u8>,
}

/// `encryptFile`, one chunk run at a time: the new key (base64) and the header, then
/// [`FileSealer::push`] seals the plaintext as it comes, in whole 64 KiB chunks, so a shell can
/// stream a file of any size through a bounded buffer. What [`encrypt_file`] makes is what
/// `push`ing the pieces makes, byte for byte.
pub struct FileSealer {
    state: secretstream::State,
    finished: bool,
}

impl std::fmt::Debug for FileSealer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FileSealer(..)")
    }
}

impl FileSealer {
    /// `encryptFile`'s start: draws the key, then the header (TS's `randomBytes`, then
    /// libsodium's own draw in `init_push`), and returns the sealer, the key (base64, for the
    /// attachment's entry) and the header (the first 24 bytes of the file).
    ///
    /// # Errors
    /// None in practice: the key it draws has the length `init_push` wants.
    pub fn new(
        random: &mut impl Random,
    ) -> Result<(Self, Zeroizing<String>, Vec<u8>), SodiumError> {
        let key = Zeroizing::new(random.array::<KEY_BYTES>());
        let (state, header) = secretstream::init_push(&*key, random)?;
        let sealer = Self {
            state,
            finished: false,
        };
        Ok((sealer, Zeroizing::new(to_base64(&*key)), header.to_vec()))
    }

    /// `encryptFile`'s loop over `data.chunks(FILE_CHUNK)`, for a part of the file: seals `plain`
    /// as a whole number of [`FILE_CHUNK`] chunks, each [`ABYTES`] longer sealed. Every chunk is
    /// full but the last of a `last` push, which is tagged final (an empty `plain` with `last` is
    /// the empty file's one empty final chunk). Without `last`, `plain` must be a whole number of
    /// chunks (possibly none).
    ///
    /// # Errors
    /// [`SodiumError::InvalidUsage`] for a part that isn't whole chunks without `last`, or any
    /// push after the final one.
    pub fn push(&mut self, plain: &[u8], last: bool) -> Result<Vec<u8>, SodiumError> {
        if self.finished || (!last && !plain.len().is_multiple_of(FILE_CHUNK)) {
            return Err(SodiumError::InvalidUsage);
        }
        let chunks = plain.len().div_ceil(FILE_CHUNK).max(usize::from(last));
        let mut out = Vec::with_capacity(plain.len() + chunks * ABYTES);
        let mut pieces = plain.chunks(FILE_CHUNK).peekable();
        if last && pieces.peek().is_none() {
            out.extend_from_slice(&self.state.push(&[], None, TAG_FINAL));
        }
        while let Some(chunk) = pieces.next() {
            let tag = if last && pieces.peek().is_none() {
                TAG_FINAL
            } else {
                TAG_MESSAGE
            };
            out.extend_from_slice(&self.state.push(chunk, None, tag));
        }
        self.finished = last;
        Ok(out)
    }
}

/// `encryptFile`: encrypts a file with a new key. `random` draws the key, then the header (TS's
/// `randomBytes`, then libsodium's own draw in `init_push`). A [`FileSealer`] that gets the
/// whole file.
///
/// # Errors
/// None in practice: the key it draws has the length `init_push` wants.
pub fn encrypt_file(data: &[u8], random: &mut impl Random) -> Result<EncryptedFile, SodiumError> {
    let (mut sealer, key, header) = FileSealer::new(random)?;
    let chunks = data.len().div_ceil(FILE_CHUNK).max(1);
    let mut out = Vec::with_capacity(HEADER_BYTES + data.len() + chunks * ABYTES);
    out.extend_from_slice(&header);
    out.extend_from_slice(&sealer.push(data, true)?);
    Ok(EncryptedFile {
        key: (*key).clone(),
        data: out,
    })
}

/// `decryptFile`, one run of chunks at a time: opens what [`FileSealer`] or [`encrypt_file`]
/// made, from the header on, as the shell hands it over in pieces of whole sealed chunks.
pub struct FileOpener {
    state: secretstream::State,
    last: bool,
}

impl std::fmt::Debug for FileOpener {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("FileOpener(..)")
    }
}

impl FileOpener {
    /// `decryptFile`'s start: the key (base64) and the file's first [`HEADER_BYTES`] bytes.
    ///
    /// # Errors
    /// [`FileError::Base64`] for a key that isn't base64, [`FileError::KeyLength`] for one that
    /// isn't 32 bytes or a header that isn't 24 (libsodium.js's `invalid key length`).
    pub fn new(key: &str, header: &[u8]) -> Result<Self, FileError> {
        let key = Zeroizing::new(from_base64(key)?);
        let state = secretstream::init_pull(header, &key).map_err(|_| FileError::KeyLength)?;
        Ok(Self { state, last: false })
    }

    /// `decryptFile`'s loop over `body.chunks(FILE_CHUNK + ABYTES)`, for a part of the file:
    /// opens a whole number of sealed chunks (all [`FILE_CHUNK`] + [`ABYTES`] long but the last
    /// of the file, which may be shorter) and returns their plaintext. Remembers whether the
    /// final one came.
    ///
    /// # Errors
    /// [`FileError::DataAfterEnd`] for a chunk after the final one, [`FileError::TooShort`] for
    /// one shorter than a tag, [`FileError::Undecryptable`] for one that was changed or opens
    /// under another key.
    pub fn pull(&mut self, sealed: &[u8]) -> Result<Vec<u8>, FileError> {
        let mut out = Vec::with_capacity(sealed.len());
        for chunk in sealed.chunks(FILE_CHUNK + ABYTES) {
            if self.last {
                return Err(FileError::DataAfterEnd);
            }
            let (message, tag) = self.state.pull(chunk, None).map_err(|err| match err {
                SodiumError::TooShort => FileError::TooShort,
                _ => FileError::Undecryptable,
            })?;
            out.extend_from_slice(&message);
            self.last = tag == TAG_FINAL;
        }
        Ok(out)
    }

    /// `decryptFile`'s last check: the file ended with its final chunk.
    ///
    /// # Errors
    /// [`FileError::Incomplete`] when no chunk was tagged final (the file is cut short).
    pub fn finish(&self) -> Result<(), FileError> {
        if self.last {
            Ok(())
        } else {
            Err(FileError::Incomplete)
        }
    }
}

/// `decryptFile`: what [`encrypt_file`] made, decrypted. A [`FileOpener`] that gets the whole
/// file, chunk by chunk.
///
/// # Errors
/// A [`FileError`] when it was changed, cut short or the key is wrong, as `decryptFile` throws.
pub fn decrypt_file(data: &[u8], key: &str) -> Result<Vec<u8>, FileError> {
    if data.len() < HEADER_BYTES + ABYTES {
        return Err(FileError::NotEncrypted);
    }
    let (header, body) = data.split_at(HEADER_BYTES);
    let mut opener = FileOpener::new(key, header)?;
    // What decryptFile sets aside: right for every chunk but a last one shorter than a tag.
    let room = body
        .len()
        .saturating_sub(ABYTES * body.len().div_ceil(FILE_CHUNK + ABYTES));
    let mut out = Vec::with_capacity(room);
    for chunk in body.chunks(FILE_CHUNK + ABYTES) {
        let message = opener.pull(chunk)?;
        if out.len() + message.len() > room {
            return Err(FileError::OutOfBounds);
        }
        out.extend_from_slice(&message);
    }
    opener.finish()?;
    Ok(out)
}

/// How much of a sealed file [`check_sealed`] reads: the header and the first chunk.
pub const SEALED_HEAD: usize = HEADER_BYTES + FILE_CHUNK + ABYTES;

/// Whether a file sealed elsewhere (the web app's worker) is what it says, before it's uploaded:
/// `len` bytes is what `size` bytes of plaintext seal to, and its `head` (the first
/// [`SEALED_HEAD`] bytes, or all of a shorter one) opens with `key`. So neither plaintext nor
/// another file's key gets through: such a file could never be opened again.
///
/// # Errors
/// [`FileError::Mismatch`].
pub fn check_sealed(head: &[u8], len: u64, key: &str, size: u64) -> Result<(), FileError> {
    #[expect(clippy::cast_precision_loss, reason = "file sizes stay below 2^53")]
    let expected = encrypted_size(size as f64);
    #[expect(clippy::cast_precision_loss, reason = "file sizes stay below 2^53")]
    let whole = len as f64;
    #[expect(clippy::float_cmp, reason = "whole numbers below 2^53")]
    if whole != expected || head.len() as u64 != len.min(SEALED_HEAD as u64) {
        return Err(FileError::Mismatch);
    }
    let (header, first) = head
        .split_at_checked(HEADER_BYTES)
        .ok_or(FileError::Mismatch)?;
    let mut opener = FileOpener::new(key, header).map_err(|_| FileError::Mismatch)?;
    let _plain = Zeroizing::new(opener.pull(first).map_err(|_| FileError::Mismatch)?);
    // The first chunk is the last one just when there's no other.
    if opener.last == (len <= SEALED_HEAD as u64) {
        Ok(())
    } else {
        Err(FileError::Mismatch)
    }
}
