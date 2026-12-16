//! The editor's rows (AhwwSInz): the document as a native shell draws it, one [`Row`] per
//! textblock in document order, so Kotlin needs no tree walk. A row says where its textblock is
//! (`path`, as [`Caret::path`](super::Caret)), what it is, how deep it sits in lists and quotes,
//! the marker beside it, its text and the marks on that text. Offsets are UTF-16 code units, a
//! `hardBreak` is `\n` and an `image` is U+FFFC in `text`, one unit each, so they are the
//! [`Caret`](super::Caret)'s offsets.

use serde::Serialize;

use super::Node;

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
}

/// Where a walk is: the nesting around the node it visits.
#[derive(Clone, Copy)]
struct Around {
    depth: usize,
    quote: usize,
    table: Option<bool>,
}

/// The rows of a document: one per textblock, in document order.
#[must_use]
pub fn rows(doc: &Node) -> Vec<Row> {
    let mut out = Vec::new();
    let mut path = Vec::new();
    children(
        doc,
        &mut path,
        Around {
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
fn children(node: &Node, path: &mut Vec<usize>, around: Around, out: &mut Vec<Row>) {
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
    around: Around,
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
fn row(block: &Node, path: &[usize], around: Around, marker: Marker) -> Row {
    let (text, spans) = inline(block);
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
    }
}

/// A textblock's text and the spans of its marked text.
fn inline(block: &Node) -> (String, Vec<Span>) {
    let mut text = String::new();
    let mut spans = Vec::new();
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
                "link" => Some(SpanMark::Link {
                    href: m
                        .attr("href")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or_default()
                        .to_owned(),
                }),
                _ => None,
            })
            .collect();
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
    (text, spans)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::markdown::parse;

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
