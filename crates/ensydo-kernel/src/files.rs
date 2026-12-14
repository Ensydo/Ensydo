//! `files.ts`: attachments' encryption. A random key per file, libsodium's
//! `crypto_secretstream_xchacha20poly1305` ([`secretstream`]) in 64 KiB chunks, the last one
//! tagged final so a cut-off file doesn't decrypt. The key stays in the item's attachment entry.
//! Fixtures: `fixtures/files.fixture.json` `files` and `broken` (written by
//! `packages/core/src/rust-files-fixtures.test.ts`).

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

/// `encryptFile`: encrypts a file with a new key. `random` draws the key, then the header (TS's
/// `randomBytes`, then libsodium's own draw in `init_push`).
///
/// # Errors
/// None in practice: the key it draws has the length `init_push` wants.
pub fn encrypt_file(data: &[u8], random: &mut impl Random) -> Result<EncryptedFile, SodiumError> {
    let key = Zeroizing::new(random.array::<KEY_BYTES>());
    let (mut state, header) = secretstream::init_push(&*key, random)?;
    let chunks = data.len().div_ceil(FILE_CHUNK).max(1);
    let mut out = Vec::with_capacity(HEADER_BYTES + data.len() + chunks * ABYTES);
    out.extend_from_slice(&header);
    let mut pieces = data.chunks(FILE_CHUNK).peekable();
    if pieces.peek().is_none() {
        out.extend_from_slice(&state.push(&[], None, TAG_FINAL));
    }
    while let Some(chunk) = pieces.next() {
        let tag = if pieces.peek().is_none() {
            TAG_FINAL
        } else {
            TAG_MESSAGE
        };
        out.extend_from_slice(&state.push(chunk, None, tag));
    }
    Ok(EncryptedFile {
        key: to_base64(&*key),
        data: out,
    })
}

/// `decryptFile`: what [`encrypt_file`] made, decrypted.
///
/// # Errors
/// A [`FileError`] when it was changed, cut short or the key is wrong, as `decryptFile` throws.
pub fn decrypt_file(data: &[u8], key: &str) -> Result<Vec<u8>, FileError> {
    if data.len() < HEADER_BYTES + ABYTES {
        return Err(FileError::NotEncrypted);
    }
    let (header, body) = data.split_at(HEADER_BYTES);
    let key = Zeroizing::new(from_base64(key)?);
    let mut state = secretstream::init_pull(header, &key).map_err(|_| FileError::KeyLength)?;
    // What decryptFile sets aside: right for every chunk but a last one shorter than a tag.
    let room = body
        .len()
        .saturating_sub(ABYTES * body.len().div_ceil(FILE_CHUNK + ABYTES));
    let mut out = Vec::with_capacity(room);
    let mut last = false;
    for chunk in body.chunks(FILE_CHUNK + ABYTES) {
        if last {
            return Err(FileError::DataAfterEnd);
        }
        let (message, tag) = state.pull(chunk, None).map_err(|err| match err {
            SodiumError::TooShort => FileError::TooShort,
            _ => FileError::Undecryptable,
        })?;
        if out.len() + message.len() > room {
            return Err(FileError::OutOfBounds);
        }
        out.extend_from_slice(&message);
        last = tag == TAG_FINAL;
    }
    if !last {
        return Err(FileError::Incomplete);
    }
    Ok(out)
}
