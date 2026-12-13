//! Three-way text merge, a line-for-line port of node-diff3 4.0.0's `diff3Merge` (MIT) with its
//! default options (`excludeFalseConflicts: true`) and the helpers it needs: `LCS`,
//! `diffIndices` and `diff3MergeRegions`. The output is the same as the JS one for every input.
//!
//! The JS code's pointer-linked candidate chain is an arena of [`Candidate`]s linked by index
//! (`candidates[r] === c` compares indices), and its `Map` of equivalence classes is a
//! `BTreeMap` (its iteration order is never observed; the order in which classes grow past
//! `SMALL_CLASS` is kept in a `Vec`).

use std::collections::BTreeMap;

/// `LCS`'s `SMALL_CLASS`: classes with more entries than this use the segment tree.
const SMALL_CLASS: usize = 16;

/// One block of `diff3Merge`'s result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Block<'s> {
    /// Lines both sides agree on (JS `{ ok }`).
    Ok(Vec<&'s str>),
    /// Lines the sides changed differently (JS `{ conflict: { a, o, b } }`, without the indices).
    Conflict {
        /// The lines of side `a`.
        a: Vec<&'s str>,
        /// The lines of the original.
        o: Vec<&'s str>,
        /// The lines of side `b`.
        b: Vec<&'s str>,
    },
}

/// `usize` to `isize`, saturating.
fn to_isize(n: usize) -> isize {
    isize::try_from(n).unwrap_or(isize::MAX)
}

/// `isize` to `usize`, negative values become 0.
fn to_usize(n: isize) -> usize {
    usize::try_from(n).unwrap_or(0)
}

/// JS `Array.prototype.slice(start, end)` (negative indices count from the end).
fn js_slice<'s>(buffer: &[&'s str], start: isize, end: isize) -> Vec<&'s str> {
    let len = to_isize(buffer.len());
    let resolve = |i: isize| {
        if i < 0 { (len + i).max(0) } else { i.min(len) }
    };
    let (from, to) = (resolve(start), resolve(end));
    if from >= to {
        return Vec::new();
    }
    buffer
        .get(to_usize(from)..to_usize(to))
        .map(<[&str]>::to_vec)
        .unwrap_or_default()
}

/// A node of `LCS`'s candidate chain (JS `{ buffer1index, buffer2index, chain }`).
struct Candidate {
    /// `buffer1index`.
    b1: isize,
    /// `buffer2index`.
    b2: isize,
    /// `chain`: the arena index of the previous node.
    chain: Option<usize>,
}

/// What `LCS` returns: the arena and the index of the last candidate, whose `chain` leads back.
struct Lcs {
    arena: Vec<Candidate>,
    last: usize,
}

impl Lcs {
    /// The candidates from the last back to the prefix's start (JS `for (c = lcs; c !== null; c = c.chain)`).
    fn walk(&self) -> impl Iterator<Item = &Candidate> {
        let mut cur = Some(self.last);
        std::iter::from_fn(move || {
            let c = self.arena.get(cur?)?;
            cur = c.chain;
            Some(c)
        })
    }
}

/// `LCS`'s `taken`, `slotOf` and the segment tree over the large classes' slots (`free`, `size`).
struct Slots {
    taken: Vec<bool>,
    slot_of: Vec<Option<usize>>,
    free: Vec<isize>,
    size: usize,
    slot_count: usize,
}

impl Slots {
    /// `free[k]`, 0 outside the tree.
    fn free_at(&self, k: usize) -> isize {
        self.free.get(k).copied().unwrap_or(0)
    }

    /// `nextFreeSlot`: the first free slot at or after `slot`.
    fn next_free_slot(&self, slot: usize) -> Option<usize> {
        if slot >= self.slot_count {
            return None;
        }
        let mut k = slot + self.size;
        while self.free_at(k) == 0 {
            while k & 1 == 1 {
                k >>= 1;
            }
            if k == 0 {
                return None;
            }
            k += 1;
        }
        while k < self.size {
            k = if self.free_at(2 * k) == 0 {
                2 * k + 1
            } else {
                2 * k
            };
        }
        Some(k - self.size)
    }

    /// `setTaken`.
    fn set_taken(&mut self, j: usize, is_taken: bool) {
        if let Some(t) = self.taken.get_mut(j) {
            *t = is_taken;
        }
        let Some(slot) = self.slot_of.get(j).copied().flatten() else {
            return;
        };
        let delta = if is_taken { -1 } else { 1 };
        let mut k = slot + self.size;
        while k > 0 {
            if let Some(f) = self.free.get_mut(k) {
                *f += delta;
            }
            k >>= 1;
        }
    }

    /// `taken[j]`.
    fn is_taken(&self, j: usize) -> bool {
        self.taken.get(j).copied().unwrap_or(false)
    }
}

/// `LCS`'s `setCandidate(r, c)`: `candidates[r] = c`, keeping `taken` in step.
fn set_candidate(
    candidates: &mut Vec<usize>,
    arena: &[Candidate],
    slots: &mut Slots,
    r: usize,
    c: usize,
) {
    let old = candidates.get(r).copied();
    if old == Some(c) {
        return;
    }
    // `setTaken(-1, …)` (the chain's start, when there's no common prefix) is a no-op in JS: a
    // typed array ignores index -1 and `slotOf[-1]` is undefined.
    if let Some(Ok(j)) = old
        .and_then(|o| arena.get(o))
        .map(|o| usize::try_from(o.b2))
    {
        slots.set_taken(j, false);
    }
    if let Some(Ok(j)) = arena.get(c).map(|c| usize::try_from(c.b2)) {
        slots.set_taken(j, true);
    }
    match candidates.get_mut(r) {
        Some(slot) => *slot = c,
        None => candidates.push(c),
    }
}

/// node-diff3 `LCS(buffer1, buffer2)`.
fn lcs(buffer1: &[&str], buffer2: &[&str]) -> Lcs {
    let mut arena = vec![Candidate {
        b1: -1,
        b2: -1,
        chain: None,
    }];
    let mut prefix_end = 0usize;
    for (p, (x, y)) in buffer1.iter().zip(buffer2.iter()).enumerate() {
        if x != y {
            break;
        }
        arena.push(Candidate {
            b1: to_isize(p),
            b2: to_isize(p),
            chain: Some(prefix_end),
        });
        prefix_end = arena.len() - 1;
    }
    let prefix_length = arena.len() - 1;

    let mut classes: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    let mut large_classes: Vec<&str> = Vec::new();
    for (j, item) in buffer2.iter().enumerate().skip(prefix_length) {
        if let Some(indices) = classes.get_mut(item) {
            indices.push(j);
            if indices.len() == SMALL_CLASS + 1 {
                large_classes.push(item);
            }
        } else {
            classes.insert(item, vec![j]);
        }
    }

    let mut slot_of: Vec<Option<usize>> = vec![None; buffer2.len()];
    let mut slot_start: BTreeMap<&str, usize> = BTreeMap::new();
    let mut slot_count = 0usize;
    for key in &large_classes {
        let Some(indices) = classes.get(key) else {
            continue;
        };
        slot_start.insert(key, slot_count);
        for (k, &j) in indices.iter().enumerate() {
            if let Some(s) = slot_of.get_mut(j) {
                *s = Some(slot_count + k);
            }
        }
        slot_count += indices.len();
    }
    let mut size = 1usize;
    while size < slot_count {
        size <<= 1;
    }
    let mut free = vec![0isize; 2 * size];
    for f in free.iter_mut().skip(size).take(slot_count) {
        *f = 1;
    }
    for k in (1..size).rev() {
        let sum = free.get(2 * k).copied().unwrap_or(0) + free.get(2 * k + 1).copied().unwrap_or(0);
        if let Some(f) = free.get_mut(k) {
            *f = sum;
        }
    }
    let mut slots = Slots {
        taken: vec![false; buffer2.len()],
        slot_of,
        free,
        size,
        slot_count,
    };

    let mut candidates = vec![prefix_end];
    for (i, item) in buffer1.iter().enumerate().skip(prefix_length) {
        let Some(indices) = classes.get(item) else {
            continue;
        };
        let start = if indices.len() > SMALL_CLASS {
            slot_start.get(item).copied()
        } else {
            None
        };
        let mut r = 0usize;
        let Some(&first) = candidates.first() else {
            continue;
        };
        let mut c = first;
        let mut k = 0usize;
        while let Some(after) = candidates
            .get(r)
            .and_then(|&ci| arena.get(ci))
            .map(|cd| cd.b2)
        {
            let mut lo = k;
            let mut hi = indices.len();
            while lo < hi {
                let mid = (lo + hi) / 2;
                let v = indices.get(mid).map_or(isize::MAX, |&x| to_isize(x));
                if v <= after {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            match start {
                None => {
                    while lo < indices.len() && indices.get(lo).is_some_and(|&j| slots.is_taken(j))
                    {
                        lo += 1;
                    }
                    if lo == indices.len() {
                        break;
                    }
                    k = lo;
                }
                Some(st) => {
                    let Some(slot) = slots.next_free_slot(st + lo) else {
                        break;
                    };
                    if slot >= st + indices.len() {
                        break;
                    }
                    k = slot.saturating_sub(st);
                }
            }
            let Some(&j) = indices.get(k) else {
                break;
            };
            let j = to_isize(j);
            lo = r + 1;
            hi = candidates.len();
            while lo < hi {
                let mid = (lo + hi) / 2;
                let b2 = candidates
                    .get(mid)
                    .and_then(|&ci| arena.get(ci))
                    .map_or(isize::MAX, |cd| cd.b2);
                if b2 < j {
                    lo = mid + 1;
                } else {
                    hi = mid;
                }
            }
            let s = lo.saturating_sub(1);
            arena.push(Candidate {
                b1: to_isize(i),
                b2: j,
                chain: candidates.get(s).copied(),
            });
            let new_candidate = arena.len() - 1;
            set_candidate(&mut candidates, &arena, &mut slots, r, c);
            r = s + 1;
            c = new_candidate;
            if r == candidates.len() {
                break;
            }
            k += 1;
        }
        set_candidate(&mut candidates, &arena, &mut slots, r, c);
    }
    let last = candidates.last().copied().unwrap_or(0);
    Lcs { arena, last }
}

/// One mismatch of `diffIndices` (`buffer1: [start, length]`, `buffer2: [start, length]`).
struct DiffHunk {
    b1_start: usize,
    b1_len: usize,
    b2_start: usize,
    b2_len: usize,
}

/// node-diff3 `diffIndices(buffer1, buffer2)` (without the content slices, which
/// `diff3MergeRegions` doesn't read).
fn diff_indices(buffer1: &[&str], buffer2: &[&str]) -> Vec<DiffHunk> {
    let lcs = lcs(buffer1, buffer2);
    let mut result = Vec::new();
    let mut tail1 = to_isize(buffer1.len());
    let mut tail2 = to_isize(buffer2.len());
    for candidate in lcs.walk() {
        let mismatch1 = tail1 - candidate.b1 - 1;
        let mismatch2 = tail2 - candidate.b2 - 1;
        tail1 = candidate.b1;
        tail2 = candidate.b2;
        if mismatch1 != 0 || mismatch2 != 0 {
            result.push(DiffHunk {
                b1_start: to_usize(tail1 + 1),
                b1_len: to_usize(mismatch1),
                b2_start: to_usize(tail2 + 1),
                b2_len: to_usize(mismatch2),
            });
        }
    }
    result.reverse();
    result
}

/// Which side a hunk of `diff3MergeRegions` comes from (`ab`).
#[derive(Clone, Copy)]
enum Side {
    A,
    B,
}

/// `diff3MergeRegions`'s hunk (`ab`, `oStart`, `oLength`, `abStart`, `abLength`).
#[derive(Clone, Copy)]
struct Hunk {
    ab: Side,
    o_start: usize,
    o_length: usize,
    ab_start: usize,
    ab_length: usize,
}

/// A region of `diff3MergeRegions`, with the contents `diff3Merge` reads.
enum Region<'s> {
    /// `stable: true`: `bufferContent`.
    Stable(Vec<&'s str>),
    /// `stable: false`: `aContent`, `oContent`, `bContent`.
    Unstable {
        a: Vec<&'s str>,
        o: Vec<&'s str>,
        b: Vec<&'s str>,
    },
}

/// `diff3MergeRegions`'s `bounds.a` / `bounds.b`: `[abStart min, abEnd max, oStart min, oEnd max]`.
struct Bounds {
    ab_start: isize,
    ab_end: isize,
    o_start: isize,
    o_end: isize,
}

/// `advanceTo(endOffset)` of `diff3MergeRegions`.
fn advance_to<'s>(
    results: &mut Vec<Region<'s>>,
    curr_offset: &mut usize,
    o: &[&'s str],
    end: usize,
) {
    if end > *curr_offset {
        results.push(Region::Stable(js_slice(
            o,
            to_isize(*curr_offset),
            to_isize(end),
        )));
        *curr_offset = end;
    }
}

/// node-diff3 `diff3MergeRegions(a, o, b)`.
fn diff3_merge_regions<'s>(a: &[&'s str], o: &[&'s str], b: &[&'s str]) -> Vec<Region<'s>> {
    let mut hunks: Vec<Hunk> = Vec::new();
    for (side, buffer) in [(Side::A, a), (Side::B, b)] {
        for h in diff_indices(o, buffer) {
            hunks.push(Hunk {
                ab: side,
                o_start: h.b1_start,
                o_length: h.b1_len,
                ab_start: h.b2_start,
                ab_length: h.b2_len,
            });
        }
    }
    hunks.sort_by_key(|x| x.o_start);

    let mut results: Vec<Region<'s>> = Vec::new();
    let mut curr_offset = 0usize;
    let mut hunk_index = 0usize;
    while let Some(&hunk) = hunks.get(hunk_index) {
        hunk_index += 1;
        let region_start = hunk.o_start;
        let mut region_end = hunk.o_start + hunk.o_length;
        let mut region_hunks = vec![hunk];
        advance_to(&mut results, &mut curr_offset, o, region_start);
        while let Some(&next) = hunks.get(hunk_index) {
            if next.o_start > region_end {
                break;
            }
            region_end = region_end.max(next.o_start + next.o_length);
            region_hunks.push(next);
            hunk_index += 1;
        }
        if region_hunks.len() == 1 {
            if hunk.ab_length > 0 {
                let buffer = match hunk.ab {
                    Side::A => a,
                    Side::B => b,
                };
                results.push(Region::Stable(js_slice(
                    buffer,
                    to_isize(hunk.ab_start),
                    to_isize(hunk.ab_start + hunk.ab_length),
                )));
            }
        } else {
            let mut bounds_a = Bounds {
                ab_start: to_isize(a.len()),
                ab_end: -1,
                o_start: to_isize(o.len()),
                o_end: -1,
            };
            let mut bounds_b = Bounds {
                ab_start: to_isize(b.len()),
                ab_end: -1,
                o_start: to_isize(o.len()),
                o_end: -1,
            };
            for rh in &region_hunks {
                let o_start = to_isize(rh.o_start);
                let o_end = o_start + to_isize(rh.o_length);
                let ab_start = to_isize(rh.ab_start);
                let ab_end = ab_start + to_isize(rh.ab_length);
                let bound = match rh.ab {
                    Side::A => &mut bounds_a,
                    Side::B => &mut bounds_b,
                };
                bound.ab_start = ab_start.min(bound.ab_start);
                bound.ab_end = ab_end.max(bound.ab_end);
                bound.o_start = o_start.min(bound.o_start);
                bound.o_end = o_end.max(bound.o_end);
            }
            let rs = to_isize(region_start);
            let re = to_isize(region_end);
            let a_start = bounds_a.ab_start + (rs - bounds_a.o_start);
            let a_end = bounds_a.ab_end + (re - bounds_a.o_end);
            let b_start = bounds_b.ab_start + (rs - bounds_b.o_start);
            let b_end = bounds_b.ab_end + (re - bounds_b.o_end);
            results.push(Region::Unstable {
                a: js_slice(a, a_start, a_end),
                o: js_slice(o, rs, re),
                b: js_slice(b, b_start, b_end),
            });
        }
        curr_offset = region_end;
    }
    advance_to(&mut results, &mut curr_offset, o, o.len());
    results
}

/// node-diff3 `diff3Merge(a, o, b)` with default options (`excludeFalseConflicts: true`, inputs
/// already split into lines): merges `a` and `b`, two edits of `o`, into clean blocks and
/// conflicts.
pub fn diff3_merge<'s>(a: &[&'s str], o: &[&'s str], b: &[&'s str]) -> Vec<Block<'s>> {
    let mut results = Vec::new();
    let mut ok_buffer: Vec<&'s str> = Vec::new();
    for region in diff3_merge_regions(a, o, b) {
        match region {
            Region::Stable(content) => ok_buffer.extend(content),
            Region::Unstable { a, o, b } => {
                if a == b {
                    ok_buffer.extend(a);
                } else {
                    if !ok_buffer.is_empty() {
                        results.push(Block::Ok(std::mem::take(&mut ok_buffer)));
                    }
                    results.push(Block::Conflict { a, o, b });
                }
            }
        }
    }
    if !ok_buffer.is_empty() {
        results.push(Block::Ok(ok_buffer));
    }
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chars(s: &str) -> Vec<&str> {
        s.split("").filter(|c| !c.is_empty()).collect()
    }

    fn ok(s: &str) -> Block<'_> {
        Block::Ok(chars(s))
    }

    fn conflict<'s>(a: &'s str, o: &'s str, b: &'s str) -> Block<'s> {
        Block::Conflict {
            a: chars(a),
            o: chars(o),
            b: chars(b),
        }
    }

    fn merge<'s>(a: &'s str, o: &'s str, b: &'s str) -> Vec<Block<'s>> {
        diff3_merge(&chars(a), &chars(o), &chars(b))
    }

    #[test]
    fn identical_inputs() {
        assert_eq!(merge("abc", "abc", "abc"), vec![ok("abc")]);
    }

    #[test]
    fn one_side_changed() {
        assert_eq!(merge("abXc", "abc", "abc"), vec![ok("abXc")]);
        assert_eq!(merge("abc", "abc", "aYbc"), vec![ok("aYbc")]);
    }

    #[test]
    fn both_sides_change_different_lines() {
        assert_eq!(merge("Xbc", "abc", "abZ"), vec![ok("XbZ")]);
    }

    #[test]
    fn same_line_changed_differently_conflicts() {
        assert_eq!(
            merge("aXc", "abc", "aYc"),
            vec![ok("a"), conflict("X", "b", "Y"), ok("c")]
        );
    }

    #[test]
    fn false_conflict_is_ok() {
        assert_eq!(merge("aXc", "abc", "aXc"), vec![ok("aXc")]);
    }

    #[test]
    fn insertions_at_start_and_end() {
        assert_eq!(merge("Sabc", "abc", "abcE"), vec![ok("SabcE")]);
        assert_eq!(merge("", "", "ab"), vec![ok("ab")]);
    }

    #[test]
    fn deletions() {
        assert_eq!(
            merge("ac", "abcd", "abd"),
            vec![ok("a"), conflict("c", "bcd", "bd")]
        );
        assert_eq!(merge("", "ab", "abc"), vec![conflict("", "ab", "abc")]);
    }

    #[test]
    fn large_class_on_one_side() {
        let a = format!("h{}xt", "q".repeat(22));
        let expected = format!("h{}xtz", "q".repeat(22));
        assert_eq!(merge(&a, "hqqxt", "hqqxtz"), vec![ok(&expected)]);
    }

    #[test]
    fn large_classes_with_conflicts() {
        let o = format!("{}mrre", "r".repeat(20));
        let a = format!("{}me", "r".repeat(18));
        let b = format!("{}mrrQ", "r".repeat(21));
        assert_eq!(
            merge(&a, &o, &b),
            vec![
                ok(&"r".repeat(18)),
                conflict("", "rr", "rrr"),
                ok("m"),
                conflict("e", "rre", "rrQ"),
            ]
        );
        let a = format!("{}kr", "r".repeat(25));
        assert_eq!(
            merge(&a, "rkrrr", "rrkjrr"),
            vec![
                ok("r"),
                conflict("", "k", "rkj"),
                ok("rr"),
                conflict(&format!("{}kr", "r".repeat(22)), "r", ""),
            ]
        );
    }
}
