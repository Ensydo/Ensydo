//! An edited note keeps the text of every block the edit didn't touch as it was written
//! (BynIksBc): `*` for a list stays `*`, an underlined heading stays so, and nothing is lost that
//! the document can't hold (the link around a picture, what follows a code block's language). Only
//! the blocks that changed are written anew. As `apps/web/src/lib/markdown-source.ts`, whose
//! fixture `fixtures/markdown/source.json` tests/markdown_source.rs reads.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Range;

use super::Node;
use super::parse::read;
use super::serialize::{is_empty_output, serialize, serialize_block};

/// A block of the source: where it is (from its first line's start to its last one's end), and its
/// nodes in the document read (a list of bullets and boxes is several).
#[derive(Debug, Clone)]
pub(super) struct Piece {
    pub(super) text: Range<usize>,
    pub(super) nodes: Range<usize>,
}

/// More blocks changed than this (times those they were) are written anew, not looked for.
const LOOK: usize = 250_000;
/// Bytes read again to see whether blocks can stand alone: past it they're written anew.
const READ_AGAIN: usize = 5_000_000;

/// `doc` written as Markdown, what's still in it of the document `source` is with `source`'s own
/// text. The empty line the editor keeps below a closing heading, list, quote, code block or table isn't
/// written (`trailing-line.ts` `withoutTrailingLine`).
#[must_use]
pub fn serialize_over(source: &str, doc: &Node) -> String {
    let (text, before, pieces) = read(source);
    let doc = Node::new("doc").with_content(without_trailing_line(&doc.content).to_vec());
    let nodes = without_trailing_line(&before.content);
    // (Nothing but addresses given for links: the editor has one empty line, the text none.)
    let empty =
        matches!(doc.content.as_slice(), [p] if p.kind == "paragraph" && p.content.is_empty());
    let found = matched(nodes, &doc.content);
    if (nodes.is_empty() && empty)
        || doc.content.len() == nodes.len()
            && found.iter().enumerate().all(|(i, at)| *at == Some(i))
    {
        return source.to_owned();
    }
    let Some((pieces, end)) = in_order(pieces, nodes.len(), &text) else {
        return serialize(&doc);
    };
    let (kept, closing) = text.split_at_checked(end).unwrap_or((&text, ""));
    let inside = addresses_inside(kept, &pieces, nodes);
    let mut rewritten = BTreeSet::new();
    let out = loop {
        let mut writer = Writer::new(kept, &pieces, nodes, &doc.content, &found);
        writer.line_end |= !closing.is_empty();
        writer.lose(&inside, &rewritten);
        match writer.write(&doc) {
            Ok(out) => break out,
            Err(piece) => {
                rewritten.insert(piece);
            }
        }
    };
    let last_is_paragraph = doc.content.last().is_none_or(|n| n.kind == "paragraph");
    if !closing.is_empty() && !out.is_empty() && !last_is_paragraph {
        // It makes an empty line, which below a paragraph would be one of the text's.
        return format!("{}{closing}", out.trim_end());
    }
    // A file's last line end stays, whatever is above it. (An address given before, inside of a
    // block, is no token for the web: its line end is a line.)
    let address = !inside.is_empty()
        && out.rsplit('\n').next().is_some_and(|line| {
            let name = line.trim_start_matches(' ');
            line.len() - name.len() <= 3 && name_of(name).is_some()
        });
    if text.ends_with('\n') && !out.is_empty() && !out.ends_with('\n') && !address {
        return format!("{out}\n");
    }
    out
}

/// The blocks without the empty paragraph kept below a closing one that isn't a paragraph.
fn without_trailing_line(blocks: &[Node]) -> &[Node] {
    match blocks {
        [rest @ .., before, last]
            if last.kind == "paragraph"
                && last.content.is_empty()
                && before.kind != "paragraph" =>
        {
            blocks.get(..=rest.len()).unwrap_or(blocks)
        }
        _ => blocks,
    }
}

/// The pieces, when they are one after the other and all in the document, and where the text ends
/// that they're in. (A last block that shows nothing, `<!-- … -->`, isn't in the document.)
fn in_order(mut pieces: Vec<Piece>, nodes: usize, text: &str) -> Option<(Vec<Piece>, usize)> {
    let mut to = text.len();
    if let Some(last) = pieces.pop_if(|p| p.nodes.start == nodes) {
        to = text.get(..last.text.start)?.trim_end().len();
    }
    let mut end = 0;
    for p in &pieces {
        if p.text.start < end || p.text.end < p.text.start || p.nodes.end > nodes {
            return None;
        }
        end = p.text.end;
    }
    (end <= to).then_some((pieces, to))
}

/// The addresses given for links inside of pieces (a quote, a list).
fn addresses_inside(text: &str, pieces: &[Piece], nodes: &[Node]) -> Vec<(usize, Vec<String>)> {
    let given = |p: &Piece| -> Vec<String> {
        let textblock = nodes
            .get(p.nodes.start)
            .is_none_or(|n| matches!(n.kind.as_str(), "paragraph" | "heading" | "codeBlock"));
        let raw = text.get(p.text.clone()).filter(|_| !textblock);
        raw.into_iter()
            .flat_map(|raw| raw.split('\n'))
            .filter_map(|line| {
                let marks = |c: char| matches!(c, ' ' | '\t' | '>' | '*' | '+' | '-' | '.' | ')');
                let line = line.trim_start_matches(|c: char| marks(c) || c.is_ascii_digit());
                name_of(line).map(|_| line.to_owned())
            })
            .collect()
    };
    if !text.contains("]:") {
        return vec![];
    }
    pieces
        .iter()
        .map(given)
        .enumerate()
        .filter(|(_, given)| !given.is_empty())
        .collect()
}

/// For each of `now`, the block of `before` it is, in order.
fn matched(before: &[Node], now: &[Node]) -> Vec<Option<usize>> {
    let mut found = vec![None; now.len()];
    let head = now.iter().zip(before).take_while(|(a, b)| a == b).count();
    for (i, at) in found.iter_mut().enumerate().take(head) {
        *at = Some(i);
    }
    let (now, before) = (
        now.get(head..).unwrap_or(&[]),
        before.get(head..).unwrap_or(&[]),
    );
    let tail = now
        .iter()
        .rev()
        .zip(before.iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let (rows, cols) = (now.len() - tail, before.len() - tail);
    let mut set = |i: usize, at: usize| {
        if let Some(slot) = found.get_mut(head + i) {
            *slot = Some(head + at);
        }
    };
    for k in 0..tail {
        set(rows + k, cols + k);
    }
    if rows == 0 || cols == 0 || rows.saturating_mul(cols) > LOOK {
        return found;
    }
    // The longest run of blocks in both.
    let same =
        |i: usize, j: usize| matches!((now.get(i), before.get(j)), (Some(a), Some(b)) if a == b);
    let equal: Vec<bool> = (0..rows * cols).map(|k| same(k / cols, k % cols)).collect();
    let equal = |i: usize, j: usize| equal.get(i * cols + j).copied().unwrap_or(false);
    let mut longest = vec![0_usize; (rows + 1) * (cols + 1)];
    let cell = |i: usize, j: usize| i * (cols + 1) + j;
    let get = |longest: &[usize], i, j| longest.get(cell(i, j)).copied().unwrap_or(0);
    for i in (0..rows).rev() {
        for j in (0..cols).rev() {
            let value = if equal(i, j) {
                get(&longest, i + 1, j + 1) + 1
            } else {
                get(&longest, i + 1, j).max(get(&longest, i, j + 1))
            };
            if let Some(slot) = longest.get_mut(cell(i, j)) {
                *slot = value;
            }
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < rows && j < cols {
        if equal(i, j) {
            set(i, j);
            i += 1;
            j += 1;
        } else if get(&longest, i + 1, j) >= get(&longest, i, j + 1) {
            i += 1;
        } else {
            j += 1;
        }
    }
    found
}

/// Whether what comes after `raw`, a source's last block, would be read as a part of it.
fn open(raw: &str) -> bool {
    let line = raw.trim_start_matches(' ');
    if raw.len() - line.len() > 3 {
        return false;
    }
    if let Some(mark) = line.chars().next().filter(|c| matches!(c, '`' | '~')) {
        let fence = line.chars().take_while(|c| *c == mark).count();
        if fence >= 3 {
            let last = raw.rsplit_once('\n').map(|(_, last)| last.trim());
            return !last.is_some_and(|l| l.len() >= fence && l.chars().all(|c| c == mark));
        }
    }
    let html = line.to_ascii_lowercase();
    let Some(tag) = html.strip_prefix('<') else {
        return false;
    };
    let end = [
        ("!--", "-->"),
        ("![cdata[", "]]>"),
        ("!", ">"),
        ("?", "?>"),
        ("pre", "</pre>"),
        ("script", "</script>"),
        ("style", "</style>"),
        ("textarea", "</textarea>"),
    ]
    .into_iter()
    .find(|(name, _)| {
        tag.strip_prefix(name).is_some_and(|rest| {
            !name.starts_with(|c: char| c.is_ascii_alphabetic())
                || !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        })
    });
    end.is_some_and(|(_, end)| !html.contains(end))
}

/// Whether `n` is an empty line.
fn is_empty_line(n: &Node) -> bool {
    n.kind == "paragraph" && n.content.is_empty()
}

fn is_list(kind: &str) -> bool {
    kind.ends_with("List")
}

/// The last block before `blocks[at]` that isn't an empty line.
fn block_above(blocks: &[Node], at: usize) -> Option<usize> {
    blocks.get(..at)?.iter().rposition(|n| !is_empty_line(n))
}

/// The first block from `blocks[at]` on that isn't an empty line.
fn block_below(blocks: &[Node], at: usize) -> Option<usize> {
    let below = blocks.get(at..)?.iter().position(|n| !is_empty_line(n))?;
    Some(at + below)
}

/// The next block above `blocks[at]` (`up`), or from it on.
fn next_block(blocks: &[Node], at: usize, up: bool) -> Option<usize> {
    if up {
        block_above(blocks, at)
    } else {
        block_below(blocks, at)
    }
}

fn kind_of(blocks: &[Node], at: Option<usize>) -> &str {
    at.and_then(|at| blocks.get(at))
        .map_or("", |n| n.kind.as_str())
}

/// The name of the address `line` gives (`[name]: https://…`).
fn name_of(line: &str) -> Option<String> {
    let (name, _) = line.strip_prefix('[')?.split_once("]:")?;
    (!name.is_empty() && !name.contains([']', '\n'])).then(|| name.to_lowercase())
}

/// The addresses given in `between`, each with its name (what's before the first is its own).
fn definitions(between: &str) -> Vec<(String, String)> {
    let mut parts: Vec<String> = vec![];
    for line in between.split('\n') {
        let text = line.trim_start_matches(' ');
        let starts = line.len() - text.len() <= 3 && name_of(text).is_some();
        match parts.last_mut() {
            Some(part) if !starts => {
                part.push('\n');
                part.push_str(line);
            }
            _ => parts.push(line.to_owned()),
        }
    }
    parts
        .iter()
        .map(|part| part.trim())
        .filter(|part| !part.is_empty())
        .map(|part| {
            let name = name_of(part).unwrap_or_else(|| part.to_owned());
            (name, part.to_owned())
        })
        .collect()
}

/// What's between two pieces: its text, and the empty paragraphs it makes.
struct Gap<'a> {
    between: &'a str,
    nodes: Range<usize>,
}

/// Pieces without an empty line between them that are all still there, `from` one up to before
/// `to`, and where each of them ends in the document to write.
#[derive(Default)]
struct Run {
    from: usize,
    to: usize,
    ends: Vec<usize>,
}

/// A list of the source, the one now in its place, and whether to go up from them.
type Lists = (Option<usize>, Option<usize>, bool);

/// Writes a document over its source. The gap `g` is the one before the piece `g`.
struct Writer<'a> {
    text: &'a str,
    pieces: &'a [Piece],
    /// The source's blocks.
    before: &'a [Node],
    /// The blocks to write.
    now: &'a [Node],
    found: &'a [Option<usize>],
    /// The gaps with addresses given apart from their links (`[a]: https://…`), which are in no
    /// block, not written yet. They stay below the block above them, or above the next one that's
    /// still there; without either they go to the end.
    apart: BTreeSet<usize>,
    /// The names of the addresses written.
    given: BTreeSet<String>,
    out: String,
    /// The next block to write.
    at: usize,
    /// Whether the text ends in a line end, which it keeps.
    line_end: bool,
    /// The addresses given inside of pieces, a line each, with their piece.
    given_inside: Vec<(usize, String)>,
    /// Up to before which piece they're known to read the same when they follow one another.
    sure: usize,
    /// The names (`[name]`) of the addresses given inside of blocks that are gone or changed: a
    /// link with one is written anew, with its address.
    lost: Vec<String>,
    /// The pieces with addresses inside; those of them that can't keep their text.
    inside: BTreeSet<usize>,
    rewritten: BTreeSet<usize>,
    /// The addresses given in the gaps, as written.
    apart_text: Vec<&'a str>,
    /// How many bytes were read again (`READ_AGAIN`).
    read_again: Cell<usize>,
    /// Whether the lists from two blocks on are of the same kinds, where that was asked.
    lists_known: RefCell<BTreeMap<Lists, bool>>,
    /// The run of pieces looked at last.
    run: RefCell<Run>,
}

impl<'a> Writer<'a> {
    fn new(
        text: &'a str,
        pieces: &'a [Piece],
        before: &'a [Node],
        now: &'a [Node],
        found: &'a [Option<usize>],
    ) -> Self {
        let mut writer = Self {
            text,
            pieces,
            before,
            now,
            found,
            apart: BTreeSet::new(),
            given: BTreeSet::new(),
            out: String::new(),
            at: 0,
            line_end: text.ends_with('\n'),
            given_inside: vec![],
            sure: 0,
            lost: vec![],
            inside: BTreeSet::new(),
            rewritten: BTreeSet::new(),
            apart_text: vec![],
            read_again: Cell::new(0),
            lists_known: RefCell::default(),
            run: RefCell::default(),
        };
        writer.apart = (0..=pieces.len())
            .filter(|g| !writer.gap(*g).between.trim().is_empty())
            .collect();
        writer.apart_text = writer
            .apart
            .iter()
            .map(|g| writer.gap(*g).between.trim())
            .collect();
        writer
    }

    /// Notes which addresses given `inside` of pieces are lost.
    fn lose(&mut self, inside: &[(usize, Vec<String>)], rewritten: &BTreeSet<usize>) {
        for (k, given) in inside {
            self.inside.insert(*k);
            for line in given {
                self.given_inside.push((*k, line.clone()));
            }
            let Some(piece) = self.pieces.get(*k) else {
                continue;
            };
            let start = self
                .found
                .iter()
                .position(|at| *at == Some(piece.nodes.start));
            let still = start.is_some_and(|i| self.are_at(i, piece.nodes.clone()));
            if !still || rewritten.contains(k) {
                let names = given.iter().filter_map(|line| name_of(line));
                self.lost.extend(names.map(|name| format!("[{name}]")));
            }
        }
        self.rewritten.clone_from(rewritten);
    }

    /// Whether the piece `k` can't keep its text for an address that's lost.
    fn linkless(&self, k: usize) -> bool {
        if self.rewritten.contains(&k) {
            return true;
        }
        if self.lost.is_empty() {
            return false;
        }
        let raw = self.raw(k..k + 1).to_lowercase();
        self.lost.iter().any(|name| raw.contains(name))
    }

    /// The text of the pieces `range`.
    fn raw(&self, range: Range<usize>) -> &'a str {
        let last = range.end.checked_sub(1).and_then(|k| self.pieces.get(k));
        match (self.pieces.get(range.start), last) {
            (Some(a), Some(b)) => self.text.get(a.text.start..b.text.end).unwrap_or(""),
            _ => "",
        }
    }

    /// Whether there's no empty line in the gap `g` between two pieces.
    fn tight(&self, g: usize) -> bool {
        if g == 0 || g >= self.pieces.len() {
            return false;
        }
        let between = self.gap(g).between;
        let mut lines = between.split('\n').skip(1).peekable();
        while let Some(line) = lines.next() {
            if lines.peek().is_some() && line.trim_matches([' ', '\t']).is_empty() {
                return false;
            }
        }
        true
    }

    /// Whether the pieces `range` read the same without what was around them, the text's end below
    /// them (`last`) or more. (`- [ ]` is a box only with a line end.)
    fn alone(&self, range: Range<usize>, last: bool) -> bool {
        let end = if last { "" } else { "\n" };
        let given: Vec<&str> = self
            .apart_text
            .iter()
            .copied()
            .chain(
                self.given_inside
                    .iter()
                    .filter(|(k, _)| !range.contains(k))
                    .map(|(_, line)| line.as_str()),
            )
            .collect();
        let given = given.join("\n");
        let raw = self.raw(range.clone());
        self.read_again
            .set(self.read_again.get() + given.len() + raw.len());
        if self.read_again.get() > READ_AGAIN {
            return false;
        }
        let b = range.end.checked_sub(1).and_then(|k| self.pieces.get(k));
        let (Some(a), Some(b)) = (self.pieces.get(range.start), b) else {
            return false;
        };
        let was = self
            .before
            .get(a.nodes.start..b.nodes.end)
            .unwrap_or_default();
        let is = if given.is_empty() {
            read(&format!("{raw}{end}")).1.content
        } else {
            read(&format!("{given}\n\n{raw}{end}")).1.content
        };
        is.strip_suffix(was).is_some_and(|more| {
            more.is_empty() || !given.is_empty() && more.iter().all(is_empty_line)
        })
    }

    /// Whether the lists that follow each other next to `before`'s block `a` are of the same kinds
    /// as those next to `now`'s `b`. (Known for all of them once it's asked for one.)
    fn same_lists(&self, a: usize, b: usize, up: bool) -> bool {
        let (mut a, mut b) = (next_block(self.before, a, up), next_block(self.now, b, up));
        let mut known = self.lists_known.borrow_mut();
        let mut walked = vec![];
        let same = loop {
            let kinds = (kind_of(self.before, a), kind_of(self.now, b));
            if !is_list(kinds.0) && !is_list(kinds.1) {
                break true;
            }
            if kinds.0 != kinds.1 {
                break false;
            }
            if let Some(same) = known.get(&(a, b, up)) {
                break *same;
            }
            walked.push((a, b, up));
            let on = |at: Option<usize>| at.map_or(0, |at| if up { at } else { at + 1 });
            (a, b) = (
                next_block(self.before, on(a), up),
                next_block(self.now, on(b), up),
            );
        };
        known.extend(walked.into_iter().map(|key| (key, same)));
        same
    }

    /// Whether the lists above the piece `k` (`up`) or below it, a list too, were there from the
    /// start: they're what's now next to the block `is`, and were next to `was`. (With another
    /// marker than `-` the next one was a list apart, and written anew it has that.)
    fn beside(&self, k: usize, was: usize, is: usize, up: bool) -> bool {
        // (Nor with an address between them, which may go elsewhere.)
        let gap = self.gap(if up { k } else { k + 1 });
        if !gap.between.trim().is_empty() {
            return false;
        }
        let Some(at) = next_block(self.before, was, up) else {
            return false;
        };
        if !self.same_lists(was, is, up) {
            return false;
        }
        let marker = |k: usize| self.raw(k..k + 1).trim_start().chars().next();
        let other = self
            .pieces
            .partition_point(|p| p.nodes.start <= at)
            .checked_sub(1)
            .and_then(marker);
        marker(k) != Some('-') || other.is_some_and(|c| c == '-' || c.is_ascii_digit())
    }

    /// Before which piece the ones from `index` on can stand at the block `at` as they were;
    /// `index` when not even it can.
    fn standing(&self, at: usize, index: usize, follows: bool) -> usize {
        if self.linkless(index) {
            return index;
        }
        let len = |k: usize| self.pieces.get(k).map_or(0, |p| p.nodes.len());
        let mut run = self.run.borrow_mut();
        // (The run of the piece above goes on to the same end.)
        let goes_on = index < run.to && index > run.from;
        if !goes_on || run.ends.get(index - run.from - 1) != Some(&at) {
            let mut ends = vec![at + len(index)];
            let mut to = index + 1;
            while self.tight(to) {
                let end = ends.last().copied().unwrap_or(at);
                let Some(p) = self.pieces.get(to) else { break };
                if !self.are_at(end, p.nodes.clone()) || self.linkless(to) {
                    break;
                }
                ends.push(end + len(to));
                to += 1;
            }
            *run = Run {
                from: index,
                to,
                ends,
            };
        }
        let Run { from, to, ref ends } = *run;
        // (What follows the last one is mostly why they don't; then ever fewer, to read them
        // seldom.)
        let mut less = 0;
        loop {
            let to = to.saturating_sub(less).max(index + 1);
            let end = ends.get(to - from - 1).copied().unwrap_or(at);
            if self.fits(at..end, index..to, follows) {
                return to;
            }
            if to == index + 1 {
                return index;
            }
            less = (less * 2).max(1);
        }
    }

    /// Whether the `pieces` can stand as the `blocks` as they were.
    fn fits(&self, blocks: Range<usize>, pieces: Range<usize>, follows: bool) -> bool {
        let gap = self.gap(pieces.end);
        let next = self.pieces.get(pieces.end);
        let to = next.map_or(gap.nodes.end, |p| p.nodes.end);
        let goes_on = self.are_at(blocks.end, gap.nodes.start..to)
            && (next.is_some() || blocks.end + gap.nodes.len() == self.now.len());
        let whole = goes_on && !self.tight(pieces.start) && !self.tight(pieces.end);
        if follows && whole {
            return true;
        }
        let raw = self.raw(pieces.clone());
        let Some(last) = pieces.end.checked_sub(1) else {
            return false;
        };
        if !follows {
            let above = kind_of(self.now, block_above(self.now, blocks.start));
            // Indented, it would become a part of a list or indented code now above it.
            if raw.starts_with([' ', '\t']) && (is_list(above) || above == "codeBlock") {
                return false;
            }
            // Two lists that come to stand together may be read as one.
            if is_list(above) && is_list(kind_of(self.now, Some(blocks.start))) {
                let was = self.pieces.get(pieces.start).map_or(0, |p| p.nodes.start);
                if !self.beside(pieces.start, was, blocks.start, true) {
                    return false;
                }
            }
        }
        if !goes_on && is_list(kind_of(self.now, blocks.end.checked_sub(1))) {
            let below = kind_of(self.now, block_below(self.now, blocks.end));
            if is_list(below) && !self.beside(last, gap.nodes.start, blocks.end, false) {
                return false;
            }
        }
        if blocks.end < self.now.len() && next.is_none() && open(self.raw(last..pieces.end)) {
            return false;
        }
        whole || self.alone(pieces, blocks.end == self.now.len() && !self.line_end)
    }

    fn gap(&self, g: usize) -> Gap<'a> {
        let before = g.checked_sub(1).and_then(|p| self.pieces.get(p));
        let next = self.pieces.get(g);
        let from = before.map_or(0, |p| p.text.end);
        let to = next.map_or(self.text.len(), |p| p.text.start);
        Gap {
            between: self.text.get(from..to).unwrap_or(""),
            nodes: before.map_or(0, |p| p.nodes.end)
                ..next.map_or(self.before.len(), |p| p.nodes.start),
        }
    }

    /// Whether the document from here on is the source's blocks `nodes`.
    fn are(&self, nodes: Range<usize>) -> bool {
        self.are_at(self.at, nodes)
    }

    /// Whether the document from `i` on is the source's blocks `nodes`.
    fn are_at(&self, i: usize, nodes: Range<usize>) -> bool {
        nodes
            .enumerate()
            .all(|(k, at)| self.found.get(i + k) == Some(&Some(at)))
    }

    /// Adds `text` below what's written, an empty line between.
    fn add(&mut self, text: &str) {
        if !self.out.is_empty() || self.at > 0 {
            self.out.push_str("\n\n");
        }
        self.out.push_str(text);
    }

    /// The addresses in `gaps` (once), without the ones given before.
    fn addresses(&mut self, gaps: Range<usize>) -> String {
        let gaps: Vec<usize> = self.apart.range(gaps).copied().collect();
        let mut lines = vec![];
        for g in gaps {
            self.apart.remove(&g);
            for (name, definition) in definitions(self.gap(g).between) {
                if self.given.insert(name) {
                    lines.push(definition);
                }
            }
        }
        lines.join("\n")
    }

    /// The document written, or the piece with addresses inside that can't keep its text.
    fn write(&mut self, doc: &Node) -> Result<String, usize> {
        let end = self.pieces.len();
        let count = doc.content.len();
        // The gap after what's written, `None` after a block written anew.
        let mut here = Some(0);
        // Whether the addresses at the end take the empty lines below them.
        let mut addressed = false;
        loop {
            if here == Some(end) {
                let gap = self.gap(end);
                if self.at + gap.nodes.len() == count && self.are(gap.nodes) {
                    self.out.push_str(gap.between);
                    self.apart.remove(&end);
                    break;
                }
            }
            // The next piece, right after the last one as it was, or any other.
            let follows = here.and_then(|g| {
                let next = self.pieces.get(g)?;
                let gap = self.gap(g);
                // (It was with the last one, and isn't known to read the same with it.)
                if self.tight(g) && self.sure <= g {
                    return None;
                }
                (self.at < count && self.are(gap.nodes.start..next.nodes.end)).then_some((g, gap))
            });
            if follows.is_none() {
                addressed = self.below(here);
            }
            if self.at >= count {
                break;
            }
            let followed = follows.is_some();
            if let Some(piece) = self.piece(follows)? {
                here = Some(piece + 1);
                addressed = false;
                continue;
            }
            if followed {
                addressed = self.below(here);
            }
            let written = serialize_block(doc, self.at);
            self.add(if written.is_empty() && addressed {
                "&nbsp;"
            } else {
                &written
            });
            addressed = false;
            self.at += 1;
            here = None;
        }
        Ok(self.finish())
    }

    /// Writes the addresses in the gap `here`, below what's written; whether there are any.
    fn below(&mut self, here: Option<usize>) -> bool {
        let Some(g) = here.filter(|g| *g > 0 && *g < self.pieces.len()) else {
            return false;
        };
        let below = self.addresses(g..g + 1);
        if !below.is_empty() {
            self.add(&below);
        }
        !below.is_empty()
    }

    /// Writes the piece that's next as it was, when there is one and it can stand here.
    fn piece(&mut self, follows: Option<(usize, Gap<'_>)>) -> Result<Option<usize>, usize> {
        let index = match &follows {
            Some((g, _)) => Some(*g),
            None => self.found.get(self.at).copied().flatten().and_then(|at| {
                self.pieces
                    .binary_search_by_key(&at, |p| p.nodes.start)
                    .ok()
            }),
        };
        let Some((index, piece)) = index.and_then(|k| Some((k, self.pieces.get(k)?))) else {
            return Ok(None);
        };
        if follows.is_none() && !self.are(piece.nodes.clone()) {
            return Ok(None);
        }
        let raw = self.raw(index..index + 1);
        let from = self.at + follows.as_ref().map_or(0, |(_, g)| g.nodes.len());
        if follows.is_none() || self.sure <= index {
            self.sure = self.standing(from, index, follows.is_some());
        }
        if self.sure <= index {
            if self.inside.contains(&index) && !self.rewritten.contains(&index) {
                return Err(index);
            }
            return Ok(None);
        }
        if let Some((g, gap)) = follows {
            self.apart.remove(&g);
            self.given
                .extend(definitions(gap.between).into_iter().map(|(name, _)| name));
            self.out.push_str(gap.between);
            self.out.push_str(raw);
        } else {
            let above = self.addresses(0..index + 1);
            if !above.is_empty() {
                self.add(&above);
            }
            self.add(raw);
        }
        self.at = from + piece.nodes.len();
        Ok(Some(index))
    }

    fn finish(&mut self) -> String {
        // Nothing but empty lines is no text.
        if is_empty_output(&self.out) {
            return String::new();
        }
        let rest = self.addresses(0..self.pieces.len() + 1);
        let mut out = std::mem::take(&mut self.out);
        if !rest.is_empty() {
            // Before the empty lines at the end, which are lines of the text.
            let text = out.trim_end_matches([' ', '\t', '\n']).len();
            let end = out
                .get(text..)
                .and_then(|s| s.find('\n'))
                .map_or(out.len(), |i| text + i);
            out.insert_str(end, &format!("\n\n{rest}"));
        }
        out
    }
}
