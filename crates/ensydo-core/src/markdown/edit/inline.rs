//! A textblock's inline content (`text`, `hardBreak`, `image`) cut, joined and marked the way
//! ProseMirror's `Fragment`, `Node.cut` and `Mark.addToSet` do. Offsets are UTF-16 code units
//! (a `hardBreak` or an `image` counts 1), as the web's positions are.

use super::super::{Mark, Node};

/// The marks that continue past a split (`splittableMarks` of `@tiptap/core`'s `splitBlock`).
pub(super) const SPLITTABLE: [&str; 4] = ["bold", "code", "italic", "strike"];

/// A mark's place in the written order (`MarkdownManager.extensionRanks`).
fn rank(kind: &str) -> usize {
    match kind {
        "link" => 0,
        "bold" => 1,
        "code" => 2,
        "italic" => 3,
        "strike" => 4,
        _ => 5,
    }
}

/// A node's length: a text's UTF-16 units, 1 for a leaf.
pub(super) fn node_len(node: &Node) -> usize {
    node.text.as_deref().map_or(1, |t| t.encode_utf16().count())
}

/// The length of the inline content.
pub(super) fn len(content: &[Node]) -> usize {
    content.iter().map(node_len).sum()
}

/// The text with `\u{fffc}` for every leaf (`textBetween(…, undefined, '￼')`).
pub(super) fn text_of(content: &[Node]) -> String {
    let mut out = String::new();
    for node in content {
        match &node.text {
            Some(t) => out.push_str(t),
            None => out.push('\u{fffc}'),
        }
    }
    out
}

/// The same marks (as a set).
pub(super) fn same_marks(a: &[Mark], b: &[Mark]) -> bool {
    a.len() == b.len() && a.iter().all(|m| b.contains(m))
}

/// The UTF-8 byte index where the text's UTF-16 offset `at` lies (a split inside a surrogate
/// pair goes after it).
fn byte_at(text: &str, at: usize) -> usize {
    let mut units = 0;
    for (i, c) in text.char_indices() {
        if units >= at {
            return i;
        }
        units += c.len_utf16();
    }
    text.len()
}

/// The content with adjacent equal-marked texts joined and empty texts dropped
/// (`Fragment`'s invariants).
pub(super) fn normalize(content: Vec<Node>) -> Vec<Node> {
    let mut out: Vec<Node> = Vec::with_capacity(content.len());
    for node in content {
        if node.text.as_deref() == Some("") {
            continue;
        }
        if let (Some(last), Some(text)) = (out.last_mut(), node.text.as_deref())
            && let Some(prev) = last.text.as_mut()
            && last.marks == node.marks
        {
            prev.push_str(text);
            continue;
        }
        out.push(node);
    }
    out
}

/// The content before and after the offset (`Fragment.cut`).
pub(super) fn split_at(content: &[Node], at: usize) -> (Vec<Node>, Vec<Node>) {
    let mut before = Vec::new();
    let mut after = Vec::new();
    let mut pos = 0;
    for node in content {
        let n = node_len(node);
        if pos + n <= at {
            before.push(node.clone());
        } else if pos >= at {
            after.push(node.clone());
        } else if let Some(text) = node.text.as_deref() {
            let cut = byte_at(text, at - pos);
            let (a, b) = text.split_at_checked(cut).unwrap_or((text, ""));
            before.push(Node::text(a, node.marks.clone()));
            after.push(Node::text(b, node.marks.clone()));
        } else {
            after.push(node.clone());
        }
        pos += n;
    }
    (normalize(before), normalize(after))
}

/// The content between two offsets (`Fragment.cut(from, to)`).
pub(super) fn slice(content: &[Node], from: usize, to: usize) -> Vec<Node> {
    let (_, rest) = split_at(content, from);
    let (mid, _) = split_at(&rest, to.saturating_sub(from));
    mid
}

/// The content without what lies between two offsets.
pub(super) fn delete(content: &[Node], from: usize, to: usize) -> Vec<Node> {
    let (before, _) = split_at(content, from);
    let (_, after) = split_at(content, to);
    join(before, after)
}

/// Two contents one after the other.
pub(super) fn join(mut a: Vec<Node>, b: Vec<Node>) -> Vec<Node> {
    a.extend(b);
    normalize(a)
}

/// The content with a text put in at an offset.
pub(super) fn insert(content: &[Node], at: usize, text: &str, marks: &[Mark]) -> Vec<Node> {
    let (before, after) = split_at(content, at);
    join(join(before, vec![Node::text(text, marks.to_vec())]), after)
}

/// The marks a text typed at an offset gets (`ResolvedPos.marks()`, all our marks being
/// inclusive): those of the node before, at the start those of the node after.
pub(super) fn marks_at(content: &[Node], at: usize) -> Vec<Mark> {
    let mut pos = 0;
    let mut after: Option<&Node> = None;
    let mut before: Option<&Node> = None;
    for node in content {
        let n = node_len(node);
        if pos < at && at < pos + n {
            return node.marks.clone();
        }
        if pos + n == at {
            before = Some(node);
        }
        if pos == at && after.is_none() {
            after = Some(node);
        }
        pos += n;
    }
    before
        .or(after)
        .map(|n| n.marks.clone())
        .unwrap_or_default()
}

/// The marks of the node that starts at the offset (`ResolvedPos.marksAcross`).
pub(super) fn marks_after(content: &[Node], at: usize) -> Vec<Mark> {
    let (_, rest) = split_at(content, at);
    rest.first().map(|n| n.marks.clone()).unwrap_or_default()
}

/// `Mark.addToSet`: the mark in the set, in the written order; the `code` mark excludes the
/// others, and replaces a mark of its own kind.
pub(super) fn add_mark(marks: &[Mark], mark: &Mark) -> Vec<Mark> {
    if marks.iter().any(|m| m.kind == "code") && mark.kind != "code" {
        return marks.to_vec();
    }
    let mut out: Vec<Mark> = if mark.kind == "code" {
        Vec::new()
    } else {
        marks
            .iter()
            .filter(|m| m.kind != mark.kind)
            .cloned()
            .collect()
    };
    out.push(mark.clone());
    out.sort_by_key(|m| rank(&m.kind));
    out
}

/// `Mark.removeFromSet` for a kind.
pub(super) fn remove_kind(marks: &[Mark], kind: &str) -> Vec<Mark> {
    marks.iter().filter(|m| m.kind != kind).cloned().collect()
}

/// The marks on the part of the content between two offsets.
pub(super) fn map_marks(
    content: &[Node],
    from: usize,
    to: usize,
    f: impl Fn(&[Mark]) -> Vec<Mark>,
) -> Vec<Node> {
    let (before, rest) = split_at(content, from);
    let (mid, after) = split_at(&rest, to.saturating_sub(from));
    let mid = mid
        .into_iter()
        .map(|mut n| {
            if n.text.is_some() {
                n.marks = f(&n.marks);
            }
            n
        })
        .collect();
    join(join(before, mid), after)
}

/// Whether the marks include a kind.
pub(super) fn has_kind(marks: &[Mark], kind: &str) -> bool {
    marks.iter().any(|m| m.kind == kind)
}

/// Whether the node before the offset, else the one after, has the code mark (the guard of
/// `InputRule`'s `run`).
pub(super) fn near_code(content: &[Node], at: usize) -> bool {
    let (before, after) = split_at(content, at);
    before
        .last()
        .or(after.first())
        .is_some_and(|n| has_kind(&n.marks, "code"))
}
