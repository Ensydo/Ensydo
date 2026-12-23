//! Table cells on the clipboard as HTML, as the web's editor puts and reads them: a copy of a
//! range of cells writes an HTML table beside its text ([`copy_cells_html`], what prosemirror-view's
//! `serializeForClipboard` writes of a `CellSelection`), and a paste whose HTML is one table
//! (another app's cells: the web's own, a spreadsheet's) reads it as that table ([`read_table`],
//! what prosemirror-view's `parseFromClipboard` and the schema's `DOMParser` make of it), so
//! `prosemirror-tables`' `handlePaste` puts its cells where they go.
//!
//! The reader is not a browser: it reads only what makes a table's cells. A tokenizer (tags,
//! attributes, comments, entities), with what is in `script`, `style`, `head` and the other tags
//! ProseMirror ignores dropped whole; `table`, `tr`, `td`, `th` (their `align`, `data-align` and
//! the marks of their `style`), `p` and `br`; the marks' tags (`strong`, `b`, `em`, `i`, `s`,
//! `del`, `strike`, `code`, `a` with an address [`super::safe_href`] takes) and styles
//! (`font-weight`, `font-style`, `text-decoration`); the text of any other tag kept as text, a
//! block tag (`div`, `li`, …) ending a paragraph. Whitespace collapses as the `DOMParser`'s does,
//! and is kept as it is in the web's own copy (`data-pm-slice`: `preserveWhitespace`).
//!
//! A table with more than whitespace around it (text, a second table) and any other HTML is
//! html_blocks.rs's, which shares the tokenizer. Left out here of what the web reads: a table in a
//! cell (then it is html_blocks.rs's as well), images, lists, headings, quotes and code blocks in
//! cells (their text comes in as paragraphs), relative and `tel:` links (their text only), the
//! styles of a `<style>` sheet (prosemirror-view puts them on the elements they select: an Excel
//! cell bold by its class is plain here) and `white-space: pre`.

use super::super::{Mark, Node};
use super::rules::safe_href;
use super::tree::{node_at, paragraph};
use super::{Ed, inline, is_textblock};
use serde_json::Value;

/// HTML longer than this (in bytes) is not read: the paste is its text.
pub(super) const MAX_HTML: usize = 256 * 1024;

/// A table with more cells than this, counted as the rectangle it is pasted as (its rows times
/// its widest row), is not read: the paste is its text. A paste into a cell that would grow its
/// table by more cells than this is its text too ([`Ed::insert_cells`]).
pub(super) const MAX_CELLS: usize = 10_000;

/// Elements open in a cell deeper than this are read as if they were not there (their text
/// stays), so that an end tag looks at no more than this many open elements.
pub(super) const MAX_DEPTH: usize = 64;

/// The bytes the links' addresses may take, one with each text and line end in it: with more the
/// HTML is not read, and the paste is its text.
const MAX_LINK_BYTES: usize = 16 * 1024 * 1024;

/// HTML whose text has more line ends than this is not read: a line end that is kept is a node
/// with all of its marks.
const MAX_LINES: usize = 20_000;

/// Whether it has more than [`MAX_LINES`] line ends, or the longest address, with every piece of
/// the HTML and every line of its text, is more than [`MAX_LINK_BYTES`].
pub(super) fn too_many_links(toks: &[Tok]) -> bool {
    let longest = toks.iter().filter_map(|t| match t {
        Tok::Start(_, attrs) => attr(attrs, "href").map(str::len),
        _ => None,
    });
    let lines = toks.iter().map(|t| match t {
        Tok::Text(text) => text.matches(['\r', '\n']).count(),
        _ => 0,
    });
    let lines = lines.fold(0, usize::saturating_add);
    if lines > MAX_LINES {
        return true;
    }
    let pieces = lines.saturating_mul(2).saturating_add(toks.len());
    longest.max().unwrap_or(0).saturating_mul(pieces) > MAX_LINK_BYTES
}

/// The attributes read; any other is skipped as the tag is read.
const READ_ATTRS: [&str; 14] = [
    "align",
    "data-align",
    "href",
    "style",
    "data-pm-slice",
    // (Of blocks: html_blocks.rs.)
    "src",
    "alt",
    "title",
    "class",
    "start",
    "data-type",
    "data-checked",
    "data-picture",
    "data-src",
];

/// Elements whose content ProseMirror's `DOMParser` ignores (`ignoreTags`), or the browser keeps
/// as raw text.
const IGNORED: [&str; 10] = [
    "head", "noscript", "object", "script", "style", "title", "template", "textarea", "iframe",
    "xmp",
];

/// Elements with no content and no end tag.
pub(super) const VOID: [&str; 14] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

/// The `DOMParser`'s `blockTags`: a paragraph ends at them.
pub(super) const BLOCK: [&str; 30] = [
    "address",
    "article",
    "aside",
    "blockquote",
    "canvas",
    "dd",
    "div",
    "dl",
    "fieldset",
    "figcaption",
    "figure",
    "footer",
    "form",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hgroup",
    "hr",
    "li",
    "noscript",
    "ol",
    "output",
    "p",
    "pre",
    "section",
    "ul",
];

/// prosemirror-view's `inlineParents`: a `br` last in them is a line break, not an end of block.
pub(super) const INLINE_PARENTS: [&str; 23] = [
    "a", "abbr", "acronym", "b", "cite", "code", "del", "em", "i", "ins", "kbd", "label", "output",
    "q", "ruby", "s", "samp", "span", "strong", "sub", "sup", "time", "u",
];

/// The markup a table may have around it and still be the paste's one table: a document's frame,
/// its head, and the wrappers apps put around what they copy (Google Sheets' own tag, the web's
/// `tableWrapper`).
const AROUND: [&str; 13] = [
    "html",
    "head",
    "body",
    "meta",
    "link",
    "title",
    "style",
    "script",
    "span",
    "div",
    "font",
    "colgroup",
    "google-sheets-html-origin",
];

/// One piece of HTML.
#[derive(Debug, PartialEq)]
pub(super) enum Tok {
    /// Text, its character references decoded.
    Text(String),
    /// A start tag: its name (lowercase) and attributes (names lowercase, values decoded).
    Start(String, Vec<(String, String)>),
    /// An end tag's name (lowercase).
    End(String),
    /// A comment, a doctype, or an ignored element and all in it: only a sibling.
    Other,
}

/// The HTML in pieces. Never fails: what isn't markup is text, as a browser reads it.
pub(super) fn tokenize(html: &str) -> Vec<Tok> {
    let s: Vec<char> = html.chars().collect();
    let at = |i: usize| s.get(i).copied();
    let mut out = Vec::new();
    let mut text = String::new();
    let mut i = 0;
    while let Some(c) = at(i) {
        if c != '<' {
            let end = (i..=s.len())
                .find(|&k| at(k).is_none_or(|c| c == '<'))
                .unwrap_or(s.len());
            text.push_str(&decode(s.get(i..end).unwrap_or_default()));
            i = end;
            continue;
        }
        let next = at(i + 1);
        if next == Some('!') || next == Some('?') {
            flush(&mut text, &mut out);
            let comment = at(i + 2) == Some('-') && at(i + 3) == Some('-');
            i = if comment && at(i + 4) == Some('>') {
                // `<!-->` and `<!--->` are whole.
                i + 5
            } else if comment && at(i + 4) == Some('-') && at(i + 5) == Some('>') {
                i + 6
            } else if comment {
                find(&s, i + 4, &['-', '-', '>']).map_or(s.len(), |k| k + 3)
            } else {
                find(&s, i + 2, &['>']).map_or(s.len(), |k| k + 1)
            };
            out.push(Tok::Other);
            continue;
        }
        let end_tag = next == Some('/');
        let name_at = if end_tag { i + 2 } else { i + 1 };
        if !at(name_at).is_some_and(|c| c.is_ascii_alphabetic()) {
            if end_tag && at(name_at) == Some('>') {
                // `</>` is nothing.
                i = name_at + 1;
                continue;
            }
            text.push('<');
            i += 1;
            continue;
        }
        flush(&mut text, &mut out);
        let mut k = name_at;
        while at(k).is_some_and(|c| !c.is_whitespace() && c != '/' && c != '>') {
            k += 1;
        }
        let name: String = s
            .get(name_at..k)
            .unwrap_or_default()
            .iter()
            .collect::<String>()
            .to_ascii_lowercase();
        let (attrs, after) = attributes(&s, k);
        i = after;
        if end_tag {
            out.push(Tok::End(name));
            continue;
        }
        if IGNORED.contains(&name.as_str()) {
            // Raw text (`script`, `style`, …), or the head's elements: all of it skipped.
            i = close_of(&s, i, &name);
            out.push(Tok::Other);
            continue;
        }
        out.push(Tok::Start(name, attrs));
    }
    flush(&mut text, &mut out);
    out
}

/// Text gathered so far, as a token.
fn flush(text: &mut String, out: &mut Vec<Tok>) {
    if !text.is_empty() {
        out.push(Tok::Text(std::mem::take(text)));
    }
}

/// The first place at or after `from` where `pat` is.
fn find(s: &[char], from: usize, pat: &[char]) -> Option<usize> {
    (from..s.len()).find(|&k| s.get(k..k + pat.len()) == Some(pat))
}

/// After the content of the element `name` that starts at `from`: past its end tag, the same
/// elements in it counted (the end of the input when it has none).
fn close_of(s: &[char], from: usize, name: &str) -> usize {
    let n = name.chars().count();
    let tag_at = |k: usize, end: bool| {
        let start = if end { k + 2 } else { k + 1 };
        s.get(k) == Some(&'<')
            && (!end || s.get(k + 1) == Some(&'/'))
            && s.get(start..start + n).is_some_and(|t| {
                t.iter()
                    .zip(name.chars())
                    .all(|(a, b)| a.eq_ignore_ascii_case(&b))
            })
            && s.get(start + n)
                .is_none_or(|c| c.is_whitespace() || *c == '>' || *c == '/')
    };
    // Raw text has no elements in it; the head and the others may nest themselves.
    let raw = !matches!(name, "head" | "object" | "template" | "noscript");
    let mut depth = 0usize;
    let mut k = from;
    while k < s.len() {
        if tag_at(k, true) {
            let after = find(s, k, &['>']).map_or(s.len(), |e| e + 1);
            if depth == 0 {
                return after;
            }
            depth -= 1;
            k = after;
        } else if !raw && tag_at(k, false) {
            depth += 1;
            k += 1;
        } else {
            k += 1;
        }
    }
    s.len()
}

/// A tag's attributes from `from` (after its name), and the place after its `>`.
fn attributes(s: &[char], from: usize) -> (Vec<(String, String)>, usize) {
    let at = |i: usize| s.get(i).copied();
    let mut attrs = Vec::new();
    let mut i = from;
    loop {
        while at(i).is_some_and(|c| c.is_whitespace() || c == '/') {
            i += 1;
        }
        match at(i) {
            None => return (attrs, i),
            Some('>') => return (attrs, i + 1),
            Some(_) => {}
        }
        let start = i;
        i += 1;
        while at(i).is_some_and(|c| !c.is_whitespace() && !matches!(c, '/' | '>' | '=')) {
            i += 1;
        }
        let name: String = s
            .get(start..i)
            .unwrap_or_default()
            .iter()
            .collect::<String>()
            .to_ascii_lowercase();
        while at(i).is_some_and(char::is_whitespace) {
            i += 1;
        }
        let mut value = String::new();
        if at(i) == Some('=') {
            i += 1;
            while at(i).is_some_and(char::is_whitespace) {
                i += 1;
            }
            match at(i) {
                Some(q @ ('"' | '\'')) => {
                    let end = (i + 1..=s.len())
                        .find(|&k| at(k).is_none_or(|c| c == q))
                        .unwrap_or(s.len());
                    value = decode(s.get(i + 1..end).unwrap_or_default());
                    i = end + 1;
                }
                _ => {
                    let end = (i..=s.len())
                        .find(|&k| at(k).is_none_or(|c| c.is_whitespace() || c == '>'))
                        .unwrap_or(s.len());
                    value = decode(s.get(i..end).unwrap_or_default());
                    i = end;
                }
            }
        }
        // (At most one of each of the few read: the first, as a browser keeps it.)
        if READ_ATTRS.contains(&name.as_str()) && !attrs.iter().any(|(n, _)| *n == name) {
            attrs.push((name, value));
        }
    }
}

/// The named character references read (the common ones; the rest stay as written).
fn named(name: &str) -> Option<char> {
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => '\u{a0}',
        "copy" => '©',
        "reg" => '®',
        "trade" => '™',
        "hellip" => '…',
        "mdash" => '—',
        "ndash" => '–',
        "lsquo" => '‘',
        "rsquo" => '’',
        "sbquo" => '‚',
        "ldquo" => '“',
        "rdquo" => '”',
        "bdquo" => '„',
        "laquo" => '«',
        "raquo" => '»',
        "bull" => '•',
        "middot" => '·',
        "euro" => '€',
        "pound" => '£',
        "yen" => '¥',
        "cent" => '¢',
        "sect" => '§',
        "para" => '¶',
        "deg" => '°',
        "plusmn" => '±',
        "times" => '×',
        "divide" => '÷',
        "micro" => 'µ',
        "frac12" => '½',
        "frac14" => '¼',
        "frac34" => '¾',
        "shy" => '\u{ad}',
        "ensp" => '\u{2002}',
        "emsp" => '\u{2003}',
        "thinsp" => '\u{2009}',
        "zwnj" => '\u{200c}',
        "zwj" => '\u{200d}',
        "auml" => 'ä',
        "ouml" => 'ö',
        "uuml" => 'ü',
        "Auml" => 'Ä',
        "Ouml" => 'Ö',
        "Uuml" => 'Ü',
        "szlig" => 'ß',
        "eacute" => 'é',
        "egrave" => 'è',
        "agrave" => 'à',
        "ccedil" => 'ç',
        _ => return None,
    })
}

/// Text with its character references decoded: `&name;`, `&#123;`, `&#x1F;` (and the oldest
/// names without their `;`, as browsers read them).
fn decode(s: &[char]) -> String {
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while let Some(&c) = s.get(i) {
        i += 1;
        if c != '&' {
            out.push(c);
            continue;
        }
        if s.get(i) == Some(&'#') {
            let hex = matches!(s.get(i + 1), Some('x' | 'X'));
            let start = if hex { i + 2 } else { i + 1 };
            let radix = if hex { 16 } else { 10 };
            let mut k = start;
            let mut value: u32 = 0;
            while let Some(d) = s.get(k).and_then(|c| c.to_digit(radix)) {
                value = value
                    .checked_mul(radix)
                    .and_then(|v| v.checked_add(d))
                    .unwrap_or(u32::MAX);
                k += 1;
            }
            if k == start {
                out.push('&');
                continue;
            }
            if s.get(k) == Some(&';') {
                k += 1;
            }
            out.push(match value {
                0 => '\u{fffd}',
                v => char::from_u32(v).unwrap_or('\u{fffd}'),
            });
            i = k;
            continue;
        }
        let len = s
            .get(i..)
            .unwrap_or_default()
            .iter()
            .take(32)
            .take_while(|c| c.is_ascii_alphanumeric())
            .count();
        let name: String = s.get(i..i + len).unwrap_or_default().iter().collect();
        match (named(&name), s.get(i + len)) {
            (Some(ch), Some(';')) => {
                out.push(ch);
                i += len + 1;
            }
            (Some(ch), _) if matches!(name.as_str(), "amp" | "lt" | "gt" | "quot" | "nbsp") => {
                out.push(ch);
                i += len;
            }
            _ => out.push('&'),
        }
    }
    out
}

/// The `DOMParser`'s whitespace (`[ \t\r\n\u000c]`).
pub(super) fn is_ws(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\r' | '\n' | '\u{c}')
}

/// The marks an element's `style` adds or clears (the `DOMParser`'s `readStyles` with the marks'
/// style rules: `font-weight`, `font-style`, `text-decoration`).
pub(super) fn read_styles(attrs: &[(String, String)], marks: Vec<Mark>) -> Vec<Mark> {
    let Some(style) = attr(attrs, "style") else {
        return marks;
    };
    let mut marks = marks;
    for decl in style.split(';') {
        let Some((prop, value)) = decl.split_once(':') else {
            continue;
        };
        let prop = prop.trim().to_ascii_lowercase();
        let value = value.trim().to_ascii_lowercase();
        let value = value.trim_end_matches("!important").trim();
        match prop.as_str() {
            "font-weight" if value == "400" => marks = inline::remove_kind(&marks, "bold"),
            "font-weight" if bold_weight(value) => {
                marks = inline::add_mark(&marks, &Mark::new("bold"));
            }
            "font-style" if value == "normal" => marks = inline::remove_kind(&marks, "italic"),
            "font-style" if value == "italic" => {
                marks = inline::add_mark(&marks, &Mark::new("italic"));
            }
            "text-decoration" if value.contains("line-through") => {
                marks = inline::add_mark(&marks, &Mark::new("strike"));
            }
            _ => {}
        }
    }
    marks
}

/// `/^(bold(er)?|[5-9]\d{2,})$/`.
fn bold_weight(value: &str) -> bool {
    let mut chars = value.chars();
    value == "bold"
        || value == "bolder"
        || (value.len() >= 3
            && chars.next().is_some_and(|c| ('5'..='9').contains(&c))
            && chars.all(|c| c.is_ascii_digit()))
}

/// An attribute's value.
pub(super) fn attr<'a>(attrs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    attrs
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, v)| v.as_str())
}

/// A style's value for a property, lowercase.
pub(super) fn style_of(attrs: &[(String, String)], prop: &str) -> Option<String> {
    attr(attrs, "style")?.split(';').find_map(|decl| {
        let (p, v) = decl.split_once(':')?;
        (p.trim().eq_ignore_ascii_case(prop)).then(|| v.trim().to_ascii_lowercase())
    })
}

/// The address of a pasted link or picture, for web and mail addresses only ([`safe_href`]): kept
/// as it is written, as the web's editor does, but for what would end it in the note's Markdown
/// (spaces, brackets without their other one, backslashes, …), which is percent-encoded.
pub(super) fn address(raw: &str) -> Option<String> {
    // (Line ends and tabs in an address are nothing, as in a browser.)
    let url: String = raw
        .trim()
        .chars()
        .filter(|c| !matches!(c, '\t' | '\r' | '\n'))
        .collect();
    safe_href(&url)?;
    let paired = balanced(&url, '(', ')');
    let mut out = String::with_capacity(url.len());
    let mut in_path = true;
    for c in url.chars() {
        in_path &= !matches!(c, '?' | '#');
        match c {
            '\\' if in_path => out.push('/'),
            '\\' | '<' | '>' | '"' | '`' => push_encoded(c, &mut out),
            '(' | ')' if !paired => push_encoded(c, &mut out),
            c if c.is_whitespace() || c.is_control() => push_encoded(c, &mut out),
            c => out.push(c),
        }
    }
    Some(out)
}

/// A character as its percent-encoded bytes.
fn push_encoded(c: char, out: &mut String) {
    let mut buf = [0_u8; 4];
    for b in c.encode_utf8(&mut buf).bytes() {
        out.push_str(&format!("%{b:02X}"));
    }
}

/// Whether every bracket has its other one.
fn balanced(text: &str, open: char, close: char) -> bool {
    let mut depth = 0_usize;
    for c in text.chars() {
        if c == open {
            depth += 1;
        } else if c == close {
            let Some(less) = depth.checked_sub(1) else {
                return false;
            };
            depth = less;
        }
    }
    depth == 0
}

/// A pasted picture's description or title on one line, without what would end it, or start
/// something else, in the note's Markdown.
pub(super) fn one_line(raw: &str) -> String {
    let paired = balanced(raw, '[', ']');
    let mut out = String::with_capacity(raw.len());
    for c in raw.trim().chars() {
        match c {
            c if c.is_whitespace() || c.is_control() => {
                if !out.ends_with(' ') {
                    out.push(' ');
                }
            }
            '`' => out.push('\''),
            '"' => out.push('\u{201d}'),
            '\\' | '<' | '>' => {}
            '[' | ']' if !paired => {}
            c => out.push(c),
        }
    }
    out.truncate(out.trim_end().len());
    out
}

/// The marks an element adds: its styles, then its own mark (the marks' tag rules).
pub(super) fn element_marks(name: &str, attrs: &[(String, String)], marks: Vec<Mark>) -> Vec<Mark> {
    let marks = read_styles(attrs, marks);
    let mark = match name {
        "strong" => Mark::new("bold"),
        "b" if style_of(attrs, "font-weight").as_deref() != Some("normal") => Mark::new("bold"),
        "em" => Mark::new("italic"),
        "i" if style_of(attrs, "font-style").as_deref() != Some("normal") => Mark::new("italic"),
        "s" | "del" | "strike" => Mark::new("strike"),
        "code" => Mark::new("code"),
        "a" => {
            let Some(href) = attr(attrs, "href").and_then(address) else {
                return marks;
            };
            let mut link = Mark::new("link");
            link.attrs.insert("href".to_owned(), Value::from(href));
            link.attrs.insert("title".to_owned(), Value::Null);
            link
        }
        _ => return marks,
    };
    inline::add_mark(&marks, &mark)
}

/// A cell being read.
struct Cell {
    /// `tableCell` or `tableHeader`.
    kind: &'static str,
    /// Its `align`.
    align: Option<&'static str>,
    /// Its finished blocks.
    blocks: Vec<Node>,
    /// The open paragraph's content, when one is open.
    para: Option<Vec<Node>>,
    /// The elements open in it: name and the marks inside.
    open: Vec<(String, Vec<Mark>)>,
    /// The marks of the cell's own style.
    marks: Vec<Mark>,
}

impl Cell {
    /// The marks where the reading is.
    fn marks(&self) -> Vec<Mark> {
        self.open
            .last()
            .map_or_else(|| self.marks.clone(), |(_, m)| m.clone())
    }

    /// The element the reading is in.
    fn parent(&self) -> &str {
        self.open.last().map_or("td", |(n, _)| n.as_str())
    }

    /// The open paragraph closed (its trailing whitespace stripped, unless kept), if any.
    fn close_para(&mut self, keep_ws: bool) {
        let Some(mut content) = self.para.take() else {
            return;
        };
        if !keep_ws
            && let Some(last) = content.last_mut()
            && let Some(text) = last.text.as_mut()
        {
            let kept = text.trim_end_matches(is_ws).len();
            text.truncate(kept);
        }
        self.blocks
            .push(paragraph().with_content(inline::normalize(content)));
    }

    /// The cell's node.
    fn finish(mut self, keep_ws: bool) -> Node {
        self.close_para(keep_ws);
        let mut node = Node::new(self.kind);
        if let Some(align) = self.align {
            node = node.with_attr("align", Value::from(align));
        }
        if self.blocks.is_empty() {
            self.blocks.push(paragraph());
        }
        node.with_content(self.blocks)
    }
}

/// The reading of a table.
#[derive(Default)]
struct Reader {
    /// Whitespace kept (`preserveWhitespace`, the web's own copy).
    keep_ws: bool,
    rows: Vec<Node>,
    row: Option<Vec<Node>>,
    cell: Option<Cell>,
    in_table: bool,
    done: bool,
    /// Not one table alone.
    bad: bool,
    cells: usize,
    /// The previous token was a `br`.
    prev_br: bool,
}

impl Reader {
    fn close_cell(&mut self) {
        if let Some(cell) = self.cell.take() {
            let node = cell.finish(self.keep_ws);
            self.row.get_or_insert_with(Vec::new).push(node);
        }
    }

    fn close_row(&mut self) {
        self.close_cell();
        if let Some(row) = self.row.take() {
            self.rows.push(Node::new("tableRow").with_content(row));
        }
    }

    fn open_cell(&mut self, name: &str, attrs: &[(String, String)]) {
        self.close_cell();
        self.row.get_or_insert_with(Vec::new);
        self.cells += 1;
        let align = attr(attrs, "data-align")
            .or_else(|| attr(attrs, "align"))
            .and_then(|a| ["left", "center", "right"].into_iter().find(|x| *x == a));
        self.cell = Some(Cell {
            kind: if name == "th" {
                "tableHeader"
            } else {
                "tableCell"
            },
            align,
            blocks: Vec::new(),
            para: None,
            open: Vec::new(),
            marks: read_styles(attrs, Vec::new()),
        });
    }

    /// A token outside a table.
    fn outside(&mut self, tok: &Tok) {
        match tok {
            Tok::Text(t) if !t.chars().all(is_ws) => self.bad = true,
            Tok::Start(name, _) if name == "table" => {
                if self.done {
                    self.bad = true;
                }
                self.in_table = true;
            }
            Tok::Start(name, _) if !AROUND.contains(&name.as_str()) => self.bad = true,
            _ => {}
        }
    }

    /// A token in the table, outside its cells (or one that ends a cell).
    fn in_table(&mut self, tok: &Tok) -> bool {
        match tok {
            Tok::Start(name, attrs) => match name.as_str() {
                "td" | "th" => self.open_cell(name, attrs),
                "tr" => {
                    self.close_row();
                    self.row = Some(Vec::new());
                }
                "thead" | "tbody" | "tfoot" => self.close_row(),
                "table" => self.bad = true,
                _ => return false,
            },
            Tok::End(name) => match name.as_str() {
                "td" | "th" => self.close_cell(),
                "tr" | "thead" | "tbody" | "tfoot" => self.close_row(),
                "table" => {
                    self.close_row();
                    self.in_table = false;
                    self.done = true;
                }
                _ => return false,
            },
            _ => return false,
        }
        true
    }

    /// A token in a cell; `next` the one after it.
    fn in_cell(&mut self, tok: &Tok, next: Option<&Tok>) {
        let keep_ws = self.keep_ws;
        let prev_br = self.prev_br;
        let Some(cell) = self.cell.as_mut() else {
            if let Tok::Text(t) = tok
                && !t.chars().all(is_ws)
            {
                // (A browser puts text in a table outside its cells before the table.)
                self.bad = true;
            }
            return;
        };
        match tok {
            Tok::Text(t) => {
                let mut value = if keep_ws {
                    t.replace("\r\n", " ").replace(['\r', '\n'], " ")
                } else {
                    let mut v = String::with_capacity(t.len());
                    for c in t.chars() {
                        if !is_ws(c) {
                            v.push(c);
                        } else if !v.ends_with(' ') {
                            v.push(' ');
                        }
                    }
                    v
                };
                if value.chars().all(is_ws) && cell.para.is_none() {
                    // Not in an inline context: dropped (kept whitespace only before any block).
                    if !(keep_ws && cell.blocks.is_empty()) {
                        return;
                    }
                }
                if !keep_ws && value.starts_with(' ') {
                    let before = cell.para.as_ref().and_then(|p| p.last());
                    let strip = before.is_none_or(|n| {
                        prev_br || n.text.as_deref().is_some_and(|t| t.ends_with(is_ws))
                    });
                    if strip {
                        value.remove(0);
                    }
                }
                if !value.is_empty() {
                    let marks = cell.marks();
                    cell.para
                        .get_or_insert_with(Vec::new)
                        .push(Node::text(&value, marks));
                }
            }
            Tok::Start(name, _) if name == "br" => {
                let sibling = next.is_some_and(|n| !matches!(n, Tok::End(_)));
                if sibling || INLINE_PARENTS.contains(&cell.parent()) {
                    let mut br = Node::new("hardBreak");
                    br.marks = cell.marks();
                    cell.para.get_or_insert_with(Vec::new).push(br);
                } else if cell.para.is_none() {
                    // (`ignoreFallback`: an ignored `br` outside a textblock is an empty one.)
                    cell.blocks.push(paragraph());
                }
            }
            Tok::Start(name, attrs) => {
                let block = BLOCK.contains(&name.as_str());
                if block {
                    cell.close_para(keep_ws);
                }
                if name == "p" {
                    cell.para = Some(Vec::new());
                }
                if !VOID.contains(&name.as_str()) && cell.open.len() < MAX_DEPTH {
                    let marks = element_marks(name, attrs, cell.marks());
                    cell.open.push((name.clone(), marks));
                }
            }
            Tok::End(name) => {
                if let Some(at) = cell.open.iter().rposition(|(n, _)| n == name) {
                    cell.open.truncate(at);
                    if BLOCK.contains(&name.as_str()) {
                        cell.close_para(keep_ws);
                    }
                }
            }
            Tok::Other => {}
        }
    }
}

/// The table a paste's HTML is, when it is one table alone (whitespace and markup without text
/// around it): its rows and cells as the web's editor reads them (`parseFromClipboard`, the
/// schema's `DOMParser`, the cells' `align`). `None` for any other HTML, or HTML over
/// [`MAX_HTML`] bytes or [`MAX_CELLS`] cells: the paste is its text.
pub(super) fn read_table(html: &str) -> Option<Node> {
    if html.len() > MAX_HTML {
        return None;
    }
    let toks = tokenize(html);
    if too_many_links(&toks) {
        return None;
    }
    let mut r = Reader {
        keep_ws: toks.iter().any(
            |t| matches!(t, Tok::Start(_, attrs) if attrs.iter().any(|(n, _)| n == "data-pm-slice")),
        ),
        ..Reader::default()
    };
    let mut iter = toks.iter().peekable();
    while let Some(tok) = iter.next() {
        if r.in_table {
            if !r.in_table(tok) {
                r.in_cell(tok, iter.peek().copied());
            }
        } else {
            r.outside(tok);
        }
        r.prev_br = matches!(tok, Tok::Start(n, _) if n == "br");
        // (Rows without cells count too: they are filled to the widest.)
        if r.bad || r.cells > MAX_CELLS || r.rows.len() > MAX_CELLS {
            return None;
        }
    }
    r.close_row();
    let width = r
        .rows
        .iter()
        .map(|row| row.content.len())
        .max()
        .unwrap_or(0);
    let rect = r.rows.len().saturating_mul(width);
    (rect <= MAX_CELLS && r.cells > 0).then(|| Node::new("table").with_content(r.rows))
}

/// `fixTables` on a table pasted whole: its short rows filled with empty cells of their first
/// cell's kind, at the row's end (at its start when it is the only short row, or the last of the
/// two first ones, as `fixTable` puts them). The caret's path, when it is in a row filled at its
/// start, moves with its cell.
pub(super) fn fill_rows(table: &mut Node, caret: Option<(&mut Vec<usize>, usize)>) {
    let width = table
        .content
        .iter()
        .map(|r| r.content.len())
        .max()
        .unwrap_or(0);
    let short: Vec<usize> = table
        .content
        .iter()
        .enumerate()
        .filter(|(_, r)| r.content.len() < width)
        .map(|(i, _)| i)
        .collect();
    let (Some(&first), Some(&last)) = (short.first(), short.last()) else {
        return;
    };
    let mut caret = caret;
    for i in short {
        let Some(row) = table.content.get_mut(i) else {
            continue;
        };
        let add = width - row.content.len();
        let kind = row.content.first().map_or("tableCell", |c| {
            if c.kind == "tableHeader" {
                "tableHeader"
            } else {
                "tableCell"
            }
        });
        let cells = (0..add).map(|_| Node::new(kind).with_content(vec![paragraph()]));
        if (i == 0 || first + 1 == i) && last == i {
            row.content.splice(0..0, cells);
            if let Some((path, depth)) = caret.as_mut()
                && path.get(*depth) == Some(&i)
                && let Some(col) = path.get_mut(*depth + 1)
            {
                *col += add;
            }
        } else {
            row.content.extend(cells);
        }
    }
}

/// Text escaped for HTML: `&`, `<`, `>` and `"`.
fn escape(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
}

/// A textblock's inline content as HTML: each node in the tags of its marks.
fn write_inline(content: &[Node], out: &mut String) {
    for node in content {
        let tags: Vec<(&str, Option<&str>)> = node
            .marks
            .iter()
            .filter_map(|m| match m.kind.as_str() {
                "bold" => Some(("strong", None)),
                "italic" => Some(("em", None)),
                "strike" => Some(("s", None)),
                "code" => Some(("code", None)),
                "link" => Some(("a", m.attrs.get("href").and_then(Value::as_str))),
                _ => None,
            })
            .collect();
        for (tag, href) in &tags {
            out.push('<');
            out.push_str(tag);
            if let Some(href) = href {
                out.push_str(" href=\"");
                escape(href, out);
                out.push('"');
            }
            out.push('>');
        }
        match (node.kind.as_str(), &node.text) {
            (_, Some(text)) => escape(text, out),
            ("hardBreak", _) => out.push_str("<br>"),
            ("image", _) => {
                let a = |k: &str| node.attr(k).and_then(Value::as_str).unwrap_or("");
                out.push_str("<img src=\"");
                escape(a("src"), out);
                out.push_str("\" alt=\"");
                escape(a("alt"), out);
                out.push_str("\">");
            }
            _ => {}
        }
        for (tag, _) in tags.iter().rev() {
            out.push_str("</");
            out.push_str(tag);
            out.push('>');
        }
    }
}

/// A node's textblocks, in order.
fn textblocks<'a>(node: &'a Node, out: &mut Vec<&'a Node>) {
    if is_textblock(&node.kind) {
        out.push(node);
        return;
    }
    for child in &node.content {
        textblocks(child, out);
    }
}

/// What a copy of the caret's range of cells puts on the clipboard as HTML beside its text
/// ([`super::copy_cells`]): an HTML table of the range's rows, a header cell as `th`, a cell's
/// `align` as `data-align`, each textblock of a cell a `p` with its marks (`strong`, `em`, `s`,
/// `code`, `a`), as the web's editor writes a `CellSelection` (`serializeForClipboard`, without
/// ProseMirror's own `data-pm-slice`). [`read_table`] reads it back to the same cells. `None`
/// without a range. Fixtures: `fixtures/markdown/edits.json` (its `copiedHtml`, read back the same).
#[must_use]
pub fn copy_cells_html(doc: &Node, caret: &super::Caret) -> Option<String> {
    let ed = Ed::new(doc, caret);
    let (table, cells) = ed.range()?;
    let mut out = String::from("<table><tbody>");
    let mut row = None;
    for (r, c) in cells {
        if row != Some(r) {
            if row.is_some() {
                out.push_str("</tr>");
            }
            out.push_str("<tr>");
            row = Some(r);
        }
        let mut p = table.clone();
        p.extend([r, c]);
        let Some(cell) = node_at(&ed.doc, &p) else {
            continue;
        };
        let tag = if cell.kind == "tableHeader" {
            "th"
        } else {
            "td"
        };
        out.push('<');
        out.push_str(tag);
        if let Some(align) = cell
            .attr("align")
            .and_then(Value::as_str)
            .filter(|a| matches!(*a, "left" | "center" | "right"))
        {
            out.push_str(" data-align=\"");
            out.push_str(align);
            out.push('"');
        }
        out.push('>');
        let mut blocks = Vec::new();
        textblocks(cell, &mut blocks);
        for block in blocks {
            out.push_str("<p>");
            write_inline(&block.content, &mut out);
            out.push_str("</p>");
        }
        out.push_str("</");
        out.push_str(tag);
        out.push('>');
    }
    if row.is_some() {
        out.push_str("</tr>");
    }
    out.push_str("</tbody></table>");
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(table: &Node) -> Vec<Vec<String>> {
        table
            .content
            .iter()
            .map(|row| {
                row.content
                    .iter()
                    .map(|cell| {
                        let mut out = String::new();
                        super::super::cells::text_between(&cell.content, &mut true, &mut out);
                        out
                    })
                    .collect()
            })
            .collect()
    }

    #[test]
    fn reads_entities() {
        let t = read_table(
            "<table><tr><td>a&amp;b &lt;c&gt; &#65;&#x42;&#0; &nbsp &bogus; &#xFFFFFFFFF; &</td></tr></table>",
        )
        .unwrap();
        assert_eq!(
            texts(&t),
            [["a&b <c> AB\u{fffd} \u{a0} &bogus; \u{fffd} &"]]
        );
    }

    #[test]
    fn reads_only_one_table_alone() {
        assert!(read_table("<p>x</p><table><tr><td>a</td></tr></table>").is_none());
        assert!(read_table("x<table><tr><td>a</td></tr></table>").is_none());
        assert!(read_table("<table><tr><td>a</td></tr></table><table></table>").is_none());
        assert!(
            read_table("<table><tr><td><table><tr><td>a</td></tr></table></td></tr></table>")
                .is_none()
        );
        assert!(read_table("<b>two</b> words").is_none());
        assert!(read_table("").is_none());
        assert!(read_table("<table></table>").is_none());
        let t = read_table(
            "<html><head><title>t</title><style>td{}</style></head><body>\n<table><tr><td>a<script>x</script></td></tr></table><!-- c --></body></html>",
        )
        .unwrap();
        assert_eq!(texts(&t), [["a"]]);
    }

    #[test]
    fn caps_its_size() {
        let cells = "<td>a</td>".repeat(MAX_CELLS + 1);
        assert!(read_table(&format!("<table><tr>{cells}</tr></table>")).is_none());
        let long = "a".repeat(MAX_HTML);
        assert!(read_table(&format!("<table><tr><td>{long}</td></tr></table>")).is_none());
    }

    #[test]
    fn caps_the_rectangle_it_pastes_as() {
        // Rows without cells are filled to the widest row.
        let empty_rows = format!(
            "<table><tr>{}{}</table>",
            "<td>".repeat(MAX_CELLS - 1),
            "<tr>".repeat(50_000)
        );
        assert!(read_table(&empty_rows).is_none());
        let wide_then_tall = format!(
            "<table><tr>{}</tr>{}</table>",
            "<td>a</td>".repeat(5_000),
            "<tr><td>a</td></tr>".repeat(5_000)
        );
        assert!(read_table(&wide_then_tall).is_none());
        let square = format!(
            "<table>{}</table>",
            format!("<tr>{}</tr>", "<td>a</td>".repeat(100)).repeat(100)
        );
        assert!(read_table(&square).is_some());
    }

    #[test]
    fn keeps_only_the_attributes_it_reads() {
        let many: String = (0..40_000).map(|i| format!(" a{i}=x")).collect();
        let toks = tokenize(&format!("<td{many} align=right align=left style=\"x\">"));
        let Some(Tok::Start(_, attrs)) = toks.first() else {
            panic!("no tag");
        };
        assert_eq!(
            attrs,
            &[
                ("align".to_owned(), "right".to_owned()),
                ("style".to_owned(), "x".to_owned())
            ]
        );
    }

    #[test]
    fn caps_the_elements_open_in_a_cell() {
        let mut r = Reader {
            in_table: true,
            ..Reader::default()
        };
        r.open_cell("td", &[]);
        let i = Tok::Start("i".to_owned(), Vec::new());
        for _ in 0..10_000 {
            r.in_cell(&i, None);
        }
        assert_eq!(r.cell.as_ref().map(|c| c.open.len()), Some(MAX_DEPTH));
        r.in_cell(&Tok::Text("a".to_owned()), None);
        let t = {
            r.close_row();
            Node::new("table").with_content(r.rows)
        };
        assert_eq!(texts(&t), [["a"]]);
    }

    #[test]
    fn collapses_whitespace() {
        let t = read_table(
            "<table>\n<tr>\n <td> a \n b <br> c<br></td><td><p>x </p> y</td></tr></table>",
        )
        .unwrap();
        assert_eq!(texts(&t), [["a b \nc", "x\n\ny"]]);
    }

    #[test]
    fn writes_what_it_reads() {
        let doc = super::super::super::parse(
            "| *a* | `b<` |\n| --- | :-: |\n| [l](https://x.com/?a&b) | **c** & \"d\" |",
        );
        let caret = super::super::Caret {
            path: vec![0, 0, 0, 0],
            offset: 0,
            stored: None,
            anchor: None,
            table: false,
            cells: Some([1, 1]),
            node: false,
            undo: None,
        };
        let html = copy_cells_html(&doc, &caret).unwrap();
        assert_eq!(
            html,
            "<table><tbody><tr><th><p><em>a</em></p></th><th data-align=\"center\"><p><code>b&lt;</code></p></th></tr><tr><td><p><a href=\"https://x.com/?a&amp;b\">l</a></p></td><td data-align=\"center\"><p><strong>c</strong> &amp; &quot;d&quot;</p></td></tr></tbody></table>"
        );
        assert_eq!(read_table(&html).as_ref(), doc.content.first());
    }

    /// A small deterministic generator (no `rand` in the core).
    struct Lcg(u64);
    impl Lcg {
        fn next(&mut self, n: usize) -> usize {
            self.0 = self
                .0
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            usize::try_from(self.0 >> 33).unwrap_or(0) % n.max(1)
        }
    }

    #[test]
    fn never_panics() {
        let pieces = [
            "<",
            ">",
            "</",
            "/>",
            "<!--",
            "-->",
            "<!",
            "<?",
            "&",
            "&#",
            "&#x",
            ";",
            "&amp",
            "&#99999999999;",
            "<table>",
            "</table>",
            "<tr>",
            "</tr>",
            "<td>",
            "</td>",
            "<th align=center>",
            "<br>",
            "<p>",
            "</p>",
            "<div>",
            "</div>",
            "<b style='font-weight:normal'>",
            "</b>",
            "<a href=\"",
            "https://x.com",
            "\"",
            "'",
            "=",
            " ",
            "\n",
            "\t",
            "x",
            "é",
            "😀",
            "<script>",
            "</script",
            "<style>",
            "<head>",
            "</head>",
            "<td data-pm-slice",
            "<object>",
            "<i",
            "<code>",
            "\u{0}",
        ];
        let mut rng = Lcg(42);
        for _ in 0..20_000 {
            let n = rng.next(24);
            let html: String = (0..n)
                .map(|_| pieces.get(rng.next(pieces.len())).copied().unwrap_or(""))
                .collect();
            let _ = read_table(&html);
        }
        // And every prefix of a real one, cut anywhere.
        let real = "<meta charset=\"utf-8\"><table data-pm-slice=\"1 1 -2 []\"><tbody><tr><th><p>a &amp; b</p></th><td align=right style=\"font-weight:700\"><p><a href=\"https://x.com\">l</a><br>c</p></td></tr></tbody></table>";
        let chars: Vec<char> = real.chars().collect();
        for k in 0..=chars.len() {
            let s: String = chars.iter().take(k).collect();
            let _ = read_table(&s);
        }
    }
}
