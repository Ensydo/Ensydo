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
//!
//! And it takes no more time than the text's length asks for: where a list of Tiptap's ends in the
//! middle of a block of `pulldown-cmark`'s, what's below is read on in parts ([`lex`]), and a line
//! opens at most [`MAX_MARKERS`] containers.

mod inline;
mod lists;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::ops::Range;

use pulldown_cmark::{
    BrokenLink, CodeBlockKind, CowStr, Event, LinkType, Options, Parser, RefDefs, Tag, TagEnd,
};
use serde_json::Value;

use self::inline::{
    Inl, MARKER_PLACEHOLDERS, PLACEHOLDERS, autolinks, build, inline_depth, literal_html, nodes,
    protect_urls, put_placeholder, restore, with_blanks,
};
use super::Node;
use super::source::Piece;

/// How deep containers (block quotes, list items) nest before the rest is read as plain text.
pub(super) const MAX_DEPTH: usize = 16;

/// How many containers a line may open. `pulldown-cmark` asks every open one on each line below
/// whether it goes on; those past [`MAX_DEPTH`] are plain text anyway.
const MAX_MARKERS: usize = 100;

/// How many empty cells a text's tables may be filled up with, at least (else a byte's worth each).
const MAX_FILLED: usize = 20_000;

/// How many bytes the addresses given for links may take where they're used, at least
/// (`pulldown-cmark`'s own limit).
const MAX_LINKED: usize = 100_000;

/// How much is read at once below a block that was cut, at least.
const PART: usize = 64;

/// How many containers deep a text is, and what may still be added to all of the text it's in.
#[derive(Clone, Copy)]
struct Nest<'b> {
    depth: usize,
    /// Where in the text a list also starts right below a line of text: everywhere in an item, in a
    /// quote from the first line without its mark on, if that is one.
    lists_from: Option<usize>,
    /// The bytes that addresses given for links once may still take where they're used:
    /// `pulldown-cmark` counts them for each part it's given.
    links: &'b Cell<usize>,
}

impl Nest<'_> {
    fn deeper(self, by: usize) -> Self {
        Self {
            depth: self.depth + by,
            lists_from: None,
            ..self
        }
    }

    /// As deep as containers are read.
    fn full(self) -> bool {
        self.depth >= MAX_DEPTH
    }
}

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
    let lone = matches!(chars.next(), Some('-' | '*' | '+'))
        && !src.ends_with('\n')
        && src.len() > 1
        && chars.all(|c| c == ' ');
    let shallow = without_excess(&src);
    if lone || shallow.is_none() {
        let text = Node::text(&src, vec![]);
        let doc =
            Node::new("doc").with_content(vec![Node::new("paragraph").with_content(vec![text])]);
        let piece = Piece {
            text: 0..src.len(),
            nodes: 0..1,
        };
        return (src, doc, vec![piece]);
    }
    let shallow = shallow.flatten();
    let text = shallow.as_deref().unwrap_or(&src);
    let links = Cell::new(text.len().max(MAX_LINKED));
    let nest = Nest {
        depth: 0,
        lists_from: None,
        links: &links,
    };
    let blocks = lex(text, nest);
    let mut pieces = vec![];
    let mut doc = Node::new("doc").with_content(assemble(text, &blocks, false, true, &mut pieces));
    restore(&mut doc, &PLACEHOLDERS);
    if shallow.is_some() {
        restore(&mut doc, &MARKER_PLACEHOLDERS);
    }
    (src, doc, pieces)
}

/// `src` with the marker after the [`MAX_MARKERS`]th at a line's start, and one in the delimiter row
/// of a [table that fills up too much](tables_too_wide), written as a character that opens nothing
/// ([`restore`] puts it back), if there are such. `None` when the text has these characters
/// itself: it's shown as it is then.
#[expect(clippy::option_option, reason = "nothing to change, or no way to")]
fn without_excess(src: &str) -> Option<Option<String>> {
    let mut at = 0;
    let mut found = vec![];
    for line in src.split_inclusive('\n') {
        found.extend(marker_too_many(line).map(|marker| at + marker));
        at += line.len();
    }
    found.extend(tables_too_wide(src));
    if found.is_empty() {
        return Some(None);
    }
    let mut bytes = src.as_bytes().to_vec();
    for at in found {
        if let Some(byte) = bytes.get_mut(at) {
            put_placeholder(byte, &MARKER_PLACEHOLDERS);
        }
    }
    if src.contains(MARKER_PLACEHOLDERS.map(|(_, to)| to)) {
        return None;
    }
    Some(String::from_utf8(bytes).ok())
}

/// The first `-` in the delimiter row of each table past the limit: a row is filled up to its
/// table's columns with empty cells, so a few bytes a row could be hundreds of them. (Lines are
/// counted that may not be a table's after all; no written table comes near the limit.)
fn tables_too_wide(src: &str) -> Vec<usize> {
    let mut left = src.len().max(MAX_FILLED);
    let mut found = vec![];
    let mut at = 0;
    // The columns of the table the line is in, and where its delimiter row's first `-` is.
    let mut table: Option<(usize, usize)> = None;
    for line in src.split_inclusive('\n') {
        let row = line.trim_matches([' ', '\t', '>', '\n']);
        let dash = row.find('-').filter(|_| {
            row.contains('|')
                && row
                    .chars()
                    .all(|c| matches!(c, '|' | ':' | '-' | ' ' | '\t'))
        });
        let cells = row.split('|').count() - row.matches("\\|").count();
        if row.is_empty() {
            table = None;
        } else if let Some(dash) = dash.filter(|_| table.is_none_or(|(wide, _)| wide < cells)) {
            let start = line.len() - line.trim_start_matches([' ', '\t', '>', '\n']).len();
            let dash = at + start + dash;
            if left == 0 {
                found.push(dash);
            } else {
                table = Some((cells, dash));
            }
        } else if let Some((columns, dash)) = table {
            left = left.saturating_sub(columns.saturating_sub(cells));
            if left == 0 {
                found.push(dash);
                table = None;
            }
        }
        at += line.len();
    }
    found
}

/// Where the marker after the [`MAX_MARKERS`]th at the start of `line` is.
fn marker_too_many(line: &str) -> Option<usize> {
    let bytes = line.as_bytes();
    let blank = |at: usize| bytes.get(at).is_none_or(u8::is_ascii_whitespace);
    let mut at = 0;
    for count in 0.. {
        while matches!(bytes.get(at), Some(b' ' | b'\t')) {
            at += 1;
        }
        let marker = match bytes.get(at)? {
            b'>' => at,
            b'-' | b'*' | b'+' if blank(at + 1) => at,
            b'0'..=b'9' => {
                let digits = bytes.iter().skip(at).take_while(|b| b.is_ascii_digit());
                let end = at + digits.count();
                if !matches!(bytes.get(end), Some(b'.' | b')')) || !blank(end + 1) {
                    return None;
                }
                end
            }
            _ => return None,
        };
        if count == MAX_MARKERS {
            // (`- - - -` is a line.)
            let rest = line.get(marker..)?.trim_end_matches('\n');
            let first = rest.chars().next().filter(|c| matches!(c, '-' | '*'));
            let rule = first.is_some_and(|f| rest.chars().all(|c| c == f || c == ' ' || c == '\t'));
            return (!rule).then_some(marker);
        }
        at = marker + 1;
    }
    None
}

/// `lexer.blockTokens` with Tiptap's tokenizers: the blocks of `src`, where they are in it.
///
/// It's read at once, up to a block that is cut: a list Tiptap's tokenizers take ends inside of
/// it, or a table starts there. From the cut on it's read as a text of its own, in parts, each
/// with as much of the text as its first block needs: read to its end from every cut on, a text
/// with many of them would take its length for each.
fn lex(src: &str, nest: Nest<'_>) -> Vec<Blk> {
    let mut out = vec![];
    if nest.full() {
        let end = trim_end_of(src, &(0..src.len()), false);
        let nodes = plain_paragraph(src);
        out.extend((!nodes.is_empty()).then_some(Blk {
            kind: Kind::Paragraph,
            nodes,
            raw_start: 0,
            start: 0,
            end,
            cut: None,
        }));
        return out;
    }
    let protected = protect_urls(src, options());
    let src = protected.as_deref().unwrap_or(src);
    let mut from = 0;
    let mut size = src.len();
    // The addresses given for links, in all the text and in the parts read: a part may not have
    // them.
    let mut given: Option<Parser<'_>> = None;
    let mut found = BTreeMap::new();
    let gives = src.contains("]:");
    while from < src.len() {
        let to = part_end(src, from.saturating_add(size));
        let links = given.as_ref().map(|given| Links {
            given: given.reference_definitions(),
            found: &found,
            part: from..to,
        });
        let part = Part {
            src,
            from,
            whole: to == src.len(),
        };
        let mut reader = Reader::new(slice(src, from..to), nest, links.as_ref());
        let Some(next) = reader.part(&part, &mut out) else {
            break;
        };
        for def in reader.given {
            found.entry(link_key(&def.name)).or_insert(Address {
                dest: def.dest,
                title: def.title,
            });
        }
        size = if next == 0 { size * 2 } else { next * 2 }.max(PART);
        from += next;
        if gives && given.is_none() {
            given = Some(Parser::new_ext(src, options()));
        }
    }
    out
}

/// An address given for links (`[1]: https://…`).
#[derive(Clone)]
struct Address {
    dest: CowStr<'static>,
    title: Option<CowStr<'static>>,
}

/// A definition of an address for links, where it is in a part.
struct Definition {
    name: String,
    dest: CowStr<'static>,
    title: Option<CowStr<'static>>,
    span: Range<usize>,
}

/// What an address is looked up by: its name in any case.
fn link_key(name: &str) -> String {
    name.to_lowercase()
}

/// The addresses given for links outside of a part: in the parts above it as they were read, and
/// below it as all the text gives them.
struct Links<'l> {
    found: &'l BTreeMap<String, Address>,
    given: &'l RefDefs<'l>,
    part: Range<usize>,
}

impl Links<'_> {
    /// The address given for `name` above the part: it's the one, whatever the part gives.
    fn above(&self, name: &str) -> Option<Address> {
        self.found.get(&link_key(name)).cloned()
    }

    /// The first address the text gives `name`, for one the part doesn't give.
    fn get(&self, name: &str) -> Option<Address> {
        self.above(name).or_else(|| {
            // (One in the part was read as text there.)
            let def = self.given.get(name);
            def.filter(|def| def.span.start >= self.part.end)
                .map(|def| Address {
                    dest: def.dest.clone().into_static(),
                    title: def.title.clone().map(CowStr::into_static),
                })
        })
    }
}

/// The end of the line `at` is in.
fn part_end(src: &str, at: usize) -> usize {
    let bytes = src.as_bytes().get(at..).unwrap_or_default();
    let line = bytes.iter().position(|b| *b == b'\n');
    line.map_or(src.len(), |line| at + line + 1)
}

/// Where a part that is read is in its text.
struct Part<'a> {
    src: &'a str,
    from: usize,
    /// Whether it goes on to the text's end.
    whole: bool,
}

/// The nodes of `text`'s blocks (`parseChildren` of `lexer.blockTokens(text)`).
fn block_nodes(text: &str, nest: Nest<'_>) -> Vec<Node> {
    lex(text, nest)
        .into_iter()
        .flat_map(|blk| blk.nodes)
        .collect()
}

/// The inline nodes of `text` (`lexer.inlineTokens`): a paragraph's content, where nothing in the
/// text starts a block. With `nbsp`, a lone `&nbsp;` is nothing (`paragraph.parseMarkdown`).
fn inline_text(text: &str, nest: Nest<'_>, nbsp: bool) -> Vec<Node> {
    if nest.full() {
        return plain_paragraph(text)
            .into_iter()
            .flat_map(|p| p.content)
            .collect();
    }
    let escaped: Vec<String> = text.split('\n').map(escape_line).collect();
    let escaped = escaped.join("\n");
    let mut reader = Reader::with(
        &escaped,
        nest.deeper(1),
        options() - Options::ENABLE_TABLES,
        None,
    );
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

/// Where a block at `range` ends: before the line ends and the spaces after its last character.
/// With `keep_spaces` only the line ends go.
fn trim_end_of(src: &str, range: &Range<usize>, keep_spaces: bool) -> usize {
    let text = slice(src, range.clone());
    range.start
        + if keep_spaces {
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

/// Where the definitions at the end of `gap`, what's between two blocks, start: below its last blank
/// line. `None` when it ends with one.
fn definitions_start(src: &str, gap: Range<usize>) -> Option<usize> {
    let mut start = None;
    let mut at = gap.start;
    for line in slice(src, gap).split_inclusive('\n') {
        start = (!line.trim().is_empty()).then(|| start.unwrap_or(at));
        at += line.len();
    }
    start.map(|start| line_start(src, start))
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
    /// Where the rest of what `pulldown-cmark` reads as this block is to be read on its own.
    cut: Option<usize>,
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

struct Reader<'a, 'b> {
    src: &'a str,
    events: Vec<(Event<'a>, Range<usize>)>,
    definitions: Vec<Definition>,
    /// The definitions in the blocks read.
    given: Vec<Definition>,
    pos: usize,
    /// How many containers deep the blocks being read are, in this reader.
    depth: usize,
    /// How many containers deep this reader's text is (it was cut out of one).
    nest: Nest<'b>,
    /// The column the lines of the text being read are cut at (an item's), `None` in a quote.
    indent: Option<usize>,
    /// Whether a paragraph of only `&nbsp;` is an empty one.
    nbsp: bool,
    /// Whether a table can start in a paragraph (not in inline text).
    tables: bool,
}

impl<'a, 'b> Reader<'a, 'b> {
    fn new(src: &'a str, nest: Nest<'b>, links: Option<&Links<'_>>) -> Self {
        Self::with(src, nest, options(), links)
    }

    /// `links` are addresses given for links elsewhere.
    fn with(src: &'a str, nest: Nest<'b>, options: Options, links: Option<&Links<'_>>) -> Self {
        let fits = |found: &Address| {
            let size = found.dest.len() + found.title.as_ref().map_or(0, |title| title.len());
            let left = nest.links.get();
            nest.links.set(left.saturating_sub(size));
            left > 0
        };
        let find = |link: BrokenLink<'a>| {
            let found = links?.get(&link.reference).filter(fits)?;
            Some((found.dest, found.title.unwrap_or_else(|| "".into())))
        };
        let mut iter =
            Parser::new_with_broken_link_callback(src, options, Some(find)).into_offset_iter();
        let mut events = vec![];
        for (mut event, range) in iter.by_ref() {
            // (An address given above wins; past the limit the part's own stays.)
            if let Event::Start(
                Tag::Link {
                    link_type: LinkType::Reference | LinkType::Collapsed | LinkType::Shortcut,
                    dest_url,
                    title,
                    id,
                }
                | Tag::Image {
                    link_type: LinkType::Reference | LinkType::Collapsed | LinkType::Shortcut,
                    dest_url,
                    title,
                    id,
                },
            ) = &mut event
                && let Some(first) = links.and_then(|links| links.above(id))
                && fits(&first)
            {
                *dest_url = first.dest;
                *title = first.title.unwrap_or_else(|| "".into());
            }
            events.push((event, range));
        }
        let mut definitions: Vec<Definition> = iter
            .reference_definitions()
            .iter()
            .map(|(name, def)| Definition {
                name: name.to_owned(),
                dest: def.dest.clone().into_static(),
                title: def.title.clone().map(CowStr::into_static),
                span: def.span.clone(),
            })
            .collect();
        definitions.sort_by_key(|def| def.span.start);
        Self {
            src,
            events,
            definitions,
            given: vec![],
            pos: 0,
            depth: 0,
            nest,
            indent: Some(0),
            nbsp: true,
            tables: true,
        }
    }

    /// How deep in containers the reader is.
    fn level(&self) -> Nest<'b> {
        self.nest.deeper(self.depth)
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
        while let Some(blocks) = self.block() {
            out.extend(blocks);
        }
        out
    }

    /// The next block (a list can be several); `None` at the end.
    fn block(&mut self) -> Option<Vec<Blk>> {
        let (event, range) = self.peek()?;
        if inline_depth(&event).is_some() {
            // Tight list items hold their text without a paragraph.
            let end = self.inline_end(self.pos).max(self.pos + 1);
            let from = self.pos;
            let first = self.events.get(from).map_or(0, |(_, r)| r.start);
            let last = self.events.get(end - 1).map_or(first, |(_, r)| r.end);
            self.pos = end;
            return Some(self.paragraph_from(from, end, &(first..last)));
        }
        if matches!(event, Event::End(_)) {
            return None;
        }
        self.pos += 1;
        Some(match event {
            Event::Start(Tag::Paragraph) => self.paragraph(&range),
            Event::Start(Tag::Heading { level, .. }) => vec![self.heading(&range, level as u8)],
            Event::Start(Tag::BlockQuote(_)) => vec![self.quote(&range)],
            Event::Start(Tag::CodeBlock(kind)) => vec![self.code(&range, &kind)],
            Event::Start(Tag::List(first)) => self.list(first, &range),
            Event::Start(Tag::HtmlBlock) => vec![self.html_block(&range)],
            Event::Start(Tag::Table(aligns)) => vec![self.table(&range, &aligns)],
            Event::Rule => vec![self.blk(Kind::Rule, vec![Node::new("horizontalRule")], &range)],
            _ => vec![],
        })
    }

    /// The blocks of a part of a text, as `parseTokens` takes them: with the definitions
    /// (`[1]: https://…`) `marked` reads as tokens of their own, and the lists Tiptap's tokenizers
    /// take (a checklist or an ordered list from a block's first line). Where to read on, in a new
    /// part (0: this one is too short); `None` when the text is read.
    fn part(&mut self, part: &Part<'_>, out: &mut Vec<Blk>) -> Option<usize> {
        let open = if part.whole {
            usize::MAX
        } else {
            self.last_start()
        };
        let mut definitions = std::mem::take(&mut self.definitions).into_iter().peekable();
        let mut covered = 0;
        // Where the list taken last ends: its lines are text.
        let mut listed = 0;
        loop {
            let next = self.peek();
            let start = next
                .as_ref()
                .map_or(usize::MAX, |(_, range)| line_start(self.src, range.start));
            while let Some(def) = definitions.next_if(|def| def.span.start < start) {
                let span = def.span.clone();
                if span.start < covered {
                    // One that starts in the lines of the list taken last and goes on below them:
                    // what's below is read on its own.
                    if trim_end_of(self.src, &span, false) > covered {
                        return Some(covered);
                    }
                    if span.start >= listed {
                        self.given.push(def);
                    }
                } else if span.start < open {
                    let end = trim_end_of(self.src, &span, false);
                    let blk = Blk {
                        kind: Kind::Definition,
                        nodes: vec![],
                        raw_start: span.start,
                        start: line_start(self.src, span.start),
                        end,
                        cut: None,
                    };
                    covered = end;
                    out.push(blk.shifted(part.from));
                    self.given.push(def);
                }
            }
            let Some((event, range)) = next else {
                break;
            };
            if start < covered {
                if trim_end_of(self.src, &range, false) <= covered {
                    self.pos += 1;
                    if matches!(event, Event::Start(_)) {
                        self.skip();
                    }
                    continue;
                }
                return Some(covered);
            }
            if let Some(region) = lists::claim(part.src, part.from + start, self.nest) {
                out.push(Blk {
                    kind: Kind::List { ordered: true },
                    nodes: region.nodes,
                    raw_start: part.from + range.start,
                    start: part.from + start,
                    end: trim_end_of(part.src, &(part.from + start..region.end), false),
                    cut: None,
                });
                covered = region.end - part.from;
                listed = covered;
                continue;
            }
            // `marked` doesn't start a list at a marker with only spaces after it: that line is
            // text, and what is under the marker is read on its own.
            if matches!(event, Event::Start(Tag::List(None)))
                && let Some(line) = bare_marker(self.src, range.start)
            {
                out.push(self.bare_line(&line).shifted(part.from));
                return Some((line.end + 1).min(self.src.len()));
            }
            let cut = matches!(event, Event::Start(Tag::Paragraph))
                && (table_start(self.src, &range).is_some() || self.list_start(&range).is_some());
            if start >= open && !cut {
                return Some(open.max(covered));
            }
            for blk in self.block().unwrap_or_default() {
                covered = covered.max(blk.end);
                let cut = blk.cut;
                out.push(blk.shifted(part.from));
                if cut.is_some() {
                    return cut;
                }
            }
        }
        // (What's below `open` isn't sure yet: more text may belong to it.)
        (!part.whole).then(|| covered.max(if open == usize::MAX { 0 } else { open }))
    }

    /// Where the last block starts: what comes after a part may belong to it. With the definitions
    /// right above it: their last lines may turn out to be its first ones, or the other way round.
    fn last_start(&self) -> usize {
        let mut depth = 0_usize;
        let mut above = 0;
        let mut last = 0..0;
        for (event, range) in &self.events {
            if depth == 0 {
                above = last.end;
                last = range.clone();
            }
            match event {
                Event::Start(_) => depth += 1,
                Event::End(_) => depth = depth.saturating_sub(1),
                _ => {}
            }
        }
        // (What no event is for are definitions.)
        definitions_start(self.src, last.end..self.src.len())
            .or_else(|| definitions_start(self.src, above..line_start(self.src, last.start)))
            .unwrap_or_else(|| line_start(self.src, last.start))
    }

    fn blk(&self, kind: Kind, nodes: Vec<Node>, range: &Range<usize>) -> Blk {
        Blk {
            kind,
            nodes,
            raw_start: range.start,
            start: line_start(self.src, range.start),
            end: trim_end_of(self.src, range, false),
            cut: None,
        }
    }

    /// A bulleted list's marker with only spaces after it, as text.
    fn bare_line(&self, line: &Range<usize>) -> Blk {
        let text = Node::text(slice(self.src, line.clone()), vec![]);
        let node = Node::new("paragraph").with_content(vec![text]);
        self.blk(Kind::Paragraph, vec![node], line)
    }

    fn end_tag(&mut self) {
        if matches!(self.events.get(self.pos), Some((Event::End(_), _))) {
            self.pos += 1;
        }
    }

    /// Leaves the container that has just been opened unread, as a paragraph of its text: what
    /// nests deeper than [`MAX_DEPTH`].
    fn too_deep(&mut self, range: &Range<usize>) -> Blk {
        self.skip();
        let text = slice(self.src, range.clone());
        self.blk(Kind::Paragraph, plain_paragraph(text), range)
    }

    /// Goes to the end of what has just been opened.
    fn skip(&mut self) {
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
    }

    fn paragraph(&mut self, range: &Range<usize>) -> Vec<Blk> {
        let from = self.pos;
        let to = self.inline_end(from);
        self.pos = to;
        self.end_tag();
        self.paragraph_from(from, to, range)
    }

    /// Where a list starts below the first line of a paragraph (see `lists_from`).
    fn list_start(&self, range: &Range<usize>) -> Option<usize> {
        let lists_from = self.nest.lists_from.filter(|_| self.depth == 0)?;
        let mut at = range.start;
        let mut lines = slice(self.src, range.clone()).split_inclusive('\n');
        at += lines.next()?.len();
        lines.find_map(|line| {
            let start = at;
            at += line.len();
            let list = start >= lists_from && lists::may_be_ordered(line.trim_end_matches('\n'));
            list.then_some(start)
        })
    }

    fn paragraph_from(&self, from: usize, to: usize, range: &Range<usize>) -> Vec<Blk> {
        if let Some(at) = self.list_start(range) {
            let own = range.start..trim_end_of(self.src, &(range.start..at), false);
            let content = inline_text(slice(self.src, own.clone()), self.level(), self.nbsp);
            let node = Node::new("paragraph").with_content(content);
            let mut blk = self.blk(Kind::Paragraph, vec![node], &own);
            blk.cut = Some(at);
            return vec![blk];
        }
        let mut events = self.events.get(from..to).unwrap_or(&[]);
        let mut range = range.clone();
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
            let end = trim_end_of(self.src, &(range.start..at), false);
            range = range.start..end;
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
        let mut blk = self.blk(Kind::Paragraph, vec![node], &range);
        // (At the top the caller goes on there.)
        if self.depth == 0 {
            blk.cut = table;
            return vec![blk];
        }
        let mut out = vec![blk];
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
        if self.level().full() {
            return self.too_deep(range);
        }
        // The first line without the quote's mark.
        let lazy = Cell::new(None);
        let text = self.relexed(range, |at, line| {
            let own = quoted(line);
            if own.is_none() && lazy.get().is_none() {
                lazy.set(Some((at, lists::may_be_ordered(line))));
            }
            own.unwrap_or(line)
        });
        let content = if let Some(text) = text {
            self.skip();
            let lists_from = lazy
                .get()
                .filter(|(_, list)| *list)
                .map(|(at, _)| text.split_inclusive('\n').take(at).map(str::len).sum());
            let nest = Nest {
                lists_from,
                ..self.nest.deeper(1)
            };
            let kids = lex(&text, nest);
            assemble(&text, &kids, true, true, &mut vec![])
        } else {
            let before = self.indent.take();
            self.depth += 1;
            let kids = self.blocks();
            self.depth -= 1;
            self.indent = before;
            self.end_tag();
            assemble(self.src, &kids, true, true, &mut vec![])
        };
        let node = Node::new("blockquote").with_content(content);
        self.blk(Kind::Quote, vec![node], range)
    }

    /// The text of a container at the top, without its marks, when a numbered or lettered list may be
    /// in it: CommonMark reads fewer of them ("a. x"), so it's read on its own, where the lists'
    /// tokenizers get their turn.
    fn relexed(&self, range: &Range<usize>, line: impl Fn(usize, &str) -> &str) -> Option<String> {
        if self.depth > 0 {
            return None;
        }
        let text = slice(self.src, line_start(self.src, range.start)..range.end);
        let lines: Vec<&str> = text
            .trim_end()
            .split('\n')
            .enumerate()
            .map(|(at, l)| line(at, l))
            .collect();
        let found = lines
            .iter()
            .any(|line| lists::may_be_ordered(unmarked(line)));
        found.then(|| lines.join("\n"))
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
        if self.level().full() {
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
        // (As in `part`.)
        let mut lead: Vec<Blk> = vec![];
        let mut items = items.into_iter().peekable();
        while !ordered
            && let Some(line) = items
                .peek()
                .and_then(|item| bare_marker(self.src, item.raw_start))
            && let Some(first) = items.next()
        {
            lead.push(self.bare_line(&line));
            lead.extend(self.relex((line.end + 1).min(first.end), first.end));
        }
        let items: Vec<Item> = items.collect();
        if items.is_empty() {
            return lead;
        }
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
                cut: None,
            }];
        }
        // (At the top the checklist's tokenizer has had its turn.)
        lead.extend(self.split(items, range, self.depth > 0));
        lead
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

    /// The blocks of the lines from `from` to `to`, read on their own.
    fn relex(&self, from: usize, to: usize) -> Vec<Blk> {
        // (One container deeper: that's how many times it can be done inside of itself.)
        lex(slice(self.src, from..to), self.nest.deeper(1))
            .into_iter()
            .map(|blk| blk.shifted(from))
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
                    cut: None,
                }
            })
            .collect()
    }

    /// The column an item's text starts at.
    fn item_column(&self, at: usize) -> usize {
        let begin = line_start(self.src, at);
        // (An indented item after the first one may start with its indentation.)
        let rest = slice(self.src, at..self.src.len());
        let at = at + rest.len() - rest.trim_start_matches(' ').len();
        let rest = rest.trim_start_matches(' ');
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
        let column = self.item_column(range.start);
        // (The tokenizers read the item of a number at the top, and a checklist's but for one that
        // goes on from bullets.)
        let text = if ordered {
            None
        } else {
            self.relexed(range, |at, line| {
                let white = line.bytes().take_while(|b| *b == b' ').count();
                let line = line.get(if at == 0 { column } else { white.min(column) }..);
                let line = line.unwrap_or("");
                match marker {
                    Some(_) if at == 0 => line.get(3..).unwrap_or("").trim_start(),
                    _ => line,
                }
            })
        };
        let kids = if let Some(text) = &text {
            self.skip();
            let item = Nest {
                lists_from: Some(0),
                ..self.nest.deeper(1)
            };
            lex(text, item)
        } else {
            let before = self.indent.replace(column);
            self.depth += 1;
            let kids = self.blocks();
            self.depth -= 1;
            self.indent = before;
            self.end_tag();
            kids
        };
        // The last item of a list has no white space at its end (`marked` trims it).
        let is_last = matches!(self.events.get(self.pos), Some((Event::End(_), _)));
        let raw_end = if is_last {
            trim_end_of(self.src, range, false)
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
        let (src, own) = match &text {
            Some(text) => (text.as_str(), 0..text.len()),
            None => (self.src, range.clone()),
        };
        let kids = self.item_blocks(src, kids, ordered || task, &own);
        let mut content = assemble(src, &kids, true, !task, &mut vec![]);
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
        let end = trim_end_of(self.src, range, false);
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
    fn item_blocks(
        &self,
        src: &str,
        mut kids: Vec<Blk>,
        text_first: bool,
        item: &Range<usize>,
    ) -> Vec<Blk> {
        let Some(first) = kids.first() else {
            return kids;
        };
        let same_line = !slice(src, item.start..first.raw_start).contains('\n');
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
                trim_end_of(src, item, false)
            } else {
                blk.end
            };
            let content = self.literal(src, from, to);
            blk.nodes = vec![Node::new("paragraph").with_content(content)];
            blk.kind = Kind::Paragraph;
        }
        kids
    }

    /// Text that looks like a block but isn't one, as inline content: `marked` reads it with
    /// `tokenizeInline`.
    fn literal(&self, src: &str, from: usize, to: usize) -> Vec<Node> {
        let text = slice(src, from..to);
        let column = from - line_start(src, from);
        let mut lines = text.split('\n');
        let mut out = lines.next().unwrap_or("").to_owned();
        for line in lines {
            out.push('\n');
            let indent = line.chars().take(column).take_while(|c| *c == ' ').count();
            out.push_str(line.get(indent..).unwrap_or(line));
        }
        inline_text(out.trim_end(), self.level(), self.nbsp)
    }
}

/// A line without the marks of the quotes and bullets it starts with.
fn unmarked(line: &str) -> &str {
    let mut rest = line.trim_start_matches([' ', '\t', '>']);
    while let Some(inner) = rest.strip_prefix(['-', '*', '+'])
        && inner.starts_with([' ', '\t'])
    {
        rest = inner.trim_start_matches([' ', '\t', '>']);
    }
    rest
}

/// A quote's line without its mark.
fn quoted(line: &str) -> Option<&str> {
    let rest = line.trim_start_matches([' ', '\t']).strip_prefix('>')?;
    Some(rest.strip_prefix([' ', '\t']).unwrap_or(rest))
}

/// The line of a bulleted list's marker at `at` that has only spaces after it, without its end.
fn bare_marker(src: &str, at: usize) -> Option<Range<usize>> {
    let line = slice(src, at..src.len()).split('\n').next()?;
    let after = line.strip_prefix(['-', '+', '*'])?;
    let bare = !after.is_empty() && after.chars().all(|c| c == ' ' || c == '\t');
    bare.then(|| at..at + line.len())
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

    fn depth(node: &Node) -> usize {
        1 + node.content.iter().map(depth).max().unwrap_or(0)
    }

    fn nested(open: &str, close: &str, n: usize) -> String {
        format!("{}x{}", open.repeat(n), close.repeat(n))
    }

    /// Where bold and italic overlap, both editors write the rest with a tag; it was shown as text
    /// here (6oMzaW6t).
    #[test]
    fn overlapping_bold_and_italic_read_as_they_were() {
        for (from, over, to, again) in [
            ("bold", "italic", "em", "**one *two*** *three*"),
            ("italic", "bold", "strong", "*one **two*** **three**"),
        ] {
            let node = |text: &str, kinds: &[&str]| {
                Node::text(
                    text,
                    kinds
                        .iter()
                        .map(|kind| crate::markdown::Mark::new(kind))
                        .collect(),
                )
            };
            let doc =
                Node::new("doc").with_content(vec![Node::new("paragraph").with_content(vec![
                    node("one ", &[from]),
                    node("two", &[from, over]),
                    node(" three", &[over]),
                ])]);
            let written = crate::markdown::serialize(&doc);
            assert!(
                written.contains(&format!("<{to}>three</{to}>")),
                "{written}"
            );
            let read = parse(&written);
            let text: Vec<(&str, usize)> = read.content[0]
                .content
                .iter()
                .map(|n| (n.text.as_deref().unwrap_or(""), n.marks.len()))
                .collect();
            assert_eq!(
                text,
                [("one ", 1), ("two", 2), (" ", 0), ("three", 1)],
                "{written}"
            );
            assert_eq!(crate::markdown::serialize(&read), again);
        }
        // (What somebody typed stays text.)
        let typed = parse("&lt;em&gt;x&lt;/em&gt; <u>y</u>");
        assert_eq!(
            typed.content[0].content[0].text.as_deref(),
            Some("<em>x</em> <u>y</u>")
        );
    }

    fn hostile() -> Vec<String> {
        let mut inputs = vec![
            nested("<em>", "</em>", 5000),
            "<em>x".repeat(5000) + "</em>",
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
            format!("{}x\na. y", "- ".repeat(2000)),
            format!("{}x\na. y", "> - ".repeat(2000)),
            format!("{}x\n  a. y", "- [ ] ".repeat(500)),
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
        let inputs = |part: usize| {
            [
                format!("http://a{}", ")".repeat(30_000 / part)),
                "<a>".repeat(30_000 / part),
                ">".repeat(30_000 / part),
                "> ".repeat(15_000 / part),
                "> a\n".repeat(10_000 / part),
                "- [ ] a\n- b\n".repeat(5000 / part),
                "- [ ] a\n\n".repeat(5000 / part),
                "1. a\n".repeat(10_000 / part),
                format!("1. a\n{}2. c", "> b\n".repeat(30_000 / part)),
                "- a\n\n\n".repeat(5000 / part),
                "*a ".repeat(10_000 / part),
                "[a](b".repeat(10_000 / part),
                "_".repeat(60_000 / part),
                "a_.".repeat(20_000 / part),
                // A block that is cut again and again: by a list of Tiptap's that ends in it, by a
                // table, by a marker with nothing after it.
                "1. **a**\n$$\nx\n$$\n\n".repeat(5000 / part),
                "    - [ ] a **b**\n\n".repeat(5000 / part),
                "\n\n\t- [ ] a\n   1. b\n- [ ] \n".repeat(3000 / part),
                "|-\n1. - [ ] a\n$$\n".repeat(5000 / part),
                "| a | b |\n|---|---|\n| 1 | 2 |\n> c\n".repeat(3000 / part),
                format!("a\n{}", "|-|-|\n|-|-|-|\n".repeat(5000 / part)),
                format!("- a\n{}", "  |-|-|\n  |-|-|-|\n".repeat(4000 / part)),
                "* \na. |\n".repeat(8000 / part),
                "* \n".repeat(60_000 / part),
                // Containers that every line below has to look at.
                format!(
                    "{}{}",
                    "- ".repeat(50_000 / part),
                    "|-\n".repeat(30_000 / part)
                ),
                format!(
                    "{}{}",
                    "1. ".repeat(30_000 / part),
                    "a\\\n".repeat(30_000 / part)
                ),
                format!(
                    "{}\u{a0}\n{}",
                    "- ".repeat(50_000 / part),
                    "\u{a0}\n".repeat(30_000 / part)
                ),
                // Lists right below a line of text in a quote, a bullet and a checkbox.
                "> a. x\n".repeat(10_000 / part),
                "> x\n> a. x\n".repeat(10_000 / part),
                "- x\n  a. y\n".repeat(10_000 / part),
                format!("- x\n{}", "  a. y\n".repeat(20_000 / part)),
                format!("- x\n{}", "  a. y\n\n  z\n".repeat(5000 / part)),
                format!("- x\n{}", "  z\n  7. y\n  > q\n".repeat(5000 / part)),
                format!("- [ ] x\n{}", "  z\n  a. y\n\n".repeat(5000 / part)),
                format!(
                    "{}x\n{}",
                    "- ".repeat(50_000 / part),
                    "a. y\n".repeat(20_000 / part)
                ),
                format!(
                    "{}x\n{}",
                    "> ".repeat(15_000 / part),
                    "a. y\n".repeat(20_000 / part)
                ),
                // Words with many places an address can start at.
                "\\_".repeat(100_000 / part),
                "a_".repeat(100_000 / part),
                format!("{}@", "_".repeat(100_000 / part)),
                "http://a.b(".repeat(20_000 / part),
                "\n\u{a0}\n".repeat(20_000 / part),
                // An address given once for many links, in parts of the text each.
                format!(
                    "{}\n[a]: http://{}",
                    "1. x\n$$ [a]\n".repeat(5000 / part),
                    "x".repeat(50_000 / part)
                ),
                // Rows filled up to their table's columns. (As many tables as make one filled in
                // the part and four in the whole: the rest is over `MAX_FILLED` and stays text.)
                format!(
                    "{}\n{}\n{}\n",
                    "a|".repeat(300),
                    "-|".repeat(300),
                    "|b\n".repeat(300)
                )
                .repeat(176 / part),
            ]
        };
        for i in 0..inputs(1).len() {
            crate::ahead::assert_linear(
                |part| inputs(part).into_iter().nth(i).unwrap_or_default(),
                |text| assert!(!parse(text).content.is_empty()),
            );
        }
    }

    fn count(node: &Node, kind: &str) -> usize {
        let below: usize = node.content.iter().map(|n| count(n, kind)).sum();
        below + usize::from(node.kind == kind)
    }

    #[test]
    fn what_a_text_adds_to_itself_is_limited_in_all_its_parts() {
        let table = format!("{}\n{}\n", "a|".repeat(300), "-|".repeat(300));
        let one = parse(&format!("{table}{}", "|b\n".repeat(50)));
        assert_eq!(count(&one, "tableCell"), 300 * 50);
        // With many of them, those past the limit are text, and nothing of them is left out.
        let text = format!("{table}{}\n", "|b\n".repeat(60)).repeat(20);
        let many = parse(&text);
        let cells = count(&many, "tableCell");
        assert!((300 * 60..=text.len() + 300).contains(&cells), "{cells}");
        assert!(count(&many, "table") < 20);
        assert_eq!(text_of(&many).matches('b').count(), 20 * 60);
        assert!(text_of(&many).contains("a|a|a|\n-|-|-|"));
        assert!(!text_of(&many).contains(MARKER_PLACEHOLDERS.map(|(_, to)| to)));
        // An address used in more places than it may be is left as it's written there.
        let given = format!("[a]: http://{}", "x".repeat(20_000));
        let doc = parse(&format!("{}\n{given}", "1. x\n$$ [a]\n".repeat(500)));
        let json = serde_json::to_string(&doc).unwrap();
        assert!(json.len() < 1_000_000, "{}", json.len());
        assert!(text_of(&doc).contains("$$ [a]"));
        assert!(json.contains("http://xx"));
    }

    #[test]
    fn a_link_address_that_ends_below_a_list_keeps_its_last_lines() {
        for list in ["2. ", "1. x\n-"] {
            let text = format!("{list}\n[a]:\n$$\n\nend");
            let doc = parse(&text);
            assert!(text_of(&doc).contains("$$"), "{list}: {doc:?}");
            // Each piece where it is in the text, below the cut too.
            let (src, doc, pieces) = read(&text);
            let last = pieces.last().unwrap();
            assert_eq!(slice(&src, last.text.clone()).trim(), "end");
            assert_eq!(last.nodes.end, doc.content.len());
            let formula = pieces
                .iter()
                .find(|p| slice(&src, p.text.clone()).contains("$$"));
            let nodes = &doc.content[formula.unwrap().nodes.clone()];
            assert!(nodes.iter().any(|n| text_of(n).contains("$$")));
        }
    }

    #[test]
    fn an_address_given_twice_is_the_first_one_below_a_cut_too() {
        let hrefs = |text: &str| {
            let doc = serde_json::to_string(&parse(text)).unwrap();
            let found = doc.split("\"href\":\"").skip(1);
            found
                .map(|rest| rest.split('"').next().unwrap().to_owned())
                .collect::<Vec<_>>()
        };
        assert_eq!(hrefs("[a]:1\n- [x] 3\n[a]:5\n\n[a]"), ["1"]);
        for name in ["1", "The Docs"] {
            let text = format!(
                "See [docs][{name}]\n\n[{name}]: https://first.example\n\n- [x] done\n- [ ] not\n\n\
                 See [other][{}]\n\n[{name}]: https://second.example",
                name.to_uppercase()
            );
            assert_eq!(hrefs(&text), ["https://first.example"; 2], "{name}");
        }
        // One that's shown as text doesn't stand for its name.
        assert_eq!(hrefs("2. $$\nx\n$$\n2. [a]: http://w1\n"), ["http://w1"]);
        // Given right below a checklist, for all that's below.
        let text = "- [x] 3\n[a]: http://w4\nw8 [a] [w9 and some more of it after the word][b]\n\n";
        assert_eq!(hrefs(text), ["http://w4"]);
    }

    #[test]
    fn an_address_stays_together_with_the_lines_below_it() {
        let title =
            "A long title of a link that goes on for a good while over more\n  than one line w2";
        let text = format!(
            "1. Open\n$$\nx\n$$\n\n[d]: https://w1.example\n  \"{title}\"\n\nSee [the docs][d] w3.\n"
        );
        let (src, doc, pieces) = read(&text);
        assert!(!text_of(&doc).contains("long title"), "{doc:?}");
        assert!(text_of(&doc).contains("See the docs w3."));
        assert!(pieces.iter().all(|p| {
            let piece = slice(&src, p.text.clone());
            piece.contains("[d]:") == piece.contains("than one line")
        }));
        // An indented line right below one is text, not code, whatever is above the definition.
        for more in ["", "[b]: http://w1\n"] {
            let text = format!("- [ ] a\n{more}[b]: http://w1\n      <long>\n   w2 [b]\n\nw3");
            let json = serde_json::to_string(&parse(&text)).unwrap();
            assert!(!json.contains("codeBlock"), "{json}");
            assert!(json.contains("http://w1"), "{json}");
        }
    }

    fn text_of(node: &Node) -> String {
        let own = node.text.clone().unwrap_or_default();
        own + &node.content.iter().map(text_of).collect::<String>()
    }

    #[test]
    fn a_text_read_in_parts_is_read_as_a_whole() {
        // Steps with a formula and a link below each, whose address is given at the end.
        let step = |i: usize| format!("{i}. Solve **this**\n$$\nx^{i}\n$$ [a]\n\n");
        let steps: String = (1..=300).map(step).collect();
        let doc = parse(&format!("{steps}[a]: https://e.com\n"));
        assert_eq!(doc.content.len(), 600);
        for (i, two) in (1..).zip(doc.content.chunks(2)) {
            let [list, formula] = two else { continue };
            assert_eq!(list.kind, "orderedList");
            let start = list.attrs.get("start").and_then(Value::as_u64);
            assert_eq!(start.unwrap_or(1), i);
            assert_eq!(text_of(list), "Solve this");
            assert_eq!(text_of(formula), format!("$$\nx^{i}\n$$ a"));
            let link = formula.content.last().unwrap();
            assert_eq!(link.marks[0].kind, "link");
        }
    }

    #[test]
    fn markers_past_the_limit_are_text_as_they_were_written() {
        for marker in ["- ", "* ", "+ ", "> ", "1. ", "2) ", "- > 1. "] {
            let deep = format!("{}a", marker.repeat(400));
            let doc = parse(&deep);
            assert!(depth(&doc) < 50);
            assert!(deep.ends_with(&text_of(&doc)), "{marker}");
            assert!(text_of(&doc).len() > deep.len() - 200, "{marker}");
            // Where it's no container it stays what it is.
            let code = format!("```\n{deep}\n```");
            assert_eq!(text_of(&parse(&code)), deep);
        }
        // A line of them is a line; one with the characters that stand in for them is a text.
        assert_eq!(parse(&"- ".repeat(400)).content[0].kind, "horizontalRule");
        let taken = format!("{}\u{4}", "> ".repeat(400));
        assert_eq!(text_of(&parse(&taken)), taken);
    }
}
