//! Record encryption: the TS core's `record-crypto.ts` and `record-dictionary.ts`.
//!
//! A record's ciphertext is format (1 byte) ‖ nonce (24 bytes) ‖ XChaCha20-Poly1305 ciphertext;
//! JSON records are raw-DEFLATE compressed with a preset dictionary before they are encrypted.
//! Fixtures: `fixtures/records.fixture.json`.

use zeroize::Zeroizing;
use zlib_rs::{Deflate, DeflateFlush, Inflate, InflateFlush, Status};

use crate::js;
use crate::random::Random;
use crate::sodium::{self, NONCE_BYTES, SodiumError};

/// `RECORD_FORMAT_VERSION` in `record-crypto.ts`: the first byte of every record ciphertext (3:
/// the JSON deflated with a preset dictionary, then encrypted). Part of the AAD.
pub const RECORD_FORMAT_VERSION: u8 = 3;

/// `MAX_PAYLOAD_BYTES` in `protocol.ts`: the most a record's JSON may hold once unpacked.
pub const MAX_PAYLOAD_BYTES: usize = 512 * 1024;

/// `RECORD_DICTIONARY` in `record-dictionary.ts` (its `TEXT`, joined, as UTF-8): the preset
/// dictionary of record format 3. Part of the format: it must stay byte for byte as TS has it.
/// Fixture: `dictionary`.
pub const RECORD_DICTIONARY: &[u8] = concat!(
    // Rarer record types and fields first.
    r#"{"type":"calendar","schema":4,"t":"0mv","fields":{"name":"","color":"","source":{"kind":"ics","url":"https://"},"inToday":true,"order":"a0"}}"#,
    r#"{"type":"filter","schema":4,"t":"0mv","fields":{"name":"","order":"a0","rules":{"tags":[],"lists":[],"priorities":[],"status":"open"}}}"#,
    r#"{"type":"habit","schema":4,"t":"0mv","fields":{"name":"","goal":{"per":"day","count":1,"days":[1,2,3,4,5]},"order":"a0","startDate":"2026-"#,
    r#""checkins":{"2026-10-18":{"t":"0mv","fields":{"count":1}}}"#,
    r#"{"type":"profile","schema":4,"t":"0mv","fields":{"name":"","initials":"","avatar":"data:image/webp;base64,","nameFromOidc":true,"avatarFromOidc":true,"avatarHash":""}}"#,
    r#"{"type":"contact","schema":4,"t":"0mv","fields":{"userId":"","email":"","publicKey":"","verified":true,"profile":""}}"#,
    r#"{"type":"settings","schema":4,"t":"0mv","fields":{"accent":"violet","tagColors":{},"timeFormat":"24","weekStart":"mon"}}"#,
    r#"{"type":"placement","schema":4,"t":"0mv","fields":{"list":"","parent":""}}"#,
    r#"{"type":"read","schema":4,"t":"0mv","fields":{"item":"","at":"2026-10-18T"#,
    r#"{"type":"key","schema":4,"spaceId":"","version":1,"key":"","t":"0mv"#,
    r#""attachments":{"":{"t":"0mv","fields":{"name":"","type":"image/jpeg","size":0,"key":"","addedAt":"2026-10-18T"}}}"#,
    r#"{"type":"comment","schema":4,"t":"0mv","fields":{"item":"","body":"","author":"","createdAt":"2026-10-18T","editedAt":"2026-10-18T"#,
    r#"{"type":"list","schema":4,"t":"0mv","fields":{"name":"Inbox","order":"a0","inbox":true,"color":"blue","tint":"blue","icon":"lucide:list","layout":"board","view":{"group":"section","sort":"manual","dir":"asc"},"description":""}}"#,
    r#"{"type":"section","schema":4,"t":"0mv","fields":{"name":"","order":"a0","deletedAt":"2026-10-18T"#,
    // Items: by far the most records.
    r#""checklistMode":true,"checklist":{"":{"t":"0mv","fields":{"text":"","order":"a0","done":"2026-10-18T"#,
    r#""repeat":{"freq":"weekly","interval":1,"days":[1]},"repeatEnd":{"left":1},"reminders":[0],"snoozedUntil":"2026-10-18T"#,
    r#""deadline":{"date":"2026-10-18","time":null},"deadlineReminders":[0],"someday":true,"duration":30,"evening":true,"formerIds":[""]"#,
    r#""pinnedAt":"2026-10-18T","assignee":"","section":"","parent":"","kind":"note","body":"","deletedAt":"2026-10-18T"#,
    r#","ts":{"completedAt":"0mv","title":"0mv"#,
    r#""completedAt":"2026-10-18T","priority":3,"tags":["work"],"due":{"date":"2026-10-18","time":null}"#,
    r#"{"type":"item","schema":4,"t":"0mv","fields":{"title":"","order":"a0"#,
)
.as_bytes();

/// Compressed or inflated bytes handled per call into zlib-rs.
const STEP: usize = 16 * 1024;
/// `MAX_RATIO` in `record-crypto.ts`: deflate turns a byte into at most ~1032.
const MAX_RATIO: usize = 1032;
/// `ONE_SHOT_BYTES` in `record-crypto.ts`: records that can't unpack past this are inflated whole.
const ONE_SHOT_BYTES: usize = 8 * 1024 * 1024;
/// `INFLATE_STEP` in `record-crypto.ts`: compressed bytes pushed per step otherwise.
const INFLATE_STEP: usize = 4096;
/// DEFLATE's largest window (fflate's default), in bits.
const WINDOW_BITS: u8 = 15;

/// `DecryptionError` in `record-crypto.ts`; each message is the one TS throws.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DecryptionError {
    /// Too short or another format byte (`decryptBytes`).
    #[error("Unknown record format")]
    UnknownFormat,
    /// It doesn't open with this key and address (`decryptBytes`).
    #[error("Record could not be decrypted")]
    Decrypt,
    /// Not a DEFLATE stream, or a truncated one (`inflateLimited`).
    #[error("Record could not be unpacked")]
    Unpack,
    /// Unpacks to more than [`MAX_PAYLOAD_BYTES`] (`inflateLimited`).
    #[error("Record too large")]
    TooLarge,
    /// Authentic but not JSON (`decryptJson`).
    #[error("Record is not JSON")]
    NotJson,
}

/// `RecordAddress` in `record-crypto.ts`: where a record lives, which its AAD binds it to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RecordAddress<'a> {
    /// The space the record belongs to.
    pub space_id: &'a str,
    /// The record's id.
    pub id: &'a str,
    /// `"master"`, or `"<space id>:<version>"` for a space key.
    pub key_id: &'a str,
}

/// `recordAad` in `record-crypto.ts`: format ‖ space_id ‖ 0 ‖ id ‖ 0 ‖ key_id. Fixture: `aad`.
#[must_use]
pub fn record_aad(address: &RecordAddress<'_>, format: u8) -> Vec<u8> {
    let mut aad =
        Vec::with_capacity(3 + address.space_id.len() + address.id.len() + address.key_id.len());
    aad.push(format);
    aad.extend_from_slice(address.space_id.as_bytes());
    aad.push(0);
    aad.extend_from_slice(address.id.as_bytes());
    aad.push(0);
    aad.extend_from_slice(address.key_id.as_bytes());
    aad
}

/// `encryptBytes` in `record-crypto.ts`: version (1 byte) ‖ nonce (24 bytes, from `rng`) ‖
/// XChaCha20-Poly1305 ciphertext.
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless the key has 32 bytes.
pub fn encrypt_bytes(
    rng: &mut impl Random,
    address: &RecordAddress<'_>,
    key: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, SodiumError> {
    let nonce: [u8; NONCE_BYTES] = rng.array();
    let ciphertext = sodium::aead_encrypt(
        plaintext,
        &record_aad(address, RECORD_FORMAT_VERSION),
        &nonce,
        key,
    )?;
    let mut out = Vec::with_capacity(1 + NONCE_BYTES + ciphertext.len());
    out.push(RECORD_FORMAT_VERSION);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

/// `decryptBytes` in `record-crypto.ts`.
///
/// # Errors
/// [`DecryptionError::UnknownFormat`] for data too short or of another format,
/// [`DecryptionError::Decrypt`] when it doesn't open.
pub fn decrypt_bytes(
    address: &RecordAddress<'_>,
    key: &[u8],
    data: &[u8],
) -> Result<Zeroizing<Vec<u8>>, DecryptionError> {
    let Some((&format, rest)) = data.split_first() else {
        return Err(DecryptionError::UnknownFormat);
    };
    if format != RECORD_FORMAT_VERSION {
        return Err(DecryptionError::UnknownFormat);
    }
    let (nonce, ciphertext) = rest
        .split_at_checked(NONCE_BYTES)
        .ok_or(DecryptionError::UnknownFormat)?;
    sodium::aead_decrypt(
        ciphertext,
        &record_aad(address, RECORD_FORMAT_VERSION),
        nonce,
        key,
    )
    .map_err(|_| DecryptionError::Decrypt)
}

/// `encryptJson` in `record-crypto.ts`: `JSON.stringify` as UTF-8, raw DEFLATE (level 6, preset
/// dictionary [`RECORD_DICTIONARY`]), then [`encrypt_bytes`]. The compressed bytes needn't equal
/// fflate's; they inflate to the same JSON.
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless the key has 32 bytes, or when compression fails.
pub fn encrypt_json(
    rng: &mut impl Random,
    address: &RecordAddress<'_>,
    key: &[u8],
    value: &serde_json::Value,
) -> Result<Vec<u8>, SodiumError> {
    let json = Zeroizing::new(js::stringify(value).into_bytes());
    let packed = deflate(&json).ok_or(SodiumError::InvalidUsage)?;
    encrypt_bytes(rng, address, key, &packed)
}

/// `decryptJson` in `record-crypto.ts`: [`decrypt_bytes`], inflate (at most [`MAX_PAYLOAD_BYTES`]),
/// decode as `TextDecoder` (one leading BOM dropped, invalid UTF-8 replaced by U+FFFD), parse.
///
/// # Errors
/// Those of [`decrypt_bytes`], [`DecryptionError::Unpack`] and [`DecryptionError::TooLarge`] from
/// inflating, [`DecryptionError::NotJson`].
pub fn decrypt_json(
    address: &RecordAddress<'_>,
    key: &[u8],
    data: &[u8],
) -> Result<serde_json::Value, DecryptionError> {
    let packed = decrypt_bytes(address, key, data)?;
    let bytes = inflate_limited(&packed)?;
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    let text = Zeroizing::new(String::from_utf8_lossy(bytes).into_owned());
    serde_json::from_str(&text).or_else(|_| {
        let text = without_lone_surrogates(&text).ok_or(DecryptionError::NotJson)?;
        serde_json::from_str(&text).map_err(|_| DecryptionError::NotJson)
    })
}

/// The JSON text with every `\u` escape of a lone surrogate replaced by `\ufffd`, or `None` when
/// it has none. `JSON.stringify` writes a string cut through a surrogate pair (a title cut in
/// the middle of an emoji) that way and `JSON.parse` reads it; a Rust string can't hold a lone
/// surrogate, so serde_json refuses the whole text. Forced divergence: the half character reads
/// as U+FFFD here, where TS keeps it.
fn without_lone_surrogates(text: &str) -> Option<Zeroizing<String>> {
    fn surrogate(hex: &str) -> Option<u16> {
        u16::from_str_radix(hex, 16)
            .ok()
            .filter(|u| (0xD800..=0xDFFF).contains(u))
    }
    let mut out = Zeroizing::new(String::with_capacity(text.len()));
    let mut changed = false;
    let mut rest = text;
    while let Some(at) = rest.find('\\') {
        out.push_str(rest.get(..at)?);
        let escape = rest.get(at..)?;
        let hex = escape.get(2..6).filter(|_| escape.starts_with("\\u"));
        let Some(unit) = hex.and_then(surrogate) else {
            // Any other escape, `\\` included: copied as it is.
            let len = escape.chars().take(2).map(char::len_utf8).sum::<usize>();
            out.push_str(escape.get(..len)?);
            rest = escape.get(len..)?;
            continue;
        };
        let low = escape
            .get(8..12)
            .filter(|_| escape.get(6..8) == Some("\\u"))
            .and_then(surrogate)
            .filter(|low| *low >= 0xDC00);
        if (0xD800..0xDC00).contains(&unit) && low.is_some() {
            out.push_str(escape.get(..12)?);
            rest = escape.get(12..)?;
        } else {
            out.push_str("\\ufffd");
            changed = true;
            rest = escape.get(6..)?;
        }
    }
    out.push_str(rest);
    changed.then_some(out)
}

/// Appends `bytes` to `out`, growing it by hand so that a reallocation never leaves a copy of the
/// plaintext behind unzeroized (`Vec::extend` would free the old buffer as it is).
fn push_zeroizing(out: &mut Zeroizing<Vec<u8>>, bytes: &[u8]) {
    let need = out.len().saturating_add(bytes.len());
    if need > out.capacity() {
        let mut grown = Zeroizing::new(Vec::with_capacity(
            need.max(out.capacity().saturating_mul(2)),
        ));
        grown.extend_from_slice(out);
        *out = grown;
    }
    out.extend_from_slice(bytes);
}

/// `deflateSync(json, { level: 6, dictionary })` in `encryptJson`: raw DEFLATE. zlib's bytes
/// differ from fflate's, but every reader (fflate's `inflateSync` and `Inflate`, and
/// [`inflate_limited`]) takes any valid raw DEFLATE stream with this dictionary.
fn deflate(input: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    let mut stream = Deflate::new(6, false, WINDOW_BITS);
    stream.set_dictionary(RECORD_DICTIONARY).ok()?;
    let mut out = Zeroizing::new(Vec::new());
    let mut buf = Zeroizing::new(vec![0u8; STEP]);
    let mut rest = input;
    loop {
        let (before_in, before_out) = (stream.total_in(), stream.total_out());
        let status = stream.compress(rest, &mut buf, DeflateFlush::Finish).ok()?;
        let consumed = usize::try_from(stream.total_in().checked_sub(before_in)?).ok()?;
        let produced = usize::try_from(stream.total_out().checked_sub(before_out)?).ok()?;
        push_zeroizing(&mut out, buf.get(..produced)?);
        rest = rest.get(consumed..)?;
        if status == Status::StreamEnd {
            return Some(out);
        }
        if consumed == 0 && produced == 0 {
            return None;
        }
    }
}

/// What [`inflate_limited`] has unpacked so far: the bytes up to one past [`MAX_PAYLOAD_BYTES`]
/// (the rest is counted, not kept) and how many there were in all.
struct Unpacked {
    out: Zeroizing<Vec<u8>>,
    total: usize,
}

impl Unpacked {
    /// fflate's `ondata` / the one-shot output buffer.
    fn push(&mut self, bytes: &[u8]) {
        self.total = self.total.saturating_add(bytes.len());
        let room = (MAX_PAYLOAD_BYTES + 1).saturating_sub(self.out.len());
        push_zeroizing(
            &mut self.out,
            bytes.get(..room.min(bytes.len())).unwrap_or_default(),
        );
    }

    fn too_large(&self) -> bool {
        self.total > MAX_PAYLOAD_BYTES
    }
}

/// Inflates all of `input` (as much as it allows: zlib keeps a symbol cut at its end for the
/// next call). `Ok(true)` once the stream has ended (what follows it is ignored, as fflate does).
fn inflate_part(
    stream: &mut Inflate,
    input: &[u8],
    buf: &mut [u8],
    unpacked: &mut Unpacked,
) -> Result<bool, DecryptionError> {
    let mut rest = input;
    loop {
        let (before_in, before_out) = (stream.total_in(), stream.total_out());
        let status = stream
            .decompress(rest, buf, InflateFlush::NoFlush)
            .map_err(|_| DecryptionError::Unpack)?;
        let consumed = progress(stream.total_in(), before_in)?;
        let produced = progress(stream.total_out(), before_out)?;
        unpacked.push(buf.get(..produced).ok_or(DecryptionError::Unpack)?);
        rest = rest.get(consumed..).ok_or(DecryptionError::Unpack)?;
        if status == Status::StreamEnd {
            return Ok(true);
        }
        if consumed == 0 && produced == 0 {
            return Ok(false);
        }
    }
}

/// `inflateLimited` in `record-crypto.ts`: raw DEFLATE with the preset dictionary, at most
/// [`MAX_PAYLOAD_BYTES`], with TS's two paths and their order of errors:
/// - a record that can't unpack past `ONE_SHOT_BYTES` is inflated whole (fflate's `inflateSync`
///   into a buffer one past the limit): a broken or cut stream is [`DecryptionError::Unpack`] even
///   when it unpacked past the limit first, else past the limit is [`DecryptionError::TooLarge`];
///   no bytes at all are "too large" too (`inflateSync` hands back the empty buffer it was given,
///   full, which reads as "maybe more");
/// - a larger one is pushed `INFLATE_STEP` bytes at a time (fflate's `Inflate`), stopping as
///   soon as the output passes the limit ([`DecryptionError::TooLarge`]); an error in a step,
///   or a stream still open after the last one, is [`DecryptionError::Unpack`].
///
/// Forced divergence: zlib checks more than fflate does (a stored block's NLEN, over-subscribed
/// or incomplete Huffman codes, distance codes 30 and 31, length codes 286 and 287), so a stream
/// only a hand-made writer would produce can unpack in TS and be [`DecryptionError::Unpack`] here.
/// Streams fflate's or zlib's deflate write read the same on both, with one TS bug: a small record
/// whose stored block lands past fflate's first buffer (16× the input) throws in TS's one-shot
/// path ("could not be unpacked") and reads here. Neither deflate writes such a stream at its
/// default level.
fn inflate_limited(data: &[u8]) -> Result<Zeroizing<Vec<u8>>, DecryptionError> {
    let mut stream = Inflate::new(false, WINDOW_BITS);
    stream
        .set_dictionary(RECORD_DICTIONARY)
        .map_err(|_| DecryptionError::Unpack)?;
    let mut buf = Zeroizing::new(vec![0u8; STEP]);
    let mut unpacked = Unpacked {
        out: Zeroizing::new(Vec::new()),
        total: 0,
    };
    if data.len().saturating_mul(MAX_RATIO) <= ONE_SHOT_BYTES {
        if data.is_empty() {
            return Err(DecryptionError::TooLarge);
        }
        if !inflate_part(&mut stream, data, &mut buf, &mut unpacked)? {
            return Err(DecryptionError::Unpack);
        }
    } else {
        let mut ended = false;
        for part in data.chunks(INFLATE_STEP) {
            if unpacked.too_large() {
                return Err(DecryptionError::TooLarge);
            }
            ended = inflate_part(&mut stream, part, &mut buf, &mut unpacked)?;
            if ended {
                break;
            }
        }
        if !ended {
            return Err(DecryptionError::Unpack);
        }
    }
    if unpacked.too_large() {
        return Err(DecryptionError::TooLarge);
    }
    Ok(unpacked.out)
}

fn progress(now: u64, before: u64) -> Result<usize, DecryptionError> {
    now.checked_sub(before)
        .and_then(|n| usize::try_from(n).ok())
        .ok_or(DecryptionError::Unpack)
}

#[cfg(test)]
mod tests {

    #[test]
    fn lone_surrogates_read_as_replacement_characters() {
        // Escapes built here: `U` is a backslash and a `u`, `json` puts `U` before each `@`.
        const U: &str = "\\u";
        let json = |t: &str| format!(r#"{{"t":"{}"}}"#, t.replace('@', U));
        let fix = |t: &str| without_lone_surrogates(&json(t)).map(|s| s.as_str().to_owned());
        assert_eq!(fix("a@d83d"), Some(json("a@fffd")));
        assert_eq!(fix("@de00b"), Some(json("@fffdb")));
        assert_eq!(fix("@d83d@d83d@de00"), Some(json("@fffd@d83d@de00")));
        // A cut emoji costs only itself: not the note's line breaks and quotes, nor a whole emoji
        // (the rat's second half is the first there is, U+DC00).
        assert_eq!(
            fix("a\\n\\\"b\\\" @d83d@dc00 @d83d"),
            Some(json("a\\n\\\"b\\\" @d83d@dc00 @fffd"))
        );
        // A pair, an escaped backslash before "ud83d", other escapes: nothing to fix.
        assert_eq!(fix("@d83d@de00 \\\\ud83d \\n @00e9"), None);
        let fixed = fix("x@d83d").unwrap_or_default();
        let v: serde_json::Value = serde_json::from_str(&fixed).unwrap_or_default();
        assert_eq!(v["t"], "x\u{fffd}");
    }

    use super::*;

    /// Text that doesn't compress much.
    fn noise(n: usize) -> Vec<u8> {
        let mut x = 7u32;
        (0..n)
            .map(|_| {
                x = x.wrapping_mul(1_103_515_245).wrapping_add(12345) & 0x7fff_ffff;
                b' ' + u8::try_from(x % 90).unwrap()
            })
            .collect()
    }

    #[test]
    fn inflates_what_it_deflates() {
        for input in [b"{}".to_vec(), noise(5000), noise(40_000)] {
            let packed = deflate(&input).unwrap();
            assert_eq!(
                inflate_limited(&packed).unwrap().as_slice(),
                input.as_slice()
            );
        }
        let largest = vec![b'x'; MAX_PAYLOAD_BYTES];
        assert_eq!(
            inflate_limited(&deflate(&largest).unwrap()).unwrap().len(),
            MAX_PAYLOAD_BYTES
        );
    }

    #[test]
    fn no_bytes_are_too_large_as_fflate_has_it() {
        assert_eq!(inflate_limited(&[]), Err(DecryptionError::TooLarge));
    }

    #[test]
    fn a_small_record_is_unpacked_whole_so_a_cut_stream_is_unpack_even_past_the_limit() {
        let packed = deflate(&vec![b'x'; 2 * MAX_PAYLOAD_BYTES]).unwrap();
        assert!(packed.len() * MAX_RATIO <= ONE_SHOT_BYTES);
        assert_eq!(inflate_limited(&packed), Err(DecryptionError::TooLarge));
        let cut = packed.get(..packed.len() - 2).unwrap();
        assert_eq!(inflate_limited(cut), Err(DecryptionError::Unpack));
        assert_eq!(inflate_limited(b"plain"), Err(DecryptionError::Unpack));
    }

    #[test]
    fn a_large_record_stops_at_the_step_that_passes_the_limit() {
        let mut input = vec![b'x'; 2 * MAX_PAYLOAD_BYTES];
        input.extend(noise(20_000));
        let packed = deflate(&input).unwrap();
        assert!(packed.len() * MAX_RATIO > ONE_SHOT_BYTES);
        assert_eq!(inflate_limited(&packed), Err(DecryptionError::TooLarge));
        // Cut short: TS never reaches the end, so it's still too large, not unpack.
        let cut = packed.get(..packed.len() - 2).unwrap();
        assert_eq!(inflate_limited(cut), Err(DecryptionError::TooLarge));
        // Within the limit but cut short: the last push finds the stream open.
        let packed = deflate(&noise(40_000)).unwrap();
        let cut = packed.get(..packed.len() - 2).unwrap();
        assert_eq!(inflate_limited(cut), Err(DecryptionError::Unpack));
    }

    #[test]
    fn ignores_what_follows_the_stream() {
        let mut packed = deflate(b"{}").unwrap().to_vec();
        packed.extend_from_slice(b"junk");
        assert_eq!(inflate_limited(&packed).unwrap().as_slice(), b"{}");
    }
}
