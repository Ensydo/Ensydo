//! The editor's rows (AhwwSInz): the document as a native shell draws it, one [`Row`] per
//! textblock in document order, so Kotlin needs no tree walk. A row says where its textblock is
//! (`path`, as [`Caret::path`](super::Caret)), what it is, how deep it sits in lists and quotes,
//! the marker beside it, its text and the marks on that text. Offsets are UTF-16 code units, a
//! `hardBreak` is `\n` and an `image` is U+FFFC in `text`, one unit each, so they are the
//! [`Caret`](super::Caret)'s offsets.

use serde::Serialize;

use super::Node;
use super::links::{LinkRun, Origins, classify};

/// What a row's textblock is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RowKind {
    /// A paragraph (also a list item's text).
    Paragraph,
    /// A heading (its `level`).
    Heading,
    /// A code block.
    Code,
    /// A paragraph in a table's body cell.
    TableCell,
    /// A paragraph in a table's header cell.
    TableHeader,
}

/// What is drawn beside a row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Marker {
    /// Nothing.
    None,
    /// A bullet.
    Bullet,
    /// A number (the list's `start` plus the item's place).
    Number {
        /// The number.
        n: u64,
    },
    /// A checkbox.
    Check {
        /// Whether it is ticked.
        checked: bool,
    },
}

/// A mark on a span.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SpanMark {
    /// Bold.
    Bold,
    /// Italic.
    Italic,
    /// Strikethrough.
    Strike,
    /// Inline code.
    Code,
    /// A link.
    Link {
        /// Where it points (empty when the link has no address).
        href: String,
    },
}

/// A marked stretch of a row's text; unmarked text has no span.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Span {
    /// Start, UTF-16 units.
    pub from: usize,
    /// End, UTF-16 units.
    pub to: usize,
    /// Its marks.
    pub marks: Vec<SpanMark>,
}

/// One textblock of the document, as the editor draws it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    /// The child indices from the document to the textblock (`Caret::path`).
    pub path: Vec<usize>,
    /// What it is.
    pub kind: RowKind,
    /// A heading's level (0 for the others).
    pub level: u8,
    /// How many list items enclose it.
    pub depth: usize,
    /// What is drawn beside it: only on a list item's first textblock.
    pub marker: Marker,
    /// How many quotes enclose it.
    pub quote: usize,
    /// Whether the editor shows it but doesn't edit it yet (code blocks, tables).
    pub read_only: bool,
    /// Its text.
    pub text: String,
    /// The marks on the text.
    pub spans: Vec<Span>,
    /// Its links: where they open, and the tasks they point to (chips).
    pub links: Vec<LinkRun>,
}

/// Where a walk is: the nesting around the node it visits.
#[derive(Clone, Copy)]
struct Around<'a> {
    origins: &'a Origins,
    depth: usize,
    quote: usize,
    table: Option<bool>,
}

/// The rows of a document: one per textblock, in document order. No link points to a task of
/// the server (nothing says which it is, [`rows_for`]).
#[must_use]
pub fn rows(doc: &Node) -> Vec<Row> {
    rows_for(doc, &Origins::default())
}

/// The rows of a document, with the links to tasks of the server `origins` names found.
#[must_use]
pub fn rows_for(doc: &Node, origins: &Origins) -> Vec<Row> {
    let mut out = Vec::new();
    let mut path = Vec::new();
    children(
        doc,
        &mut path,
        Around {
            origins,
            depth: 0,
            quote: 0,
            table: None,
        },
        &mut out,
    );
    out
}

/// A list item's marker, from its list and its place in it.
fn item_marker(list: &Node, item: &Node, index: usize) -> Marker {
    match item.kind.as_str() {
        "taskItem" => Marker::Check {
            checked: item.attr("checked").and_then(serde_json::Value::as_bool) == Some(true),
        },
        _ if list.kind == "orderedList" => {
            let start = list
                .attr("start")
                .and_then(serde_json::Value::as_u64)
                .unwrap_or(1);
            Marker::Number {
                n: start.saturating_add(index as u64),
            }
        }
        _ => Marker::Bullet,
    }
}

/// The rows of a node's children.
fn children(node: &Node, path: &mut Vec<usize>, around: Around<'_>, out: &mut Vec<Row>) {
    for (i, child) in node.content.iter().enumerate() {
        path.push(i);
        visit(child, path, around, None, out);
        path.pop();
    }
}

/// The rows of one node: a textblock is a row, a container's children are walked.
fn visit(
    node: &Node,
    path: &mut Vec<usize>,
    around: Around<'_>,
    marker: Option<Marker>,
    out: &mut Vec<Row>,
) {
    match node.kind.as_str() {
        "paragraph" | "heading" | "codeBlock" => {
            out.push(row(node, path, around, marker.unwrap_or(Marker::None)));
        }
        "blockquote" => {
            let inner = Around {
                quote: around.quote + 1,
                ..around
            };
            children(node, path, inner, out);
        }
        "bulletList" | "orderedList" | "taskList" => {
            for (j, item) in node.content.iter().enumerate() {
                path.push(j);
                let inner = Around {
                    depth: around.depth + 1,
                    ..around
                };
                let m = item_marker(node, item, j);
                for (k, child) in item.content.iter().enumerate() {
                    path.push(k);
                    // Only the item's first block carries the marker.
                    let own = (k == 0).then(|| m.clone());
                    visit(child, path, inner, own, out);
                    path.pop();
                }
                path.pop();
            }
        }
        "table" => {
            for (r, tr) in node.content.iter().enumerate() {
                path.push(r);
                for (c, cell) in tr.content.iter().enumerate() {
                    path.push(c);
                    let header = Around {
                        table: Some(cell.kind == "tableHeader"),
                        ..around
                    };
                    children(cell, path, header, out);
                    path.pop();
                }
                path.pop();
            }
        }
        _ => {
            children(node, path, around, out);
        }
    }
}

/// A textblock as a row.
fn row(block: &Node, path: &[usize], around: Around<'_>, marker: Marker) -> Row {
    let (text, spans, links) = inline(block, around.origins);
    let code = block.kind == "codeBlock";
    let kind = match (block.kind.as_str(), around.table) {
        ("heading", _) => RowKind::Heading,
        ("codeBlock", _) => RowKind::Code,
        (_, Some(true)) => RowKind::TableHeader,
        (_, Some(false)) => RowKind::TableCell,
        _ => RowKind::Paragraph,
    };
    let level = if kind == RowKind::Heading {
        block
            .attr("level")
            .and_then(serde_json::Value::as_u64)
            .map_or(1, |l| l.clamp(1, 6) as u8)
    } else {
        0
    };
    Row {
        path: path.to_vec(),
        kind,
        level,
        depth: around.depth,
        marker,
        quote: around.quote,
        read_only: code || around.table.is_some(),
        text,
        spans: if code { Vec::new() } else { spans },
        links: if code { Vec::new() } else { links },
    }
}

/// A textblock's text, the spans of its marked text and its links.
fn inline(block: &Node, origins: &Origins) -> (String, Vec<Span>, Vec<LinkRun>) {
    let mut text = String::new();
    let mut spans = Vec::new();
    let mut links = Vec::new();
    // The link being read: its address, where it starts and its text so far.
    let mut run: Option<(String, usize, String)> = None;
    let mut at = 0usize;
    for node in &block.content {
        let piece = match (node.kind.as_str(), node.text.as_deref()) {
            (_, Some(t)) => t,
            ("hardBreak", None) => "\n",
            _ => "\u{fffc}",
        };
        let len = piece.encode_utf16().count();
        let marks: Vec<SpanMark> = node
            .marks
            .iter()
            .filter_map(|m| match m.kind.as_str() {
                "bold" => Some(SpanMark::Bold),
                "italic" => Some(SpanMark::Italic),
                "strike" => Some(SpanMark::Strike),
                "code" => Some(SpanMark::Code),
                "link" => Some(SpanMark::Link { href: href_of(m) }),
                _ => None,
            })
            .collect();
        // Text with the same address next to each other is one link (`task-link-marks.ts`).
        let href = node
            .text
            .as_ref()
            .and_then(|_| node.marks.iter().find(|m| m.kind == "link"))
            .map(href_of)
            .filter(|h| !h.is_empty());
        match (&mut run, href) {
            (Some((open, _, linked)), Some(h)) if *open == h => linked.push_str(piece),
            (current, h) => {
                finish(current.take(), at, origins, &mut links);
                *current = h.map(|h| (h, at, piece.to_owned()));
            }
        }
        if !marks.is_empty() && len > 0 {
            spans.push(Span {
                from: at,
                to: at + len,
                marks,
            });
        }
        text.push_str(piece);
        at += len;
    }
    finish(run, at, origins, &mut links);
    (text, spans, links)
}

/// A link mark's address (empty when it has none).
fn href_of(mark: &super::Mark) -> String {
    mark.attr("href")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// Ends the link `run` at `to`.
fn finish(
    run: Option<(String, usize, String)>,
    to: usize,
    origins: &Origins,
    links: &mut Vec<LinkRun>,
) {
    let Some((href, from, text)) = run else {
        return;
    };
    let (url, task, bare) = classify(&href, &text, origins);
    links.push(LinkRun {
        from,
        to,
        href,
        url,
        task,
        bare,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::markdown::{parse, task_codes};

    fn of(md: &str) -> Vec<Row> {
        rows(&parse(md))
    }

    #[test]
    fn paragraphs_and_headings() {
        let r = of("# Title\n\nSome text");
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].kind, RowKind::Heading);
        assert_eq!(r[0].level, 1);
        assert_eq!(r[0].path, vec![0]);
        assert_eq!(r[1].kind, RowKind::Paragraph);
        assert_eq!(r[1].text, "Some text");
        assert_eq!(r[1].marker, Marker::None);
    }

    #[test]
    fn ordered_numbers_follow_start() {
        let r = of("3. a\n4. b\n5. c");
        let n: Vec<_> = r.iter().map(|r| r.marker.clone()).collect();
        assert_eq!(
            n,
            vec![
                Marker::Number { n: 3 },
                Marker::Number { n: 4 },
                Marker::Number { n: 5 }
            ]
        );
        assert_eq!(r[1].path, vec![0, 1, 0]);
        assert_eq!(r[1].depth, 1);
    }

    #[test]
    fn nested_checklist_and_marker_on_first_block_only() {
        let r = of("- [ ] a\n  - [x] b\n- [ ] c");
        assert_eq!(r.len(), 3);
        assert_eq!(r[0].marker, Marker::Check { checked: false });
        assert_eq!(r[1].marker, Marker::Check { checked: true });
        assert_eq!((r[0].depth, r[1].depth, r[2].depth), (1, 2, 1));
        let doc = parse("- one\n\n  more");
        let r = rows(&doc);
        assert_eq!(r[0].marker, Marker::Bullet);
        assert_eq!(r[1].marker, Marker::None);
        assert_eq!(r[1].depth, 1);
    }

    #[test]
    fn quotes_count() {
        let r = of("> a\n>\n> > b");
        assert_eq!(r.iter().map(|r| r.quote).collect::<Vec<_>>(), vec![1, 2]);
    }

    #[test]
    fn spans_and_hard_breaks_in_utf16() {
        let r = of("😀 **bold** and [a link](https://x.y)  \nnext *it*");
        assert_eq!(r.len(), 1);
        let row = &r[0];
        assert!(row.text.starts_with("😀 bold and a link\nnext it"));
        let bold = &row.spans[0];
        // The emoji is two UTF-16 units, then a space.
        assert_eq!((bold.from, bold.to), (3, 7));
        assert_eq!(bold.marks, vec![SpanMark::Bold]);
        assert_eq!(
            row.spans[1].marks,
            vec![SpanMark::Link {
                href: "https://x.y".to_owned()
            }]
        );
        assert_eq!(row.spans[2].marks, vec![SpanMark::Italic]);
        assert_eq!(row.text.encode_utf16().count(), row.spans[2].to);
    }

    #[test]
    fn links_say_where_they_open_and_which_task_they_are() {
        let origins = Origins::of("https://app.ensydo.com");
        let doc = parse(
            "See [the plan](https://app.ensydo.com/t/M8mii9G2), https://app.ensydo.com/t/abcd1234 and \
             [it](https://example.com/a) or [x](javascript:alert(1)) 😀 [t](https://app.ensydo.com/t/zzzz9999)",
        );
        let r = rows_for(&doc, &origins);
        let links = &r[0].links;
        assert_eq!(links.len(), 5);
        assert_eq!(links[0].task.as_deref(), Some("M8mii9G2"));
        assert!(!links[0].bare);
        assert_eq!(r[0].text.get(4..12), Some("the plan"));
        assert_eq!((links[0].from, links[0].to), (4, 12));
        // A pasted address is a bare chip, the title comes in its place.
        assert_eq!(links[1].task.as_deref(), Some("abcd1234"));
        assert!(links[1].bare);
        assert_eq!(links[2].task, None);
        assert_eq!(links[2].url.as_deref(), Some("https://example.com/a"));
        // An address the app doesn't open has no `url`.
        assert_eq!(links[3].url, None);
        assert_eq!(links[4].task.as_deref(), Some("zzzz9999"));
        // The emoji is two units: the offsets are UTF-16 as the spans'.
        let units: Vec<u16> = r[0].text.encode_utf16().collect();
        assert_eq!(
            String::from_utf16_lossy(&units[links[4].from..links[4].to]),
            "t"
        );
        // Without the server, no task links, and the addresses open all the same.
        let plain = rows(&doc);
        assert!(plain[0].links.iter().all(|l| l.task.is_none()));
        assert_eq!(
            plain[0].links[0].url.as_deref(),
            Some("https://app.ensydo.com/t/M8mii9G2")
        );
    }

    #[test]
    fn one_link_is_one_run_over_its_marks_and_two_are_two() {
        let origins = Origins::of("https://app.ensydo.com");
        let r = rows_for(
            &parse("[a **b** c](https://app.ensydo.com/t/x1)[d](https://app.ensydo.com/t/y2)"),
            &origins,
        );
        let links = &r[0].links;
        assert_eq!(links.len(), 2);
        assert_eq!(
            (links[0].from, links[0].to, links[0].task.as_deref()),
            (0, 5, Some("x1"))
        );
        assert_eq!(
            (links[1].from, links[1].to, links[1].task.as_deref()),
            (5, 6, Some("y2"))
        );
        // A hard break ends a link, as a node that isn't text does on the web.
        let r = rows_for(&parse("[a  \nb](https://example.com)"), &origins);
        assert!(r[0].links.len() <= 2);
        assert!(r[0].links.iter().all(|l| l.href == "https://example.com"));
    }

    #[test]
    fn the_codes_a_markdown_links_to_are_listed_once_whatever_the_server() {
        assert_eq!(
            task_codes(
                "[a](https://x.example/t/AAAA1111) [b](https://app.ensydo.com/t/BBBB2222) [c](https://x.example/t/AAAA1111) [d](https://example.com/l/CCCC3333) /t/EEEE5555"
            ),
            vec!["AAAA1111", "BBBB2222"]
        );
        assert!(task_codes("nothing here").is_empty());
    }

    #[test]
    fn code_and_tables_are_read_only() {
        let r = of("```\nlet x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |");
        assert_eq!(r[0].kind, RowKind::Code);
        assert!(r[0].read_only);
        assert_eq!(r[0].text, "let x = 1;");
        let cells: Vec<_> = r[1..].iter().map(|r| (r.kind, r.text.as_str())).collect();
        assert_eq!(
            cells,
            vec![
                (RowKind::TableHeader, "a"),
                (RowKind::TableHeader, "b"),
                (RowKind::TableCell, "1"),
                (RowKind::TableCell, "2")
            ]
        );
        assert!(r[1..].iter().all(|r| r.read_only));
    }

    #[test]
    fn every_row_path_is_a_caret_the_edits_accept() {
        use crate::markdown::{Caret, Edit, apply};
        let doc = parse("# h\n\n- [ ] a\n  - [x] b\n\n> q\n\n1. x");
        for row in rows(&doc) {
            let caret = Caret {
                path: row.path,
                offset: 0,
                stored: None,
            };
            assert!(apply(&doc, &caret, &Edit::ToggleCheck).is_ok());
        }
    }
}
