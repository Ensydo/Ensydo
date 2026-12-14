//! What the calendar and link-title fetches share (calendar.ts, link-title.ts): a page read as
//! it arrives and decompressed as Node's zlib streams do it (gzip, deflate, br), up to a limit.
//! A small compressed body can expand without bound, so the limit counts decompressed bytes.

use std::collections::BTreeMap;
use std::io::{self, Write};
use std::sync::{Arc, Mutex, PoisonError};

use brotli_decompressor::{BrotliDecoderParameter, DecompressorWriter};
use http::{HeaderMap, HeaderValue, header};
use zlib_rs::{Inflate, InflateFlush, Status};

/// Requests running at once per user (the routes' `running` maps): a fetch counts until its
/// [`Run`] is dropped.
#[derive(Debug, Default)]
pub struct Running(Mutex<BTreeMap<String, usize>>);

impl Running {
    /// One more of `key`'s, until the guard is dropped; `None` when `max` already run. Counted
    /// and checked under one lock, so requests at once can't all slip in.
    #[must_use]
    pub fn try_start(self: &Arc<Self>, key: &str, max: usize) -> Option<Run> {
        let mut map = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let n = map.entry(key.to_owned()).or_insert(0);
        if *n >= max {
            return None;
        }
        *n += 1;
        Some(Run {
            running: Arc::clone(self),
            key: key.to_owned(),
        })
    }
}

/// A running request, counted in [`Running`] until it's dropped.
#[derive(Debug)]
pub struct Run {
    running: Arc<Running>,
    key: String,
}

impl Drop for Run {
    fn drop(&mut self) {
        let mut map = self
            .running
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(n) = map.get_mut(&self.key) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                map.remove(&self.key);
            }
        }
    }
}

/// Decompressed bytes handled per call into zlib-rs.
const STEP: usize = 16 * 1024;

/// A header's value as Node reads it: latin1, one character per byte.
#[must_use]
pub fn latin1(value: &HeaderValue) -> String {
    value.as_bytes().iter().map(|&b| char::from(b)).collect()
}

/// The decompressed bytes, kept up to `cap`: more is dropped and the sink is full.
#[derive(Debug)]
pub struct Sink {
    bytes: Vec<u8>,
    cap: usize,
}

impl Sink {
    fn full(&self) -> bool {
        self.bytes.len() >= self.cap
    }
}

/// What a full sink fails a write with.
#[derive(Debug)]
struct Full;

impl std::fmt::Display for Full {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("full")
    }
}

impl std::error::Error for Full {}

impl Write for Sink {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        let room = self.cap.saturating_sub(self.bytes.len());
        if room == 0 && !buf.is_empty() {
            return Err(io::Error::other(Full));
        }
        let n = buf.len().min(room);
        self.bytes
            .extend_from_slice(buf.get(..n).unwrap_or_default());
        Ok(n)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// A body that doesn't decompress: Node's zlib stream's `error`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Corrupt;

enum Kind {
    Identity(Sink),
    /// gzip (`createGunzip`, members one after the other) or zlib (`createInflate`).
    Zlib {
        stream: Box<Inflate>,
        gzip: bool,
        ended: bool,
        sink: Sink,
    },
    /// `createBrotliDecompress`
    Brotli(Box<DecompressorWriter<Sink>>),
}

/// A body's decoder, by its `content-encoding` (`String(…).toLowerCase()`: `gzip`, `x-gzip`,
/// `deflate` and `br`; anything else is read as it is).
pub struct Decoder(Kind);

impl std::fmt::Debug for Decoder {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Decoder")
            .field("len", &self.bytes().len())
            .finish_non_exhaustive()
    }
}

fn gzip() -> Box<Inflate> {
    // 16 + 15: a gzip header, then the largest window.
    Box::new(Inflate::new(true, 31))
}

impl Decoder {
    /// The decoder for a response with these headers, keeping at most `cap` bytes.
    #[must_use]
    pub fn new(headers: &HeaderMap, cap: usize) -> Self {
        let sink = Sink {
            bytes: Vec::new(),
            cap,
        };
        let encoding = headers
            .get(header::CONTENT_ENCODING)
            .map(latin1)
            .unwrap_or_default()
            .to_ascii_lowercase();
        Self(match encoding.as_str() {
            "gzip" | "x-gzip" => Kind::Zlib {
                stream: gzip(),
                gzip: true,
                ended: false,
                sink,
            },
            "deflate" => Kind::Zlib {
                stream: Box::new(Inflate::new(true, 15)),
                gzip: false,
                ended: false,
                sink,
            },
            "br" => {
                let mut writer = Box::new(DecompressorWriter::new(sink, 4096));
                // Node's decoder refuses large-window streams; this one takes them by default.
                writer.set_parameter(BrotliDecoderParameter::BROTLI_DECODER_PARAM_LARGE_WINDOW, 0);
                Kind::Brotli(writer)
            }
            _ => Kind::Identity(sink),
        })
    }

    /// The bytes so far (at most the cap).
    #[must_use]
    pub fn bytes(&self) -> &[u8] {
        match &self.0 {
            Kind::Identity(sink) | Kind::Zlib { sink, .. } => &sink.bytes,
            Kind::Brotli(writer) => &writer.get_ref().bytes,
        }
    }

    /// Whether the cap is reached: what follows is dropped.
    #[must_use]
    pub fn full(&self) -> bool {
        match &self.0 {
            Kind::Identity(sink) | Kind::Zlib { sink, .. } => sink.full(),
            Kind::Brotli(writer) => writer.get_ref().full(),
        }
    }

    /// The bytes after them.
    pub fn into_bytes(self) -> Vec<u8> {
        match self.0 {
            Kind::Identity(sink) | Kind::Zlib { sink, .. } => sink.bytes,
            Kind::Brotli(writer) => match writer.into_inner() {
                Ok(sink) | Err(sink) => sink.bytes,
            },
        }
    }

    /// Takes the next piece of the body. When it doesn't decompress, what it gave is dropped, as
    /// a Node zlib stream drops the output of the write that fails.
    ///
    /// # Errors
    /// It doesn't decompress.
    pub fn push(&mut self, chunk: &[u8]) -> Result<(), Corrupt> {
        if chunk.is_empty() || self.full() {
            return Ok(());
        }
        let before = self.bytes().len();
        let pushed = self.decode(chunk);
        if pushed.is_err() {
            match &mut self.0 {
                Kind::Identity(sink) | Kind::Zlib { sink, .. } => sink.bytes.truncate(before),
                Kind::Brotli(writer) => writer.get_mut().bytes.truncate(before),
            }
        }
        pushed
    }

    fn decode(&mut self, chunk: &[u8]) -> Result<(), Corrupt> {
        match &mut self.0 {
            Kind::Identity(sink) => {
                // A full sink takes what fits.
                let _ = sink.write(chunk);
                Ok(())
            }
            Kind::Zlib {
                stream,
                gzip: is_gzip,
                ended,
                sink,
            } => inflate(stream, *is_gzip, ended, sink, chunk),
            Kind::Brotli(writer) => match writer.write_all(chunk) {
                Ok(()) => Ok(()),
                Err(_) if writer.get_ref().full() => Ok(()),
                Err(_) => Err(Corrupt),
            },
        }
    }

    /// The body has ended: a compressed one must have ended too (zlib's "unexpected end of
    /// file"), an empty one included (Node's `Z_BUF_ERROR`).
    ///
    /// # Errors
    /// It was cut short.
    pub fn finish(&mut self) -> Result<(), Corrupt> {
        if self.full() {
            return Ok(());
        }
        match &mut self.0 {
            Kind::Identity(_) => Ok(()),
            Kind::Zlib { ended, .. } => {
                if *ended {
                    Ok(())
                } else {
                    Err(Corrupt)
                }
            }
            Kind::Brotli(writer) => match writer.close() {
                Ok(()) => Ok(()),
                Err(_) if writer.get_ref().full() => Ok(()),
                Err(_) => Err(Corrupt),
            },
        }
    }
}

/// Inflates all of `chunk` into `sink`, until it's full. After a gzip member ends, as Node's
/// zlib does: a zero byte ends the body (padding; the rest is ignored), anything else starts
/// another member (a bad header is corrupt). After a zlib stream's end the rest is ignored.
fn inflate(
    stream: &mut Box<Inflate>,
    is_gzip: bool,
    ended: &mut bool,
    sink: &mut Sink,
    chunk: &[u8],
) -> Result<(), Corrupt> {
    let mut buf = vec![0u8; STEP];
    let mut rest = chunk;
    while !sink.full() {
        if *ended {
            match rest.first() {
                Some(&first) if is_gzip && first != 0 => {
                    *stream = gzip();
                    *ended = false;
                }
                _ => return Ok(()),
            }
        }
        let (before_in, before_out) = (stream.total_in(), stream.total_out());
        let status = stream
            .decompress(rest, &mut buf, InflateFlush::NoFlush)
            .map_err(|_| Corrupt)?;
        let used = usize::try_from(stream.total_in() - before_in).map_err(|_| Corrupt)?;
        let made = usize::try_from(stream.total_out() - before_out).map_err(|_| Corrupt)?;
        // A full sink takes what fits.
        let _ = sink.write(buf.get(..made).ok_or(Corrupt)?);
        rest = rest.get(used..).ok_or(Corrupt)?;
        if status == Status::StreamEnd {
            *ended = true;
            continue;
        }
        // All of the input taken and the output not filled: nothing is pending.
        if (rest.is_empty() && made < buf.len()) || (used == 0 && made == 0) {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use zlib_rs::{Deflate, DeflateFlush};

    fn headers(encoding: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(
            header::CONTENT_ENCODING,
            HeaderValue::from_str(encoding).unwrap(),
        );
        h
    }

    /// zlib-rs' deflate, with a gzip (31) or zlib (15) header.
    fn compress(data: &[u8], bits: u8) -> Vec<u8> {
        let mut stream = Deflate::new(6, true, bits);
        let mut out = vec![0u8; data.len() + 1024];
        let status = stream
            .compress(data, &mut out, DeflateFlush::Finish)
            .unwrap();
        assert_eq!(status, Status::StreamEnd);
        out.truncate(usize::try_from(stream.total_out()).unwrap());
        out
    }

    fn decode(encoding: &str, body: &[u8], cap: usize, piece: usize) -> Result<Vec<u8>, Corrupt> {
        let mut d = Decoder::new(&headers(encoding), cap);
        for chunk in body.chunks(piece) {
            d.push(chunk)?;
        }
        d.finish()?;
        Ok(d.into_bytes())
    }

    #[test]
    fn gzip_and_deflate_decompress_in_any_pieces() {
        let text = b"BEGIN:VCALENDAR\r\n".repeat(5000);
        for (encoding, bits) in [("gzip", 31), ("x-gzip", 31), ("GZIP", 31), ("deflate", 15)] {
            let packed = compress(&text, bits);
            for piece in [1, 7, 4096, packed.len()] {
                assert_eq!(decode(encoding, &packed, 1 << 20, piece).unwrap(), text);
            }
        }
    }

    #[test]
    fn gzip_members_follow_each_other() {
        let mut packed = compress(b"one ", 31);
        packed.extend(compress(b"two", 31));
        assert_eq!(decode("gzip", &packed, 100, 3).unwrap(), b"one two");
    }

    #[test]
    fn at_most_max_run_at_once() {
        let running = Arc::new(Running::default());
        let runs: Vec<Run> = (0..4).filter_map(|_| running.try_start("u", 4)).collect();
        assert_eq!(runs.len(), 4);
        assert!(running.try_start("u", 4).is_none());
        assert!(running.try_start("v", 4).is_some());
        drop(runs);
        assert!(running.try_start("u", 4).is_some());
        assert!(running.0.lock().unwrap().is_empty());
    }

    #[test]
    fn after_a_gzip_member_as_node_reads_it() {
        let (one, two) = (compress(b"one ", 31), compress(b"two", 31));
        // A member split anywhere, its magic bytes included.
        let both = [one.clone(), two.clone()].concat();
        for piece in 1..=both.len() {
            assert_eq!(decode("gzip", &both, 100, piece).unwrap(), b"one two");
        }
        // Zero padding ends the body, a member after it included.
        let padded = [one.clone(), vec![0; 3], two].concat();
        assert_eq!(decode("gzip", &padded, 100, 1000).unwrap(), b"one ");
        // Anything else is a bad header, and the write it came in gives nothing.
        let garbage = [one.clone(), b"xyz".to_vec()].concat();
        let mut d = Decoder::new(&headers("gzip"), 100);
        assert_eq!(d.push(&garbage), Err(Corrupt));
        assert_eq!(d.bytes(), b"");
        let mut d = Decoder::new(&headers("gzip"), 100);
        d.push(&one).unwrap();
        assert_eq!(d.push(b"xyz"), Err(Corrupt));
        assert_eq!(d.bytes(), b"one ");
        // Half a header is a cut body.
        let half = [one, vec![0x1f]].concat();
        assert_eq!(decode("gzip", &half, 100, 1000), Err(Corrupt));
        // After a zlib stream, the rest is ignored.
        let zlib = [compress(b"a", 15), b"xyz".to_vec()].concat();
        assert_eq!(decode("deflate", &zlib, 100, 1000).unwrap(), b"a");
    }

    #[test]
    fn the_cap_counts_decompressed_bytes() {
        let bomb = compress(&vec![0u8; 4 << 20], 31);
        assert!(bomb.len() < 10_000);
        let mut d = Decoder::new(&headers("gzip"), 1000);
        d.push(&bomb).unwrap();
        assert!(d.full());
        assert_eq!(d.bytes().len(), 1000);
        assert_eq!(d.finish(), Ok(()));
    }

    #[test]
    fn a_cut_or_broken_body_is_corrupt() {
        let packed = compress(&b"x".repeat(10_000), 31);
        assert_eq!(
            decode("gzip", &packed[..packed.len() / 2], 1 << 20, 64),
            Err(Corrupt)
        );
        assert_eq!(
            decode("gzip", b"not gzip at all", 1 << 20, 64),
            Err(Corrupt)
        );
        assert_eq!(
            decode("br", b"\xff\xff\xff\xff not brotli", 1 << 20, 64),
            Err(Corrupt)
        );
        // Nothing at all is cut too (Node's Z_BUF_ERROR).
        for encoding in ["gzip", "deflate", "br"] {
            assert_eq!(decode(encoding, b"", 100, 1), Err(Corrupt), "{encoding}");
        }
        assert_eq!(decode("identity", b"", 100, 1), Ok(Vec::new()));
    }

    #[test]
    fn brotli_decompresses() {
        // `require('zlib').brotliCompressSync('hello hello hello')`
        let packed = [
            0x1b, 0x10, 0x00, 0xf8, 0x8d, 0x94, 0x6e, 0xde, 0x44, 0x55, 0x86, 0x96, 0x6c, 0x20,
            0x6f, 0x01, 0x4f, 0x1c, 0x60, 0x1c,
        ];
        assert_eq!(decode("br", &packed, 100, 2).unwrap(), b"hello hello hello");
        assert_eq!(decode("br", &packed, 5, 2).unwrap(), b"hello");
        // A large window (`BROTLI_PARAM_LARGE_WINDOW`), which Node refuses.
        let large = [0x11, 0x19, 0x02, 0x00, 0x02, 0x68, 0x69, 0x03];
        assert_eq!(decode("br", &large, 100, 8), Err(Corrupt));
    }

    #[test]
    fn other_encodings_pass_as_they_are() {
        assert_eq!(decode("identity", b"abc", 2, 1).unwrap(), b"ab");
        assert_eq!(decode("gzip, br", b"abc", 10, 1).unwrap(), b"abc");
    }
}
