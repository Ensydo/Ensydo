//! Search by meaning's tokenizer (rOhEQvBu): the model's `tokenizer.json` (byte-level BPE, about
//! 180,000 tokens and 414,000 merges), encoded exactly as the `tokenizers` crate (0.22) encodes
//! it, from a compact file instead of the JSON (crates/dev/meaning-tokenizer: `convert.py` writes
//! it, and checks that the JSON's settings are the ones implemented here; `parity` compares the
//! two tokenizers' ids). The web's `@huggingface/tokenizers` gives the same ids but in rare cases
//! where it differs from `tokenizers` (crates/dev/meaning-tokenizer/README.md): a single-word
//! added token touching a word, a byte with no token (most control characters; private and
//! unassigned code points from U+40000), and its pattern's Unicode (`ſ` in `'s`, letters newer
//! than regex-syntax's tables).
//! The file is read whole and kept as it is: the vocabulary and the merges are looked up in place
//! (binary search), so the tokenizer takes about the file's size in memory (9 MB), where
//! `tokenizers` took 220 MB.
//!
//! What `tokenizers` does with this tokenizer.json, and so this:
//! - Added tokens (`<|endoftext|>`, ...) are found in the text first, leftmost and longest; one
//!   marked single word only between non-word characters. Each is its id.
//! - The rest is split by o200k's pattern ([`SPLIT`]), each match and each gap a piece; no
//!   normalizer.
//! - Each piece's UTF-8 bytes (byte-level): its id when the whole piece is a token
//!   (`ignore_merges`), else BPE: its bytes' tokens (a byte that has none is dropped: no unknown
//!   token, no byte fallback), merged lowest rank first, leftmost among equal ranks
//!   (`Word::merge_all`, ported with its queue).
//! - Truncated to `max_length` with the template's two tokens, then `[bos] ids [eos]`.
//!
//! The file's layout (`convert.py`; all integers u32, little-endian): the magic `ENSYTOK1`;
//! `n_vocab, n_merges, n_added, bos, eos, max_length, blob_len`; the vocabulary's `n_vocab + 1`
//! offsets into the blob, then its `n_vocab` ids, sorted by the tokens' bytes; the merges,
//! `(left, right, rank, new)` sorted by `(left, right)`; the added tokens, `(id, flags, offset,
//! len)`; the blob. [`Tokenizer::from_bytes`] checks all of it before it's used. Its bytes are the
//! ones the loader checked against the file's SHA-256: never mapped from the disk.

use std::cmp::{Ordering, Reverse};
use std::collections::BinaryHeap;
use std::fmt;

/// The pre-tokenizer's pattern, as in tokenizer.json (`convert.py` `PATTERN` checks it's the
/// file's): o200k's, matched by fancy-regex as `tokenizers` matches it.
pub const SPLIT: &str = concat!(
    r"[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+",
    r"(?i:'s|'t|'re|'ve|'m|'ll|'d)?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+",
    r"[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?i:'s|'t|'re|'ve|'m|'ll|'d)?|\p{N}{1,3}|",
    r" ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+",
);

const MAGIC: &[u8; 8] = b"ENSYTOK1";
const HEADER: usize = 8 + 7 * 4;
/// An added token's flag: it matches only as a word of its own.
const SINGLE_WORD: u32 = 1;
/// Ids are below this (the file's, the added tokens'): an `i64` for the model, never negative.
const MAX_ID: u32 = 1 << 30;

/// The compact file isn't one this tokenizer reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused(pub &'static str);

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "the tokenizer's file: {}", self.0)
    }
}

impl std::error::Error for Refused {}

/// What the lookups found, for the parity tool's fixture (`parity`'s `--fixture`): the
/// vocabulary's and the merges' rows by index. The app's tokenizer looks without watching (`()`).
pub trait Seen {
    /// The vocabulary's row `index` was found.
    fn vocab(&mut self, index: usize);
    /// The merges' row `index` was found.
    fn merge(&mut self, index: usize);
}

impl Seen for () {
    fn vocab(&mut self, _: usize) {}
    fn merge(&mut self, _: usize) {}
}

/// An added token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Added {
    /// Its id.
    pub id: u32,
    /// Its text.
    pub content: String,
    /// Only as a word of its own.
    pub single_word: bool,
}

/// The tokenizer, over its compact file's bytes.
pub struct Tokenizer {
    bytes: Vec<u8>,
    n_vocab: usize,
    n_merges: usize,
    bos: u32,
    eos: u32,
    max_length: usize,
    offsets_at: usize,
    ids_at: usize,
    merges_at: usize,
    blob_at: usize,
    added: Vec<Added>,
    /// Each byte's token, if it has one.
    byte_ids: [Option<(u32, usize)>; 256],
    split: fancy_regex::Regex,
    word: fancy_regex::Regex,
}

impl fmt::Debug for Tokenizer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Tokenizer")
            .field("vocab", &self.n_vocab)
            .field("merges", &self.n_merges)
            .field("added", &self.added.len())
            .finish_non_exhaustive()
    }
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    let b = bytes.get(at..at.checked_add(4)?)?;
    Some(u32::from_le_bytes(b.try_into().ok()?))
}

fn usize_of(n: u32) -> usize {
    // u32 to usize: lossless on the 32- and 64-bit targets the app builds for.
    usize::try_from(n).unwrap_or(usize::MAX)
}

/// One symbol of a word being merged (`tokenizers`' `Symbol`).
#[derive(Clone, Copy)]
struct Symbol {
    id: u32,
    prev: Option<usize>,
    next: Option<usize>,
    /// Bytes it covers: 0 once merged into the one before it.
    len: usize,
}

impl Tokenizer {
    /// The tokenizer from its compact file's bytes, checked whole: sizes, offsets, order, ids.
    ///
    /// # Errors
    /// [`Refused`] when the bytes aren't such a file.
    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, Refused> {
        if bytes.get(..8) != Some(MAGIC.as_slice()) {
            return Err(Refused("not a tokenizer file"));
        }
        let field = |i: usize| u32_at(&bytes, 8 + 4 * i).ok_or(Refused("its header is cut"));
        let n_vocab = usize_of(field(0)?);
        let n_merges = usize_of(field(1)?);
        let n_added = usize_of(field(2)?);
        let (bos, eos) = (field(3)?, field(4)?);
        let max_length = usize_of(field(5)?);
        let blob_len = usize_of(field(6)?);
        let size = |n: usize, words: usize| n.checked_mul(4 * words).ok_or(Refused("too large"));
        let offsets_at = HEADER;
        let ids_at = offsets_at
            .checked_add(size(
                n_vocab.checked_add(1).ok_or(Refused("too large"))?,
                1,
            )?)
            .ok_or(Refused("too large"))?;
        let merges_at = ids_at
            .checked_add(size(n_vocab, 1)?)
            .ok_or(Refused("too large"))?;
        let added_at = merges_at
            .checked_add(size(n_merges, 4)?)
            .ok_or(Refused("too large"))?;
        let blob_at = added_at
            .checked_add(size(n_added, 4)?)
            .ok_or(Refused("too large"))?;
        if blob_at.checked_add(blob_len) != Some(bytes.len()) {
            return Err(Refused("its size isn't its sections'"));
        }
        if max_length == 1 || max_length == 2 || bos >= MAX_ID || eos >= MAX_ID {
            return Err(Refused("its header is out of range"));
        }

        let mut t = Self {
            bytes,
            n_vocab,
            n_merges,
            bos,
            eos,
            max_length,
            offsets_at,
            ids_at,
            merges_at,
            blob_at,
            added: Vec::with_capacity(n_added),
            byte_ids: [None; 256],
            split: fancy_regex::Regex::new(SPLIT).map_err(|_| Refused("the split pattern"))?,
            word: fancy_regex::Regex::new(r"^\w$").map_err(|_| Refused("the word pattern"))?,
        };

        // The vocabulary: offsets rising within the vocabulary's part of the blob, tokens
        // strictly rising (the binary search needs it), ids in range.
        let mut vocab_end = 0;
        for i in 0..n_vocab {
            let (start, end) = t.span(i).ok_or(Refused("its offsets"))?;
            if start > end || end > blob_len {
                return Err(Refused("its offsets"));
            }
            if i > 0 && t.token(i - 1) >= t.token(i) {
                return Err(Refused("its vocabulary isn't sorted"));
            }
            if t.id(i).is_none_or(|id| id >= MAX_ID) {
                return Err(Refused("an id is out of range"));
            }
            vocab_end = end;
        }
        // The merges: strictly rising pairs, ids and ranks in range.
        let mut last = None;
        for i in 0..n_merges {
            let [a, b, rank, new] = t.merge_row(i).ok_or(Refused("its merges"))?;
            if a >= MAX_ID || b >= MAX_ID || new >= MAX_ID || rank >= MAX_ID {
                return Err(Refused("a merge is out of range"));
            }
            if last.is_some_and(|l| l >= (a, b)) {
                return Err(Refused("its merges aren't sorted"));
            }
            last = Some((a, b));
        }
        // The added tokens: text after the vocabulary's, UTF-8, not empty, known flags.
        for i in 0..n_added {
            let row = |k: usize| u32_at(&t.bytes, added_at + 16 * i + 4 * k).map(usize_of);
            let (Some(id), Some(flags), Some(at), Some(len)) = (row(0), row(1), row(2), row(3))
            else {
                return Err(Refused("its added tokens"));
            };
            let content = at
                .checked_add(len)
                .filter(|&end| at >= vocab_end && end <= blob_len && len > 0)
                .and_then(|end| t.bytes.get(blob_at + at..blob_at + end))
                .and_then(|b| std::str::from_utf8(b).ok())
                .ok_or(Refused("an added token's text"))?;
            let id = u32::try_from(id).ok().filter(|&id| id < MAX_ID);
            let (Some(id), 0 | 1) = (id, flags) else {
                return Err(Refused("an added token is out of range"));
            };
            let content = content.to_owned();
            t.added.push(Added {
                id,
                content,
                single_word: flags == usize_of(SINGLE_WORD),
            });
        }
        if !t.added.iter().any(|a| a.id == bos) || !t.added.iter().any(|a| a.id == eos) {
            return Err(Refused("its template's tokens aren't added tokens"));
        }
        for b in 0..=255_u8 {
            if let Some(i) = t.find(&[b]) {
                let id = t.id(i).ok_or(Refused("an id"))?;
                if let Some(slot) = t.byte_ids.get_mut(usize::from(b)) {
                    *slot = Some((id, i));
                }
            }
        }
        Ok(t)
    }

    /// The vocabulary's row `i`: where its token is in the blob.
    fn span(&self, i: usize) -> Option<(usize, usize)> {
        let start = usize_of(u32_at(&self.bytes, self.offsets_at + 4 * i)?);
        let end = usize_of(u32_at(&self.bytes, self.offsets_at + 4 * (i + 1))?);
        Some((start, end))
    }

    /// The vocabulary's row `i`'s token (its bytes).
    #[must_use]
    pub fn token(&self, i: usize) -> Option<&[u8]> {
        let (start, end) = self.span(i)?;
        self.bytes
            .get(self.blob_at.checked_add(start)?..self.blob_at.checked_add(end)?)
    }

    /// The vocabulary's row `i`'s id.
    #[must_use]
    pub fn id(&self, i: usize) -> Option<u32> {
        u32_at(&self.bytes, self.ids_at + 4 * i)
    }

    /// The merges' row `i`: left, right, rank, new.
    #[must_use]
    pub fn merge_row(&self, i: usize) -> Option<[u32; 4]> {
        let at = self.merges_at + 16 * i;
        Some([
            u32_at(&self.bytes, at)?,
            u32_at(&self.bytes, at + 4)?,
            u32_at(&self.bytes, at + 8)?,
            u32_at(&self.bytes, at + 12)?,
        ])
    }

    /// Rows: vocabulary, merges.
    #[must_use]
    pub fn sizes(&self) -> (usize, usize) {
        (self.n_vocab, self.n_merges)
    }

    /// The template's tokens and the truncation (0: none).
    #[must_use]
    pub fn template(&self) -> (u32, u32, usize) {
        (self.bos, self.eos, self.max_length)
    }

    /// The added tokens.
    #[must_use]
    pub fn added(&self) -> &[Added] {
        &self.added
    }

    /// The vocabulary's row whose token is `piece`.
    fn find(&self, piece: &[u8]) -> Option<usize> {
        let (mut lo, mut hi) = (0, self.n_vocab);
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            match self.token(mid)?.cmp(piece) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => return Some(mid),
            }
        }
        None
    }

    /// The merge of `left` and `right`: its rank, its new id, and its row.
    fn merge(&self, left: u32, right: u32) -> Option<(u32, u32, usize)> {
        let (mut lo, mut hi) = (0, self.n_merges);
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let [a, b, rank, new] = self.merge_row(mid)?;
            match (a, b).cmp(&(left, right)) {
                Ordering::Less => lo = mid + 1,
                Ordering::Greater => hi = mid,
                Ordering::Equal => return Some((rank, new, mid)),
            }
        }
        None
    }

    fn merge_seen(&self, left: u32, right: u32, seen: &mut impl Seen) -> Option<(u32, u32)> {
        let (rank, new, row) = self.merge(left, right)?;
        seen.merge(row);
        Some((rank, new))
    }

    /// `text`'s ids, as `tokenizers`' `encode(text, true).get_ids()`.
    #[must_use]
    pub fn encode(&self, text: &str) -> Vec<u32> {
        self.encode_with(text, None, &mut ())
    }

    /// `text`'s ids for a model that takes at most `max` (at least 2): as [`Self::encode`] cut to
    /// `max`, the last (the end marker) kept (`embed::cut`, the web's `embedOne`), but stops
    /// tokenizing once it has them.
    #[must_use]
    pub fn encode_for_model(&self, text: &str, max: usize) -> Vec<u32> {
        self.encode_with(text, Some(max.max(2) - 2), &mut ())
    }

    /// [`Self::encode`], or with `limit` the text's first `limit` ids between the template's,
    /// telling `seen` what the lookups found.
    pub fn encode_with(&self, text: &str, limit: Option<usize>, seen: &mut impl Seen) -> Vec<u32> {
        // `tokenizers` truncates the text's ids to make room for the template's two.
        let mut keep = if self.max_length == 0 {
            usize::MAX
        } else {
            self.max_length - 2
        };
        if let Some(limit) = limit {
            keep = keep.min(limit);
        }
        let mut ids = Vec::new();
        let mut at = 0;
        for (start, end, id) in self.added_in(text) {
            if ids.len() >= keep {
                break;
            }
            if at < start {
                self.pieces(
                    text.get(at..start).unwrap_or_default(),
                    keep,
                    &mut ids,
                    seen,
                );
            }
            if ids.len() < keep {
                ids.push(id);
            }
            at = end;
        }
        if at < text.len() && ids.len() < keep {
            self.pieces(text.get(at..).unwrap_or_default(), keep, &mut ids, seen);
        }
        ids.truncate(keep);
        let mut out = Vec::with_capacity(ids.len() + 2);
        out.push(self.bos);
        out.extend(ids);
        out.push(self.eos);
        out
    }

    /// The added tokens in `text`: where each starts and ends, and its id
    /// (`AddedVocabulary::find_matches`: Aho-Corasick leftmost longest, a single-word token
    /// dropped when a word character touches it).
    fn added_in(&self, text: &str) -> Vec<(usize, usize, u32)> {
        let mut found = Vec::new();
        // Each token's next place at or after `at` (None: no more), found again only once `at`
        // has passed it: each token's search walks the text about once.
        let mut next: Vec<Option<usize>> = self
            .added
            .iter()
            .map(|a| text.find(a.content.as_str()))
            .collect();
        let mut at = 0;
        while at < text.len() {
            // The leftmost start with any match, its longest match there.
            let mut best: Option<(usize, usize, &Added)> = None;
            for (a, place) in self.added.iter().zip(next.iter_mut()) {
                if place.is_some_and(|p| p < at) {
                    *place = text
                        .get(at..)
                        .and_then(|rest| rest.find(a.content.as_str()))
                        .map(|p| at + p);
                }
                if let Some(start) = *place {
                    let end = start + a.content.len();
                    if best.is_none_or(|(s, e, _)| start < s || (start == s && end > e)) {
                        best = Some((start, end, a));
                    }
                }
            }
            let Some((start, end, a)) = best else { break };
            let word = |c: Option<char>| {
                c.is_some_and(|c| {
                    self.word
                        .is_match(c.encode_utf8(&mut [0; 4]))
                        .unwrap_or(false)
                })
            };
            let alone = !word(text.get(..start).and_then(|s| s.chars().next_back()))
                && !word(text.get(end..).and_then(|s| s.chars().next()));
            if !a.single_word || alone {
                found.push((start, end, a.id));
            }
            at = end;
        }
        found
    }

    /// Splits `text` (no added token in it) into pieces and appends their ids, until `keep`.
    fn pieces(&self, text: &str, keep: usize, ids: &mut Vec<u32>, seen: &mut impl Seen) {
        let mut at = 0;
        for m in self.split.find_iter(text) {
            if ids.len() >= keep {
                return;
            }
            // `tokenizers` stops at a match error (its backtracking limit): the rest is a gap.
            let Ok(m) = m else { break };
            if at < m.start() {
                self.bpe(
                    text.as_bytes().get(at..m.start()).unwrap_or_default(),
                    ids,
                    seen,
                );
            }
            self.bpe(
                text.as_bytes().get(m.start()..m.end()).unwrap_or_default(),
                ids,
                seen,
            );
            at = m.end();
        }
        if at < text.len() && ids.len() < keep {
            self.bpe(text.as_bytes().get(at..).unwrap_or_default(), ids, seen);
        }
    }

    /// One piece's ids (`BPE::tokenize` with `ignore_merges`, `merge_word`, `Word::merge_all`).
    fn bpe(&self, piece: &[u8], ids: &mut Vec<u32>, seen: &mut impl Seen) {
        if piece.is_empty() {
            return;
        }
        if let Some(i) = self.find(piece) {
            seen.vocab(i);
            ids.extend(self.id(i));
            return;
        }
        let mut symbols: Vec<Symbol> = Vec::with_capacity(piece.len());
        for &b in piece {
            // A byte with no token is dropped (no unknown token, no byte fallback).
            let Some(Some((id, row))) = self.byte_ids.get(usize::from(b)).copied() else {
                continue;
            };
            seen.vocab(row);
            let n = symbols.len();
            if let Some(last) = symbols.last_mut() {
                last.next = Some(n);
            }
            symbols.push(Symbol {
                id,
                prev: n.checked_sub(1),
                next: None,
                len: 1,
            });
        }
        let mut queue = BinaryHeap::with_capacity(symbols.len());
        for (pos, w) in symbols.windows(2).enumerate() {
            if let [l, r] = w
                && let Some((rank, new)) = self.merge_seen(l.id, r.id, seen)
            {
                queue.push(Reverse((rank, pos, new)));
            }
        }
        while let Some(Reverse((_, pos, new))) = queue.pop() {
            let Some(cur) = symbols.get(pos).copied() else {
                continue;
            };
            if cur.len == 0 {
                continue;
            }
            let Some(next_pos) = cur.next else { continue };
            let Some(right) = symbols.get(next_pos).copied() else {
                continue;
            };
            // An entry whose pair has changed since: skipped unless the pair now there merges
            // into the same token (as `tokenizers` checks: the new id only).
            if self.merge_seen(cur.id, right.id, seen).map(|m| m.1) != Some(new) {
                continue;
            }
            if let Some(s) = symbols.get_mut(pos) {
                s.id = new;
                s.len += right.len;
                s.next = right.next;
            }
            if let Some(s) = symbols.get_mut(next_pos) {
                s.len = 0;
            }
            if let Some(s) = right.next.and_then(|n| symbols.get_mut(n)) {
                s.prev = Some(pos);
            }
            let Some(current) = symbols.get(pos).copied() else {
                continue;
            };
            if let Some(prev) = current.prev.and_then(|p| symbols.get(p).map(|s| (p, s.id)))
                && let Some((rank, new)) = self.merge_seen(prev.1, current.id, seen)
            {
                queue.push(Reverse((rank, prev.0, new)));
            }
            if let Some(next) = current.next.and_then(|n| symbols.get(n))
                && let Some((rank, new)) = self.merge_seen(current.id, next.id, seen)
            {
                queue.push(Reverse((rank, pos, new)));
            }
        }
        ids.extend(symbols.iter().filter(|s| s.len != 0).map(|s| s.id));
    }
}
