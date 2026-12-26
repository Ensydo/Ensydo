//! The meaning index's vectors (`apps/web/src/lib/meaning/vectors.ts`): int8, one scale per
//! vector, in blocks of up to [`BLOCK_ROWS`] rows. A block is what's stored (sealed with the
//! device's storage key, [`super::index`]) and what a change rewrites; all blocks are in memory
//! while the account is open, and a search scans them there.
//!
//! Sums and scales are worked out in `f64`, as JS does, so a block and its scores are the web's.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// `BLOCK_ROWS`
pub const BLOCK_ROWS: usize = 500;

/// `quantize`: a normalized vector as int8 into `out`, and the scale it was multiplied by.
pub fn quantize(v: &[f32], out: &mut Vec<i8>) -> f32 {
    let max = v.iter().fold(0.0_f64, |m, x| m.max(f64::from(*x).abs()));
    let scale = if max > 0.0 { 127.0 / max } else { 1.0 };
    for x in v {
        // `Math.round` (halves up), then the Int8Array's store (within ±127 here).
        let r = (f64::from(*x) * scale + 0.5).floor().clamp(-128.0, 127.0);
        #[expect(
            clippy::cast_possible_truncation,
            reason = "rounded and clamped to i8's range above"
        )]
        out.push(r as i8);
    }
    #[expect(
        clippy::cast_possible_truncation,
        reason = "stored in a Float32Array, as the web does"
    )]
    let scale = scale as f32;
    scale
}

/// `normalize`: `v` scaled to length 1 (in place).
pub fn normalize(v: &mut [f32]) {
    let n = v
        .iter()
        .map(|x| f64::from(*x) * f64::from(*x))
        .sum::<f64>()
        .sqrt();
    let n = if n > 0.0 { n } else { 1.0 };
    for x in v.iter_mut() {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "a Float32Array's element, as the web's"
        )]
        let y = (f64::from(*x) / n) as f32;
        *x = y;
    }
}

/// One task's rows in a block (`BlockItem`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockItem {
    /// The task's id.
    pub id: String,
    /// [`super::pieces::texts_key`] of what its rows were made from.
    pub key: String,
    /// How many rows (vectors) it has.
    pub rows: usize,
}

/// `Block`: the vectors of up to [`BLOCK_ROWS`] rows (more for one task with more).
#[derive(Debug, Clone, PartialEq)]
pub struct Block {
    /// Its id (`b<n>`): where it's stored.
    pub id: String,
    /// The vectors' length.
    pub dims: usize,
    /// Its tasks, in their rows' order.
    pub items: Vec<BlockItem>,
    /// The rows' vectors, `dims` each.
    vecs: Vec<i8>,
    /// The rows' scales.
    scales: Vec<f32>,
    /// Rows it holds before it's full.
    cap: usize,
}

/// A task's best score against a query and which of its rows it was.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Best {
    /// Cosine similarity, less [`super::rules::DROP`] for rows after the first.
    pub score: f64,
    /// Which row (0: the title when it has one, [`super::pieces::task_pieces`]).
    pub row: usize,
}

impl Block {
    /// An empty block with room for `cap` rows.
    #[must_use]
    pub fn new(id: String, dims: usize, cap: usize) -> Self {
        Self {
            id,
            dims,
            items: Vec::new(),
            vecs: Vec::new(),
            scales: Vec::new(),
            cap,
        }
    }

    /// `n`: rows held.
    #[must_use]
    pub fn n(&self) -> usize {
        self.scales.len()
    }

    /// `room`
    #[must_use]
    pub fn room(&self) -> usize {
        self.cap.saturating_sub(self.n())
    }

    /// `add`: a task's vectors (normalized, `dims` long each).
    pub fn add(&mut self, id: &str, key: &str, vs: &[Vec<f32>]) {
        for v in vs {
            let scale = quantize(v, &mut self.vecs);
            self.scales.push(scale);
        }
        self.cap = self.cap.max(self.n());
        self.items.push(BlockItem {
            id: id.to_owned(),
            key: key.to_owned(),
            rows: vs.len(),
        });
    }

    /// `remove`: takes a task's rows out; false when it has none here.
    pub fn remove(&mut self, id: &str) -> bool {
        let mut row = 0;
        let Some(i) = self.items.iter().position(|it| {
            if it.id == id {
                return true;
            }
            row += it.rows;
            false
        }) else {
            return false;
        };
        let rows = self.items.get(i).map_or(0, |it| it.rows);
        let d = self.dims;
        let end = (row + rows).min(self.n());
        self.vecs
            .drain((row * d).min(self.vecs.len())..(end * d).min(self.vecs.len()));
        self.scales.drain(row.min(end)..end);
        self.items.remove(i);
        true
    }

    /// `scan`: each task's best score against a normalized query, into `best` by task id
    /// (`q · v / scale`, from the int8 rows). Rows after the first count `drop` less, so a title
    /// that matches beats a line of a long description that matches as well (ult3oach).
    pub fn scan(
        &self,
        query: &[f32],
        best: &mut Vec<(String, Best)>,
        at: &mut BTreeMap<String, usize>,
        drop: f64,
    ) {
        let d = self.dims;
        let mut row = 0;
        for it in &self.items {
            let mut top = Best {
                score: f64::NEG_INFINITY,
                row: 0,
            };
            for r in row..row + it.rows {
                let v = self.vecs.get(r * d..(r + 1) * d).unwrap_or(&[]);
                let s: f64 = query
                    .iter()
                    .zip(v)
                    .map(|(q, x)| f64::from(*q) * f64::from(*x))
                    .sum();
                let mut s = s / f64::from(self.scales.get(r).copied().unwrap_or(1.0));
                if r > row {
                    s -= drop;
                }
                if s > top.score {
                    top = Best {
                        score: s,
                        row: r - row,
                    };
                }
            }
            row += it.rows;
            match at.get(&it.id).and_then(|&i| best.get_mut(i)) {
                Some((_, was)) => {
                    if top.score > was.score {
                        *was = top;
                    }
                }
                None => {
                    at.insert(it.id.clone(), best.len());
                    best.push((it.id.clone(), top));
                }
            }
        }
    }
}

/// A block's header as stored (`encodeBlock`'s JSON, in its order).
#[derive(Serialize, Deserialize)]
struct Header {
    v: u32,
    model: String,
    dims: usize,
    items: Vec<(String, String, usize)>,
}

/// Bytes after a header of `len` bytes to the next multiple of 4 (with its 4-byte length).
fn pad(len: usize) -> usize {
    (4 - (4 + len) % 4) % 4
}

/// `encodeBlock`: a block as bytes (before sealing): the header's length (u32, little-endian),
/// the header (JSON), padding to 4, the scales (f32, little-endian), the vectors (i8).
#[must_use]
pub fn encode_block(b: &Block, model: &str) -> Vec<u8> {
    let header = Header {
        v: 1,
        model: model.to_owned(),
        dims: b.dims,
        items: b
            .items
            .iter()
            .map(|i| (i.id.clone(), i.key.clone(), i.rows))
            .collect(),
    };
    let header = serde_json::to_vec(&header).unwrap_or_default();
    let mut out = Vec::with_capacity(8 + header.len() + b.n() * (4 + b.dims));
    out.extend(
        u32::try_from(header.len())
            .unwrap_or(u32::MAX)
            .to_le_bytes(),
    );
    out.extend(&header);
    out.resize(out.len() + pad(header.len()), 0);
    for s in &b.scales {
        out.extend(s.to_le_bytes());
    }
    out.extend(b.vecs.iter().flat_map(|v| v.to_le_bytes()));
    out
}

/// `decodeBlock`: a block from its bytes; none when it's another model's or not one.
#[must_use]
pub fn decode_block(id: &str, bytes: &[u8], model: &str) -> Option<Block> {
    let len = usize::try_from(u32::from_le_bytes(bytes.get(..4)?.try_into().ok()?)).ok()?;
    let h: Header = serde_json::from_slice(bytes.get(4..4usize.checked_add(len)?)?).ok()?;
    if h.v != 1 || h.model != model || h.dims == 0 {
        return None;
    }
    let n = h.items.iter().try_fold(0usize, |s, i| s.checked_add(i.2))?;
    let at = 4 + len + pad(len);
    let end = at.checked_add(n.checked_mul(4 + h.dims)?)?;
    if bytes.len() != end {
        return None;
    }
    let scales = bytes
        .get(at..at + n * 4)?
        .as_chunks::<4>()
        .0
        .iter()
        .map(|c| f32::from_le_bytes(*c))
        .collect::<Vec<f32>>();
    let vecs = bytes
        .get(at + n * 4..end)?
        .iter()
        .map(|b| i8::from_le_bytes([*b]))
        .collect();
    Some(Block {
        id: id.to_owned(),
        dims: h.dims,
        items: h
            .items
            .into_iter()
            .map(|(id, key, rows)| BlockItem { id, key, rows })
            .collect(),
        vecs,
        scales,
        cap: n.max(BLOCK_ROWS),
    })
}

/// A related task (`related`'s): its score and which of its rows matched.
#[derive(Debug, Clone, PartialEq)]
pub struct Related {
    /// The task's id.
    pub id: String,
    /// Its score.
    pub score: f64,
    /// Which row matched.
    pub row: usize,
}

/// `related`: the tasks related to a query, best first, `k` at most. This model's similarities are
/// bunched, so what counts is standing out: at least `lift` above the median of all tasks'
/// scores, within `spread` of the best, and at least `floor`. Equal scores keep the scan's order.
#[must_use]
pub fn related(
    best: Vec<(String, Best)>,
    lift: f64,
    spread: f64,
    floor: f64,
    k: usize,
) -> Vec<Related> {
    let mut all = best;
    all.sort_by(|a, b| b.1.score.total_cmp(&a.1.score));
    let (Some(median), Some(top)) = (
        all.get(all.len() / 2).map(|x| x.1.score),
        all.first().map(|x| x.1.score),
    ) else {
        return Vec::new();
    };
    all.into_iter()
        .filter(|(_, b)| b.score >= median + lift && b.score >= top - spread && b.score >= floor)
        .take(k)
        .map(|(id, b)| Related {
            id,
            score: b.score,
            row: b.row,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unit(dims: usize, at: usize) -> Vec<f32> {
        let mut v = vec![0.0; dims];
        v[at] = 1.0;
        v
    }

    #[test]
    fn quantizes_with_a_scale_per_vector() {
        let mut out = Vec::new();
        let s = quantize(&[0.5, -0.25, 0.0], &mut out);
        assert_eq!(out, [127, -63, 0]);
        assert!((s - 254.0).abs() < 1e-3);
        let mut v = vec![3.0, 4.0];
        normalize(&mut v);
        assert!((v[0] - 0.6).abs() < 1e-6 && (v[1] - 0.8).abs() < 1e-6);
    }

    #[test]
    fn scans_for_each_tasks_best_row() {
        let mut b = Block::new("b0".into(), 3, BLOCK_ROWS);
        b.add("a", "ka", &[unit(3, 0), unit(3, 1)]);
        b.add("c", "kc", &[unit(3, 2)]);
        let (mut best, mut at) = (Vec::new(), BTreeMap::new());
        b.scan(&unit(3, 1), &mut best, &mut at, 0.01);
        assert_eq!(best[0].0, "a");
        assert_eq!(best[0].1.row, 1);
        assert!((best[0].1.score - 0.99).abs() < 1e-9);
        assert!(best[1].1.score.abs() < 1e-9);
    }

    #[test]
    fn removes_a_tasks_rows() {
        let mut b = Block::new("b0".into(), 2, BLOCK_ROWS);
        b.add("a", "ka", &[unit(2, 0), unit(2, 0)]);
        b.add("c", "kc", &[unit(2, 1)]);
        assert!(b.remove("a"));
        assert!(!b.remove("a"));
        assert_eq!(b.n(), 1);
        let (mut best, mut at) = (Vec::new(), BTreeMap::new());
        b.scan(&unit(2, 1), &mut best, &mut at, 0.0);
        assert_eq!(best.len(), 1);
        assert!((best[0].1.score - 1.0).abs() < 1e-9);
    }

    #[test]
    fn a_block_reads_back_as_written_and_only_for_its_model() {
        let mut b = Block::new("b3".into(), 3, BLOCK_ROWS);
        b.add("t1", "k1", &[vec![0.6, 0.8, 0.0], unit(3, 2)]);
        b.add("t2", "k2", &[]);
        let bytes = encode_block(&b, "m");
        let back = decode_block("b3", &bytes, "m").unwrap();
        assert_eq!(back.items, b.items);
        assert_eq!(back.vecs, b.vecs);
        assert_eq!(back.scales, b.scales);
        assert_eq!(decode_block("b3", &bytes, "other"), None);
        assert_eq!(decode_block("b3", &bytes[..bytes.len() - 1], "m"), None);
        assert_eq!(decode_block("b3", b"\xff\xff\xff\xff", "m"), None);
        assert_eq!(decode_block("b3", b"", "m"), None);
    }

    #[test]
    fn encodes_as_the_web_does() {
        let mut b = Block::new("b0".into(), 2, BLOCK_ROWS);
        b.add("t", "k", &[vec![1.0, 0.0]]);
        let bytes = encode_block(&b, "m");
        let header = br#"{"v":1,"model":"m","dims":2,"items":[["t","k",1]]}"#;
        let mut want = u32::try_from(header.len()).unwrap().to_le_bytes().to_vec();
        want.extend(header);
        want.resize(want.len() + pad(header.len()), 0);
        want.extend(127.0_f32.to_le_bytes());
        want.extend([127, 0]);
        assert_eq!(bytes, want);
    }

    #[test]
    fn picks_those_that_stand_out() {
        let b = |s: f64| Best { score: s, row: 0 };
        let best = vec![
            ("a".to_owned(), b(0.80)),
            ("b".to_owned(), b(0.60)),
            ("c".to_owned(), b(0.75)),
            ("d".to_owned(), b(0.70)),
        ];
        let r = related(best.clone(), 0.0, 0.3, 0.73, 30);
        assert_eq!(
            r.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(),
            ["a", "c"]
        );
        assert_eq!(related(best, 0.0, 0.3, 0.73, 1).len(), 1);
        assert!(related(Vec::new(), 0.0, 0.3, 0.73, 30).is_empty());
    }
}
