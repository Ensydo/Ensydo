//! The editor's rows (AhwwSInz): the document as a native shell draws it, one [`Row`] per
//! textblock in document order, so Kotlin needs no tree walk. A row says where its textblock is
//! (`path`, as [`Caret::path`](super::Caret)), what it is, how deep it sits in lists and quotes,
//! the marker beside it, its text and the marks on that text. Offsets are UTF-16 code units, a
//! `hardBreak` is `\n` and an `image` is U+FFFC in `text`, one unit each, so they are the
//! [`Caret`](super::Caret)'s offsets. A row in a table says which cell it is in (`cell`): the
//! rows of one cell follow each other, and so do the cells of a table, row by row.

use serde::Serialize;

use super::Node;
use super::links::{LinkRun, Origins, classify, comment_code, is_app};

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

/// Where a table cell is: what a shell needs to lay the cells of a table out as a grid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CellPlace {
    /// The child indices from the document to the table.
    pub table: Vec<usize>,
    /// The cell's row in the table.
    pub row: usize,
    /// The cell's column in its row.
    pub col: usize,
    /// How many rows the table has.
    pub rows: usize,
    /// How many columns it has (its widest row's cells).
    pub cols: usize,
    /// How the column's text is lined up (`left`, `center`, `right`), as the table's Markdown says
    /// it: the first cell of the column that has an alignment gives it.
    pub align: Option<String>,
    /// The block quotes around the table: drawn once around the grid, not in every cell (the
    /// cells' own rows count from zero inside it).
    pub quote: usize,
    /// The list levels around the table, likewise.
    pub depth: usize,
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
    /// Whether it is a code block a shell draws as a diagram (a Mermaid one: the language's
    /// name in any case, as the web's `isDiagramLanguage`), its text being the diagram's source.
    pub diagram: bool,
    /// Its text.
    pub text: String,
    /// The cell of a table it is in (none outside tables).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cell: Option<CellPlace>,
    /// The marks on the text.
    pub spans: Vec<Span>,
    /// Its links: where they open, and the tasks they point to (chips).
    pub links: Vec<LinkRun>,
    /// Its pictures (`![what it shows](address)`, each one U+FFFC in [`Row::text`]).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pictures: Vec<Picture>,
}

/// A picture in a row, as the web's editor shows it (`PictureLink` in `markdown-schema.ts`): not
/// loaded (whoever wrote the address would learn who read it, and when), but its [`text`] as a
/// link to it.
///
/// [`text`]: Picture::text
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    /// Where it is in the row's text, UTF-16 units (one unit long).
    pub at: usize,
    /// The address as stored.
    pub src: String,
    /// What is shown in its place: what it shows (`alt`), else its address (`renderText`).
    pub text: String,
    /// Where a tap opens it (`safeHref`); `None` for an address the app doesn't open.
    pub url: Option<String>,
}

/// Where a walk is: the nesting around the node it visits.
#[derive(Clone, Copy)]
struct Around<'a> {
    origins: &'a Origins,
    depth: usize,
    quote: usize,
    cell: Option<&'a CellPlace>,
    /// Whether the cell is a header cell.
    header: bool,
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
            cell: None,
            header: false,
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
            let cols = node
                .content
                .iter()
                .map(|r| r.content.len())
                .max()
                .unwrap_or(0);
            // Each column's, from its first cell that has one.
            let mut align: Vec<Option<&str>> = vec![None; cols];
            for tr in &node.content {
                for (cell, found) in tr.content.iter().zip(&mut align) {
                    if found.is_none() {
                        *found = cell
                            .attr("align")
                            .and_then(|a| a.as_str())
                            .filter(|a| matches!(*a, "left" | "center" | "right"));
                    }
                }
            }
            for (r, tr) in node.content.iter().enumerate() {
                path.push(r);
                for (c, cell) in tr.content.iter().enumerate() {
                    path.push(c);
                    let place = CellPlace {
                        table: path
                            .get(..path.len().saturating_sub(2))
                            .unwrap_or_default()
                            .to_vec(),
                        row: r,
                        col: c,
                        rows: node.content.len(),
                        cols,
                        align: align.get(c).copied().flatten().map(str::to_owned),
                        quote: around.quote,
                        depth: around.depth,
                    };
                    let inside = Around {
                        cell: Some(&place),
                        quote: 0,
                        depth: 0,
                        ..around
                    };
                    let header = cell.kind == "tableHeader";
                    children(cell, path, Around { header, ..inside }, out);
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
    let (text, spans, links, pictures) = inline(block, around.origins);
    let code = block.kind == "codeBlock";
    let kind = match (block.kind.as_str(), around.cell.is_some(), around.header) {
        ("heading", ..) => RowKind::Heading,
        ("codeBlock", ..) => RowKind::Code,
        (_, true, true) => RowKind::TableHeader,
        (_, true, false) => RowKind::TableCell,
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
        cell: around.cell.cloned(),
        diagram: code
            && is_diagram_language(block.attr("language").and_then(serde_json::Value::as_str)),
        text,
        spans: if code { Vec::new() } else { spans },
        links: if code { Vec::new() } else { links },
        pictures,
    }
}

/// Whether a code block's language is a diagram the apps draw (`isDiagramLanguage`).
fn is_diagram_language(language: Option<&str>) -> bool {
    language.is_some_and(|l| l.eq_ignore_ascii_case("mermaid"))
}

/// A textblock's text, the spans of its marked text, its links and its pictures.
fn inline(block: &Node, origins: &Origins) -> (String, Vec<Span>, Vec<LinkRun>, Vec<Picture>) {
    let mut text = String::new();
    let mut spans = Vec::new();
    let mut links = Vec::new();
    let mut pictures = Vec::new();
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
        if node.kind == "image" {
            let attr = |k| {
                node.attr(k)
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or_default()
            };
            let (src, alt) = (attr("src"), attr("alt"));
            pictures.push(Picture {
                at,
                src: src.to_owned(),
                text: if alt.is_empty() { src } else { alt }.to_owned(),
                url: super::edit::safe_href(src),
            });
        }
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
    (text, spans, links, pictures)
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
    let app = is_app(url.as_deref(), origins);
    let comment = task
        .as_ref()
        .and(url.as_deref())
        .and_then(comment_code)
        .map(str::to_owned);
    links.push(LinkRun {
        from,
        to,
        href,
        url,
        task,
        bare,
        app,
        comment,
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
    fn pictures_are_their_text_where_they_are_and_where_they_open() {
        let r = of(
            "A ![the plan](https://example.com/p.png) and ![](https://example.com/q.png) \
                    ![x](javascript:alert(1))",
        );
        let units: Vec<u16> = r[0].text.encode_utf16().collect();
        let p = &r[0].pictures;
        assert_eq!(p.len(), 3);
        assert_eq!(p[0].at, 2);
        assert_eq!(units[p[0].at], 0xfffc);
        assert_eq!(p[0].text, "the plan");
        assert_eq!(p[0].url.as_deref(), Some("https://example.com/p.png"));
        // Without words, its address shows.
        assert_eq!(p[1].text, "https://example.com/q.png");
        assert_eq!(units[p[1].at], 0xfffc);
        // An address the app doesn't open is shown all the same, and opens nothing.
        assert_eq!(
            (p[2].src.as_str(), p[2].url.as_deref()),
            ("javascript:alert(1)", None)
        );
        // A line that's only a picture is a paragraph with it; text without one has none.
        assert_eq!(of("![a](https://example.com/a.png)")[0].pictures.len(), 1);
        assert!(of("plain").iter().all(|r| r.pictures.is_empty()));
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
    fn a_link_to_a_tasks_comment_names_the_comment() {
        let origins = Origins::of("https://app.ensydo.com");
        let r = rows_for(
            &parse("[a](https://app.ensydo.com/t/x1#c-Cc12) [b](https://example.com/t/y2#c-Dd34)"),
            &origins,
        );
        let links = &r[0].links;
        assert_eq!(
            (links[0].task.as_deref(), links[0].comment.as_deref()),
            (Some("x1"), Some("Cc12"))
        );
        // Not a task of this server: no comment either.
        assert_eq!(
            (links[1].task.as_deref(), links[1].comment.as_deref()),
            (None, None)
        );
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
    fn code_and_tables_are_rows_like_the_others() {
        let r = of("```\nlet x = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |");
        assert_eq!(r[0].kind, RowKind::Code);
        assert_eq!(r[0].text, "let x = 1;");
        assert!(r[0].cell.is_none());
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
    }

    #[test]
    fn a_table_cell_says_where_it_is() {
        let r = of("x\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n| 3 | 4 |");
        let places: Vec<_> = r[1..]
            .iter()
            .map(|r| {
                let c = r.cell.as_ref().unwrap();
                (
                    c.table.clone(),
                    c.row,
                    c.col,
                    c.rows,
                    c.cols,
                    c.align.clone(),
                )
            })
            .collect();
        let left = Some("left".to_owned());
        let right = Some("right".to_owned());
        assert_eq!(
            places,
            vec![
                (vec![1], 0, 0, 3, 2, left.clone()),
                (vec![1], 0, 1, 3, 2, right.clone()),
                (vec![1], 1, 0, 3, 2, left.clone()),
                (vec![1], 1, 1, 3, 2, right.clone()),
                (vec![1], 2, 0, 3, 2, left),
                (vec![1], 2, 1, 3, 2, right),
            ]
        );
        // The row's path leads to the cell's paragraph, below the table's.
        assert_eq!(r[2].path, vec![1, 0, 1, 0]);
        assert!(r[0].cell.is_none());
        let json = serde_json::to_value(&r[1]).unwrap();
        assert_eq!(json["cell"]["table"], serde_json::json!([1]));
        assert!(serde_json::to_value(&r[0]).unwrap().get("cell").is_none());
    }

    #[test]
    fn a_table_in_a_quote_or_a_list_keeps_its_bars_and_indent_out_of_its_cells() {
        let r = of("> | a |\n> |---|\n> | 1 |");
        assert!(!r.is_empty());
        for row in &r {
            let c = row.cell.as_ref().unwrap();
            assert_eq!((row.quote, row.depth), (0, 0));
            assert_eq!((c.quote, c.depth), (1, 0));
        }
        let r = of("- x\n\n  | a |\n  |---|\n  | 1 |");
        let cells: Vec<_> = r.iter().filter(|r| r.cell.is_some()).collect();
        assert_eq!(cells.len(), 2);
        for row in cells {
            let c = row.cell.as_ref().unwrap();
            assert_eq!((row.quote, row.depth, c.quote, c.depth), (0, 0, 0, 1));
        }
    }

    #[test]
    fn a_cell_with_blocks_has_a_row_for_each() {
        use crate::markdown::{Caret, Edit, apply};
        let doc = parse("| a | b |\n|---|---|\n| 1 | 2 |");
        let at = |path: Vec<usize>, offset| Caret {
            path,
            offset,
            stored: None,
            anchor: None,
            table: false,
            cells: None,
            node: false,
            undo: None,
        };
        let (doc, caret) = apply(&doc, &at(vec![0, 1, 0, 0], 1), &Edit::Enter).unwrap();
        let (doc, _) = apply(
            &doc,
            &caret,
            &Edit::Replace {
                from: 0,
                to: 0,
                text: "x".into(),
            },
        )
        .unwrap();
        let r = rows(&doc);
        let cell: Vec<_> = r
            .iter()
            .filter(|r| r.cell.as_ref().is_some_and(|c| (c.row, c.col) == (1, 0)))
            .map(|r| (r.path.clone(), r.text.as_str()))
            .collect();
        assert_eq!(cell, vec![(vec![0, 1, 0, 0], "1"), (vec![0, 1, 0, 1], "x")]);
    }

    #[test]
    fn a_mermaid_code_block_is_a_diagram() {
        let r = of(
            "```mermaid\ngraph TD\n  A --> B\n```\n\n```Mermaid\nflowchart LR\n```\n\n```js\nlet x;\n```\n\n```\nplain\n```\n\ntext",
        );
        let flags: Vec<_> = r.iter().map(|r| r.diagram).collect();
        assert_eq!(flags, vec![true, true, false, false, false]);
        assert_eq!(r[0].text, "graph TD\n  A --> B");
        assert_eq!(r[0].kind, RowKind::Code);
        let json = serde_json::to_value(&r[0]).unwrap();
        assert_eq!(json["diagram"], true);
        assert_eq!(serde_json::to_value(&r[2]).unwrap()["diagram"], false);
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
                anchor: None,
                table: false,
                cells: None,
                node: false,
                undo: None,
            };
            assert!(apply(&doc, &caret, &Edit::ToggleCheck).is_ok());
        }
    }

    #[test]
    fn a_long_tables_rows_are_made_in_linear_time() {
        crate::ahead::assert_linear(
            |part| "|a|b|\n|-|-|\n".repeat(6000 / part),
            |text| {
                let _ = rows(&parse(text));
            },
        );
    }
}
