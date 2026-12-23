//! The two lists that Tiptap reads with tokenizers of its own, before `marked` sees them: the
//! ordered list (`@tiptap/extension-list`, `collectOrderedListItems` and `buildNestedStructure`
//! in `ordered-list/utils.ts`; numbers, letters and roman numerals count) and the checklist
//! (`task-list.ts` with `parseIndentedBlocks` of `@tiptap/core`). Both go line by line and nest
//! by indentation, unlike CommonMark.

use pulldown_cmark::{Event, Parser, Tag};
use serde_json::Value;

use super::super::Node;
use super::{MAX_DEPTH, Nest, block_nodes, inline_text, options};

/// A list that one of the tokenizers took from a block start.
pub(super) struct Region {
    /// The list's node.
    pub nodes: Vec<Node>,
    /// Where the lines it took end.
    pub end: usize,
}

/// The list that starts at `at` (the start of a line): the checklist's tokenizer first, then
/// the ordered list's. `None` where `marked` reads the lines.
pub(super) fn claim(src: &str, at: usize, nest: Nest<'_>) -> Option<Region> {
    if nest.full() {
        return None;
    }
    let rest = src.get(at..)?;
    let first = rest.split('\n').next().unwrap_or("");
    if task_line(first).is_some() {
        claim_task(src, at, nest)
    } else if ordered_line(first).is_some_and(|line| !is_word(line.marker)) {
        claim_ordered(src, at, nest)
    } else {
        None
    }
}

/// Whether a line may start a numbered or a lettered list.
pub(super) fn may_be_ordered(line: &str) -> bool {
    ordered_line(line).is_some_and(|line| !is_word(line.marker))
}

/// The checklist that starts at `at`.
pub(super) fn claim_task(src: &str, at: usize, nest: Nest<'_>) -> Option<Region> {
    if nest.full() {
        return None;
    }
    let rest = src.get(at..)?;
    let (items, raw) = task_items(rest, nest)?;
    Some(Region {
        nodes: vec![Node::new("taskList").with_content(items)],
        end: at + raw,
    })
}

/// Lines, read as far as they are asked for.
struct Lines<'a> {
    iter: std::str::Split<'a, char>,
    lines: Vec<&'a str>,
    ends: Vec<usize>,
    total: usize,
}

impl<'a> Lines<'a> {
    fn new(text: &'a str) -> Self {
        Self {
            iter: text.split('\n'),
            lines: vec![],
            ends: vec![],
            total: text.len(),
        }
    }

    fn get(&mut self, index: usize) -> Option<&'a str> {
        while self.lines.len() <= index {
            let line = self.iter.next()?;
            let before = self.ends.last().copied().unwrap_or(0);
            self.lines.push(line);
            self.ends.push((before + line.len() + 1).min(self.total));
        }
        self.lines.get(index).copied()
    }

    /// Where the first `count` lines end.
    fn end_of(&self, count: usize) -> usize {
        count
            .checked_sub(1)
            .and_then(|last| self.ends.get(last))
            .copied()
            .unwrap_or(0)
    }
}

fn indent_of(line: &str) -> usize {
    line.chars().take_while(|c| c.is_whitespace()).count()
}

/// A paragraph: its inline nodes.
fn paragraph(content: Vec<Node>) -> Node {
    Node::new("paragraph").with_content(content)
}

/// The paragraphs of a list item without the spaces their lines start with: they only place a
/// line in the item, and kept as text they moved with every write (`tidyItem`).
pub(super) fn tidy_item(content: &mut [Node]) {
    let paragraphs = content.iter_mut().filter(|n| n.kind == "paragraph");
    for node in paragraphs.flat_map(|p| p.content.iter_mut()) {
        if node.marks.iter().any(|m| m.kind == "code") {
            continue;
        }
        if let Some(text) = node.text.as_mut().filter(|t| t.contains('\n')) {
            let mut lines = text.split('\n');
            let mut out = lines.next().unwrap_or("").to_owned();
            for line in lines {
                out.push('\n');
                out.push_str(line.trim_start_matches([' ', '\t']));
            }
            *text = out;
        }
    }
}

/// Plain text as a paragraph (what is left when the lists nest too deep).
fn plain(text: &str) -> Vec<Node> {
    let text = text.trim();
    if text.is_empty() {
        vec![]
    } else {
        vec![paragraph(vec![Node::text(text, vec![])])]
    }
}

// ---------------------------------------------------------------------------------------------
// The checklist.

/// `/^(\s*)([-+*])\s+\[([ xX])\]\s+(.*)$/`: the indent, whether it's checked, and the text.
struct TaskLine<'a> {
    indent: usize,
    checked: bool,
    text: &'a str,
}

fn task_line(line: &str) -> Option<TaskLine<'_>> {
    let indent = indent_of(line);
    let mut chars = line.char_indices().skip(indent);
    let (_, marker) = chars.next()?;
    if !matches!(marker, '-' | '+' | '*') {
        return None;
    }
    let after = line.get(line.char_indices().nth(indent + 1)?.0..)?;
    let body = after.trim_start();
    if body.len() == after.len() {
        return None;
    }
    let body = body.strip_prefix('[')?;
    let mut inner = body.chars();
    let mark = inner.next()?;
    if !matches!(mark, ' ' | 'x' | 'X') {
        return None;
    }
    let body = inner.as_str().strip_prefix(']')?;
    let text = body.trim_start();
    if text.len() == body.len() {
        return None;
    }
    Some(TaskLine {
        indent,
        checked: mark != ' ',
        text,
    })
}

/// `dedentLine`: a line's indentation, in columns (a tab goes to the next multiple of 4), less
/// `size`.
fn dedent_line(line: &str, size: usize) -> String {
    let rest = line.trim_start_matches([' ', '\t']);
    let white = line.get(..line.len() - rest.len()).unwrap_or("");
    let mut columns = 0_usize;
    for c in white.chars() {
        columns += if c == '\t' { 4 - (columns % 4) } else { 1 };
    }
    let mut out = " ".repeat(columns.saturating_sub(size));
    out.push_str(rest);
    out
}

/// `isParagraphContinuation`: whether `marked` reads `line` as more of an open paragraph, and no
/// list's tokenizer takes it.
fn continues_paragraph(line: &str) -> bool {
    if may_be_ordered(line) || task_line(line).is_some() {
        return false;
    }
    let source = format!("text\n{line}\n");
    let mut events = Parser::new_ext(&source, options()).into_offset_iter();
    matches!(
        events.next(),
        Some((Event::Start(Tag::Paragraph), range)) if range.end >= source.len()
    )
}

/// `parseContinuation`: the lines under an item that go on its text, and what is left.
fn continuation(main: &str, nested: &str) -> (String, String) {
    let lines: Vec<&str> = nested.split('\n').collect();
    let mut count = 0;
    for line in &lines {
        if line.trim().is_empty() || !continues_paragraph(line) {
            break;
        }
        count += 1;
    }
    let mut text = main.to_owned();
    for line in lines.iter().take(count) {
        text.push('\n');
        text.push_str(line.trim_start());
    }
    let rest = lines.get(count..).unwrap_or(&[]).join("\n");
    (text, rest)
}

/// `parseTaskListContent`: what's nested under a checklist item, checklists and the rest.
fn task_content(content: &str, nest: Nest<'_>) -> Vec<Node> {
    if nest.full() {
        return plain(content);
    }
    match task_items(content, nest) {
        Some((items, raw)) => {
            let mut nodes = vec![Node::new("taskList").with_content(items)];
            let remainder = content.get(raw..).unwrap_or("");
            if !remainder.trim().is_empty() {
                nodes.extend(block_nodes(remainder, nest.deeper(1)));
            }
            nodes
        }
        None => block_nodes(content, nest.deeper(1)),
    }
}

/// `parseIndentedBlocks` with the checklist's pattern: the items and how many bytes of `text`
/// they took.
fn task_items(text: &str, nest: Nest<'_>) -> Option<(Vec<Node>, usize)> {
    let mut lines = Lines::new(text);
    let mut items: Vec<Node> = vec![];
    let mut taken = 0;
    let mut index = 0;
    // The first non-blank line after a blank one, found once for a run of blank lines.
    let mut after_blank: Option<(usize, Option<usize>)> = None;
    while let Some(line) = lines.get(index) {
        let Some(found) = task_line(line) else {
            if !items.is_empty() {
                break;
            }
            if line.trim().is_empty() {
                index += 1;
                taken = index;
                continue;
            }
            return None;
        };
        index += 1;
        taken = index;
        let mut nested: Vec<&str> = vec![];
        while let Some(next) = lines.get(index) {
            if next.trim().is_empty() {
                let reuse = after_blank.filter(|(from, found)| {
                    *from <= index && found.is_none_or(|first| index < first)
                });
                let (_, first) = match reuse {
                    Some(known) => known,
                    None => {
                        let mut at = index + 1;
                        let first = loop {
                            match lines.get(at) {
                                Some(line) if line.trim().is_empty() => at += 1,
                                Some(_) => break Some(at),
                                None => break None,
                            }
                        };
                        after_blank = Some((index, first));
                        (index, first)
                    }
                };
                let Some(first) = first else {
                    break;
                };
                if lines
                    .get(first)
                    .is_some_and(|l| indent_of(l) > found.indent)
                {
                    nested.push(next);
                    taken = index + 1;
                    index += 1;
                    continue;
                }
                break;
            }
            if indent_of(next) > found.indent {
                nested.push(next);
                taken = index + 1;
                index += 1;
            } else {
                break;
            }
        }
        let mut main = found.text.to_owned();
        let mut under: Vec<Node> = vec![];
        if !nested.is_empty() {
            let dedented: Vec<String> = nested
                .iter()
                .map(|line| dedent_line(line, found.indent + 2))
                .collect();
            let (joined, rest) = continuation(&main, &dedented.join("\n"));
            main = joined;
            if !rest.trim().is_empty() {
                under = task_content(&rest, nest.deeper(1));
            }
        }
        let mut content = vec![paragraph(inline_text(&main, nest, false))];
        content.extend(under);
        tidy_item(&mut content);
        items.push(
            Node::new("taskItem")
                .with_attr("checked", Value::from(found.checked))
                .with_content(content),
        );
    }
    if items.is_empty() {
        return None;
    }
    Some((items, lines.end_of(taken)))
}

// ---------------------------------------------------------------------------------------------
// The ordered list.

/// An ordered list item line: `ORDERED_LIST_ITEM_REGEX`.
struct OrderedLine<'a> {
    indent: usize,
    marker: &'a str,
    text: &'a str,
}

const ROMAN: [(u64, &str); 13] = [
    (1000, "m"),
    (900, "cm"),
    (500, "d"),
    (400, "cd"),
    (100, "c"),
    (90, "xc"),
    (50, "l"),
    (40, "xl"),
    (10, "x"),
    (9, "ix"),
    (5, "v"),
    (4, "iv"),
    (1, "i"),
];

fn is_roman_letter(c: char) -> bool {
    "ivxlcdmIVXLCDM".contains(c)
}

/// `WORD_LINE_REGEX`: "ca. 5", "nr. 5": no list starts with two letters, but a numeral, "aa" or one
/// that goes on from "z".
fn is_word(marker: &str) -> bool {
    let lower = marker.to_ascii_lowercase();
    lower.len() == 2
        && lower.starts_with(|c: char| ('b'..='z').contains(&c))
        && !lower.chars().all(is_roman_letter)
        && lower.get(..1) != lower.get(1..)
}

/// `^(\s*)(\d+|[a-z]{1,2}|[A-Z]{1,2}|roman)([.)])\s+(.*)$`: a word that is no numeral ("Dr. Who")
/// starts no list.
fn ordered_line(line: &str) -> Option<OrderedLine<'_>> {
    let indent = indent_of(line);
    let from = line
        .char_indices()
        .nth(indent)
        .map_or(line.len(), |(i, _)| i);
    let rest = line.get(from..)?;
    let first = rest.chars().next()?;
    let marker_len = if first.is_ascii_digit() {
        rest.chars().take_while(char::is_ascii_digit).count()
    } else if first.is_ascii_alphabetic() {
        let run = rest.chars().take_while(char::is_ascii_alphabetic).count();
        marker_type(rest.get(..run)?)?;
        run
    } else {
        return None;
    };
    let marker = rest.get(..marker_len)?;
    let after = rest.get(marker_len..)?;
    let after = after.strip_prefix(['.', ')'])?;
    let text = after.trim_start();
    if text.len() == after.len() {
        return None;
    }
    Some(OrderedLine {
        indent,
        marker,
        text,
    })
}

fn to_roman(mut number: u64, upper: bool) -> String {
    let mut out = String::new();
    for (value, numeral) in ROMAN {
        while number >= value {
            out.push_str(numeral);
            number -= value;
        }
    }
    if upper { out.to_ascii_uppercase() } else { out }
}

fn from_roman(marker: &str) -> u64 {
    let lower = marker.to_ascii_lowercase();
    let mut rest = lower.as_str();
    let mut total = 0;
    'outer: while !rest.is_empty() {
        for (value, numeral) in ROMAN {
            if let Some(tail) = rest.strip_prefix(numeral) {
                total += value;
                rest = tail;
                continue 'outer;
            }
        }
        return 0;
    }
    total
}

fn is_valid_roman(marker: &str) -> bool {
    if marker.is_empty() || !marker.chars().all(is_roman_letter) {
        return false;
    }
    let value = from_roman(marker);
    value > 0 && to_roman(value, marker != marker.to_ascii_lowercase()) == marker
}

fn from_alpha(marker: &str) -> u64 {
    let letters: Vec<u64> = marker
        .to_ascii_lowercase()
        .bytes()
        .map(|b| u64::from(b.saturating_sub(b'a')))
        .collect();
    match letters.as_slice() {
        [one] => one + 1,
        [first, second] => (first + 1) * 26 + second + 1,
        _ => 0,
    }
}

/// `detectMarkerType`: the `type` attribute of a letter or roman marker.
fn marker_type(marker: &str) -> Option<&'static str> {
    if marker.is_empty() || marker.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if is_valid_roman(marker) {
        return Some(if marker == marker.to_ascii_lowercase() {
            "i"
        } else {
            "I"
        });
    }
    let letters = marker.chars().all(|c| c.is_ascii_alphabetic());
    if letters && marker.len() <= 2 {
        return Some(if marker.chars().all(|c| c.is_ascii_lowercase()) {
            "a"
        } else if marker.chars().all(|c| c.is_ascii_uppercase()) {
            "A"
        } else {
            return None;
        });
    }
    None
}

/// `markerToStart`.
fn marker_start(marker: &str) -> u64 {
    if marker.chars().all(|c| c.is_ascii_digit()) {
        return marker.parse().unwrap_or(u64::MAX);
    }
    match marker_type(marker) {
        Some("i" | "I") => from_roman(marker),
        Some(_) => from_alpha(marker).max(1),
        None => 1,
    }
}

/// An ordered list item with the lines under it.
struct OrderedItem<'a> {
    indent: usize,
    number: u64,
    kind: Option<&'static str>,
    content_lines: Vec<&'a str>,
    raw: Vec<&'a str>,
    place: Place,
}

/// An item's number, counted in the kind of its list's first item ("i" after "h" is the 9th letter).
#[derive(Clone, Copy)]
struct Place {
    kind: Option<&'static str>,
    number: u64,
}

/// `placeAfter`: the place of a marker after `items`, `None` where a letter or numeral isn't the
/// next one of its list ("A. Smith" and "M. Jones" under each other are two): written back, it
/// would become the next.
fn place_after(
    items: &[OrderedItem<'_>],
    indent: usize,
    marker: &str,
    own: Place,
) -> Option<Place> {
    let Some(top) = items.first().map(|i| i.indent).filter(|top| indent <= *top) else {
        return Some(own);
    };
    let before = items.iter().rfind(|i| i.indent <= top)?.place;
    if own.kind.is_none() && before.kind.is_none() {
        return Some(own);
    }
    let number = before.number.saturating_add(1);
    let next = match before.kind {
        Some("i") => to_roman(number, false) == marker,
        Some("I") => to_roman(number, true) == marker,
        Some("a") => from_alpha(marker) == number && marker.chars().all(|c| c.is_ascii_lowercase()),
        Some(_) => from_alpha(marker) == number && marker.chars().all(|c| c.is_ascii_uppercase()),
        None => number.to_string() == marker,
    };
    next.then_some(Place {
        kind: before.kind,
        number,
    })
}

/// The block-level things that end the text of an item (`PARAGRAPH_INTERRUPTERS`).
fn is_heading(line: &str) -> bool {
    let hashes = line.chars().take_while(|c| *c == '#').count();
    (1..=6).contains(&hashes)
        && line
            .get(hashes..)
            .is_some_and(|t| t.is_empty() || t.starts_with(char::is_whitespace))
}

fn is_bullet(line: &str) -> bool {
    line.strip_prefix(['-', '+', '*'])
        .is_some_and(|t| t.starts_with(char::is_whitespace))
}

fn is_fence(line: &str) -> bool {
    line.starts_with("```") || line.starts_with("~~~")
}

fn is_break(line: &str) -> bool {
    let Some(first) = line.chars().next() else {
        return false;
    };
    matches!(first, '-' | '_' | '*')
        && line.chars().all(|c| c == first || c == ' ' || c == '\t')
        && line.chars().filter(|c| *c == first).count() >= 3
}

/// `interruptsLazyContinuation`.
fn interrupts_lazy(line: &str) -> bool {
    is_heading(line)
        || is_bullet(line)
        || is_fence(line)
        || line.starts_with("$$")
        || is_break(line)
}

/// `isBlockContentLine`.
fn is_block_line(line: &str) -> bool {
    let t = line.trim_start();
    is_bullet(t)
        || ordered_line(t).is_some()
        || is_heading(t)
        || (is_break(t) && !t.starts_with('-'))
        || t.starts_with('>')
        || is_fence(t)
        || t.starts_with("$$")
}

/// `startsTable`: whether `line` is a table's first and `next` the one under its header.
fn starts_table(line: &str, next: Option<&&str>) -> bool {
    line.trim_start().starts_with('|')
        && next.is_some_and(|next| {
            let next = next.trim();
            next.starts_with('|')
                && next.contains('-')
                && next
                    .chars()
                    .all(|c| matches!(c, '|' | '-' | ':') || c.is_whitespace())
        })
}

/// `listGoesOn`: where another item comes before the next blank line, from `index` on.
fn list_goes_on(lines: &mut Lines<'_>, mut index: usize) -> Option<usize> {
    while let Some(line) = lines.get(index).filter(|l| !l.trim().is_empty()) {
        if ordered_line(line).is_some() {
            return Some(index);
        }
        index += 1;
    }
    None
}

/// A fence's marks and what is after them, for a line that starts one (or ends one).
fn fence_of(line: &str) -> Option<(&str, &str)> {
    let line = line.trim_start();
    let first = line.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let rest = line.trim_start_matches(first);
    let marks = line.get(..line.len() - rest.len())?;
    (marks.len() >= 3 && !rest.contains('`')).then_some((marks, rest))
}

/// `splitItemContent`: the lines of the item's text and the lines of the blocks after it.
fn split_content<'a>(lines: &[&'a str]) -> (Vec<&'a str>, Vec<&'a str>) {
    let mut text = vec![];
    let mut blocks = vec![];
    let mut reached = false;
    for (index, line) in lines.iter().enumerate() {
        if reached {
            blocks.push(*line);
        } else if line.trim().is_empty()
            || (!text.is_empty()
                && (is_block_line(line) || starts_table(line, lines.get(index + 1))))
        {
            reached = true;
            blocks.push(*line);
        } else {
            text.push(*line);
        }
    }
    (text, blocks)
}

/// `collectOrderedListItems`: the items and how many lines they took.
fn collect_ordered<'a>(lines: &mut Lines<'a>) -> (Vec<OrderedItem<'a>>, usize) {
    let mut items = vec![];
    let mut index = 0;
    let mut consumed = 0;
    while let Some(line) = lines.get(index) {
        let Some(found) = ordered_line(line) else {
            break;
        };
        let number = if found.marker.chars().all(|c| c.is_ascii_digit()) {
            found.marker.parse().unwrap_or(u64::MAX)
        } else {
            marker_start(found.marker)
        };
        let kind = if found.marker.chars().all(|c| c.is_ascii_digit()) {
            None
        } else {
            marker_type(found.marker)
        };
        let Some(place) = place_after(&items, found.indent, found.marker, Place { kind, number })
        else {
            break;
        };
        // The column the item's text starts at, or that of a bullet or a fence under it that is
        // further left.
        let mut column = line.chars().count() - found.text.chars().count();
        let mut content_lines = vec![found.text];
        let mut raw = vec![line];
        let mut next = index + 1;
        let mut saw_blank = false;
        let mut fence: Option<&str> = None;
        // Up to which line it's known that another item comes: a long quote is looked through once.
        let mut goes_on_to = 0;
        while let Some(line) = lines.get(next) {
            let white = indent_of(line);
            if !(fence.is_some() && white >= column) && ordered_line(line).is_some() {
                break;
            }
            if line.trim().is_empty() {
                raw.push(line);
                content_lines.push("");
                saw_blank = true;
            } else if line.starts_with(char::is_whitespace) {
                let marks = fence_of(line);
                if let Some(open) = fence {
                    if marks.is_some_and(|(m, rest)| m.starts_with(open) && rest.trim().is_empty())
                    {
                        fence = None;
                    }
                } else {
                    fence = marks.map(|(m, _)| m);
                    if fence.is_some() || is_bullet(line.trim_start()) {
                        column = column.min(white);
                    }
                }
                let cut = white.min(column);
                let from = line.char_indices().nth(cut).map_or(line.len(), |(i, _)| i);
                raw.push(line);
                content_lines.push(line.get(from..).unwrap_or(""));
            } else {
                if saw_blank || interrupts_lazy(line) {
                    break;
                }
                if line.starts_with('>') && next > goes_on_to {
                    match list_goes_on(lines, next) {
                        Some(item) => goes_on_to = item,
                        None => break,
                    }
                }
                raw.push(line);
                content_lines.push(line);
            }
            next += 1;
        }
        items.push(OrderedItem {
            indent: found.indent,
            number,
            kind,
            content_lines,
            raw,
            place,
        });
        consumed = next;
        index = next;
    }
    (items, consumed)
}

/// An `orderedList` node: `start` and `type` only when they aren't the defaults.
fn ordered_node(first: &OrderedItem<'_>, items: Vec<Node>) -> Node {
    let mut node = Node::new("orderedList");
    let start = if first.number == 0 { 1 } else { first.number };
    if start != 1 {
        node = node.with_attr("start", Value::from(start));
    }
    if let Some(kind) = first.kind {
        node = node.with_attr("type", Value::from(kind));
    }
    node.with_content(items)
}

/// `buildNestedStructure` and `parseListItems`: the `listItem` nodes at `base` indentation (or
/// less, after an indented first one), the deeper items nested under them.
fn build_items(items: &[OrderedItem<'_>], base: usize, level: usize, nest: Nest<'_>) -> Vec<Node> {
    let mut result = vec![];
    let mut index = 0;
    while let Some(item) = items.get(index) {
        // (The first item can be further in than the ones after it.)
        let own = item.indent.max(base);
        let (text, blocks) = split_content(&item.content_lines);
        let main = text.join("\n");
        let main = main.trim();
        let mut content: Vec<Node> = vec![];
        if !main.is_empty() {
            content.push(paragraph(inline_text(main, nest, true)));
        }
        let more = blocks.join("\n");
        if !more.trim().is_empty() {
            content.extend(block_nodes(more.trim(), nest.deeper(level + 1)));
        }
        let mut end = index + 1;
        while items.get(end).is_some_and(|n| n.indent > own) {
            end += 1;
        }
        let nested = items.get(index + 1..end).unwrap_or(&[]);
        if let Some(first) = nested.first() {
            if level + 1 >= MAX_DEPTH {
                let raw: Vec<&str> = nested.iter().flat_map(|n| n.raw.iter().copied()).collect();
                content.extend(plain(&raw.join("\n")));
            } else {
                let next = nested.iter().map(|n| n.indent).min().unwrap_or(base);
                let inner = build_items(nested, next, level + 1, nest);
                content.push(ordered_node(first, inner));
            }
        }
        if content.first().is_none_or(|n| n.kind != "paragraph") {
            content.insert(0, paragraph(vec![]));
        }
        tidy_item(&mut content);
        result.push(Node::new("listItem").with_content(content));
        index = end;
    }
    result
}

/// The ordered list that starts at `at`.
fn claim_ordered(src: &str, at: usize, nest: Nest<'_>) -> Option<Region> {
    let mut lines = Lines::new(src.get(at..)?);
    let (items, consumed) = collect_ordered(&mut lines);
    let first = items.first()?;
    let nodes = build_items(&items, first.indent, 0, nest);
    if nodes.is_empty() {
        return None;
    }
    Some(Region {
        nodes: vec![ordered_node(first, nodes)],
        end: at + lines.end_of(consumed),
    })
}
