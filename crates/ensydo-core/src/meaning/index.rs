//! Search by meaning's index (`apps/web/src/lib/meaning/index-store.ts`): the vectors of this
//! device's tasks in blocks ([`super::vectors`]), all in memory while the account is open, so a
//! search never touches the disk. Blocks are stored sealed with the device's storage key
//! (`LocalKey::seal_bytes`, table `meaning`, the block's id: `docs/crypto-details.md`, "Search by
//! meaning's index"). The shell keeps the sealed bytes; nothing here does IO.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::local_crypto::{LocalError, LocalKey};
use ensydo_kernel::random::Random;
use serde::{Deserialize, Serialize};

use super::rules;
use super::vectors::{BLOCK_ROWS, Block, decode_block, encode_block, related};

/// `TABLE`: the place the blocks are sealed for.
pub const TABLE: &str = "meaning";

/// `MeaningHit`: a related task, the row it matched by and the key of the texts it was read from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeaningHit {
    /// The task's id.
    pub id: String,
    /// Its score.
    pub score: f64,
    /// Which of its pieces matched ([`super::pieces::task_pieces`]).
    pub row: usize,
    /// [`super::pieces::texts_key`] of the texts its rows were made from.
    pub key: String,
}

/// `MeaningRow`: a stored block, sealed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MeaningRow {
    /// The block's id.
    pub id: String,
    /// Its bytes, sealed.
    pub sealed: Vec<u8>,
}

/// What [`MeaningIndex::flush`] has the shell store.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Flushed {
    /// Blocks to write (in place of what's stored under their id).
    pub put: Vec<MeaningRow>,
    /// Blocks to delete.
    pub drop: Vec<String>,
}

/// A task's vectors to put in the index.
#[derive(Debug, Clone, PartialEq)]
pub struct Put {
    /// The task's id.
    pub id: String,
    /// The key of the texts the vectors were made from.
    pub key: String,
    /// Its vectors, normalized, one per piece in the pieces' order.
    pub vecs: Vec<Vec<f32>>,
}

/// `MeaningIndex`
#[derive(Debug)]
pub struct MeaningIndex {
    model: String,
    dims: usize,
    blocks: Vec<Block>,
    /// Which block holds a task, and what its rows were made from.
    held: BTreeMap<String, (String, String)>,
    dirty: BTreeSet<String>,
    next: u64,
}

impl MeaningIndex {
    /// An empty index for `model`'s vectors of `dims`.
    #[must_use]
    pub fn new(model: &str, dims: usize) -> Self {
        Self {
            model: model.to_owned(),
            dims,
            blocks: Vec::new(),
            held: BTreeMap::new(),
            dirty: BTreeSet::new(),
            next: 0,
        }
    }

    /// `count`: tasks in it.
    #[must_use]
    pub fn count(&self) -> usize {
        self.held.len()
    }

    /// The key of the texts task `id`'s rows were made from, if it has rows.
    #[must_use]
    pub fn key_of(&self, id: &str) -> Option<&str> {
        self.held.get(id).map(|h| h.1.as_str())
    }

    /// `open`: reads the stored blocks; returns the ids of those to delete (another model's,
    /// another key's, damaged): they're made again from the tasks.
    pub fn open(&mut self, key: &LocalKey, rows: &[MeaningRow]) -> Vec<String> {
        let mut drop = Vec::new();
        for row in rows {
            let b = key
                .open_bytes(TABLE, &row.id, &row.sealed)
                .ok()
                .and_then(|plain| decode_block(&row.id, &plain, &self.model))
                .filter(|b| b.dims == self.dims && !self.blocks.iter().any(|x| x.id == b.id));
            let Some(b) = b else {
                drop.push(row.id.clone());
                continue;
            };
            for it in &b.items {
                self.held
                    .insert(it.id.clone(), (b.id.clone(), it.key.clone()));
            }
            if let Some(n) = b.id.strip_prefix('b').and_then(|n| n.parse::<u64>().ok()) {
                self.next = self.next.max(n.saturating_add(1));
            }
            self.blocks.push(b);
        }
        drop
    }

    fn remove(&mut self, id: &str) {
        let Some((block, _)) = self.held.remove(id) else {
            return;
        };
        if let Some(b) = self.blocks.iter_mut().find(|b| b.id == block) {
            b.remove(id);
        }
        self.dirty.insert(block);
    }

    /// `diff`: of `items` (task id and texts key), the tasks whose texts changed or are new.
    /// `prune`: `items` are all the tasks there are, and those not among them are taken out (not
    /// while some aren't read yet: they stay).
    pub fn diff(&mut self, items: &[(String, String)], prune: bool) -> Vec<String> {
        if prune {
            let now: BTreeSet<&str> = items.iter().map(|i| i.0.as_str()).collect();
            let gone: Vec<String> = self
                .held
                .keys()
                .filter(|id| !now.contains(id.as_str()))
                .cloned()
                .collect();
            for id in gone {
                self.remove(&id);
            }
        }
        items
            .iter()
            .filter(|(id, k)| self.key_of(id) != Some(k.as_str()))
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// `prune` alone: takes out every task not in `keep`.
    pub fn keep_only(&mut self, keep: &BTreeSet<String>) {
        let gone: Vec<String> = self
            .held
            .keys()
            .filter(|id| !keep.contains(*id))
            .cloned()
            .collect();
        for id in gone {
            self.remove(&id);
        }
    }

    /// `roomFor`: the first block with room for `rows`, or a new one.
    fn room_for(&mut self, rows: usize) -> usize {
        if let Some(i) = self.blocks.iter().position(|b| b.room() >= rows) {
            return i;
        }
        let id = format!("b{}", self.next);
        self.next = self.next.saturating_add(1);
        self.blocks
            .push(Block::new(id, self.dims, BLOCK_ROWS.max(rows)));
        self.blocks.len().saturating_sub(1)
    }

    /// `put`: tasks' vectors, in place of what they had. Vectors of another length are refused
    /// (the task stays out, and is read again at the next round).
    pub fn put(&mut self, items: &[Put]) {
        for it in items {
            self.remove(&it.id);
            if it.vecs.iter().any(|v| v.len() != self.dims) {
                continue;
            }
            let i = self.room_for(it.vecs.len());
            let Some(b) = self.blocks.get_mut(i) else {
                continue;
            };
            b.add(&it.id, &it.key, &it.vecs);
            self.held
                .insert(it.id.clone(), (b.id.clone(), it.key.clone()));
            self.dirty.insert(b.id.clone());
        }
    }

    /// Whether blocks changed since the last [`MeaningIndex::flush`].
    #[must_use]
    pub fn is_dirty(&self) -> bool {
        !self.dirty.is_empty()
    }

    /// `flush`: the blocks changed since the last flush, sealed, and the ids of those now empty.
    ///
    /// # Errors
    /// When sealing fails (never with a storage key): nothing is flushed, the blocks stay dirty.
    pub fn flush(&mut self, key: &LocalKey, rng: &mut impl Random) -> Result<Flushed, LocalError> {
        let mut out = Flushed::default();
        for id in &self.dirty {
            let Some(b) = self.blocks.iter().find(|b| &b.id == id) else {
                continue;
            };
            if b.n() == 0 {
                out.drop.push(id.clone());
                continue;
            }
            let sealed = key.seal_bytes(rng, TABLE, id, &encode_block(b, &self.model))?;
            out.put.push(MeaningRow {
                id: id.clone(),
                sealed,
            });
        }
        let dropped: BTreeSet<&String> = out.drop.iter().collect();
        self.blocks.retain(|b| !dropped.contains(&b.id));
        self.dirty.clear();
        Ok(out)
    }

    /// `search`: the tasks related to `query` (normalized), best first, [`rules::K`] at most,
    /// picked by [`rules`]. Each hit has the key of the texts its row is one of, to tell whether
    /// the task changed since.
    #[must_use]
    pub fn search(&self, query: &[f32]) -> Vec<MeaningHit> {
        if query.len() != self.dims {
            return Vec::new();
        }
        let (mut best, mut at) = (Vec::new(), BTreeMap::new());
        for b in &self.blocks {
            b.scan(query, &mut best, &mut at, rules::DROP);
        }
        related(best, rules::LIFT, rules::SPREAD, rules::FLOOR, rules::K)
            .into_iter()
            .map(|r| MeaningHit {
                key: self.key_of(&r.id).unwrap_or("").to_owned(),
                id: r.id,
                score: r.score,
                row: r.row,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::sync::random::Stream;

    /// A seeded random source.
    struct Seeded(Stream);

    impl Seeded {
        fn new(n: u8) -> Self {
            Self(Stream::new(&[n; 32]))
        }
    }

    impl Random for Seeded {
        fn fill(&mut self, dest: &mut [u8]) {
            self.0.fill(dest);
        }
    }

    fn unit(dims: usize, at: usize) -> Vec<f32> {
        let mut v = vec![0.0; dims];
        v[at] = 1.0;
        v
    }

    fn put(id: &str, key: &str, vecs: Vec<Vec<f32>>) -> Put {
        Put {
            id: id.into(),
            key: key.into(),
            vecs,
        }
    }

    fn key() -> LocalKey {
        LocalKey::from_stored(&LocalKey::new_stored(&mut Seeded::new(7))).unwrap()
    }

    #[test]
    fn finds_what_was_put_and_tells_what_changed() {
        let mut ix = MeaningIndex::new("m", 4);
        ix.put(&[
            put("a", "k1", vec![unit(4, 0)]),
            put("b", "k2", vec![unit(4, 1)]),
        ]);
        let hits = ix.search(&unit(4, 0));
        assert_eq!(hits[0].id, "a");
        assert_eq!(hits[0].key, "k1");
        let items = [
            ("a".to_owned(), "k1".to_owned()),
            ("b".to_owned(), "k3".to_owned()),
        ];
        assert_eq!(ix.diff(&items, false), ["b"]);
        assert_eq!(ix.diff(&[("c".to_owned(), "k".to_owned())], true), ["c"]);
        assert_eq!(ix.count(), 0);
    }

    #[test]
    fn stores_sealed_and_opens_with_the_same_key_only() {
        let k = key();
        let mut rng = Seeded::new(1);
        let mut ix = MeaningIndex::new("m", 4);
        ix.put(&[put("a", "k1", vec![unit(4, 2), unit(4, 3)])]);
        let f = ix.flush(&k, &mut rng).unwrap();
        assert_eq!(f.put.len(), 1);
        assert!(f.drop.is_empty());
        assert!(!ix.is_dirty());
        // Sealed: the task's id isn't in the stored bytes.
        assert!(!f.put[0].sealed.windows(3).any(|w| w == b"\"a\""));

        let mut back = MeaningIndex::new("m", 4);
        assert!(back.open(&k, &f.put).is_empty());
        assert_eq!(back.search(&unit(4, 3))[0].row, 1);
        // Another key's, another model's or another place's: dropped.
        assert_eq!(MeaningIndex::new("m", 4).open(&key2(), &f.put), ["b0"]);
        assert_eq!(MeaningIndex::new("x", 4).open(&k, &f.put), ["b0"]);
        let moved = MeaningRow {
            id: "b1".into(),
            sealed: f.put[0].sealed.clone(),
        };
        assert_eq!(MeaningIndex::new("m", 4).open(&k, &[moved]), ["b1"]);
    }

    fn key2() -> LocalKey {
        LocalKey::from_stored(&LocalKey::new_stored(&mut Seeded::new(8))).unwrap()
    }

    #[test]
    fn an_emptied_block_is_dropped_and_new_ids_follow_the_stored() {
        let k = key();
        let mut rng = Seeded::new(2);
        let mut ix = MeaningIndex::new("m", 2);
        ix.put(&[put("a", "k", vec![unit(2, 0)])]);
        let f = ix.flush(&k, &mut rng).unwrap();
        let mut back = MeaningIndex::new("m", 2);
        back.open(&k, &f.put);
        back.keep_only(&BTreeSet::new());
        assert_eq!(back.flush(&k, &mut rng).unwrap().drop, ["b0"]);
        back.put(&[put("c", "k", vec![unit(2, 1)])]);
        assert_eq!(back.flush(&k, &mut rng).unwrap().put[0].id, "b1");
    }

    #[test]
    fn refuses_vectors_of_another_length() {
        let mut ix = MeaningIndex::new("m", 2);
        ix.put(&[put("a", "k", vec![vec![1.0, 0.0, 0.0]])]);
        assert_eq!(ix.count(), 0);
        assert!(ix.search(&[1.0]).is_empty());
    }
}
