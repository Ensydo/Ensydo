//! The native notes editor's edits against the web's (AhwwSInz): every scenario in
//! `fixtures/markdown/edits.json` (written by `apps/web/src/lib/markdown-rust-edits.test.ts` from
//! the web's real Tiptap editor) starts from a Markdown text with the caret marked `‸`, applies
//! its edits one after the other, and must read the same after each (`at`, the Markdown with the
//! caret marker where the caret is) and in the end (`out`).
#![cfg(feature = "markdown")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::markdown::{
    Caret, Edit, EditError, Mark, Node, apply, copy_cells, copy_cells_html, copy_node, parse,
    serialize,
};
use serde::Deserialize;

const CARET: char = '\u{2038}';
/// The caret while it's written: no sign, which a mark's edge treats in its own way.
const PLACED: char = '\u{e000}';

/// A step: an edit, or a copy (which changes nothing; the scenario says what it copied).
#[derive(Deserialize, serde::Serialize)]
#[serde(untagged)]
enum Step {
    Copy(Copy),
    Edit(Edit),
}

#[derive(Deserialize, serde::Serialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Copy {
    Copy,
}

#[derive(Deserialize)]
struct Scenario {
    md: String,
    steps: Vec<Step>,
    at: Vec<String>,
    out: String,
    /// Where the selection's other end is after each step, when a step in the scenario selects.
    #[serde(default)]
    anchors: Vec<Option<usize>>,
    /// Whether the table before the caret's textblock is selected whole after each step, when a
    /// step in the scenario selects one.
    #[serde(default)]
    tables: Vec<bool>,
    /// The range of cells' anchor cell after each step, when a step in the scenario selects cells.
    #[serde(default)]
    cells: Vec<Option<[usize; 2]>>,
    /// What a copy or a cut step put on the clipboard, when a step in the scenario copies.
    #[serde(default)]
    copied: Vec<Option<String>>,
    /// The HTML a copy step put beside its text, where the scenario records it.
    #[serde(default, rename = "copiedHtml")]
    copied_html: Vec<Option<String>>,
    /// Whether an image is selected as a node after each step, when a step in the scenario selects
    /// one.
    #[serde(default)]
    nodes: Vec<bool>,
    /// Whether Backspace right after each step undoes an input rule it ran, when a step in the
    /// scenario runs one.
    #[serde(default)]
    undoable: Vec<bool>,
}

#[expect(clippy::disallowed_methods, reason = "the test reads its fixture file")]
fn scenarios() -> Vec<Scenario> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/markdown/edits.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn is_textblock(node: &Node) -> bool {
    matches!(node.kind.as_str(), "paragraph" | "heading" | "codeBlock")
}

fn units(node: &Node) -> usize {
    node.text.as_deref().map_or(1, |t| t.encode_utf16().count())
}

/// Adjacent texts with the same marks are one text, as ProseMirror keeps them.
fn normalize(content: &mut Vec<Node>) {
    let mut out: Vec<Node> = Vec::new();
    for node in content.drain(..) {
        if node.text.as_deref() == Some("") {
            continue;
        }
        match out.last_mut() {
            Some(last)
                if last.text.is_some() && node.text.is_some() && last.marks == node.marks =>
            {
                let add = node.text.unwrap_or_default();
                last.text.get_or_insert_with(String::new).push_str(&add);
            }
            _ => out.push(node),
        }
    }
    *content = out;
}

/// Finds the first caret marker in a textblock, takes it out, and says where it was.
fn take_caret(node: &mut Node, path: &mut Vec<usize>) -> Option<Caret> {
    if is_textblock(node) {
        let mut offset = 0;
        let mut hit = None;
        for (i, child) in node.content.iter().enumerate() {
            if let Some(text) = child.text.as_deref()
                && let Some(at) = text.find(CARET)
            {
                offset += text.split_at(at).0.encode_utf16().count();
                hit = Some((i, at));
                break;
            }
            offset += units(child);
        }
        let (i, at) = hit?;
        let child = node.content.get_mut(i)?;
        let text = child.text.as_mut()?;
        text.replace_range(at..at + CARET.len_utf8(), "");
        normalize(&mut node.content);
        return Some(Caret {
            path: path.clone(),
            offset,
            stored: None,
            anchor: None,
            table: false,
            cells: None,
            node: false,
            undo: None,
        });
    }
    for (i, child) in node.content.iter_mut().enumerate() {
        path.push(i);
        if let Some(caret) = take_caret(child, path) {
            return Some(caret);
        }
        path.pop();
    }
    None
}

/// The marks typed text gets at a caret (ProseMirror's `ResolvedPos.marks()`).
fn marks_at(content: &[Node], at: usize) -> Vec<Mark> {
    let mut pos = 0;
    let mut before = None;
    let mut after = None;
    for node in content {
        let n = units(node);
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

#[expect(
    clippy::indexing_slicing,
    reason = "the path is the one the caret was found at"
)]
/// The document written with the caret marker put in as typed text would be.
fn written(doc: &Node, caret: &Caret) -> String {
    let mut doc = doc.clone();
    let mut node = &mut doc;
    for &i in &caret.path {
        node = &mut node.content[i];
    }
    let marks = caret
        .stored
        .clone()
        .unwrap_or_else(|| marks_at(&node.content, caret.offset));
    let mut content = Vec::new();
    let mut pos = 0;
    let mut placed = false;
    for child in std::mem::take(&mut node.content) {
        let n = units(&child);
        if !placed && pos + n > caret.offset && pos < caret.offset {
            let text = child.text.clone().unwrap();
            let mut cut = 0;
            let mut u = pos;
            for (i, c) in text.char_indices() {
                if u >= caret.offset {
                    break;
                }
                u += c.len_utf16();
                cut = i + c.len_utf8();
            }
            let (head, tail) = text.split_at(cut);
            content.push(Node::text(head, child.marks.clone()));
            content.push(Node::text(&PLACED.to_string(), marks.clone()));
            content.push(Node::text(tail, child.marks.clone()));
            placed = true;
        } else {
            if !placed && pos >= caret.offset {
                content.push(Node::text(&PLACED.to_string(), marks.clone()));
                placed = true;
            }
            content.push(child);
        }
        pos += n;
    }
    if !placed {
        content.push(Node::text(&PLACED.to_string(), marks));
    }
    normalize(&mut content);
    node.content = content;
    serialize(&doc).replace(PLACED, &CARET.to_string())
}

#[test]
fn edits_as_tiptap_does() {
    let mut failures = vec![];
    let scenarios = scenarios();
    assert!(scenarios.len() >= 60, "{} scenarios", scenarios.len());
    for s in scenarios {
        let mut doc = parse(&s.md);
        let mut path = vec![];
        let mut caret = take_caret(&mut doc, &mut path).unwrap();
        assert_eq!(s.steps.len(), s.at.len());
        for (i, (step, want)) in s.steps.iter().zip(&s.at).enumerate() {
            let copied = match step {
                Step::Copy(_) | Step::Edit(Edit::Cut) => {
                    copy_cells(&doc, &caret).or_else(|| copy_node(&doc, &caret))
                }
                Step::Edit(_) => None,
            };
            if let Step::Edit(edit) = step {
                let (next, at) = apply(&doc, &caret, edit).unwrap();
                doc = next;
                caret = at;
            }
            if let Some(want) = s.copied.get(i)
                && &copied != want
            {
                failures.push(format!(
                    "{:?} step {i}: copied {want:?} vs {copied:?}",
                    s.md
                ));
                break;
            }
            // (A scenario without `cells` selects none.)
            let want_cells = s.cells.get(i).copied().flatten();
            if caret.cells != want_cells {
                failures.push(format!(
                    "{:?} step {i}: cells from {want_cells:?} vs {:?}",
                    s.md, caret.cells
                ));
                break;
            }
            let got = written(&doc, &caret);
            if &got != want {
                failures.push(format!(
                    "{:?} step {i} {}\n  web:    {want:?}\n  native: {got:?}",
                    s.md,
                    serde_json::to_string(step).unwrap()
                ));
                break;
            }
            if let Some(want) = s.anchors.get(i)
                && &caret.anchor != want
            {
                failures.push(format!(
                    "{:?} step {i}: selection from {want:?} vs {:?}",
                    s.md, caret.anchor
                ));
                break;
            }
            // (A scenario without `nodes` selects none.)
            let want_node = s.nodes.get(i).copied().unwrap_or(false);
            if caret.node != want_node {
                failures.push(format!(
                    "{:?} step {i}: image selected {want_node} vs {}",
                    s.md, caret.node
                ));
                break;
            }
            // (A scenario without `undoable` runs no rule Backspace would undo.)
            let want_undo = s.undoable.get(i).copied().unwrap_or(false);
            if caret.undo.is_some() != want_undo {
                failures.push(format!(
                    "{:?} step {i}: Backspace undoes a rule {want_undo} vs {}",
                    s.md,
                    caret.undo.is_some()
                ));
                break;
            }
            if let Some(want) = s.tables.get(i)
                && &caret.table != want
            {
                failures.push(format!(
                    "{:?} step {i}: table selected {want} vs {}",
                    s.md, caret.table
                ));
                break;
            }
            if i + 1 == s.steps.len() && got != s.out {
                failures.push(format!("{:?}: out {:?} vs {got:?}", s.md, s.out));
            }
        }
    }
    assert!(
        failures.is_empty(),
        "{} scenarios differ:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

/// The document after a paste of `text` and `html` at a caret, as Markdown.
fn pasted(doc: &Node, caret: &Caret, text: &str, html: &str) -> String {
    let edit = Edit::Paste {
        text: text.to_owned(),
        html: Some(html.to_owned()),
    };
    let (doc, caret) = apply(doc, caret, &edit).unwrap();
    written(&doc, &caret)
}

#[test]
fn cells_copied_as_html_paste_as_the_web_copy_does() {
    // Where the web's copy of a range of cells is recorded, ours of the same range pastes back
    // to the same document: over the range, in its head cell, and in the paragraph after the table.
    let mut checked = 0;
    for s in scenarios() {
        if s.copied_html.is_empty() {
            continue;
        }
        let mut doc = parse(&s.md);
        let mut caret = take_caret(&mut doc, &mut vec![]).unwrap();
        for (i, step) in s.steps.iter().enumerate() {
            if let Step::Edit(edit) = step {
                (doc, caret) = apply(&doc, &caret, edit).unwrap();
                continue;
            }
            let Some(Some(web)) = s.copied_html.get(i) else {
                continue;
            };
            let text = copy_cells(&doc, &caret).unwrap();
            let ours = copy_cells_html(&doc, &caret).unwrap();
            let in_cell = Caret {
                cells: None,
                ..caret.clone()
            };
            let mut after = doc.clone();
            after.content.push(Node::new("paragraph"));
            let after_caret = Caret {
                path: vec![after.content.len() - 1],
                offset: 0,
                cells: None,
                ..caret.clone()
            };
            for (d, c) in [(&doc, &caret), (&doc, &in_cell), (&after, &after_caret)] {
                assert_eq!(
                    pasted(d, c, &text, &ours),
                    pasted(d, c, &text, web),
                    "{:?}: {ours}",
                    s.md
                );
            }
            checked += 1;
        }
    }
    assert!(checked >= 3, "{checked} copies checked");
}

#[test]
fn a_caret_outside_a_textblock_is_an_error() {
    let doc = parse("a");
    let caret = Caret {
        path: vec![],
        offset: 0,
        stored: None,
        anchor: None,
        table: false,
        cells: None,
        node: false,
        undo: None,
    };
    assert_eq!(
        apply(&doc, &caret, &Edit::Enter).unwrap_err(),
        EditError::NotInTextblock
    );
}

#[test]
fn a_backspace_inside_a_text_is_an_error() {
    let doc = parse("ab");
    let caret = Caret {
        path: vec![0],
        offset: 1,
        stored: None,
        anchor: None,
        table: false,
        cells: None,
        node: false,
        undo: None,
    };
    assert_eq!(
        apply(&doc, &caret, &Edit::Backspace).unwrap_err(),
        EditError::NotAtStart
    );
}

/// How deep the notes' list items are nested, to count the levels in a document.
fn list_depth(node: &Node) -> usize {
    let own = usize::from(matches!(
        node.kind.as_str(),
        "bulletList" | "orderedList" | "taskList"
    ));
    own + node.content.iter().map(list_depth).max().unwrap_or(0)
}

/// The caret at the end of the last textblock of the first block (the list).
fn last_caret(doc: &Node) -> Caret {
    let mut path = vec![0];
    let mut node = doc.content.first().unwrap();
    while !is_textblock(node) {
        let last = node.content.len() - 1;
        path.push(last);
        node = node.content.last().unwrap();
    }
    Caret {
        path,
        offset: node.content.iter().map(units).sum(),
        stored: None,
        anchor: None,
        table: false,
        cells: None,
        node: false,
        undo: None,
    }
}

/// A list `levels` deep and, in the deepest, a second item that Tab would sink under the first.
fn nested_list(levels: usize) -> Node {
    let mut md: Vec<String> = (0..levels)
        .map(|k| format!("{}- n{k}", "  ".repeat(k)))
        .collect();
    md.push(format!("{}- last", "  ".repeat(levels - 1)));
    parse(&md.join("\n"))
}

#[test]
fn tab_stops_at_the_depth_the_parser_keeps() {
    // One level below the parser's limit, Tab still sinks the item; at the limit it does nothing
    // (a deeper note would not parse back, and serde_json refuses a document nested that deep).
    let doc = nested_list(15);
    assert_eq!(list_depth(&doc), 15);
    let (sunk, _) = apply(&doc, &last_caret(&doc), &Edit::Tab).unwrap();
    assert_eq!(list_depth(&sunk), 16);
    assert_eq!(parse(&serialize(&sunk)), sunk);
    assert!(serde_json::to_string(&sunk).is_ok());

    let doc = nested_list(16);
    assert_eq!(list_depth(&doc), 16);
    let (same, _) = apply(&doc, &last_caret(&doc), &Edit::Tab).unwrap();
    assert_eq!(list_depth(&same), 16);
    assert_eq!(parse(&serialize(&same)), same);
}

#[test]
fn a_long_paste_is_read_in_linear_time() {
    // `**a ` repeated took quadratic time to look through (this size: minutes).
    let doc = parse("");
    let caret = Caret {
        path: vec![0],
        offset: 0,
        stored: None,
        anchor: None,
        table: false,
        cells: None,
        node: false,
        undo: None,
    };
    let text = "**a ".repeat(400_000);
    assert!(apply(&doc, &caret, &Edit::Paste { text, html: None }).is_ok());
}

#[test]
fn an_undo_for_another_document_is_left_out() {
    // `**a**` typed: Backspace right after undoes the bold.
    let mut doc = parse(r"\*\*a\*");
    let mut caret = Caret {
        path: vec![0],
        offset: 4,
        stored: None,
        anchor: None,
        table: false,
        cells: None,
        node: false,
        undo: None,
    };
    let star = Edit::Replace {
        from: 4,
        to: 4,
        text: "*".to_owned(),
    };
    (doc, caret) = apply(&doc, &caret, &star).unwrap();
    assert!(caret.undo.is_some());
    let back = Edit::Replace {
        from: 0,
        to: 1,
        text: String::new(),
    };
    let (undone, _) = apply(&doc, &caret, &back).unwrap();
    assert_eq!(serialize(&undone), r"\*\*a\*\*");
    // When the document is not the one the rule left, the deletion is a deletion.
    let mut stale = caret.clone();
    if let Some(undo) = stale.undo.as_mut() {
        undo.at = vec![5];
    }
    let (deleted, at) = apply(&doc, &stale, &back).unwrap();
    assert_eq!(serialize(&deleted), "");
    assert_eq!(at.undo, None);
    // Nor when it has the same shape with other content: the bold `a` is a bold `b` now.
    let mut other = doc.clone();
    other.content[0].content[0].text = Some("b".to_owned());
    let (deleted, _) = apply(&other, &caret, &back).unwrap();
    assert_eq!(serialize(&deleted), "");
}

#[test]
fn an_undo_is_made_only_at_the_caret_the_rule_left() {
    // `- ` typed: a list, the caret at the start of its item; Backspace there undoes it.
    let doc = parse(r"\-");
    let start = Caret {
        path: vec![0],
        offset: 1,
        stored: None,
        anchor: None,
        table: false,
        cells: None,
        node: false,
        undo: None,
    };
    let space = Edit::Replace {
        from: 1,
        to: 1,
        text: " ".to_owned(),
    };
    let (doc, caret) = apply(&doc, &start, &space).unwrap();
    assert_eq!(caret.path, vec![0, 0, 0]);
    let (undone, _) = apply(&doc, &caret, &Edit::Backspace).unwrap();
    // The text "- ", which would be a list again without its backslash (6oMzaW6t).
    assert_eq!(serialize(&undone), r"\- ");
    // Backspace with the caret in another textblock (the empty line below the list) is that
    // textblock's: it joins the list, the rule stays.
    let below = Caret {
        path: vec![1],
        offset: 0,
        ..caret.clone()
    };
    let (joined, at) = apply(&doc, &below, &Edit::Backspace).unwrap();
    assert_eq!(at.path, vec![0, 0, 0]);
    assert_eq!(joined.content[0].kind, "bulletList");
    assert_eq!(at.undo, None);
}
