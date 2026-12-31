//! Three-way text merge. [`apply_change`] is the one the apps use, for typed saves and for what
//! sync receives; it finds the common lines as [`diff3_merge`] does, a line-for-line port of
//! node-diff3 4.0.0's `diff3Merge` (MIT) with its default options (`excludeFalseConflicts: true`)
//! and the helpers it needs: `LCS`, `diffIndices` and `diff3MergeRegions`. The output is the same
//! as the JS one for every input whose comparison stays within [`MAX_CANDIDATES`].
//!
//! `LCS` keeps a candidate per pair of equal lines it tries, which grows with the square of a
//! repetitive text's length. Past [`MAX_CANDIDATES`] the two texts are compared by their fewest
//! edits instead ([`few_edits`]), and past that one's bounds too, everything between their common
//! start and end counts as one change. The bounds count work, never time: every device merges the
//! same versions into the same text.
//!
//! The JS code's pointer-linked candidate chain is an arena of [`Candidate`]s linked by index
//! (`candidates[r] === c` compares indices), and its `Map` of equivalence classes is a
//! `BTreeMap` (its iteration order is never observed; the order in which classes grow past
//! `SMALL_CLASS` is kept in a `Vec`).

use std::collections::BTreeMap;

/// `LCS`'s `SMALL_CLASS`: classes with more entries than this use the segment tree.
const SMALL_CLASS: usize = 16;

/// The most candidates `LCS` may make: more than a checklist of 12,000 lines takes with every
/// other line of its middle rewritten. In WASM they take 64 MB (16 bytes each).
const MAX_CANDIDATES: usize = 4_000_000;
/// The most lines [`few_edits`] may find added and removed, together.
const MAX_EDITS: usize = 1_000;
/// The most lines [`few_edits`] may step over.
const MAX_STEPS: usize = 50_000_000;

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

/// The lines two texts have in common, in their order; none where finding them takes too long.
pub fn common_lines<'s>(a: &[&'s str], b: &[&str]) -> Vec<&'s str> {
    let places = common_places(a, b).into_iter();
    places.filter_map(|i| a.get(i).copied()).collect()
}

/// Where in `a` the lines are that it has in common with `b` ([`common_lines`]).
pub(crate) fn common_places(a: &[&str], b: &[&str]) -> Vec<usize> {
    let Some(found) = lcs(a, b, MAX_CANDIDATES) else {
        return Vec::new();
    };
    let mut places: Vec<usize> = found
        .walk()
        .filter_map(|c| usize::try_from(c.b1).ok())
        .collect();
    places.reverse();
    places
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

/// node-diff3 `LCS(buffer1, buffer2)`; `None` when it would take more than `most` candidates.
fn lcs(buffer1: &[&str], buffer2: &[&str], most: usize) -> Option<Lcs> {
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
    let most = most.saturating_add(arena.len());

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
            if arena.len() >= most {
                return None;
            }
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
    Some(Lcs { arena, last })
}

/// A pair of equal lines: their indices in both texts.
type Pair = (isize, isize);

/// The pairs of lines `diffIndices` keeps, from the last back to the start's `(-1, -1)`: `LCS`'s,
/// or for texts too repetitive for it [`by_few_edits`]'s.
fn matches(buffer1: &[&str], buffer2: &[&str]) -> Vec<Pair> {
    match lcs(buffer1, buffer2, MAX_CANDIDATES) {
        Some(lcs) => lcs.walk().map(|c| (c.b1, c.b2)).collect(),
        None => by_few_edits(buffer1, buffer2),
    }
}

/// [`matches`], unless it gave up a written line for an empty one: then those of the written lines
/// first, and of the empty ones between them. Where a line and the empty one beside it changed
/// places, the empty one was moved; else the line would be taken out and written anew, and what
/// the other side made of it would be there besides it.
fn written_matches<'s>(buffer1: &[&'s str], buffer2: &[&'s str]) -> Vec<Pair> {
    let written = |buffer: &[&'s str]| -> (Vec<usize>, Vec<&'s str>) {
        let lines = buffer.iter().copied().enumerate();
        lines.filter(|(_, l)| !blank(l)).unzip()
    };
    let ((at1, lines1), (at2, lines2)) = (written(buffer1), written(buffer2));
    let all = matches(buffer1, buffer2);
    let own = matches(&lines1, &lines2);
    let kept = all.iter().filter(|(i, _)| {
        let line = usize::try_from(*i).ok().and_then(|i| buffer1.get(i));
        line.is_some_and(|l| !blank(l))
    });
    // (`own` has the start's pair too.)
    if kept.count() + 1 >= own.len() {
        return all;
    }
    let (mut end1, mut end2) = (buffer1.len(), buffer2.len());
    let mut out = Vec::new();
    for (i, j) in own {
        // The start's `(-1, -1)` stays that.
        let at = |i: isize, at: &[usize]| usize::try_from(i).ok().and_then(|i| at.get(i)).copied();
        let (x, y) = (at(i, &at1), at(j, &at2));
        let (from1, from2) = (x.map_or(0, |x| x + 1), y.map_or(0, |y| y + 1));
        let between = matches(
            buffer1.get(from1..end1).unwrap_or_default(),
            buffer2.get(from2..end2).unwrap_or_default(),
        );
        let between = between.into_iter().filter(|&(i, _)| i >= 0);
        out.extend(between.map(|(i, j)| (to_isize(from1) + i, to_isize(from2) + j)));
        out.push((x.map_or(-1, to_isize), y.map_or(-1, to_isize)));
        (end1, end2) = (x.unwrap_or(0), y.unwrap_or(0));
    }
    out
}

/// The common start and end of two texts, and between them [`few_edits`]' pairs, or none when
/// there are too many edits. In [`matches`]' order.
fn by_few_edits<'s>(buffer1: &[&'s str], buffer2: &[&'s str]) -> Vec<Pair> {
    let same = |(x, y): &(&&'s str, &&'s str)| x == y;
    let start = buffer1.iter().zip(buffer2).take_while(same).count();
    let (rest1, rest2) = (
        buffer1.get(start..).unwrap_or_default(),
        buffer2.get(start..).unwrap_or_default(),
    );
    let end = rest1
        .iter()
        .rev()
        .zip(rest2.iter().rev())
        .take_while(same)
        .count();
    let (len1, len2) = (rest1.len() - end, rest2.len() - end);
    // Lines as numbers: comparing them costs the same however long they are.
    let mut numbers: BTreeMap<&str, usize> = BTreeMap::new();
    let mut numbered = |lines: &[&'s str], len: usize| -> Vec<usize> {
        lines
            .iter()
            .take(len)
            .map(|line| {
                let next = numbers.len();
                *numbers.entry(line).or_insert(next)
            })
            .collect()
    };
    let (middle1, middle2) = (numbered(rest1, len1), numbered(rest2, len2));
    let middle = few_edits(&middle1, &middle2, MAX_EDITS, MAX_STEPS).unwrap_or_default();

    let at = |i: usize| to_isize(start + i);
    let mut out: Vec<Pair> = (0..end)
        .rev()
        .map(|i| (at(len1 + i), at(len2 + i)))
        .collect();
    out.extend(middle.iter().map(|&(x, y)| (at(x), at(y))));
    out.extend((0..start).rev().map(|i| (to_isize(i), to_isize(i))));
    out.push((-1, -1));
    out
}

/// The pairs of lines that the fewest edits from `a` to `b` keep (Myers' O(ND) difference
/// algorithm), from the last back; `None` when it would take more than `most_edits` lines added
/// and removed, or more than `most_steps` lines and diagonals visited.
fn few_edits(
    a: &[usize],
    b: &[usize],
    most_edits: usize,
    most_steps: usize,
) -> Option<Vec<(usize, usize)>> {
    // `rows[d][removed]`: how many lines of `a` are passed at most with `d` edits, `removed` of
    // them lines of `a` taken out (the others lines of `b` put in); `None` past either's end.
    let mut rows: Vec<Vec<Option<usize>>> = Vec::new();
    // How many lines of `b` are passed where `x` of `a` are.
    let passed = |x: usize, d: usize, removed: usize| (x + d).checked_sub(2 * removed);
    // Where the last of `d` edits leads, and whether it took a line of `a` out.
    let edit = |row: &[Option<usize>], d: usize, removed: usize| -> Option<(usize, bool)> {
        let put_in = row.get(removed).copied().flatten().map(|x| (x, false));
        let taken_out = removed
            .checked_sub(1)
            .and_then(|r| row.get(r).copied().flatten())
            .map(|x| (x + 1, true));
        [put_in, taken_out]
            .into_iter()
            .flatten()
            .filter(|&(x, _)| x <= a.len() && passed(x, d, removed).is_some_and(|y| y <= b.len()))
            .max()
    };
    let mut steps = 0usize;
    let mut found = None;
    'edits: for d in 0..=most_edits {
        let mut row = Vec::with_capacity(d + 1);
        for removed in 0..=d {
            steps += 1;
            let start = match rows.last() {
                None => Some(0),
                Some(before) => edit(before, d, removed).map(|(x, _)| x),
            };
            let end = start.and_then(|start| {
                let y = passed(start, d, removed)?;
                let (rest_a, rest_b) = (a.get(start..)?, b.get(y..)?);
                let same = rest_a.iter().zip(rest_b).take_while(|(x, y)| x == y);
                let same = same.count();
                steps += same;
                Some((start + same, y + same))
            });
            row.push(end.map(|(x, _)| x));
            if end == Some((a.len(), b.len())) {
                rows.push(row);
                found = Some((d, removed));
                break 'edits;
            }
            if steps > most_steps {
                return None;
            }
        }
        rows.push(row);
    }
    // Back from the end: the equal lines after each edit.
    let (mut d, mut removed) = found?;
    let mut x = a.len();
    let mut pairs = Vec::new();
    loop {
        let last = d.checked_sub(1).and_then(|before| rows.get(before));
        let (start, took_out) = match last {
            None => (0, false),
            Some(before) => edit(before, d, removed)?,
        };
        for x in (start..x).rev() {
            pairs.push((x, passed(x, d, removed)?));
        }
        if d == 0 {
            return Some(pairs);
        }
        d -= 1;
        x = start - usize::from(took_out);
        removed -= usize::from(took_out);
    }
}

/// One mismatch of `diffIndices` (`buffer1: [start, length]`, `buffer2: [start, length]`).
#[derive(Clone, Copy)]
struct DiffHunk {
    b1_start: usize,
    b1_len: usize,
    b2_start: usize,
    b2_len: usize,
}

/// node-diff3 `diffIndices(buffer1, buffer2)` (without the content slices, which
/// `diff3MergeRegions` doesn't read).
fn diff_indices(buffer1: &[&str], buffer2: &[&str]) -> Vec<DiffHunk> {
    hunks_between(buffer1, buffer2, matches(buffer1, buffer2))
}

/// What's between the pairs of equal lines `same`, in [`matches`]' order.
fn hunks_between(buffer1: &[&str], buffer2: &[&str], same: Vec<Pair>) -> Vec<DiffHunk> {
    let mut result = Vec::new();
    let mut tail1 = to_isize(buffer1.len());
    let mut tail2 = to_isize(buffer2.len());
    for (b1, b2) in same {
        let mismatch1 = tail1 - b1 - 1;
        let mismatch2 = tail2 - b2 - 1;
        tail1 = b1;
        tail2 = b2;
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
#[derive(Clone, Copy, PartialEq, Eq)]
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
    crate::sorted::sort_shared(&mut hunks, |a, b| a.o_start.cmp(&b.o_start));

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

/// What the change from `o` to `b` makes of `a`, itself made from `o` (of a typed save: with `b`'s
/// earlier changes in it); and in how many places both wrote something else for the same lines. Unlike in
/// [`diff3_merge`], changes that only touch (a line written below the one the other side is
/// changing) are two changes, not one of both sides. Where both changed the same lines, what
/// either took out is gone, and of what they wrote one side's is enough when it has all of the
/// other's; else both are there.
#[must_use]
pub fn apply_change<'s>(a: &[&'s str], o: &[&'s str], b: &[&'s str]) -> (Vec<&'s str>, usize) {
    let change = |to: &[&'s str]| hunks_between(o, to, written_matches(o, to));
    let (of_a, of_b) = (change(a), change(b));
    let mut hunks: Vec<(Side, DiffHunk)> = Vec::new();
    for (side, buffer, own, other) in [(Side::A, a, &of_a, &of_b), (Side::B, b, &of_b, &of_a)] {
        hunks
            .extend((0..own.len()).filter_map(|i| Some((side, beside(i, own, other, buffer, o)?))));
    }
    // (Of two at one place, a line put in before it goes first.)
    crate::sorted::sort_shared(&mut hunks, |(_, x), (_, y)| {
        (x.b1_start, x.b1_len > 0).cmp(&(y.b1_start, y.b1_len > 0))
    });
    let written = |side: Side, h: &DiffHunk| {
        let buffer = match side {
            Side::A => a,
            Side::B => b,
        };
        buffer
            .get(h.b2_start..h.b2_start + h.b2_len)
            .unwrap_or_default()
    };
    let mut out: Vec<&'s str> = Vec::new();
    // An empty line that's there again once a line follows it.
    let mut gap: Option<&&'s str> = None;
    let mut once: Option<BTreeMap<&str, bool>> = None;
    let (mut at, mut clashes) = (0usize, 0usize);
    let mut hunks = hunks.into_iter().peekable();
    while let Some((side, hunk)) = hunks.next() {
        let start = hunk.b1_start;
        let mut end = start + hunk.b1_len;
        let mut region = vec![(side, hunk)];
        while let Some(next) = hunks.next_if(|(_, h)| {
            h.b1_start < end || (h.b1_start == end && start == end && h.b1_len == 0)
        }) {
            end = end.max(next.1.b1_start + next.1.b1_len);
            region.push(next);
        }
        put(&mut out, &mut gap, o.get(at..start).unwrap_or_default());
        at = end;
        // Every line of the region was taken out or changed by one side at least: what's left of
        // it is what they wrote.
        let of = |side: Side| -> Vec<&'s str> {
            let own = region.iter().filter(|(s, _)| *s == side);
            own.flat_map(|(s, h)| written(*s, h)).copied().collect()
        };
        let (theirs, mine) = (of(Side::A), of(Side::B));
        if theirs.is_empty() != mine.is_empty() {
            // Taken out by one side, written in by the other: what's written stays a paragraph of
            // its own, with the empty line around it that went with the rest.
            let wrote = if mine.is_empty() { Side::A } else { Side::B };
            let own: Vec<&DiffHunk> = region
                .iter()
                .filter_map(|(side, h)| (*side == wrote).then_some(h))
                .collect();
            let mut from = start;
            for (i, h) in own.iter().enumerate() {
                let to = own.get(i + 1).map_or(end, |next| next.b1_start);
                let after = h.b1_start + h.b1_len;
                if h.b2_len > 0 {
                    let above = (from..h.b1_start).next_back().and_then(|i| o.get(i));
                    gap = gap.or(above.filter(|l| blank(l)));
                    put(&mut out, &mut gap, written(wrote, h));
                    let below = (after..to).next().and_then(|i| o.get(i));
                    gap = below.filter(|l| blank(l));
                }
                from = after;
            }
        } else if has_all(&theirs, &mine) {
            put(&mut out, &mut gap, &theirs);
        } else if has_all(&mine, &theirs) {
            put(&mut out, &mut gap, &mine);
        } else {
            clashes += 1;
            // What each side wrote first, when that's at the same place.
            let first = region
                .first()
                .map(|(s, h)| (*s, h.b1_start, written(*s, h)));
            let mut others = first.and_then(|(side, at, lines)| {
                let i = region.iter().position(|(s, _)| *s != side)?;
                let (s, h) = region.get(i)?;
                let once = once.get_or_insert_with(|| once_in_each([a, o, b]));
                (h.b1_start == at).then(|| (i, moved_here(lines, written(*s, h), once)))
            });
            for (i, (s, h)) in region.iter().enumerate() {
                let lines = written(*s, h);
                if let Some((at, moved)) = others.filter(|_| i == 0) {
                    let again = region.get(at).map_or(&[][..], |(s, h)| written(*s, h));
                    let again = again.get(..moved).unwrap_or_default();
                    put(&mut out, &mut gap, &with_gaps(lines, again));
                    continue;
                }
                let moved = others.take_if(|(at, _)| *at == i).map_or(0, |(_, n)| n);
                put(&mut out, &mut gap, lines.get(moved..).unwrap_or_default());
            }
        }
    }
    put(&mut out, &mut gap, o.get(at..).unwrap_or_default());
    (out, clashes)
}

/// Every written line of the three texts, and whether each of them has it exactly once.
fn once_in_each<'s>(texts: [&[&'s str]; 3]) -> BTreeMap<&'s str, bool> {
    let mut times: BTreeMap<&str, [usize; 3]> = BTreeMap::new();
    for (i, text) in texts.iter().enumerate() {
        for line in text.iter().filter(|line| !blank(line)) {
            if let Some(n) = times.entry(line).or_default().get_mut(i) {
                *n += 1;
            }
        }
    }
    let once = times.into_iter().map(|(line, n)| (line, n == [1; 3]));
    once.collect()
}

/// How many of `second`'s first lines both sides moved here: they're the first of `first` too, and
/// the base and both sides have each exactly once. Both wrote them at the same place, so one of
/// them is enough, and nobody wrote them twice. (Empty lines between them don't matter.)
fn moved_here(first: &[&str], second: &[&str], once: &BTreeMap<&str, bool>) -> usize {
    let mut above = first.iter().filter(|line| !blank(line));
    let mut moved = 0;
    for (i, line) in second.iter().enumerate().filter(|(_, line)| !blank(line)) {
        if above.next() != Some(line) || once.get(line) != Some(&true) {
            break;
        }
        moved = i + 1;
    }
    moved
}

/// `lines`, whose first written ones are those of `again`, with the empty lines `again` has before
/// one of them where it has more: they were written too, and only `lines` is kept of the two.
fn with_gaps<'s>(lines: &[&'s str], again: &[&'s str]) -> Vec<&'s str> {
    let gap = |of: &[&str]| of.iter().take_while(|line| blank(line)).count();
    let (mut lines, mut again) = (lines, again);
    let mut out = Vec::new();
    while !again.is_empty() {
        let (own, other) = (gap(lines), gap(again));
        let gaps = if other > own {
            again.get(..other)
        } else {
            lines.get(..own)
        };
        out.extend(gaps.unwrap_or_default());
        out.extend(lines.get(own));
        lines = lines.get(own + 1..).unwrap_or_default();
        again = again.get(other + 1..).unwrap_or_default();
    }
    out.extend(lines);
    out
}

/// Adds `lines` to `out`, with the empty line `gap` before them if they'd run together without it.
fn put<'s>(out: &mut Vec<&'s str>, gap: &mut Option<&&'s str>, lines: &[&'s str]) {
    let Some(first) = lines.first() else { return };
    let apart = gap.take();
    if !blank(first) && out.last().is_some_and(|l| !blank(l)) {
        out.extend(apart);
    }
    out.extend(lines);
}

fn blank(line: &str) -> bool {
    line.trim().is_empty()
}

/// `own[i]`, moved out of the change of the other side it's in the middle of, when it's lines put
/// in that can be said to be put in elsewhere: a paragraph written below another is as much the
/// empty line and the paragraph as the paragraph and the empty line below it.
fn beside(
    i: usize,
    own: &[DiffHunk],
    other: &[DiffHunk],
    buffer: &[&str],
    o: &[&str],
) -> Option<DiffHunk> {
    let hunk = *own.get(i)?;
    let within = |h: &&DiffHunk| {
        h.b1_start < hunk.b1_start && hunk.b1_start < h.b1_start + h.b1_len && hunk.b1_len == 0
    };
    let Some(around) = other.iter().find(within) else {
        return Some(hunk);
    };
    let before = i.checked_sub(1).and_then(|i| own.get(i));
    let first = before.map_or(0, |h| h.b1_start + h.b1_len);
    let last = own.get(i + 1).map_or(o.len(), |h| h.b1_start);
    let mut up = hunk;
    while up.b1_start > first.max(around.b1_start)
        && o.get(up.b1_start - 1) == buffer.get(up.b2_start + up.b2_len - 1)
    {
        up.b1_start -= 1;
        up.b2_start -= 1;
    }
    let end = around.b1_start + around.b1_len;
    let mut down = hunk;
    while up.b1_start > around.b1_start
        && down.b1_start < last.min(end)
        && o.get(down.b1_start) == buffer.get(down.b2_start)
    {
        down.b1_start += 1;
        down.b2_start += 1;
    }
    Some(if down.b1_start == end { down } else { up })
}

/// Whether `lines` has all of `part`, in its order, and `part` has more than empty lines (nothing
/// at all is part of anything).
fn has_all(lines: &[&str], part: &[&str]) -> bool {
    let mut left = lines.iter();
    (part.is_empty() || part.iter().any(|l| !l.trim().is_empty()))
        && part.iter().all(|p| left.any(|l| l == p))
}

/// One Markdown checkbox line (`/^\s*[-*+]\s+\[([ xX])\][ \t]?(.*)$/`): (ticked, text).
#[must_use]
pub fn checkbox(line: &str) -> Option<(bool, &str)> {
    // JS's `.` stops at these and `$` has no `m` flag: such a line is no box on the web.
    if line.contains(['\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    let rest = line.trim_start();
    let rest = rest.strip_prefix(['-', '*', '+'])?;
    let after = rest.trim_start();
    if after.len() == rest.len() {
        return None;
    }
    let mut chars = after.strip_prefix('[')?.chars();
    let done = match chars.next()? {
        ' ' => false,
        'x' | 'X' => true,
        _ => return None,
    };
    let rest = chars.as_str().strip_prefix(']')?;
    let rest = rest.strip_prefix([' ', '\t']).unwrap_or(rest);
    Some((done, rest))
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
    fn the_lines_two_texts_share() {
        let both = |a: &str, b: &str| common_lines(&chars(a), &chars(b)).concat();
        assert_eq!(both("abcd", "axcd"), "acd");
        assert_eq!(both("abc", "abc"), "abc");
        assert_eq!(both("ab", "xy"), "");
        assert_eq!(both("", "ab"), "");
    }

    #[test]
    fn a_change_applied_to_a_text_that_changed_too() {
        let apply = |a: &str, o: &str, b: &str| {
            let (lines, clashes) = apply_change(&chars(a), &chars(o), &chars(b));
            (lines.concat(), clashes)
        };
        let one = |s: &str| (s.to_owned(), 0);
        // Nothing changed on one side.
        assert_eq!(apply("abc", "abc", "aXc"), one("aXc"));
        assert_eq!(apply("aXc", "abc", "abc"), one("aXc"));
        // A line written right above or below the one being changed.
        assert_eq!(apply("aYb", "ab", "aX"), one("aYX"));
        assert_eq!(apply("abY", "ab", "aX"), one("aXY"));
        assert_eq!(apply("Xb", "ab", "aY"), one("XY"));
        // The same change twice.
        assert_eq!(apply("aYX", "ab", "aX"), one("aYX"));
        assert_eq!(apply("abX", "ab", "abX"), one("abX"));
        assert_eq!(apply("abXY", "ab", "abX"), one("abXY"));
        // The same line, or two lines at the same place.
        assert_eq!(apply("aY", "ab", "aX"), ("aYX".to_owned(), 1));
        assert_eq!(apply("abY", "ab", "abX"), ("abYX".to_owned(), 1));
        // Changed there, deleted here, and the other way round.
        assert_eq!(apply("aYc", "abc", "ac"), one("aYc"));
        assert_eq!(apply("ac", "abc", "aYc"), one("aYc"));
        assert_eq!(apply("", "ab", ""), one(""));
        // Several lines changed or deleted on one side, one of them on the other: nothing that was
        // taken out is back.
        assert_eq!(apply("a", "abc", "abX"), one("aX"));
        assert_eq!(apply("abX", "abc", "a"), one("aX"));
        assert_eq!(apply("aYZ", "abc", "abX"), ("aYZX".to_owned(), 1));
        // A paragraph (- is the empty line) written at the end, while the last one is deleted, or
        // joined with the one above it, and while the first one is deleted.
        assert_eq!(apply("a-T-m", "a-m", "a"), one("a-T"));
        assert_eq!(apply("a-T-m", "a-m", "X"), ("X-T".to_owned(), 1));
        assert_eq!(apply("a-T-m", "a-m", "m"), one("T-m"));
        assert_eq!(apply("a", "a-m", "a-T-m"), one("a-T"));
    }

    #[test]
    fn a_line_that_changed_places_with_the_empty_one_beside_it_is_the_same_line() {
        // (- is an empty line.)
        let lines = |s: &'static str| -> Vec<&str> {
            chars(s)
                .into_iter()
                .map(|l| if l == "-" { "" } else { l })
                .collect()
        };
        for (moved, o, changed, both) in [
            // Typed on there, or taken out: not there as it was besides.
            ("-l", "l-", "X-", "-X"),
            ("l-", "-l", "-X", "X-"),
            ("-l", "l-", "-", "-"),
            ("a-l-b", "al--b", "aX--b", "a-X-b"),
        ] {
            for (a, b) in [(moved, changed), (changed, moved)] {
                let (got, clashes) = apply_change(&lines(a), &lines(o), &lines(b));
                assert_eq!((got, clashes), (lines(both), 0), "{o}: {a}, {b}");
            }
        }
    }

    /// `o` with lines and empty lines taken out and put in; `own` names the new lines.
    fn edited(o: &[String], own: &str, below: &mut impl FnMut(usize) -> usize) -> Vec<String> {
        let mut out = o.to_vec();
        for n in 0..=below(6) {
            let at = below(out.len() + 1);
            match below(4) {
                0 => out.insert(at, String::new()),
                1 => out.insert(at, format!("{own}{n}")),
                _ if at < out.len() => drop(out.remove(at)),
                _ => {}
            }
        }
        out
    }

    #[test]
    fn every_line_written_is_there_once_and_none_that_was_taken_out() {
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let mut below = |n: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            usize::try_from(state % u64::try_from(n).unwrap()).unwrap()
        };
        for _ in 0..20_000 {
            let len = below(10);
            let o: Vec<String> = (0..len)
                .map(|i| {
                    if below(2) == 0 {
                        String::new()
                    } else {
                        format!("o{i}")
                    }
                })
                .collect();
            let (a, b) = (edited(&o, "a", &mut below), edited(&o, "b", &mut below));
            let [a, o, b] =
                [&a, &o, &b].map(|s| s.iter().map(String::as_str).collect::<Vec<&str>>());
            let mut want: Vec<&str> = [&a, &b]
                .into_iter()
                .flatten()
                .copied()
                .filter(|l| !blank(l) && o.contains(l) == (a.contains(l) && b.contains(l)))
                .collect();
            want.sort_unstable();
            want.dedup();
            let (mut got, _) = apply_change(&a, &o, &b);
            got.retain(|l| !blank(l));
            got.sort_unstable();
            assert_eq!(got, want, "{o:?}: {a:?}, {b:?}");
        }
    }

    #[test]
    fn a_paragraph_written_in_stays_one_when_the_other_side_takes_it_out() {
        // (- is an empty line.)
        let lines = |s: &'static str| -> Vec<&str> {
            chars(s)
                .into_iter()
                .map(|l| if l == "-" { "" } else { l })
                .collect()
        };
        for (gone, o, written, both) in [
            ("m-e", "m-f-e", "m-X-e", "m-X-e"),
            ("m", "m-e", "m-X", "m-X"),
            ("e", "f-e", "X-e", "X-e"),
            // Of two that went, the one or the other
            ("m-e", "m-f-g-e", "m-f-X-e", "m-X-e"),
            ("m-e", "m-f-g-e", "m-X-g-e", "m-X-e"),
            ("m", "m-f-g", "m-f-X", "m-X"),
            // Another paragraph written in: nothing to put back
            ("m-e", "m-f-e", "Y-f-e", "Y-e"),
            // Nothing below it any more, or an empty line there already
            ("A-g", "f-m-g", "m", "A"),
            ("A-g-B", "f-m-g", "m", "A-B"),
            // Two written in
            ("m-e", "m-f-g-e", "m-X-Y-e", "m-X-Y-e"),
            ("", "f-g", "X-Y", "X-Y"),
            // Lines of one paragraph
            ("me", "mfe", "mXe", "mXe"),
        ] {
            for (a, b) in [(gone, written), (written, gone)] {
                let (got, clashes) = apply_change(&lines(a), &lines(o), &lines(b));
                assert_eq!((got, clashes), (lines(both), 0), "{o}: {a}, {b}");
            }
        }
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

    /// Texts of `len` lines of a few different ones, from a fixed sequence of numbers.
    fn texts(rounds: usize) -> Vec<Vec<usize>> {
        let mut n = 7usize;
        let mut next = |below: usize| {
            n = n.wrapping_mul(48_271) % 2_147_483_647;
            n % below
        };
        (0..rounds)
            .map(|_| {
                let (len, lines) = (next(14), 1 + next(4));
                (0..len).map(|_| next(lines)).collect()
            })
            .collect()
    }

    /// The length of the longest common subsequence, by the textbook's table.
    fn longest(a: &[usize], b: &[usize]) -> usize {
        let mut row = vec![0; b.len() + 1];
        for x in a {
            let mut diagonal = 0;
            for (j, y) in b.iter().enumerate() {
                let above = row[j + 1];
                row[j + 1] = if x == y {
                    diagonal + 1
                } else {
                    above.max(row[j])
                };
                diagonal = above;
            }
        }
        row[b.len()]
    }

    #[test]
    fn few_edits_keep_the_most_lines_there_are() {
        let texts = texts(2_000);
        for (a, b) in texts.iter().zip(texts.iter().skip(1)) {
            let mut pairs = few_edits(a, b, 100, 10_000).unwrap();
            assert_eq!(pairs.len(), longest(a, b), "{a:?} {b:?}");
            assert!(pairs.iter().all(|&(x, y)| a[x] == b[y]));
            pairs.reverse();
            assert!(pairs.windows(2).all(|p| p[0].0 < p[1].0 && p[0].1 < p[1].1));
        }
    }

    #[test]
    fn few_edits_stop_at_their_bounds() {
        let (a, b) = ([1, 2, 3, 4, 5], [1, 9, 3, 4, 8]);
        assert!(few_edits(&a, &b, 4, 100).is_some());
        assert_eq!(few_edits(&a, &b, 3, 100), None);
        assert_eq!(few_edits(&a, &b, 4, 3), None);
    }

    #[test]
    fn past_the_most_candidates_there_is_no_lcs() {
        let (a, b) = (chars("abababab"), chars("babababa"));
        assert!(lcs(&a, &b, 1_000).is_some());
        assert!(lcs(&a, &b, 5).is_none());
        // What both start with costs nothing.
        assert!(lcs(&a, &a, 0).is_some());
    }

    fn merged(older: &str, base: &str, newer: &str) -> String {
        let lines = |s| str::split(s, '\n').collect::<Vec<_>>();
        let (a, o, b) = (lines(older), lines(base), lines(newer));
        apply_change(&a, &o, &b).0.join("\n")
    }

    /// Two devices turned the checklist on and off, which puts its boxes below the notes: to the
    /// line diff, both moved the note's line up.
    #[test]
    fn a_line_both_sides_moved_is_there_once() {
        let base = "top\n\n- [ ] one\n- [ ] two\n\nnote";
        let mine = "top\n\nnote\n\nmine\n\n- [ ] one\n- [ ] two";
        let theirs = "top\n\nnote\n\ntheirs\n\n- [ ] one\n- [ ] two";
        for (older, newer) in [(mine, theirs), (theirs, mine)] {
            let text = merged(older, base, newer);
            let mut lines: Vec<&str> = text.lines().filter(|l| !blank(l)).collect();
            assert_eq!(lines.get(..2), Some(&["top", "note"][..]), "{text}");
            lines.sort_unstable();
            let all = ["- [ ] one", "- [ ] two", "mine", "note", "theirs", "top"];
            assert_eq!(lines, all, "{text}");
        }
        // A block with its heading, and what each wrote below it.
        assert_eq!(
            merged("1\n2\n# x\ny\neggs", "# x\ny\n1\n2", "1\n2\n# x\ny\nbread"),
            "1\n2\n# x\ny\neggs\nbread"
        );
    }

    /// Seed 452296287 of the kernel's property test `keeps every line either side added`.
    #[test]
    fn the_empty_line_one_side_wrote_between_lines_both_moved_stays() {
        let base = "text\n- item";
        let close = "- item\ntext\nolder";
        // Above the moved line, above the one that stayed, and more of them than the older has.
        for (older, newer, both) in [
            (close, "- item\n\ntext", "- item\n\ntext\nolder"),
            (close, "\n- item\ntext", "\n- item\ntext\nolder"),
            (
                "- item\n\ntext\nolder",
                "- item\n\n\ntext",
                "- item\n\n\ntext\nolder",
            ),
        ] {
            assert_eq!(merged(older, base, newer), both);
        }
        // Two lines both moved, with the newer's above the first and between the two.
        let base = "# x\ny\n1\n2";
        assert_eq!(
            merged("1\n2\n# x\ny\nolder", base, "1\n2\n\n# x\n\ny\nnewer"),
            "1\n2\n\n# x\n\ny\nolder\nnewer"
        );
    }

    #[test]
    fn the_empty_lines_the_older_side_wrote_there_stay() {
        let base = "text\n- item";
        assert_eq!(
            merged("- item\n\ntext\nolder", base, "- item\ntext"),
            "- item\n\ntext\nolder"
        );
    }

    #[test]
    fn a_line_somebody_wrote_twice_stays_twice() {
        // Put in by both, each on its own: nobody moved it.
        assert_eq!(
            merged("milk\n1\n2", "1\n2", "1\n2\nmilk"),
            "milk\n1\n2\nmilk"
        );
        // Written under another name by each: that may be two calls.
        assert_eq!(
            merged(
                "Ann\nBen\n- call\nCarl",
                "Ann\n- call\nBen\nCarl",
                "Ann\nBen\nCarl\n- call"
            ),
            "Ann\nBen\n- call\nCarl\n- call"
        );
        // One side wrote it a second time while the other moved it.
        for (older, newer) in [
            ("1\nx\n2\nx\n3", "x\n1\n2\n3"),
            ("x\n1\n2\n3", "1\nx\n2\nx\n3"),
        ] {
            assert_eq!(merged(older, "1\nx\n2\n3", newer), "x\n1\n2\nx\n3");
        }
        // The base had it twice.
        assert_eq!(
            merged("x\n1\nx\n2", "x\n1\nx", "0\nx\n1\nx"),
            "0\nx\n1\nx\n2"
        );
    }

    /// Or an edit in a long repetitive note would shift the lines after it, and a merge write
    /// them twice.
    #[test]
    fn past_the_candidates_the_lines_around_an_edit_still_match() {
        let (a, b) = (chars("start-xyx-the end"), chars("start-xzyx-the end"));
        let mut pairs = by_few_edits(&a, &b);
        assert_eq!(pairs.pop(), Some((-1, -1)));
        // All but the line put in, each with itself.
        let same = |i: isize| (i, if i < 7 { i } else { i + 1 });
        assert_eq!(pairs, (0..17).rev().map(same).collect::<Vec<_>>());
        // An edit on both sides of lines both have: those match too.
        let (a, b) = (chars("s1xyx2end"), chars("s3xyx4end"));
        let pairs = by_few_edits(&a, &b);
        let middle = [(4, 4), (3, 3), (2, 2)];
        let around = [vec![(8, 8), (7, 7), (6, 6)], middle.to_vec()].concat();
        assert_eq!(pairs, [around, vec![(0, 0), (-1, -1)]].concat());
    }

    #[test]
    fn past_every_bound_the_middle_is_one_change() {
        // Nothing in common but the start and the end.
        let text = |own: &str| -> Vec<String> {
            let middle = (0..MAX_EDITS).map(|i| format!("{own}{i}"));
            let start = std::iter::once("start".to_owned());
            start.chain(middle).chain(["end".to_owned()]).collect()
        };
        let (a, b) = (text("a"), text("b"));
        let (a, b): (Vec<&str>, Vec<&str>) = (
            a.iter().map(String::as_str).collect(),
            b.iter().map(String::as_str).collect(),
        );
        let last = to_isize(a.len() - 1);
        assert_eq!(by_few_edits(&a, &b), [(last, last), (0, 0), (-1, -1)]);
    }
}
