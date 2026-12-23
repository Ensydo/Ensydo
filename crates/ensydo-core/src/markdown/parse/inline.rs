//! The inline half of the Markdown reader: `marked`'s inline tokens as Tiptap's
//! `MarkdownManager.parseInlineTokens` turns them into text nodes with marks.
//!
//! The tree is built from `pulldown-cmark`'s events ([`build`]); what `marked` reads differently
//! is bridged here: entities (`decodeHtmlEntities` decodes only a few), raw HTML as literal text
//! (`htmlAsLiteralText`), bare addresses as links (`marked`'s `url` rule, GFM autolinks) and the
//! spaces `pulldown-cmark` drops at the ends of lines.

use std::collections::BTreeMap;
use std::ops::Range;

use pulldown_cmark::{CowStr, Event, LinkType, Tag};
use serde_json::Value;

use super::super::{Mark, Node};
use super::{slice, trim_end_of};

/// One inline token of the paragraph (`marked`'s inline tokens), with where it is in the source.
#[derive(Debug, Clone)]
pub(super) enum Inl {
    /// Plain text (`text` and `escape` tokens, entities decoded as `decodeHtmlEntities` does).
    Text(String, Range<usize>),
    /// A code span (`codespan`): `code` mark.
    Code(String, Range<usize>),
    /// A line break inside the paragraph: the `\n` of a text token.
    Soft(Range<usize>),
    /// `br`: `hardBreak`.
    Hard(Range<usize>),
    /// A raw HTML tag (`html` token, inline).
    Html(Range<usize>),
    /// Raw HTML that stays as text (what `htmlAsLiteralText` makes of it).
    Literal(String, Range<usize>),
    /// `em`, `strong`, `del` and `link`: a mark over its children.
    Mark(Mark, Vec<Inl>, Range<usize>),
    /// `image`.
    Image(Node, Range<usize>),
}

impl Inl {
    /// Where the token is in the source.
    pub(super) fn range(&self) -> &Range<usize> {
        match self {
            Self::Text(_, r)
            | Self::Code(_, r)
            | Self::Soft(r)
            | Self::Hard(r)
            | Self::Html(r)
            | Self::Literal(_, r)
            | Self::Mark(_, _, r)
            | Self::Image(_, r) => r,
        }
    }
}

/// Whether an event is part of a paragraph's inline content, and how it changes the depth.
pub(super) fn inline_depth(event: &Event<'_>) -> Option<isize> {
    match event {
        Event::Text(_)
        | Event::Code(_)
        | Event::InlineHtml(_)
        | Event::SoftBreak
        | Event::HardBreak
        | Event::TaskListMarker(_)
        | Event::InlineMath(_)
        | Event::DisplayMath(_)
        | Event::FootnoteReference(_) => Some(0),
        Event::Start(
            Tag::Emphasis | Tag::Strong | Tag::Strikethrough | Tag::Link { .. } | Tag::Image { .. },
        ) => Some(1),
        Event::End(
            pulldown_cmark::TagEnd::Emphasis
            | pulldown_cmark::TagEnd::Strong
            | pulldown_cmark::TagEnd::Strikethrough
            | pulldown_cmark::TagEnd::Link
            | pulldown_cmark::TagEnd::Image,
        ) => Some(-1),
        _ => None,
    }
}

/// The inline tokens of a run of events (everything up to the end of the slice).
///
/// Marks (emphasis, links) nested deeper than [`MAX_INLINE_DEPTH`] are left out and their text
/// kept, so hostile input can't overflow the stack (`marked` would).
pub(super) fn build(src: &str, events: &[(Event<'_>, Range<usize>)]) -> Vec<Inl> {
    let mut at = 0;
    build_level(src, events, &mut at, 0)
}

/// How deep marks nest before the reader stops nesting them.
pub(super) const MAX_INLINE_DEPTH: usize = 16;

fn build_level(
    src: &str,
    events: &[(Event<'_>, Range<usize>)],
    at: &mut usize,
    depth: usize,
) -> Vec<Inl> {
    let mut out = vec![];
    let mut flattened = 0_usize;
    while let Some((event, range)) = events.get(*at) {
        *at += 1;
        match event {
            Event::Start(_) if depth >= MAX_INLINE_DEPTH => flattened += 1,
            Event::End(_) if flattened > 0 => flattened -= 1,
            Event::Text(text) => out.push(Inl::Text(text_of(src, text, range), range.clone())),
            Event::Code(text) => out.push(Inl::Code(text.to_string(), range.clone())),
            Event::InlineHtml(_) | Event::Html(_) => out.push(Inl::Html(range.clone())),
            Event::SoftBreak => out.push(Inl::Soft(range.clone())),
            Event::HardBreak => out.push(Inl::Hard(range.clone())),
            Event::Start(tag) => {
                let kids = build_level(src, events, at, depth + 1);
                match tag {
                    Tag::Emphasis => out.push(Inl::Mark(Mark::new("italic"), kids, range.clone())),
                    Tag::Strong => out.push(Inl::Mark(Mark::new("bold"), kids, range.clone())),
                    Tag::Strikethrough => {
                        out.push(Inl::Mark(Mark::new("strike"), kids, range.clone()));
                    }
                    Tag::Link {
                        link_type,
                        dest_url,
                        title,
                        ..
                    } => out.push(link(src, *link_type, dest_url, title, kids, range)),
                    Tag::Image {
                        dest_url, title, ..
                    } => out.push(Inl::Image(
                        image(src, dest_url, title, range),
                        range.clone(),
                    )),
                    _ => out.extend(kids),
                }
            }
            Event::End(_) => return out,
            _ => {}
        }
    }
    out
}

/// A `text` token's text: what `pulldown-cmark` read, except that an entity is decoded as
/// `decodeHtmlEntities` does (`&nbsp;` stays).
fn text_of(src: &str, text: &CowStr<'_>, range: &Range<usize>) -> String {
    let raw = slice(src, range.clone());
    if raw.len() > 1 && raw.starts_with('&') && raw != text.as_ref() {
        decode_entities(raw)
    } else {
        text.to_string()
    }
}

/// A `link` token as the `link` mark of `@tiptap/extension-link` has it.
fn link(
    src: &str,
    kind: LinkType,
    dest: &CowStr<'_>,
    title: &CowStr<'_>,
    kids: Vec<Inl>,
    range: &Range<usize>,
) -> Inl {
    let inner = slice(src, range.clone());
    let href = match kind {
        LinkType::Autolink => inner
            .trim_start_matches('<')
            .trim_end_matches('>')
            .to_owned(),
        LinkType::Email => format!(
            "mailto:{}",
            inner.trim_start_matches('<').trim_end_matches('>')
        ),
        _ => dest.to_string(),
    };
    Inl::Mark(link_mark(&href, title), kids, range.clone())
}

/// The `link` mark: `{ href, title }`, the title `null` without one.
pub(super) fn link_mark(href: &str, title: &str) -> Mark {
    let mut mark = Mark::new("link");
    mark.attrs.insert("href".to_owned(), Value::from(href));
    mark.attrs.insert(
        "title".to_owned(),
        if title.is_empty() {
            Value::Null
        } else {
            Value::from(title)
        },
    );
    mark
}

/// `PictureLink.parseMarkdown`: `{ src, alt, title }`, the alt as it's written (`token.text`).
fn image(src: &str, dest: &CowStr<'_>, title: &CowStr<'_>, range: &Range<usize>) -> Node {
    let raw = slice(src, range.clone());
    let mut alt = String::new();
    let mut depth = 0_usize;
    let mut chars = raw.chars().skip(2);
    while let Some(c) = chars.next() {
        match c {
            '\\' => match chars.next() {
                Some(n @ ('[' | ']')) => alt.push(n),
                Some(n) => {
                    alt.push('\\');
                    alt.push(n);
                }
                None => alt.push('\\'),
            },
            '[' => {
                depth += 1;
                alt.push(c);
            }
            ']' if depth == 0 => break,
            ']' => {
                depth -= 1;
                alt.push(c);
            }
            _ => alt.push(c),
        }
    }
    let mut node = Node::new("image")
        .with_attr("src", Value::from(dest.to_string()))
        .with_attr("alt", Value::from(alt));
    node.attrs.insert(
        "title".to_owned(),
        if title.is_empty() {
            Value::Null
        } else {
            Value::from(title.to_string())
        },
    );
    node
}

/// `decodeHtmlEntities`: `&lt;`, `&gt;`, `&quot;`, `&amp;` and numeric references, in one pass.
pub(super) fn decode_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(rest.get(..at).unwrap_or(""));
        let tail = rest.get(at..).unwrap_or("");
        if let Some((decoded, used)) = entity_at(tail) {
            out.push_str(&decoded);
            rest = tail.get(used..).unwrap_or("");
        } else {
            out.push('&');
            rest = tail.get(1..).unwrap_or("");
        }
    }
    out.push_str(rest);
    out
}

/// The entity at the start of `text` (which starts with `&`) and how long it is.
fn entity_at(text: &str) -> Option<(String, usize)> {
    let body = text.get(1..)?;
    let end = body.find(';')?;
    let name = body.get(..end)?;
    let used = end + 2;
    let named = match name {
        "lt" => Some("<"),
        "gt" => Some(">"),
        "quot" => Some("\""),
        "amp" => Some("&"),
        _ => None,
    };
    if let Some(named) = named {
        return Some((named.to_owned(), used));
    }
    let digits = name.strip_prefix('#')?;
    let (number, max) = match digits.strip_prefix(['x', 'X']) {
        Some(hex) => (u32::from_str_radix(hex, 16).ok()?, 6),
        None => (digits.parse::<u32>().ok()?, 7),
    };
    let numeric = digits.strip_prefix(['x', 'X']).unwrap_or(digits);
    let valid = (1..=max).contains(&numeric.len())
        && numeric.chars().all(|c| c.is_ascii_hexdigit())
        && (digits.starts_with(['x', 'X']) || numeric.chars().all(|c| c.is_ascii_digit()));
    valid.then(|| (code_point(number).to_string(), used))
}

/// `decodeCodePoint`: invalid code points are U+FFFD, C1 ones are Windows-1252.
fn code_point(number: u32) -> char {
    const C1: [u32; 27] = [
        0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039,
        0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122,
        0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
    ];
    let mapped = match number {
        0x80 => Some(0x20ac),
        0x82..=0x8c => C1.get(usize::try_from(number - 0x80).unwrap_or(0)).copied(),
        0x8e => Some(0x017d),
        0x91..=0x9c => C1
            .get(usize::try_from(number - 0x91 + 0x0d).unwrap_or(0))
            .copied(),
        0x9e => Some(0x017e),
        0x9f => Some(0x0178),
        _ => None,
    };
    if number == 0 || number > 0x0010_ffff || (0xd800..=0xdfff).contains(&number) {
        return '\u{fffd}';
    }
    char::from_u32(mapped.unwrap_or(number)).unwrap_or('\u{fffd}')
}

/// Raw HTML as `parseInlineTokens` reads it: an opening tag with its closing one (and what's
/// between them, as written) is one fragment, every fragment is literal text, and what is only
/// white space is dropped. `<em>` and `<strong>`, which the editors write, are marks.
pub(super) fn literal_html(src: &str, inls: &[Inl]) -> Vec<Inl> {
    // Where the closing tags are, by the names they close: found once, so the search for the
    // closing tag of each opening one is a lookup (and the whole read stays linear).
    let mut closings: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (index, inl) in inls.iter().enumerate() {
        if let Inl::Html(range) = inl {
            for name in closed_names(slice(src, range.clone())) {
                closings.entry(name).or_default().push(index);
            }
        }
    }
    let mut out: Vec<Inl> = vec![];
    let mut at = 0;
    while let Some(inl) = inls.get(at) {
        at += 1;
        match inl {
            Inl::Html(range) => {
                let raw = slice(src, range.clone());
                let close = closing_of(raw).and_then(|name| {
                    let list = closings.get(&name.to_ascii_lowercase())?;
                    let first = list.partition_point(|index| *index < at);
                    list.get(first).copied()
                });
                // (The tags the editors write where bold and italic overlap, "**a *b*** <em>c</em>".
                // Not with more tags in them: reading stays linear.)
                let kind = match raw {
                    "<strong>" => Some("bold"),
                    "<em>" => Some("italic"),
                    _ => None,
                };
                if let Some(kind) = kind
                    && let Some(j) = close
                    && let Some(end) = inls.get(j).map(|l| l.range().end)
                    && let Some(kids) = inls.get(at..j)
                    && !kids.is_empty()
                    && !kids.iter().any(|kid| matches!(kid, Inl::Html(_)))
                {
                    out.push(Inl::Mark(
                        Mark::new(kind),
                        literal_html(src, kids),
                        range.start..end,
                    ));
                    at = j + 1;
                    continue;
                }
                let end = match close.and_then(|j| inls.get(j).map(|l| (j, l.range().end))) {
                    Some((j, end)) => {
                        at = j + 1;
                        end
                    }
                    None => range.end,
                };
                let whole = range.start..end;
                let text = slice(src, whole.clone());
                if !text.trim().is_empty() {
                    out.push(Inl::Literal(text.trim_end().to_owned(), whole));
                }
            }
            Inl::Mark(mark, kids, range) => {
                out.push(Inl::Mark(
                    mark.clone(),
                    literal_html(src, kids),
                    range.clone(),
                ));
            }
            other => out.push(other.clone()),
        }
    }
    out
}

/// The tag name of an opening tag that has a closing one to look for.
fn closing_of(raw: &str) -> Option<String> {
    let body = raw.strip_prefix('<')?;
    let body = body.trim_start();
    if body.starts_with('/') || raw.ends_with("/>") {
        return None;
    }
    let name: String = body
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let after = body.get(name.len()..).unwrap_or("");
    let ok =
        after.is_empty() || after.starts_with(|c: char| c.is_whitespace() || c == '>' || c == '/');
    (!name.is_empty() && ok).then_some(name)
}

/// The (lower case) names a closing tag closes: `^<\/\s*name\b` for each `name` it starts with
/// (up to a few, the ones that end before a `-`).
fn closed_names(raw: &str) -> Vec<String> {
    let Some(body) = raw.strip_prefix("</") else {
        return vec![];
    };
    let body = body.trim_start();
    let run: String = body
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let mut names = vec![];
    let mut upto = 0;
    for part in run.split('-') {
        upto += part.len();
        if !part.is_empty() && names.len() < 8 {
            names.push(run.get(..upto).unwrap_or("").to_owned());
        }
        upto += 1;
    }
    names
}

/// The nodes of inline tokens, marks and all: `parseInlineTokens` with `applyMarkToContent`
/// (the inner mark first, the outer one last) and its merging of neighbouring texts.
pub(super) fn nodes(src: &str, inls: &[Inl]) -> Vec<Node> {
    let mut out: Vec<Node> = vec![];
    for inl in inls {
        match inl {
            Inl::Text(text, _) | Inl::Literal(text, _) => push_text(&mut out, text, vec![]),
            Inl::Code(text, _) => push_text(&mut out, text, vec![Mark::new("code")]),
            Inl::Soft(_) => push_text(&mut out, "\n", vec![]),
            Inl::Hard(_) => out.push(Node::new("hardBreak")),
            Inl::Html(range) => push_text(&mut out, slice(src, range.clone()).trim_end(), vec![]),
            Inl::Image(node, _) => out.push(node.clone()),
            Inl::Mark(mark, kids, _) => {
                for mut node in nodes(src, kids) {
                    if node.kind == "text" {
                        node.marks.push(mark.clone());
                    }
                    push_node(&mut out, node);
                }
            }
        }
    }
    out
}

fn push_text(out: &mut Vec<Node>, text: &str, marks: Vec<Mark>) {
    if !text.is_empty() {
        push_node(out, Node::text(text, marks));
    }
}

/// A node after the others, joined to a text before it that has the same marks.
fn push_node(out: &mut Vec<Node>, node: Node) {
    if let (Some(last), true) = (out.last_mut(), node.kind == "text")
        && last.kind == "text"
        && same_marks(&last.marks, &node.marks)
        && let (Some(a), Some(b)) = (last.text.as_mut(), node.text.as_ref())
    {
        a.push_str(b);
        return;
    }
    out.push(node);
}

/// `marksEqual`: the same marks, in any order.
fn same_marks(a: &[Mark], b: &[Mark]) -> bool {
    a.len() == b.len() && a.iter().all(|m| b.contains(m))
}

/// Bare addresses as links (`marked`'s `url` rule), in the texts that sit side by side.
pub(super) fn autolinks(inls: Vec<Inl>) -> Vec<Inl> {
    let mut out: Vec<Inl> = vec![];
    let mut run: Vec<(String, Range<usize>)> = vec![];
    for inl in inls {
        match inl {
            Inl::Text(text, range) => run.push((text, range)),
            other => {
                flush_run(&mut run, &mut out);
                match other {
                    Inl::Mark(mark, kids, range) if mark.kind != "link" => {
                        out.push(Inl::Mark(mark, autolinks(kids), range));
                    }
                    other => out.push(other),
                }
            }
        }
    }
    flush_run(&mut run, &mut out);
    out
}

fn flush_run(run: &mut Vec<(String, Range<usize>)>, out: &mut Vec<Inl>) {
    if run.is_empty() {
        return;
    }
    let start = run.first().map_or(0, |(_, r)| r.start);
    let end = run.last().map_or(0, |(_, r)| r.end);
    let whole: String = run.iter().map(|(t, _)| t.as_str()).collect();
    run.clear();
    let mut at = 0;
    let mut plain_from = 0;
    let mut word = Word::default();
    while at < whole.len() {
        let Some(found) = url_at(&whole, at, &mut word) else {
            at += whole
                .get(at..)
                .and_then(|t| t.chars().next())
                .map_or(1, char::len_utf8);
            continue;
        };
        let (text, href) = found;
        if plain_from < at {
            out.push(Inl::Text(
                whole.get(plain_from..at).unwrap_or("").to_owned(),
                start..end,
            ));
        }
        out.push(Inl::Mark(
            link_mark(&href, ""),
            vec![Inl::Text(text.clone(), start..end)],
            start..end,
        ));
        at += text.len();
        plain_from = at;
    }
    if plain_from < whole.len() {
        out.push(Inl::Text(
            whole.get(plain_from..).unwrap_or("").to_owned(),
            start..end,
        ));
    }
}

/// An address that starts at `at` in `text` (a place where `marked`'s text rule stops): its text
/// and its `href`.
fn url_at(text: &str, at: usize, word: &mut Word) -> Option<(String, String)> {
    let rest = text.get(at..)?;
    let lower = rest
        .get(..rest.len().min(8))
        .unwrap_or("")
        .to_ascii_lowercase();
    let protocol = ["http://", "https://", "ftp://"]
        .iter()
        .find(|p| lower.starts_with(*p))
        .map(|p| p.len());
    let www = lower.starts_with("www.");
    if protocol.is_some() || www {
        let head = protocol.unwrap_or(4);
        let after = rest.get(head..)?;
        if !after.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '-') {
            return None;
        }
        let trimmed = rest.get(..word.address(text, at))?.to_owned();
        let href = if www {
            format!("http://{trimmed}")
        } else {
            trimmed.clone()
        };
        return Some((trimmed, href));
    }
    let boundary = at == 0
        || text
            .get(..at)
            .and_then(|t| t.chars().next_back())
            .is_some_and(|c| !is_email_char(c) || matches!(c, '_' | '*' | '~'));
    if !boundary {
        return None;
    }
    if !word.may_be_mail(text, at) {
        return None;
    }
    let found = email_at(rest)?;
    Some((found.to_owned(), format!("mailto:{found}")))
}

/// What's known of the word being read: looked for once, not from every sign in it that an address
/// can start at.
#[derive(Default)]
struct Word {
    /// Up to where an address goes, at most, and the last `)` in there.
    end: usize,
    close: Option<usize>,
    /// Up to where the name of a mail address goes, and whether there's an `@`.
    name: usize,
    at_sign: bool,
}

impl Word {
    /// How long the address (`http://…`, `www.…`) at `at` in `text` is.
    fn address(&mut self, text: &str, at: usize) -> usize {
        let rest = text.get(at..).unwrap_or("");
        if at >= self.end {
            let len = rest
                .find(|c: char| c.is_whitespace() || c == '<')
                .unwrap_or(rest.len());
            self.end = at + len;
            self.close = slice(text, at..self.end).rfind(')').map(|close| at + close);
        }
        backpedal(
            slice(text, at..self.end),
            self.close.and_then(|close| close.checked_sub(at)),
        )
    }

    /// Whether a mail address can start at `at` in `text`.
    fn may_be_mail(&mut self, text: &str, at: usize) -> bool {
        if at >= self.name {
            let rest = text.get(at..).unwrap_or("");
            let len = rest
                .find(|c: char| !(c.is_ascii_alphanumeric() || "._+-".contains(c)))
                .unwrap_or(rest.len());
            self.name = at + len;
            self.at_sign = rest.get(len..).is_some_and(|t| t.starts_with('@'));
        }
        self.at_sign && self.name - at < ADDRESS_AHEAD
    }
}

/// How far a sign looks ahead for a mail address (the web's `markdown-parser.ts` has the same).
const ADDRESS_AHEAD: usize = 1000;

fn is_email_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || "!#$%&'*+/=?_`{|}~-.".contains(c)
}

/// `^[A-Za-z0-9._+-]+@[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]*[a-zA-Z0-9])+(?![-_])`
///
/// Only [`ADDRESS_AHEAD`] bytes are looked at, as the web does: every `_` in a text can start an
/// address, and each would look through the rest of its word for the `@`.
fn email_at(rest: &str) -> Option<&str> {
    let rest = rest
        .get(..rest.floor_char_boundary(ADDRESS_AHEAD))
        .unwrap_or_default();
    let local = rest
        .find(|c: char| !(c.is_ascii_alphanumeric() || "._+-".contains(c)))
        .unwrap_or(rest.len());
    if local == 0 || !rest.get(local..)?.starts_with('@') {
        return None;
    }
    let domain = rest.get(local + 1..)?;
    let run = domain
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.'))
        .unwrap_or(domain.len());
    let mut run_text = domain.get(..run)?;
    run_text = run_text.trim_end_matches(|c: char| !c.is_ascii_alphanumeric());
    let after = domain.get(run_text.len()..)?.chars().next();
    if matches!(after, Some('-' | '_')) {
        return None;
    }
    let mut labels = run_text.split('.');
    let first = labels.next()?;
    let mut count = 0;
    if first.is_empty() {
        return None;
    }
    for label in labels {
        if label.is_empty() || !label.ends_with(|c: char| c.is_ascii_alphanumeric()) {
            return None;
        }
        count += 1;
    }
    (count > 0)
        .then(|| rest.get(..local + 1 + run_text.len()))
        .flatten()
}

/// A piece of an address, as `_backpedal`'s alternatives cut it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Piece {
    /// `[^?!.,:;*_'"~()&]+`, with whether it is only letters and digits.
    Plain(bool),
    /// `\([^)]*\)`.
    Group,
    /// `&`.
    Amp,
    /// `[?!.,:;*_'"~)]+`.
    Run,
}

/// `_backpedal`: how long the address is without the punctuation that ends a sentence. `marked`
/// applies the expression again until nothing changes (and that takes a pass for each character of
/// a run of punctuation); the pieces are cut once and the passes only look at the end of them.
/// `last_close` is where the last `)` in `url` is.
fn backpedal(url: &str, last_close: Option<usize>) -> usize {
    // (`>` too: the web sees it as the `&gt;` the editor writes, which it leaves out.)
    const PUNCT: &[u8] = b"?!.,:;*_'\"~)>";
    let bytes = url.as_bytes();
    // (piece, where it starts, where it ends)
    let mut pieces: Vec<(Piece, usize, usize)> = vec![];
    let mut at = 0;
    while let Some(&c) = bytes.get(at) {
        let mut end = at;
        if c == b'(' {
            if last_close.is_none_or(|close| close < at) {
                break;
            }
            while bytes.get(end).is_some_and(|c| *c != b')') {
                end += 1;
            }
            end += 1;
            pieces.push((Piece::Group, at, end));
        } else if c == b'&' {
            end += 1;
            pieces.push((Piece::Amp, at, end));
        } else if PUNCT.contains(&c) {
            while bytes.get(end).is_some_and(|c| PUNCT.contains(c)) {
                end += 1;
            }
            pieces.push((Piece::Run, at, end));
        } else {
            let mut plain = true;
            while let Some(c) = bytes.get(end) {
                if PUNCT.contains(c) || matches!(c, b'(' | b'&') {
                    break;
                }
                plain &= c.is_ascii_alphanumeric();
                end += 1;
            }
            pieces.push((Piece::Plain(plain), at, end));
        }
        at = end;
    }
    let mut keep = at;
    while let Some(&(last, start, end)) = pieces.last() {
        // `&(?![a-zA-Z0-9]+;$)`: an entity that ends the address isn't matched.
        let entity = pieces
            .len()
            .checked_sub(3)
            .and_then(|from| pieces.get(from..))
            .is_some_and(|tail| {
                matches!(
                    tail,
                    [(Piece::Amp, ..), (Piece::Plain(true), ..), (Piece::Run, a, b)]
                        if *b == a + 1 && bytes.get(*a) == Some(&b';')
                )
            });
        if entity {
            pieces.truncate(pieces.len() - 3);
            keep = pieces.last().map_or(0, |p| p.2);
            continue;
        }
        if last == Piece::Run {
            // `[…]+(?!$)`: a run at the very end gives its last character back, a pass at a time.
            if end - start >= 2 {
                keep = start + 1;
                if let Some(piece) = pieces.last_mut() {
                    piece.2 = start + 1;
                }
            } else {
                pieces.pop();
                keep = start;
            }
            continue;
        }
        keep = end;
        break;
    }
    keep
}

/// The characters that stand in for `_`, `*` and `~` inside a bare address while it is read.
pub(super) const PLACEHOLDERS: [(char, char); 3] = [('_', '\u{1}'), ('*', '\u{2}'), ('~', '\u{3}')];

/// The ones for the marker of a container that isn't opened (`without_excess`).
pub(super) const MARKER_PLACEHOLDERS: [(char, char); 6] = [
    ('-', '\u{4}'),
    ('*', '\u{5}'),
    ('+', '\u{6}'),
    ('>', '\u{7}'),
    ('.', '\u{8}'),
    (')', '\u{e}'),
];

/// Writes the character of `placeholders` that stands in for `byte`, if there's one.
pub(super) fn put_placeholder(byte: &mut u8, placeholders: &[(char, char)]) -> bool {
    let found = placeholders
        .iter()
        .find(|(from, _)| *from == char::from(*byte))
        .and_then(|(_, to)| u8::try_from(u32::from(*to)).ok());
    if let Some(to) = found {
        *byte = to;
    }
    found.is_some()
}

/// A bare address (`marked`'s `url` rule, which reads it before any emphasis) with the `_`, `*`
/// and `~` inside it written as characters that `pulldown-cmark` doesn't take for emphasis;
/// [`restore`] puts them back. The text keeps its length, so every offset stays. `None` when
/// there is nothing to change. Addresses inside code, links and HTML are left as they are.
pub(super) fn protect_urls(src: &str, options: pulldown_cmark::Options) -> Option<String> {
    if !(src.contains("://") || src.contains("www.") || src.contains("WWW.")) {
        return None;
    }
    if src.bytes().any(|b| (1..=3).contains(&b)) {
        return None;
    }
    let mut excluded: Vec<Range<usize>> = vec![];
    for (event, range) in pulldown_cmark::Parser::new_ext(src, options).into_offset_iter() {
        match event {
            Event::Start(
                Tag::Link { .. } | Tag::Image { .. } | Tag::CodeBlock(_) | Tag::HtmlBlock,
            )
            | Event::Code(_)
            | Event::InlineHtml(_)
            | Event::Html(_) => excluded.push(range),
            _ => {}
        }
    }
    excluded.sort_by_key(|r| r.start);
    let mut merged: Vec<Range<usize>> = vec![];
    for range in excluded {
        match merged.last_mut() {
            Some(last) if range.start <= last.end => last.end = last.end.max(range.end),
            _ => merged.push(range),
        }
    }
    let lower = src.to_ascii_lowercase();
    let mut starts: Vec<(usize, usize)> = vec![];
    for prefix in ["http://", "https://", "ftp://", "www."] {
        starts.extend(
            lower
                .match_indices(prefix)
                .map(|(at, _)| (at, prefix.len())),
        );
    }
    starts.sort_unstable();
    let mut bytes = src.as_bytes().to_vec();
    let mut changed = false;
    let mut word = Word::default();
    let mut until = 0;
    for (at, head) in starts {
        if at < until {
            continue;
        }
        let inside = merged
            .get(merged.partition_point(|r| r.end <= at))
            .is_some_and(|r| r.start <= at);
        if inside {
            continue;
        }
        let Some(after) = src.get(at + head..) else {
            continue;
        };
        if !after.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '-') {
            continue;
        }
        until = at + word.address(src, at);
        for byte in bytes.get_mut(at..until).unwrap_or_default() {
            changed |= put_placeholder(byte, &PLACEHOLDERS);
        }
    }
    if changed {
        String::from_utf8(bytes).ok()
    } else {
        None
    }
}

/// Puts back what the `placeholders` stand in for, in all the text of a node and its children.
pub(super) fn restore(node: &mut Node, placeholders: &[(char, char)]) {
    let original = |c: char| placeholders.iter().find(|(_, to)| *to == c).map(|p| p.0);
    let fix = |text: &str| {
        text.contains(|c| original(c).is_some())
            .then(|| text.chars().map(|c| original(c).unwrap_or(c)).collect())
    };
    if let Some(fixed) = node.text.as_deref().and_then(fix) {
        node.text = Some(fixed);
    }
    let attrs = node
        .attrs
        .values_mut()
        .chain(node.marks.iter_mut().flat_map(|m| m.attrs.values_mut()));
    for value in attrs {
        if let Value::String(text) = value
            && let Some(fixed) = fix(text)
        {
            *text = fixed;
        }
    }
    for child in &mut node.content {
        restore(child, placeholders);
    }
}

/// Whether `text` is only spaces and tabs (and not empty).
pub(super) fn only_blanks(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c == ' ' || c == '\t')
}

/// The spaces `pulldown-cmark` leaves out of a paragraph's text, put back as `marked` keeps
/// them: before and after a line break (inside the paragraph's own tokens) and at the ends.
/// `indent` is the column the paragraph's lines are cut at (a list item's text; `Some(0)` at the
/// top) and `None` where the lines start with marks (a quote).
pub(super) fn with_blanks(
    src: &str,
    inls: Vec<Inl>,
    paragraph: &Range<usize>,
    indent: Option<usize>,
    trailing: bool,
) -> Vec<Inl> {
    let top = indent == Some(0);
    let mut out: Vec<Inl> = vec![];
    let line_start = src
        .get(..paragraph.start)
        .and_then(|s| s.rfind('\n'))
        .map_or(0, |i| i + 1);
    let mut after_break: Option<usize> = None;
    let mut last_end = None;
    for inl in inls {
        let range = inl.range().clone();
        if let Some(from) = after_break.take() {
            let blanks = slice(src, from..range.start);
            if let (Some(cut), true) = (indent, only_blanks(blanks)) {
                // A line cut at the item's column keeps what is left of its spaces; one
                // that isn't indented that far (lazy) keeps them all.
                let width = blanks.chars().count();
                let skip = if width >= cut { cut } else { 0 };
                let kept: String = blanks.chars().skip(skip).collect();
                if !kept.is_empty() {
                    out.push(Inl::Text(kept, from..range.start));
                }
            }
        } else if out.is_empty() && top {
            let blanks = slice(src, line_start..range.start);
            if only_blanks(blanks) {
                out.push(Inl::Text(blanks.to_owned(), line_start..range.start));
            }
        }
        if matches!(inl, Inl::Soft(_))
            && let Some(end) = last_end
        {
            let blanks = slice(src, end..range.start);
            if only_blanks(blanks) {
                out.push(Inl::Text(blanks.to_owned(), end..range.start));
            }
        }
        if matches!(inl, Inl::Soft(_)) {
            after_break = Some(range.end);
        }
        last_end = Some(range.end);
        out.push(inl);
    }
    if let (true, Some(end)) = (trailing, last_end) {
        let stop = trim_end_of(src, paragraph, true);
        let blanks = slice(src, end..stop);
        if only_blanks(blanks) {
            out.push(Inl::Text(blanks.to_owned(), end..stop));
        }
    }
    out
}
