//! Markdown read into the document as Tiptap reads it (`@tiptap/markdown` `MarkdownManager.parse`
//! on `marked`'s tokens, with the extensions of `markdown-schema.ts`).
//!
//! `pulldown-cmark` reads the structure and `marked`'s differences are bridged on top of it:
//! blank lines between blocks become the empty paragraphs `createImplicitEmptyParagraphsFromSpace`
//! makes, Tiptap's own tokenizers for checklists and ordered lists take their lines first
//! (`lists.rs`), raw HTML stays text (`htmlAsLiteralText`), bare addresses are links (`marked`'s
//! `url`), and the spaces the text keeps at its line ends are put back (`inline.rs`).
//!
//! Hostile input can't overflow the stack: containers (quotes, list items) nest at most
//! [`MAX_DEPTH`] deep and marks at most `MAX_INLINE_DEPTH`; what is nested deeper is read as
//! plain text. That keeps the document's nodes under 50 levels deep as well. The web's reader has
//! the same limits (`markdown-parser.ts`); only the lines of a list below them can be split into
//! paragraphs differently there.

mod inline;
mod lists;

use std::ops::Range;

use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use serde_json::Value;

use self::inline::{
    Inl, autolinks, build, inline_depth, literal_html, nodes, protect_urls, restore, with_blanks,
};
use super::Node;
use super::source::Piece;

/// How deep containers (block quotes, list items) nest before the rest is read as plain text.
pub(super) const MAX_DEPTH: usize = 16;

/// The options `pulldown-cmark` reads with.
fn options() -> Options {
    Options::ENABLE_TABLES | Options::ENABLE_TASKLISTS | Options::ENABLE_STRIKETHROUGH
}

/// `MarkdownManager.parse`: the document a note's Markdown is, as the web's editor reads it.
/// Fixtures: `fixtures/markdown/corpus.json` (`doc`).
#[must_use]
pub fn parse(markdown: &str) -> Node {
    read(markdown).1
}

/// [`parse`], with the text its line ends made one (`\n`) and where each block is in that.
pub(super) fn read(markdown: &str) -> (String, Node, Vec<Piece>) {
    // `Lexer.lex`: line ends are `\n`.
    let src = markdown.replace("\r\n", "\n").replace('\r', "\n");
    // `marked` reads a lone marker with spaces after it as text, not as an empty item.
    let mut chars = src.chars();
    if matches!(chars.next(), Some('-' | '*' | '+'))
        && !src.ends_with('\n')
        && src.len() > 1
        && chars.all(|c| c == ' ')
    {
        let text = Node::text(&src, vec![]);
        let doc =
            Node::new("doc").with_content(vec![Node::new("paragraph").with_content(vec![text])]);
        let piece = Piece {
            text: 0..src.len(),
            nodes: 0..1,
        };
        return (src, doc, vec![piece]);
    }
    let blocks = lex(&src, 0);
    let mut pieces = vec![];
    let mut doc = Node::new("doc").with_content(assemble(&src, &blocks, false, true, &mut pieces));
    restore(&mut doc);
    (src, doc, pieces)
}

/// `lexer.blockTokens` with Tiptap's tokenizers: the blocks of `src`, where they are in it.
fn lex(src: &str, nest: usize) -> Vec<Blk> {
    let protected = protect_urls(src, options());
    let text = protected.as_deref().unwrap_or(src);
    let mut reader = Reader::new(text, nest);
    let blocks = reader.blocks();
    reader.finish(blocks)
}

/// The nodes of `text`'s blocks (`parseChildren` of `lexer.blockTokens(text)`).
fn block_nodes(text: &str, nest: usize) -> Vec<Node> {
    if nest >= MAX_DEPTH {
        return plain_paragraph(text);
    }
    lex(text, nest)
        .into_iter()
        .flat_map(|blk| blk.nodes)
        .collect()
}

/// The inline nodes of `text` (`lexer.inlineTokens`): a paragraph's content, where nothing in the
/// text starts a block. With `nbsp`, a lone `&nbsp;` is nothing (`paragraph.parseMarkdown`).
fn inline_text(text: &str, nest: usize, nbsp: bool) -> Vec<Node> {
    if nest >= MAX_DEPTH {
        return plain_paragraph(text)
            .into_iter()
            .flat_map(|p| p.content)
            .collect();
    }
    let escaped: Vec<String> = text.split('\n').map(escape_line).collect();
    let escaped = escaped.join("\n");
    let mut reader = Reader::with(&escaped, nest + 1, options() - Options::ENABLE_TABLES);
    reader.nbsp = nbsp;
    reader.tables = false;
    let mut blocks = reader.blocks();
    match blocks.pop() {
        Some(Blk {
            kind: Kind::Paragraph,
            nodes,
            ..
        }) if blocks.is_empty() => nodes
            .into_iter()
            .next()
            .map(|n| n.content)
            .unwrap_or_default(),
        _ if text.trim().is_empty() => vec![],
        _ => vec![Node::text(text.trim_end(), vec![])],
    }
}

/// `text` as one paragraph of plain text (nothing when it's blank).
fn plain_paragraph(text: &str) -> Vec<Node> {
    let text = text.trim();
    if text.is_empty() {
        vec![]
    } else {
        vec![Node::new("paragraph").with_content(vec![Node::text(text, vec![])])]
    }
}

/// A line of inline text, made so that it can't start a block (`marked`'s `inlineTokens` doesn't
/// look for blocks, `pulldown-cmark` would).
fn escape_line(line: &str) -> String {
    let body = line.trim_start_matches([' ', '\t']);
    let white = line.get(..line.len() - body.len()).unwrap_or("");
    let first = body.chars().next();
    let same = |c: char| body.chars().all(|d| d == c || d == ' ' || d == '\t');
    let block = match first {
        Some('#') => {
            let hashes = body.chars().take_while(|c| *c == '#').count();
            hashes <= 6
                && body
                    .get(hashes..)
                    .is_some_and(|t| t.is_empty() || t.starts_with([' ', '\t']))
        }
        Some('>') => true,
        Some(c @ ('`' | '~')) => body.chars().take_while(|d| *d == c).count() >= 3,
        Some(c @ ('-' | '*' | '+' | '_' | '=')) => {
            let count = body.chars().filter(|d| *d == c).count();
            let bullet = c != '_'
                && c != '='
                && body
                    .get(1..)
                    .is_some_and(|t| t.is_empty() || t.starts_with([' ', '\t']));
            bullet || (c != '+' && same(c) && (count >= 3 || c == '-' || c == '='))
        }
        Some(c) if c.is_ascii_digit() => {
            let digits = body.chars().take_while(char::is_ascii_digit).count();
            let after = body.get(digits..).unwrap_or("");
            if after.starts_with(['.', ')'])
                && after
                    .get(1..)
                    .is_some_and(|t| t.is_empty() || t.starts_with([' ', '\t']))
            {
                return format!("{white}{}\\{}", body.get(..digits).unwrap_or(""), after);
            }
            false
        }
        Some('[') => body
            .find("]:")
            .is_some_and(|at| !body.get(..at).unwrap_or("").contains(']')),
        _ => false,
    };
    if block {
        format!("{white}\\{body}")
    } else {
        line.to_owned()
    }
}

/// `codeLanguage` (`safe-markdown.ts`): the info string's first word, if it looks like a language.
/// Where a table starts inside a paragraph (a header row with pipes, then a delimiter row).
fn table_start(src: &str, range: &Range<usize>) -> Option<usize> {
    let text = slice(src, range.clone());
    let mut lines = text.split_inclusive('\n').scan(range.start, |at, line| {
        let start = *at;
        *at += line.len();
        Some((start, line.trim_end_matches(['\n', ' ', '\t'])))
    });
    lines.next()?;
    let mut header = lines.next()?;
    for next in lines {
        let delimiter = next.1.trim_start_matches(' ');
        let row = !delimiter.is_empty()
            && delimiter.contains('-')
            && delimiter
                .chars()
                .all(|c| matches!(c, '|' | ':' | '-' | ' '))
            && next.1.len() - delimiter.len() < 4;
        if row && header.1.contains('|') {
            return Some(header.0);
        }
        header = next;
    }
    None
}

fn code_language(info: &str) -> Option<String> {
    let word = info.split_whitespace().next()?;
    let fine = (1..=20).contains(&word.chars().count())
        && word
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '+' | '-'));
    fine.then(|| word.to_owned())
}

/// A piece of the source, `""` when the range is off.
fn slice(src: &str, range: Range<usize>) -> &str {
    src.get(range).unwrap_or("")
}

/// Where a block ends: before the line ends and the spaces after its last character. With
/// `keep_spaces` only the line ends go.
fn trim_end_of(src: &str, end: usize, keep_spaces: bool) -> usize {
    let text = slice(src, 0..end);
    if keep_spaces {
        text.trim_end_matches('\n').len()
    } else {
        text.trim_end().len()
    }
}

/// Where the line of `at` starts.
fn line_start(src: &str, at: usize) -> usize {
    src.get(..at)
        .and_then(|s| s.rfind('\n'))
        .map_or(0, |i| i + 1)
}

/// What a block is, for the rules that look at the first block of an item.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Paragraph,
    Heading,
    Quote,
    Code,
    List { ordered: bool },
    Table,
    Rule,
    Html,
    Definition,
}

/// A block read: its nodes (a list that holds checkboxes and bullets is several), what it is and
/// where it is in the source.
#[derive(Debug, Clone)]
struct Blk {
    kind: Kind,
    nodes: Vec<Node>,
    /// Where its first character is.
    raw_start: usize,
    /// Where its first line starts.
    start: usize,
    /// Where its last character is.
    end: usize,
    /// Whether it is settled: a list that was split or taken by a tokenizer of Tiptap's.
    fixed: bool,
}

impl Blk {
    fn shifted(mut self, by: usize) -> Self {
        self.raw_start += by;
        self.start += by;
        self.end += by;
        self
    }
}

/// A list item read.
struct Item {
    node: Node,
    task: bool,
    raw_start: usize,
    start: usize,
    end: usize,
}

struct Reader<'a> {
    src: &'a str,
    events: Vec<(Event<'a>, Range<usize>)>,
    definitions: Vec<Range<usize>>,
    pos: usize,
    /// How many containers deep the blocks being read are, in this reader.
    depth: usize,
    /// How many containers deep this reader's text is (it was cut out of one).
    nest: usize,
    /// The column the lines of the text being read are cut at (an item's), `None` in a quote.
    indent: Option<usize>,
    /// Whether a paragraph of only `&nbsp;` is an empty one.
    nbsp: bool,
    /// Whether a table can start in a paragraph (not in inline text).
    tables: bool,
}

impl<'a> Reader<'a> {
    fn new(src: &'a str, nest: usize) -> Self {
        Self::with(src, nest, options())
    }

    fn with(src: &'a str, nest: usize, options: Options) -> Self {
        let mut iter = Parser::new_ext(src, options).into_offset_iter();
        let mut events = vec![];
        for item in iter.by_ref() {
            events.push(item);
        }
        let mut definitions: Vec<Range<usize>> = iter
            .reference_definitions()
            .iter()
            .map(|(_, def)| def.span.clone())
            .collect();
        definitions.sort_by_key(|r| r.start);
        Self {
            src,
            events,
            definitions,
            pos: 0,
            depth: 0,
            nest,
            indent: Some(0),
            nbsp: true,
            tables: true,
        }
    }

    /// How deep in containers the reader is.
    fn level(&self) -> usize {
        self.nest + self.depth
    }

    fn peek(&self) -> Option<(Event<'a>, Range<usize>)> {
        self.events.get(self.pos).cloned()
    }

    /// The first event at or after `from` that isn't part of inline content.
    fn inline_end(&self, from: usize) -> usize {
        let mut depth = 0_isize;
        let mut at = from;
        while let Some((event, _)) = self.events.get(at) {
            match inline_depth(event) {
                Some(step) => {
                    if depth + step < 0 {
                        break;
                    }
                    depth += step;
                }
                None => break,
            }
            at += 1;
        }
        at
    }

    /// The events in `from..to` as inline nodes, as `parseInlineTokens` reads them.
    fn inline_nodes(&self, from: usize, to: usize) -> Vec<Node> {
        let events = self.events.get(from..to).unwrap_or(&[]);
        let inls = build(self.src, events);
        self.finish_inline(&inls)
    }

    fn finish_inline(&self, inls: &[Inl]) -> Vec<Node> {
        let inls = literal_html(self.src, inls);
        let inls = autolinks(inls);
        nodes(self.src, &inls)
    }

    /// Blocks up to the end of what's open (not consumed), or the end of the events.
    fn blocks(&mut self) -> Vec<Blk> {
        let mut out = vec![];
        while let Some((event, range)) = self.peek() {
            if inline_depth(&event).is_some() {
                // Tight list items hold their text without a paragraph.
                let end = self.inline_end(self.pos).max(self.pos + 1);
                let from = self.pos;
                let first = self.events.get(from).map_or(0, |(_, r)| r.start);
                let last = self.events.get(end - 1).map_or(first, |(_, r)| r.end);
                self.pos = end;
                let range = first..last;
                out.extend(self.paragraph_from(from, end, &range, &range));
                continue;
            }
            match event {
                Event::End(_) => break,
                Event::Start(tag) => {
                    self.pos += 1;
                    match tag {
                        Tag::Paragraph => out.extend(self.paragraph(&range)),
                        Tag::Heading { level, .. } => {
                            out.push(self.heading(&range, level as u8));
                        }
                        Tag::BlockQuote(_) => out.push(self.quote(&range)),
                        Tag::CodeBlock(kind) => out.push(self.code(&range, &kind)),
                        Tag::List(first) => out.extend(self.list(first, &range)),
                        Tag::HtmlBlock => out.push(self.html_block(&range)),
                        Tag::Table(aligns) => out.push(self.table(&range, &aligns)),
                        _ => {}
                    }
                }
                Event::Rule => {
                    self.pos += 1;
                    out.push(self.blk(Kind::Rule, vec![Node::new("horizontalRule")], &range));
                }
                _ => self.pos += 1,
            }
        }
        out
    }

    fn blk(&self, kind: Kind, nodes: Vec<Node>, range: &Range<usize>) -> Blk {
        Blk {
            kind,
            nodes,
            raw_start: range.start,
            start: line_start(self.src, range.start),
            end: trim_end_of(self.src, range.end, false),
            fixed: false,
        }
    }

    fn end_tag(&mut self) {
        if matches!(self.events.get(self.pos), Some((Event::End(_), _))) {
            self.pos += 1;
        }
    }

    /// Leaves the container that has just been opened unread, as a paragraph of its text: what
    /// nests deeper than [`MAX_DEPTH`].
    fn too_deep(&mut self, range: &Range<usize>) -> Blk {
        let mut open = 1_usize;
        while let Some((event, _)) = self.events.get(self.pos) {
            self.pos += 1;
            match event {
                Event::Start(_) => open += 1,
                Event::End(_) => {
                    open -= 1;
                    if open == 0 {
                        break;
                    }
                }
                _ => {}
            }
        }
        let text = slice(self.src, range.clone());
        self.blk(Kind::Paragraph, plain_paragraph(text), range)
    }

    fn paragraph(&mut self, range: &Range<usize>) -> Vec<Blk> {
        let from = self.pos;
        let to = self.inline_end(from);
        self.pos = to;
        self.end_tag();
        self.paragraph_from(from, to, range, range)
    }

    fn paragraph_from(
        &self,
        from: usize,
        to: usize,
        range: &Range<usize>,
        whole: &Range<usize>,
    ) -> Vec<Blk> {
        let mut events = self.events.get(from..to).unwrap_or(&[]);
        let mut range = range.clone();
        let mut whole = whole.clone();
        let full_end = range.end;
        // A table interrupts a paragraph in `marked` even as a lazy line, where pulldown reads
        // it as more text.
        let table = table_start(self.src, &range).filter(|_| self.tables);
        if let Some(at) = table {
            let mut cut = events.partition_point(|(_, r)| r.start < at);
            while cut > 0
                && matches!(
                    events.get(cut - 1),
                    Some((Event::SoftBreak | Event::HardBreak, _))
                )
            {
                cut -= 1;
            }
            events = events.get(..cut).unwrap_or(&[]);
            let end = trim_end_of(self.src, at, false);
            range = range.start..end;
            whole = whole.start..end;
        }
        let inls = build(self.src, events);
        let inls = with_blanks(self.src, inls, &range, self.indent, true);
        // `paragraph.parseMarkdown`: a paragraph that is only `&nbsp;` as written is empty.
        let empty_marker = self.nbsp
            && matches!(
                inls.as_slice(),
                [Inl::Text(_, at)] if matches!(slice(self.src, at.clone()), "&nbsp;" | "\u{a0}")
            );
        let content = if empty_marker {
            vec![]
        } else {
            self.finish_inline(&inls)
        };
        let node = Node::new("paragraph").with_content(content);
        let mut out = vec![self.blk(Kind::Paragraph, vec![node], &whole)];
        if let Some(at) = table {
            out.extend(self.relex(at, full_end));
        }
        out
    }

    fn heading(&mut self, range: &Range<usize>, level: u8) -> Blk {
        let from = self.pos;
        let to = self.inline_end(from);
        self.pos = to;
        self.end_tag();
        let content = self.inline_nodes(from, to);
        let node = Node::new("heading")
            .with_attr("level", Value::from(level))
            .with_content(content);
        self.blk(Kind::Heading, vec![node], range)
    }

    fn quote(&mut self, range: &Range<usize>) -> Blk {
        if self.level() >= MAX_DEPTH {
            return self.too_deep(range);
        }
        let before = self.indent.take();
        self.depth += 1;
        let kids = self.blocks();
        self.depth -= 1;
        self.indent = before;
        self.end_tag();
        let content = assemble(self.src, &kids, true, true, &mut vec![]);
        let node = Node::new("blockquote").with_content(content);
        self.blk(Kind::Quote, vec![node], range)
    }

    fn code(&mut self, range: &Range<usize>, kind: &CodeBlockKind<'_>) -> Blk {
        let mut text = String::new();
        while let Some((event, _)) = self.peek() {
            self.pos += 1;
            match event {
                Event::Text(t) => text.push_str(&t),
                Event::End(_) => break,
                _ => {}
            }
        }
        let (language, text) = match kind {
            CodeBlockKind::Fenced(info) => (
                code_language(info),
                text.strip_suffix('\n').unwrap_or(&text).to_owned(),
            ),
            CodeBlockKind::Indented => (None, text.trim_end_matches('\n').to_owned()),
        };
        let mut node = Node::new("codeBlock");
        node.attrs.insert(
            "language".to_owned(),
            language.map_or(Value::Null, Value::from),
        );
        if !text.is_empty() {
            node.content = vec![Node::text(&text, vec![])];
        }
        self.blk(Kind::Code, vec![node], range)
    }

    fn html_block(&mut self, range: &Range<usize>) -> Blk {
        let mut html = String::new();
        while let Some((event, _)) = self.peek() {
            self.pos += 1;
            match event {
                Event::Html(t) | Event::Text(t) => html.push_str(&t),
                Event::End(_) => break,
                _ => {}
            }
        }
        let text = html.trim_end();
        let nodes = if html.trim().is_empty() {
            vec![]
        } else {
            vec![Node::new("paragraph").with_content(vec![Node::text(text, vec![])])]
        };
        self.blk(Kind::Html, nodes, range)
    }

    fn table(&mut self, range: &Range<usize>, aligns: &[pulldown_cmark::Alignment]) -> Blk {
        let mut rows: Vec<Node> = vec![];
        let mut cells: Vec<Node> = vec![];
        let mut head = false;
        let mut column = 0;
        while let Some((event, _)) = self.peek() {
            self.pos += 1;
            match event {
                Event::Start(Tag::TableHead) => {
                    head = true;
                    cells = vec![];
                    column = 0;
                }
                Event::Start(Tag::TableRow) => {
                    head = false;
                    cells = vec![];
                    column = 0;
                }
                Event::Start(Tag::TableCell) => {
                    let from = self.pos;
                    let to = self.inline_end(from);
                    self.pos = to;
                    let content = self.inline_nodes(from, to);
                    let mut cell = Node::new(if head { "tableHeader" } else { "tableCell" });
                    let align = match aligns.get(column) {
                        Some(pulldown_cmark::Alignment::Left) => Some("left"),
                        Some(pulldown_cmark::Alignment::Center) => Some("center"),
                        Some(pulldown_cmark::Alignment::Right) => Some("right"),
                        _ => None,
                    };
                    if let Some(align) = align {
                        cell = cell.with_attr("align", Value::from(align));
                    }
                    cells.push(
                        cell.with_content(vec![Node::new("paragraph").with_content(content)]),
                    );
                    column += 1;
                }
                Event::End(TagEnd::TableCell) => {}
                Event::End(TagEnd::TableHead | TagEnd::TableRow) => {
                    rows.push(Node::new("tableRow").with_content(std::mem::take(&mut cells)));
                }
                Event::End(TagEnd::Table) => break,
                _ => {}
            }
        }
        self.blk(
            Kind::Table,
            vec![Node::new("table").with_content(rows)],
            range,
        )
    }

    /// A list, as `parseListToken` splits it: lists of checkboxes and lists of bullets, one after
    /// the other. At the start of the text the checklist tokenizer of Tiptap's takes a list first.
    fn list(&mut self, first: Option<u64>, range: &Range<usize>) -> Vec<Blk> {
        if self.level() >= MAX_DEPTH {
            return vec![self.too_deep(range)];
        }
        let ordered = first.is_some();
        let mut items: Vec<Item> = vec![];
        while let Some((event, item_range)) = self.peek() {
            match event {
                Event::Start(Tag::Item) => {
                    self.pos += 1;
                    items.push(self.item(ordered, &item_range));
                }
                Event::End(TagEnd::List(_)) => {
                    self.pos += 1;
                    break;
                }
                Event::End(_) => break,
                _ => self.pos += 1,
            }
        }
        self.blank_lines_after(&mut items);
        // `marked` doesn't start a list at a marker with only spaces after it: that line is text.
        let mut lead: Vec<Blk> = vec![];
        while !ordered && let Some(first) = items.first() {
            let line = slice(self.src, first.raw_start..self.src.len())
                .split('\n')
                .next()
                .unwrap_or("");
            let bare = line
                .strip_prefix(['-', '+', '*'])
                .is_some_and(|t| !t.is_empty() && t.chars().all(|c| c == ' ' || c == '\t'));
            if !bare {
                break;
            }
            let node = Node::new("paragraph").with_content(vec![Node::text(line, vec![])]);
            let at = first.raw_start..first.raw_start + line.len();
            lead.push(self.blk(Kind::Paragraph, vec![node], &at));
            let end = first.end;
            // What is under the marker is read on its own.
            let below = (first.raw_start + line.len() + 1).min(end);
            lead.extend(self.relex(below, end));
            items.remove(0);
        }
        if items.is_empty() {
            return lead;
        }
        let mut found = self.list_blocks(first, items, range);
        lead.append(&mut found);
        lead
    }

    fn list_blocks(
        &mut self,
        first: Option<u64>,
        items: Vec<Item>,
        range: &Range<usize>,
    ) -> Vec<Blk> {
        let ordered = first.is_some();
        if ordered {
            let mut node = Node::new("orderedList");
            match first {
                Some(n) if n > 1 => node = node.with_attr("start", Value::from(n)),
                _ => {}
            }
            let (start, end, raw_start) = span_of(&items, range);
            node.content = items.into_iter().map(|i| i.node).collect();
            return vec![Blk {
                kind: Kind::List { ordered: true },
                nodes: vec![node],
                raw_start,
                start: line_start(self.src, start),
                end,
                fixed: false,
            }];
        }
        if self.depth == 0 {
            self.walk(items, range)
        } else {
            self.split(items, range, true)
        }
    }

    /// The empty paragraphs that blank lines after an item make in it (`marked` keeps them in
    /// the item's tokens; the last item's are the list's gap).
    fn blank_lines_after(&self, items: &mut [Item]) {
        let mut next_starts: Vec<usize> = items.iter().skip(1).map(|i| i.start).collect();
        next_starts.reverse();
        for item in items.iter_mut() {
            let Some(next) = next_starts.pop() else {
                break;
            };
            if item.task {
                continue;
            }
            let gap = slice(self.src, item.end..next.max(item.end));
            let count = gap.split_once('\n').map_or(0, |(_, rest)| blank_runs(rest));
            for _ in 0..count {
                item.node.content.push(Node::new("paragraph"));
            }
        }
    }

    /// The items of a list at the start of the text: a checklist takes the items it reads (lines
    /// indented deeper belong to them), `marked` reads what is left as a list of its own.
    fn walk(&self, items: Vec<Item>, range: &Range<usize>) -> Vec<Blk> {
        let mut out: Vec<Blk> = vec![];
        let mut rest: Vec<Item> = vec![];
        let mut items = items.into_iter().peekable();
        while let Some(item) = items.peek() {
            let claimed = lists::claim_task(self.src, item.start, self.nest);
            let Some(region) = claimed else {
                rest.extend(items.by_ref());
                break;
            };
            let first = item.raw_start;
            let start = item.start;
            let mut straddle = None;
            while let Some(next) = items.peek() {
                if next.start >= region.end {
                    break;
                }
                straddle = Some(next.end);
                items.next();
            }
            out.push(Blk {
                kind: Kind::List { ordered: false },
                nodes: region.nodes,
                raw_start: first,
                start,
                end: trim_end_of(self.src, region.end, false),
                fixed: true,
            });
            if let Some(end) = straddle.filter(|end| *end > region.end) {
                out.extend(self.relex(region.end, end));
            }
        }
        if !rest.is_empty() {
            out.extend(self.split(rest, range, false));
        }
        out
    }

    /// The blocks of the lines from `from` to `to`, read on their own.
    fn relex(&self, from: usize, to: usize) -> Vec<Blk> {
        lex(slice(self.src, from..to), self.nest)
            .into_iter()
            .map(|mut blk| {
                blk.fixed = true;
                blk.shifted(from)
            })
            .collect()
    }

    /// Which items make a list of their own: `parseListToken` cuts `marked`'s list where
    /// checkboxes and bullets change; at the start of a list in a container the checkboxes up to
    /// a blank line are the checklist tokenizer's.
    fn split(&self, items: Vec<Item>, range: &Range<usize>, checklist: bool) -> Vec<Blk> {
        let mut groups: Vec<(bool, Vec<Item>)> = vec![];
        let mut checklist_start = checklist;
        for item in items {
            let task = item.task;
            let blank_before = groups
                .last()
                .and_then(|(_, g)| g.last())
                .is_some_and(|prev| {
                    slice(self.src, prev.end..item.start).matches('\n').count() >= 2
                });
            match groups.last_mut() {
                Some((was, group))
                    if *was == task && !(task && checklist_start && blank_before) =>
                {
                    group.push(item);
                }
                _ => {
                    if !task {
                        checklist_start = false;
                    }
                    groups.push((task, vec![item]));
                }
            }
            if !task {
                checklist_start = false;
            }
        }
        groups
            .into_iter()
            .map(|(task, group)| {
                let (start, end, raw_start) = span_of(&group, range);
                let name = if task { "taskList" } else { "bulletList" };
                Blk {
                    kind: Kind::List { ordered: false },
                    nodes: vec![
                        Node::new(name).with_content(group.into_iter().map(|i| i.node).collect()),
                    ],
                    raw_start,
                    start: line_start(self.src, start),
                    end,
                    fixed: true,
                }
            })
            .collect()
    }

    /// The column an item's text starts at.
    fn item_column(&self, at: usize) -> usize {
        let begin = line_start(self.src, at);
        let rest = slice(self.src, at..self.src.len());
        let marker = rest.chars().take_while(char::is_ascii_digit).count() + 1;
        let after = rest.get(marker..).unwrap_or("");
        let spaces = after.chars().take_while(|c| *c == ' ').count();
        let blank = after
            .get(spaces..)
            .is_none_or(|t| t.starts_with('\n') || t.is_empty());
        let spaces = if spaces == 0 || spaces > 4 || blank {
            1
        } else {
            spaces
        };
        at - begin + marker + spaces
    }

    fn item(&mut self, ordered: bool, range: &Range<usize>) -> Item {
        // The checkbox, as `isTaskItem` reads it from the item's text (`- [ ]` and whitespace).
        let marker = [self.pos, self.pos + 1]
            .into_iter()
            .filter_map(|at| self.events.get(at))
            .find_map(|(event, _)| match event {
                Event::TaskListMarker(on) => Some(*on),
                _ => None,
            });
        let before = self.indent.replace(self.item_column(range.start));
        self.depth += 1;
        let kids = self.blocks();
        self.depth -= 1;
        self.indent = before;
        self.end_tag();
        // The last item of a list has no white space at its end (`marked` trims it).
        let is_last = matches!(self.events.get(self.pos), Some((Event::End(_), _)));
        let raw_end = if is_last {
            trim_end_of(self.src, range.end, false)
        } else {
            range.end
        };
        let raw = slice(self.src, range.start..raw_end.max(range.start));
        let checked = if ordered {
            None
        } else {
            task_checkbox(raw).or(marker)
        };
        let task = checked.is_some();
        let kids = if task && marker.is_none() {
            vec![]
        } else {
            kids
        };
        let kids = self.item_blocks(kids, ordered || task, range);
        let mut content = assemble(self.src, &kids, true, !task, &mut vec![]);
        if !task {
            trim_last_paragraph(&mut content);
        }
        if content.first().is_none_or(|n| n.kind != "paragraph") {
            content.insert(0, Node::new("paragraph"));
        }
        lists::tidy_item(&mut content);
        let node = match checked {
            Some(on) => Node::new("taskItem")
                .with_attr("checked", Value::from(on))
                .with_content(content),
            None => Node::new("listItem").with_content(content),
        };
        let end = trim_end_of(self.src, range.end, false);
        Item {
            node,
            task,
            raw_start: range.start,
            start: line_start(self.src, range.start),
            end,
        }
    }

    /// The first block of an item, as `marked` and Tiptap's tokenizers make it: a heading is the
    /// item's paragraph; after a number or a checkbox the rest of the line is text, never a block.
    fn item_blocks(&self, mut kids: Vec<Blk>, text_first: bool, item: &Range<usize>) -> Vec<Blk> {
        let Some(first) = kids.first() else {
            return kids;
        };
        let same_line = !slice(self.src, item.start..first.raw_start).contains('\n');
        if !same_line {
            return kids;
        }
        let only_ordered = kids.len() == 1 && first.kind == (Kind::List { ordered: true });
        let literal = match first.kind {
            Kind::Paragraph => false,
            Kind::Heading if !text_first => {
                if let Some(blk) = kids.first_mut() {
                    for node in &mut blk.nodes {
                        node.kind = "paragraph".to_owned();
                        node.attrs.clear();
                    }
                    blk.kind = Kind::Paragraph;
                }
                false
            }
            Kind::List { ordered: true } => text_first || only_ordered,
            Kind::Definition => false,
            _ => text_first,
        };
        if literal && let Some(blk) = kids.first_mut() {
            let from = blk.raw_start;
            let to = if only_ordered {
                trim_end_of(self.src, item.end, false)
            } else {
                blk.end
            };
            let content = self.literal(from, to);
            blk.nodes = vec![Node::new("paragraph").with_content(content)];
            blk.kind = Kind::Paragraph;
        }
        kids
    }

    /// Text that looks like a block but isn't one, as inline content: `marked` reads it with
    /// `tokenizeInline`.
    fn literal(&self, from: usize, to: usize) -> Vec<Node> {
        let text = slice(self.src, from..to);
        let column = from - line_start(self.src, from);
        let mut lines = text.split('\n');
        let mut out = lines.next().unwrap_or("").to_owned();
        for line in lines {
            out.push('\n');
            let indent = line.chars().take(column).take_while(|c| *c == ' ').count();
            out.push_str(line.get(indent..).unwrap_or(line));
        }
        inline_text(out.trim_end(), self.level(), self.nbsp)
    }

    /// The blocks of the text, as `parseTokens` takes them: with the definitions (`[1]: https://…`)
    /// `marked` reads as tokens of their own, the lists Tiptap's tokenizers take (a checklist or
    /// an ordered list from a block's first line), and the rest of a block such a list cut short.
    fn finish(&self, mut blocks: Vec<Blk>) -> Vec<Blk> {
        let mut spans: Vec<(usize, usize)> = blocks.iter().map(|b| (b.start, b.end)).collect();
        spans.sort_unstable();
        for def in &self.definitions {
            let at = spans.partition_point(|(start, _)| *start <= def.start);
            let inside = at
                .checked_sub(1)
                .and_then(|i| spans.get(i))
                .is_some_and(|(_, end)| def.start < *end);
            if !inside {
                blocks.push(Blk {
                    kind: Kind::Definition,
                    nodes: vec![],
                    raw_start: def.start,
                    start: line_start(self.src, def.start),
                    end: trim_end_of(self.src, def.end, false),
                    fixed: true,
                });
            }
        }
        blocks.sort_by_key(|b| b.start);
        let mut out: Vec<Blk> = vec![];
        let mut covered = 0;
        for blk in blocks {
            if blk.start < covered {
                if blk.end > covered {
                    // What is left of a block after the list that was cut out of it.
                    let rest = self.relex(covered, blk.end);
                    covered = blk.end;
                    out.extend(rest);
                }
                continue;
            }
            let region = if blk.fixed || matches!(blk.kind, Kind::Definition) {
                None
            } else {
                lists::claim(self.src, blk.start, self.nest)
            };
            let Some(region) = region else {
                // (A checklist takes lines that `pulldown-cmark` reads as blocks of their own.)
                covered = covered.max(blk.end);
                out.push(blk);
                continue;
            };
            covered = region.end;
            out.push(Blk {
                kind: Kind::List { ordered: true },
                nodes: region.nodes,
                raw_start: blk.raw_start,
                start: blk.start,
                end: trim_end_of(self.src, region.end, false),
                fixed: true,
            });
            if blk.end > covered {
                out.extend(self.relex(covered, blk.end));
                covered = blk.end;
            }
        }
        out
    }
}

/// The nodes of sibling blocks, with the empty paragraphs the blank lines between them make
/// (`createImplicitEmptyParagraphsFromSpace`); a document also gets the ones at its ends.
/// `pieces` gets where each block is, its spaces at the end with it.
fn assemble(
    src: &str,
    blocks: &[Blk],
    nested: bool,
    implicit: bool,
    pieces: &mut Vec<Piece>,
) -> Vec<Node> {
    let mut out = vec![];
    let top = !nested;
    if top {
        let first = blocks.first().map_or(src.len(), |b| b.start);
        for _ in 0..separators(slice(src, 0..first), false) {
            out.push(Node::new("paragraph"));
        }
    }
    let mut previous: Option<&Blk> = None;
    for blk in blocks {
        if let (Some(prev), true) = (previous, implicit) {
            let gap = slice(src, prev.end..blk.start.max(prev.end));
            for _ in 0..separators(gap, nested).saturating_sub(1) {
                out.push(Node::new("paragraph"));
            }
        }
        if !blk.nodes.is_empty() {
            let line = slice(src, blk.end..src.len())
                .split('\n')
                .next()
                .unwrap_or("");
            let spaces = if line.trim().is_empty() {
                line.len()
            } else {
                0
            };
            pieces.push(Piece {
                text: blk.start..blk.end + spaces,
                nodes: out.len()..out.len() + blk.nodes.len(),
            });
        }
        out.extend(blk.nodes.iter().cloned());
        previous = Some(blk);
    }
    if let (true, Some(last)) = (top, blocks.last()) {
        for _ in 0..separators(slice(src, last.end..src.len()), false) {
            out.push(Node::new("paragraph"));
        }
    }
    out
}

/// Whether an item's text starts with a checkbox (`isTaskItem`: `^[-+*]\s+\[([ xX])\]\s+`), and
/// whether it is checked.
fn task_checkbox(raw: &str) -> Option<bool> {
    let rest = raw.strip_prefix(['-', '+', '*'])?;
    let body = rest.trim_start();
    if body.len() == rest.len() {
        return None;
    }
    let body = body.strip_prefix('[')?;
    let mut chars = body.chars();
    let mark = chars.next()?;
    if !matches!(mark, ' ' | 'x' | 'X') {
        return None;
    }
    let after = chars.as_str().strip_prefix(']')?;
    after
        .starts_with(char::is_whitespace)
        .then_some(mark != ' ')
}

/// How many empty paragraphs the blank lines of `text` make (one blank line makes none).
fn blank_runs(text: &str) -> usize {
    let lines: Vec<&str> = text
        .split('\n')
        .map(|line| if line.trim().is_empty() { "" } else { line })
        .collect();
    lines.join("\n").matches("\n\n").count()
}

/// Where a run of items starts and ends.
fn span_of(items: &[Item], range: &Range<usize>) -> (usize, usize, usize) {
    let start = items.first().map_or(range.start, |i| i.start);
    let raw = items.first().map_or(range.start, |i| i.raw_start);
    let end = items.last().map_or(range.end, |i| i.end);
    (start, end, raw)
}

/// How many `\n\n` the white space between two blocks holds (`countParagraphSeparators`). Inside
/// a quote the marks at the starts of its lines don't count.
fn separators(gap: &str, nested: bool) -> usize {
    let text: String = if nested {
        gap.split('\n')
            .map(|line| {
                let line: String = line.chars().filter(|c| *c != '>').collect();
                if line.trim().is_empty() {
                    String::new()
                } else {
                    line
                }
            })
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        gap.to_owned()
    };
    text.matches("\n\n").count()
}

/// The text of the last paragraph of a list item has no spaces at its end (`marked` trims the
/// item's text).
fn trim_last_paragraph(content: &mut [Node]) {
    let Some(last) = content.last_mut() else {
        return;
    };
    if last.kind != "paragraph" {
        return;
    }
    if let Some(text) = last.content.last_mut()
        && text.kind == "text"
        && text.marks.is_empty()
        && let Some(t) = text.text.as_mut()
    {
        let trimmed = t.trim_end_matches([' ', '\t']).len();
        t.truncate(trimmed);
    }
    if last
        .content
        .last()
        .is_some_and(|t| t.kind == "text" && t.text.as_deref() == Some(""))
    {
        last.content.pop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::Duration;

    fn depth(node: &Node) -> usize {
        1 + node.content.iter().map(depth).max().unwrap_or(0)
    }

    fn nested(open: &str, close: &str, n: usize) -> String {
        format!("{}x{}", open.repeat(n), close.repeat(n))
    }

    fn hostile() -> Vec<String> {
        let mut inputs = vec![
            "- 1. ".repeat(500),
            "1. ".repeat(1000),
            ">".repeat(10_000),
            "> ".repeat(5000),
            format!("{}a{}", "*".repeat(10_000), "*".repeat(10_000)),
            nested("_", "_", 5000),
            nested("~~", "~~", 3000),
            nested("[", "](x)", 3000),
            "- [ ] ".repeat(500),
            "1. [ ] ".repeat(500),
            "> - ".repeat(2000),
            "- > ".repeat(2000),
        ];
        let mut bullets = String::new();
        let mut ordered = String::new();
        let mut tasks = String::new();
        for i in 0..1000 {
            bullets.push_str(&format!("{}- x\n", "  ".repeat(i)));
            ordered.push_str(&format!("{}1. x\n", " ".repeat(i)));
            tasks.push_str(&format!("{}- [ ] x\n", "  ".repeat(i)));
        }
        inputs.extend([bullets, ordered, tasks]);
        inputs
    }

    #[test]
    fn hostile_input_neither_overflows_nor_nests_deeply() {
        let worker = std::thread::Builder::new()
            .stack_size(256 * 1024)
            .spawn(|| {
                for input in hostile() {
                    let doc = parse(&input);
                    assert!(depth(&doc) <= 50, "depth {} for {:.20}", depth(&doc), input);
                    let json = serde_json::to_string(&doc).unwrap_or_default();
                    let back: Result<Node, _> = serde_json::from_str(&json);
                    assert!(back.is_ok(), "no round trip for {input:.20}");
                }
            });
        assert!(worker.is_ok_and(|w| w.join().is_ok()));
    }

    #[test]
    fn large_inputs_parse_in_linear_time() {
        let inputs = [
            format!("http://a{}", ")".repeat(30_000)),
            "<a>".repeat(30_000),
            ">".repeat(30_000),
            "> ".repeat(15_000),
            "> a\n".repeat(10_000),
            "- [ ] a\n- b\n".repeat(5000),
            "- [ ] a\n\n".repeat(5000),
            "1. a\n".repeat(10_000),
            format!("1. a\n{}2. c", "> b\n".repeat(30_000)),
            "- a\n\n\n".repeat(5000),
            "*a ".repeat(10_000),
            "[a](b".repeat(10_000),
            "_".repeat(60_000),
            "a_.".repeat(20_000),
        ];
        for input in inputs {
            let (sender, receiver) = mpsc::channel();
            let text = input.clone();
            std::thread::spawn(move || {
                let _ = sender.send(parse(&text));
            });
            // The clock is an input elsewhere: a timeout on the answer measures here.
            let doc = receiver.recv_timeout(Duration::from_secs(2));
            assert!(doc.is_ok(), "too slow for {input:.20}");
            assert!(doc.is_ok_and(|doc| !doc.content.is_empty()));
        }
    }
}
