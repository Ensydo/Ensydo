//! The document written as Markdown as Tiptap writes it (`@tiptap/markdown`
//! `MarkdownManager.serialize` with the extensions' `renderMarkdown`), function by function: each
//! Rust function names the TypeScript one it ports. Strings are measured and cut the way
//! JavaScript does where it shows (whitespace is JavaScript's `\s`, a table column's width is in
//! UTF-16 code units).

use std::cmp::Ordering;
use std::collections::BTreeMap;

use serde_json::{Map, Value};

use super::{Mark, Node};

/// The text a paragraph without content is written as, after another empty one
/// (`EMPTY_PARAGRAPH_MARKDOWN` in `@tiptap/extension-paragraph`; a list item's `EMPTY_ITEM_TEXT`).
const NBSP_ENTITY: &str = "&nbsp;";
/// One level of indentation (`MarkdownManager.indentString`: two spaces).
const INDENT: &str = "  ";

/// `MarkdownManager.serialize`: the Markdown the web's editor writes for this document.
/// Fixtures: `fixtures/markdown/corpus.json` (`out`).
#[must_use]
pub fn serialize(doc: &Node) -> String {
    let result = render_node_to_markdown(doc, Some(doc), 0, 0);
    if is_empty_output(&result) {
        String::new()
    } else {
        result
    }
}

/// One block of a document as [`serialize`] writes it, empty when there is none.
pub(super) fn serialize_block(doc: &Node, index: usize) -> String {
    doc.content
        .get(index)
        .map_or_else(String::new, |block| render_child(doc, block, index, 0))
}

/// `MarkdownManager.isEmptyOutput`: nothing but spaces and the `&nbsp;` of empty paragraphs.
pub(super) fn is_empty_output(markdown: &str) -> bool {
    if js_trim(markdown).is_empty() {
        return true;
    }
    let cleaned = markdown.replace(NBSP_ENTITY, "").replace('\u{a0}', "");
    js_trim(&cleaned).is_empty()
}

// JavaScript's strings and values

/// JavaScript's `\s` (and what `String.prototype.trim` cuts).
pub(super) fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// The text cut at its trailing whitespace run: what `text.match(/(\s+)$/)` finds, as
/// (text without it, the run).
fn split_trailing_whitespace(text: &str) -> (&str, &str) {
    let kept = text.trim_end_matches(is_js_space).len();
    text.split_at_checked(kept).unwrap_or((text, ""))
}

/// The text cut at its leading whitespace run (`text.match(/^(\s+)/)`), as (the run, the rest).
fn split_leading_whitespace(text: &str) -> (&str, &str) {
    let rest = text.trim_start_matches(is_js_space).len();
    let cut = text.len().saturating_sub(rest);
    text.split_at_checked(cut).unwrap_or(("", text))
}

/// A value as JavaScript's template strings write it.
fn js_string(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Null => "null".to_owned(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.to_string(),
        Value::Array(items) => items.iter().map(js_string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

/// JavaScript's truthiness of an attribute.
fn js_truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// `Object.is` on two attribute values (objects and arrays are never the same one).
fn js_same_value(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Array(_) | Value::Object(_), _) | (_, Value::Array(_) | Value::Object(_)) => false,
        _ => a == b,
    }
}

/// `attrsEqual` (`@tiptap/core`): the same keys with the same values.
fn attrs_equal(a: &Map<String, Value>, b: &Map<String, Value>) -> bool {
    a.len() == b.len()
        && a.iter()
            .all(|(key, value)| b.get(key).is_some_and(|other| js_same_value(value, other)))
}

/// The UTF-16 length JavaScript's `.length` gives.
fn js_length(s: &str) -> usize {
    s.encode_utf16().count()
}

// Ordered maps and sets of marks (JavaScript's `Map` keeps insertion order)

/// A JavaScript `Map` keyed by mark type: insertion order, a replaced key keeps its place.
struct OrderedMap<'a, V> {
    entries: Vec<(&'a str, V)>,
}

impl<'a, V> OrderedMap<'a, V> {
    fn new() -> Self {
        Self { entries: vec![] }
    }

    fn get(&self, key: &str) -> Option<&V> {
        self.entries.iter().find(|(k, _)| *k == key).map(|(_, v)| v)
    }

    fn has(&self, key: &str) -> bool {
        self.get(key).is_some()
    }

    fn set(&mut self, key: &'a str, value: V) {
        match self.entries.iter_mut().find(|(k, _)| *k == key) {
            Some(entry) => entry.1 = value,
            None => self.entries.push((key, value)),
        }
    }

    fn delete(&mut self, key: &str) {
        self.entries.retain(|(k, _)| *k != key);
    }

    fn clear(&mut self) {
        self.entries.clear();
    }

    fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    fn keys(&self) -> Vec<&'a str> {
        self.entries.iter().map(|(k, _)| *k).collect()
    }
}

/// A node's marks as the `Map` the serializer keeps (`new Map(marks.map(m => [m.type, m]))`).
fn marks_map(node: &Node) -> OrderedMap<'_, &Mark> {
    let mut map = OrderedMap::new();
    for mark in &node.marks {
        map.set(mark.kind.as_str(), mark);
    }
    map
}

/// How a mark was opened (`markOpeningModes`): as Markdown, or as the HTML tag it reopens with.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    Markdown,
    Html,
}

// Rendering nodes

/// The nodes whose children are one level deeper (`markdownOptions.indentsContent`).
fn is_indenting(kind: &str) -> bool {
    matches!(kind, "bulletList" | "orderedList" | "taskList")
}

/// The level a node's children are rendered at (`renderChildren`, `renderChild`).
fn child_level(node: &Node, level: usize) -> usize {
    if is_indenting(&node.kind) {
        level + 1
    } else {
        level
    }
}

/// `renderChildren` of the renderers' helpers: the nodes rendered as the children of `node`.
fn render_children(node: &Node, nodes: &[Node], separator: &str, level: usize) -> String {
    render_nodes(nodes, Some(node), separator, child_level(node, level))
}

/// `renderChild` of the renderers' helpers: one child rendered on its own.
fn render_child(node: &Node, child: &Node, index: usize, level: usize) -> String {
    render_node_to_markdown(child, Some(node), index, child_level(node, level))
}

/// `MarkdownManager.encodeTextForMarkdown`: a text with its HTML characters and Markdown signs
/// escaped, unless it is code.
fn encode_text_for_markdown(text: &str, node: &Node, parent: Option<&Node>) -> String {
    let is_code = |kind: &str| matches!(kind, "code" | "codeBlock");
    let inside_code =
        parent.is_some_and(|p| is_code(&p.kind)) || node.marks.iter().any(|m| is_code(&m.kind));
    if inside_code {
        return text.to_owned();
    }
    let encoded = encode_html_entities(text);
    if node.marks.iter().any(|m| m.kind == "link") {
        // (In a link the web's parser takes the backslashes off "[a](b)" before it looks for one
        // in it.)
        return escape_signs(&encoded).replace("](", "]\\(");
    }
    escape_markdown_syntax(&encoded)
}

/// `encodeHtmlEntities` (`@tiptap/core`): `&`, `<` and `>`.
fn encode_html_entities(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// `escapeMarkdownSyntax` (the patch of `@tiptap/markdown`): the signs with a backslash, except in
/// a bare address, which is read as it stands.
fn escape_markdown_syntax(text: &str) -> String {
    text.split_inclusive(is_js_space).map(escape_word).collect()
}

/// `escapeWord`.
fn escape_word(word: &str) -> String {
    let cut = |at: usize| word.split_at_checked(at).unwrap_or((word, ""));
    if !word.contains(['*', '_', '[', ']', '~']) {
        return escape_signs(word);
    }
    if let Some(from) = address_start(word) {
        let end = address_end(word, from);
        let address: String = word
            .get(from..end)
            .unwrap_or_default()
            .chars()
            .flat_map(|c| {
                matches!(c, '\\' | '`')
                    .then_some('\\')
                    .into_iter()
                    .chain([c])
            })
            .collect();
        return format!(
            "{}{address}{}",
            escape_signs(cut(from).0),
            escape_signs(cut(end).1)
        );
    }
    let mail = word.find('@').filter(|at| is_domain(cut(at + 1).1));
    let Some(at) = mail else {
        return escape_signs(word);
    };
    let in_name = |c: char| c.is_ascii_alphanumeric() || "_.+-".contains(c);
    let name = cut(at).0.trim_end_matches(in_name).len();
    let name = name
        + cut(at)
            .0
            .get(name..)
            .map_or(0, |n| n.len() - n.trim_start_matches('_').len());
    format!(
        "{}{}{}",
        escape_signs(cut(name).0),
        word.get(name..at).unwrap_or_default(),
        escape_signs(cut(at).1)
    )
}

/// `ADDRESS`: where a bare address starts.
fn address_start(word: &str) -> Option<usize> {
    let lower = word.to_ascii_lowercase();
    ["http://", "https://", "ftp://", "www."]
        .iter()
        .filter_map(|head| {
            lower.match_indices(head).map(|(at, _)| at).find(|at| {
                lower.get(at + head.len()..).is_some_and(|rest| {
                    rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '-')
                })
            })
        })
        .min()
}

/// `DOMAIN`, after its `@`.
fn is_domain(text: &str) -> bool {
    let rest =
        text.trim_start_matches(|c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    rest.len() < text.len()
        && rest
            .strip_prefix('.')
            .is_some_and(|after| after.starts_with(|c: char| c.is_ascii_alphanumeric()))
}

/// `addressEnd`: where the address ends that starts at `from`; the parser leaves the signs after
/// it out.
fn address_end(word: &str, from: usize) -> usize {
    let word = word.trim_end_matches(is_js_space);
    let after = word.rfind(')').map_or(from, |close| close.max(from));
    let open = word.get(after..).and_then(|rest| rest.find('('));
    let mut address = word
        .get(..open.map_or(word.len(), |at| after + at))
        .unwrap_or(word);
    loop {
        if let Some(before) = address.strip_suffix(';') {
            let name = before.trim_end_matches(|c: char| c.is_ascii_alphanumeric());
            address = name.strip_suffix('&').unwrap_or(before);
        } else if address.len() > from && address.ends_with(|c| "?!.,:*_'\"~)".contains(c)) {
            address = address.get(..address.len() - 1).unwrap_or_default();
        } else {
            return address.len();
        }
    }
}

/// `escapeSigns`: a backslash before every `\ ` * _ [ ] ~`.
fn escape_signs(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if matches!(c, '\\' | '`' | '*' | '_' | '[' | ']' | '~') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// `MarkdownManager.renderNodeToMarkdown`: one node, by its type's `renderMarkdown`.
fn render_node_to_markdown(
    node: &Node,
    parent: Option<&Node>,
    index: usize,
    level: usize,
) -> String {
    if node.kind == "text" {
        return encode_text_for_markdown(node.text.as_deref().unwrap_or(""), node, parent);
    }
    match node.kind.as_str() {
        "doc" => render_doc(node, level),
        "paragraph" => render_paragraph(node, parent, index, level),
        "heading" => render_heading(node, level),
        "blockquote" => render_blockquote(node, level),
        "bulletList" | "orderedList" | "taskList" => render_list(node, level),
        "listItem" => render_list_item(node, parent, index, level),
        "taskItem" => render_task_item(node, level),
        "codeBlock" => render_code_block(node, level),
        "horizontalRule" => "---".to_owned(),
        "hardBreak" => "  \n".to_owned(),
        "image" => render_image(node),
        "table" => js_trim(&render_table(node, index, level)).to_owned(),
        _ => String::new(),
    }
}

/// `MarkdownManager.renderNodes` for an array: the nodes, one after the other.
fn render_nodes(nodes: &[Node], parent: Option<&Node>, separator: &str, level: usize) -> String {
    render_nodes_with_mark_boundaries(nodes, parent, separator, level)
}

/// `Document.renderMarkdown`: the blocks, an empty line between.
fn render_doc(node: &Node, level: usize) -> String {
    render_children(node, &node.content, "\n\n", level)
}

/// `Paragraph.renderMarkdown`: its inline content; an empty one after an empty one is `&nbsp;`.
fn render_paragraph(node: &Node, parent: Option<&Node>, index: usize, level: usize) -> String {
    if node.content.is_empty() {
        let previous = parent.and_then(|p| index.checked_sub(1).and_then(|i| p.content.get(i)));
        let after_empty_paragraph =
            previous.is_some_and(|p| p.kind == "paragraph" && p.content.is_empty());
        return if after_empty_paragraph {
            NBSP_ENTITY.to_owned()
        } else {
            String::new()
        };
    }
    let text = render_children(node, &node.content, "", level);
    match parent.map_or("", |p| p.kind.as_str()) {
        // (A cell's text, which the table writes as its own child, starts no block.)
        "table" => text,
        kind => plain_lines(&text, matches!(kind, "listItem" | "taskItem"), index == 0),
    }
}

/// `plainLines`: a paragraph's Markdown whose lines stay text: one that starts like a heading or a
/// list, or is a rule or an underline, gets a backslash there (6oMzaW6t).
fn plain_lines(markdown: &str, item: bool, first: bool) -> String {
    let lines: Vec<String> = markdown
        .split('\n')
        .enumerate()
        .map(|(i, line)| {
            // (Four spaces before it make a line code: the first of them is written so it's text.)
            let text = line.trim_start_matches([' ', '\t']);
            let space = line.strip_suffix(text).unwrap_or_default();
            if i == 0
                && (space.len() >= 4 || space.contains('\t'))
                && !text.trim_start_matches(is_js_space).is_empty()
            {
                return format!("&#32;{}", line.get(1..).unwrap_or_default());
            }
            escape_at(line, item, i > 0, first && i == 0)
                .and_then(|at| line.split_at_checked(at))
                .map_or_else(
                    || line.to_owned(),
                    |(before, rest)| format!("{before}\\{rest}"),
                )
        })
        .collect();
    lines.join("\n")
}

/// `UNDER_HEAD`: the line under a table's head (`--|:-:`), which makes the line above it one.
fn under_head(text: &str) -> bool {
    let text = js_trim(text);
    let text = text.strip_prefix('|').unwrap_or(text);
    let text = text.strip_suffix('|').unwrap_or(text);
    text.split('|').all(|cell| {
        let cell = js_trim(cell);
        let cell = cell.strip_prefix(':').unwrap_or(cell);
        let cell = cell.strip_suffix(':').unwrap_or(cell);
        !cell.is_empty() && cell.chars().all(|c| c == '-')
    })
}

/// Where a paragraph's line needs its backslash. `below`: it has a line above it; `start`: it is
/// the first of its item.
fn escape_at(line: &str, item: bool, below: bool, start: bool) -> Option<usize> {
    let text = line.trim_start_matches(is_js_space);
    let indent = line.len() - text.len();
    let ends = |rest: &str| rest.is_empty() || rest.starts_with(is_js_space);
    let only = |sign: char| {
        let run = text.trim_end_matches(is_js_space);
        !run.is_empty() && run.chars().all(|c| c == sign)
    };
    let hashes = text.chars().take_while(|c| *c == '#').count();
    let sign = text.strip_prefix(['-', '+']).is_some_and(ends)
        || only('-')
        || ((1..=6).contains(&hashes) && text.get(hashes..).is_some_and(ends));
    // (An underline, and in an item a "#tag", are something only below another line.)
    if sign || (below && (only('=') || under_head(text) || (item && hashes > 0))) {
        return Some(indent);
    }
    // (Alone in an item, a cell's edge makes a table with the line above.)
    if item && start && js_trim(text) == "|" {
        return Some(indent);
    }
    let end = marker_end(line)?;
    let word = line.get(indent..end)?;
    // (Read as text: a number first in an item, else the item's `marked_text`, and any but 1 below
    // a paragraph's line.)
    if (item && start) || (!item && below && word.trim_start_matches('0') != "1") {
        return None;
    }
    Some(end)
}

/// Where the marker of a list a line starts with ends, before its `.` or `)`.
fn marker_end(line: &str) -> Option<usize> {
    let text = line.trim_start_matches(is_js_space);
    let marker = text
        .find(|c: char| !c.is_ascii_alphanumeric())
        .unwrap_or(text.len());
    let (word, rest) = text.split_at_checked(marker)?;
    let after = rest.strip_prefix(['.', ')'])?;
    (is_marker(word) && (after.is_empty() || after.starts_with(is_js_space)))
        .then_some(line.len() - text.len() + marker)
}

/// `MARKER`: a number, one or two letters, or a run of roman ones.
fn is_marker(word: &str) -> bool {
    let all = |set: fn(char) -> bool| word.chars().all(set);
    let one_case = all(|c| c.is_ascii_lowercase()) || all(|c| c.is_ascii_uppercase());
    !word.is_empty()
        && (all(|c| c.is_ascii_digit())
            || (one_case && (word.len() <= 2 || all(|c| "ivxlcdmIVXLCDM".contains(c)))))
}

/// `MarkdownHeading.renderMarkdown`: `#`s by its level, a space, its inline content. One with a
/// line break is underlined, which is the only way to write it; else it goes on one line.
fn render_heading(node: &Node, level: usize) -> String {
    if node.content.is_empty() {
        return String::new();
    }
    let depth = match node.attrs.get("level") {
        Some(value) if js_truthy(Some(value)) => parse_int(&js_string(value)),
        _ => 1,
    };
    let hashes = "#".repeat(usize::try_from(depth).unwrap_or(0));
    let text = render_children(node, &node.content, "", level);
    if !text.contains('\n') {
        // (Signs at its end would only close it.)
        let (body, space) = split_trailing_whitespace(&text);
        let before = body.trim_end_matches('#');
        if before.len() < body.len() && (before.is_empty() || before.ends_with(is_js_space)) {
            let signs = body.get(before.len()..).unwrap_or_default();
            return format!("{hashes} {before}\\{signs}{space}");
        }
        return format!("{hashes} {text}");
    }
    let lines: Vec<&str> = text.split('\n').map(js_trim).collect();
    if depth <= 2 && !lines.iter().any(|line| starts_block(line)) {
        let underline = if depth == 1 { "===" } else { "---" };
        return format!("{}\n{underline}", lines.join("\n"));
    }
    let words: Vec<&str> = lines.into_iter().filter(|line| !line.is_empty()).collect();
    format!("{hashes} {}", words.join(" "))
}

/// `BLOCK_START`: whether a line would start a block of its own, not go on with the text above it.
fn starts_block(line: &str) -> bool {
    let line = line.trim_start_matches(is_js_space);
    let ends = |rest: &str| rest.is_empty() || rest.starts_with(is_js_space);
    let word = line
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .unwrap_or(line.len());
    let hashes = line.chars().take_while(|c| *c == '#').count();
    line.strip_prefix(['-', '+', '*']).is_some_and(ends)
        || (word > 0
            && line
                .get(word..)
                .and_then(|rest| rest.strip_prefix(['.', ')']))
                .is_some_and(ends))
        || ((1..=6).contains(&hashes) && line.get(hashes..).is_some_and(ends))
        || line.starts_with(['>', '|'])
        || line.starts_with("```")
        || line.starts_with("~~~")
        || line
            .chars()
            .all(|c| matches!(c, '-' | '=' | '_' | '*') || is_js_space(c))
}

/// `parseInt(text, 10)`, 0 where JavaScript has `NaN` (which `repeat` takes as 0).
fn parse_int(text: &str) -> i64 {
    let text = text.trim_start_matches(is_js_space);
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    let end = digits
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(digits.len());
    let number: i64 = digits
        .split_at_checked(end)
        .and_then(|(d, _)| d.parse().ok())
        .unwrap_or(0);
    if negative { -number } else { number }
}

/// `Blockquote.renderMarkdown`: every line after a `>`, the children apart by a `>` line.
fn render_blockquote(node: &Node, level: usize) -> String {
    let prefix = ">";
    let parts: Vec<String> = node
        .content
        .iter()
        .enumerate()
        .map(|(index, child)| {
            render_child(node, child, index, level)
                .split('\n')
                .map(|line| {
                    if js_trim(line).is_empty() {
                        prefix.to_owned()
                    } else {
                        format!("{prefix} {line}")
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        })
        .collect();
    parts.join(&format!("\n{prefix}\n"))
}

/// `BulletList`, `OrderedList` and `TaskList` `renderMarkdown`: the items, a line each.
fn render_list(node: &Node, level: usize) -> String {
    render_children(node, &node.content, "\n", level)
}

/// `ListItem.renderMarkdown`: its marker (by the list it is in), its text, what is nested under it.
fn render_list_item(node: &Node, parent: Option<&Node>, index: usize, level: usize) -> String {
    let prefix = list_item_prefix(parent, index);
    let in_ordered_list = parent.is_some_and(|p| p.kind == "orderedList");
    let output = render_nested_markdown_content(
        node,
        &prefix,
        level,
        NestedOptions {
            align_nested_to_prefix: in_ordered_list,
            indent_main_content: false,
        },
    );
    let leading_paragraph_empty = node
        .content
        .first()
        .is_some_and(|first| first.kind == "paragraph" && first.content.is_empty());
    // (`isNested`: the item's level is deeper than the first list's.)
    let output = if !leading_paragraph_empty || level <= 1 {
        output
    } else {
        // A bare nested marker is read as a heading underline.
        let rest = output.strip_prefix(prefix.as_str()).unwrap_or("");
        format!("{prefix}{NBSP_ENTITY}{rest}")
    };
    let output = if parent.is_none_or(|p| p.kind != "bulletList") {
        output
    } else if node.content.len() == 1 {
        numbered_lines(output)
    } else {
        marked_text(output)
    };
    keep_in_item(node, output, index, level)
}

/// `markedText`: with something below its text, a bulleted item's "24. May" or "A. Smith" is read as
/// a list, and the number or letter was gone: it gets its backslash.
fn marked_text(markdown: String) -> String {
    // (Without the spaces before it, which moved the item's text away from what's below.)
    let item = markdown.strip_prefix("- ").unwrap_or("");
    let text = item.trim_start_matches(|c| c != '\n' && is_js_space(c));
    let at = marker_end(text.split('\n').next().unwrap_or(""));
    match at.and_then(|at| text.split_at_checked(at)) {
        Some((marker, rest)) => format!("- {marker}\\{rest}"),
        None => markdown,
    }
}

/// `^\d+`, a backslash if `escaped`, and `[.)](\s|$)`: how long the number is, and its sign.
fn number_sign(line: &str, escaped: bool) -> Option<(usize, char)> {
    let digits = line.bytes().take_while(u8::is_ascii_digit).count();
    let mut rest = line.get(digits..).filter(|_| digits > 0)?;
    if escaped {
        rest = rest.strip_prefix('\\')?;
    }
    let mut chars = rest.chars();
    let sign = chars.next().filter(|c| matches!(c, '.' | ')'))?;
    chars
        .next()
        .is_none_or(is_js_space)
        .then_some((digits, sign))
}

/// `numberedLines`: a bulleted item that is nothing but numbered lines ("- 1. a\n  1. b") is read
/// as their text, so they need no backslash. With one, a line below an empty one left the item.
fn numbered_lines(markdown: String) -> String {
    let sign = markdown
        .split('\n')
        .next()
        .and_then(|first| first.split_once(' '))
        .and_then(|(_, text)| number_sign(text, false));
    let Some((_, sign)) = sign else {
        return markdown;
    };
    let lines: Vec<&str> = markdown.split('\n').collect();
    // (Another sign, or other text below an empty line, makes it more than one list.)
    let one = lines.windows(2).all(|pair| {
        let [before, line] = pair else { return true };
        js_trim(line).is_empty()
            || number_sign(line, true)
                .map_or_else(|| !js_trim(before).is_empty(), |(_, found)| found == sign)
    });
    if !one {
        return markdown;
    }
    let bare = |line: &&str| match number_sign(line, true) {
        // (After the digits comes the backslash.)
        Some(_) => line.replacen('\\', "", 1),
        None => (*line).to_owned(),
    };
    lines.iter().map(bare).collect::<Vec<_>>().join("\n")
}

/// `MarkdownListItem.renderMarkdown`: what else the item's first lines need to be read as they are.
fn keep_in_item(node: &Node, output: String, index: usize, level: usize) -> String {
    let mut lines = output.split('\n');
    let first = lines.next().unwrap_or("");
    let marker = first.split_once(' ').filter(|(m, _)| !m.is_empty());
    // "- " with nothing after the space isn't an item to the parser, "-" is; nor does a numbered
    // list start with "1. " there.
    if first == "- " || (index == 0 && marker.is_some_and(|(_, text)| text.is_empty())) {
        let rest = output.get(first.len()..).unwrap_or("");
        return format!("{}{rest}", first.trim_end());
    }
    let Some(text) = node.content.first().filter(|_| output.contains('\n')) else {
        return output;
    };
    // A line of the item's own text that would start a list or a heading stays the item's only
    // when it's under its text.
    let more = render_children(node, std::slice::from_ref(text), "", level)
        .matches('\n')
        .count();
    let indent = " ".repeat(marker.map_or(2, |(m, _)| m.chars().count() + 1));
    let mut out = first.to_owned();
    for (i, line) in lines.enumerate() {
        out.push('\n');
        if i < more && !js_trim(line).is_empty() && starts_block(line) {
            out.push_str(&indent);
        }
        out.push_str(line);
    }
    out
}

/// `ListItem.renderMarkdown`'s `getPrefix`: `- `, or the number, letter or numeral by the ordered list's
/// `start` and `type`.
fn list_item_prefix(parent: Option<&Node>, index: usize) -> String {
    let Some(list) = parent.filter(|p| p.kind == "orderedList") else {
        return "- ".to_owned();
    };
    let start = list
        .attrs
        .get("start")
        .filter(|v| js_truthy(Some(v)))
        .and_then(|v| v.as_i64().or_else(|| js_string(v).parse().ok()))
        .unwrap_or(1);
    let position = i64::try_from(index).unwrap_or(0);
    let list_type = list.attr("type").and_then(Value::as_str);
    get_list_marker(list_type, start.saturating_sub(1).saturating_add(position))
}

/// `getListMarker` (`@tiptap/extension-list`, `ordered-list/roman.ts`) with the `. ` separator.
fn get_list_marker(list_type: Option<&str>, index: i64) -> String {
    let position = index.saturating_add(1);
    match list_type {
        // (A numeral that long is only in a document made by hand: as a number, not megabytes of
        // `m`.)
        Some("i" | "I") if position > ROMAN_MAX => format!("{position}. "),
        Some("a") => format!("{}. ", to_roman_alpha(position)),
        Some("A") => format!("{}. ", to_roman_alpha(position).to_uppercase()),
        Some("i") => format!("{}. ", to_roman(position)),
        Some("I") => format!("{}. ", to_roman(position).to_uppercase()),
        _ => format!("{position}. "),
    }
}

/// The largest number written as a roman numeral (`get_list_marker`).
const ROMAN_MAX: i64 = 10_000;

/// `toRoman`: lower case roman numerals.
fn to_roman(num: i64) -> String {
    const NUMERALS: [(i64, &str); 13] = [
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
    let mut remaining = num;
    let mut out = String::new();
    for (value, numeral) in NUMERALS {
        while remaining >= value {
            out.push_str(numeral);
            remaining -= value;
        }
    }
    out
}

/// `toRomanAlpha`: `a` to `z`, then `aa`, `ab`, … (an index past `z` is JavaScript's `undefined`).
fn to_roman_alpha(num: i64) -> String {
    const ALPHA: &str = "abcdefghijklmnopqrstuvwxyz";
    let letter = |index: i64| -> String {
        usize::try_from(index)
            .ok()
            .and_then(|i| ALPHA.chars().nth(i))
            .map_or_else(|| "undefined".to_owned(), String::from)
    };
    if num <= 26 {
        return letter(num.saturating_sub(1));
    }
    let first = (num - 1).div_euclid(26) - 1;
    let second = (num - 1) % 26;
    if first < 0 {
        return letter(second);
    }
    format!("{}{}", letter(first), letter(second))
}

/// `TaskItem.renderMarkdown`: `- [x] ` or `- [ ] `, its text, what is nested under it.
fn render_task_item(node: &Node, level: usize) -> String {
    let checked = if js_truthy(node.attrs.get("checked")) {
        'x'
    } else {
        ' '
    };
    render_nested_markdown_content(
        node,
        &format!("- [{checked}] "),
        level,
        NestedOptions {
            align_nested_to_prefix: false,
            indent_main_content: true,
        },
    )
}

/// What `renderNestedMarkdownContent` is asked for besides the prefix.
#[derive(Clone, Copy)]
struct NestedOptions {
    /// `alignNestedToPrefix`
    align_nested_to_prefix: bool,
    /// `indentMainContent`
    indent_main_content: bool,
}

/// `columnWidth` (`@tiptap/core`): the width of an indentation in columns, a tab to the next
/// tab stop.
fn column_width(text: &str) -> usize {
    text.chars().fold(0, |width, c| {
        if c == '\t' {
            width + 4 - (width % 4)
        } else {
            width + 1
        }
    })
}

/// `renderNestedMarkdownContent` (`@tiptap/core`): the prefix and the first child on the first
/// line, the other children indented under it.
fn render_nested_markdown_content(
    node: &Node,
    prefix: &str,
    level: usize,
    options: NestedOptions,
) -> String {
    let Some((content, children)) = node.content.split_first() else {
        return String::new();
    };
    let main = render_children(node, std::slice::from_ref(content), "", level);
    let main = if options.indent_main_content {
        main.split('\n')
            .enumerate()
            .map(|(i, line)| {
                if i == 0 {
                    line.to_owned()
                } else {
                    format!("{INDENT}{line}")
                }
            })
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        main
    };
    let mut output = format!("{prefix}{main}");
    let indentation =
        if options.align_nested_to_prefix && column_width(INDENT) < column_width(prefix) {
            " ".repeat(column_width(prefix))
        } else {
            INDENT.to_owned()
        };
    for (index, child) in children.iter().enumerate() {
        let child_content = render_child(node, child, index + 1, level);
        let indented = child_content
            .split('\n')
            .map(|line| format!("{indentation}{line}"))
            .collect::<Vec<_>>()
            .join("\n");
        output.push_str(if child.kind == "paragraph" {
            "\n\n"
        } else {
            "\n"
        });
        output.push_str(&indented);
    }
    output
}

/// `CodeBlock.renderMarkdown`: a fence with its language, the code, a fence.
fn render_code_block(node: &Node, level: usize) -> String {
    let language = match node.attrs.get("language") {
        Some(value) if js_truthy(Some(value)) => js_string(value),
        _ => String::new(),
    };
    if node.content.is_empty() {
        return format!("```{language}\n\n```");
    }
    let code = render_children(node, &node.content, "", level);
    // Code with a fence in it needs a longer one around it.
    let longest = code
        .split('\n')
        .map(|line| {
            let line = line.trim_start_matches(is_js_space);
            line.len() - line.trim_start_matches('`').len()
        })
        .max()
        .unwrap_or(0);
    let fence = "`".repeat(if longest < 3 { 3 } else { longest + 1 });
    format!("{fence}{language}\n{code}\n{fence}")
}

/// `PictureLink.renderMarkdown` (`markdown-schema.ts`): `![alt](src "title")`.
fn render_image(node: &Node) -> String {
    // (A destructuring default is for a missing attribute only: a `null` one is written as "null".)
    let attr = |key: &str| node.attrs.get(key).map_or_else(String::new, js_string);
    let (src, alt) = (attr("src"), attr("alt"));
    match node.attrs.get("title") {
        Some(title) if js_truthy(Some(title)) => {
            format!("![{alt}]({src} \"{}\")", js_string(title))
        }
        _ => format!("![{alt}]({src})"),
    }
}

// Tables

/// `replace(/[ \t]*\r?\n[ \t]*/g, '<br>')`: a table cell's line breaks.
fn line_breaks_to_br(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let at = |i: usize| chars.get(i).copied();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let mut j = i;
        while matches!(at(j), Some(' ' | '\t')) {
            j += 1;
        }
        if at(j) == Some('\r') {
            j += 1;
        }
        if at(j) == Some('\n') {
            j += 1;
            while matches!(at(j), Some(' ' | '\t')) {
                j += 1;
            }
            out.push_str("<br>");
            i = j;
        } else if let Some(c) = at(i) {
            out.push(c);
            i += 1;
        }
    }
    out
}

/// `collapseWhitespace` (`@tiptap/extension-table`): every run of whitespace a single space, trimmed.
fn collapse_whitespace(text: &str) -> String {
    let mut out = String::new();
    let mut in_space = false;
    for c in text.chars() {
        if c == '\u{1f}' || is_js_space(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    js_trim(&out).to_owned()
}

/// `escapePipesInCellText`: a `|` in a cell gets a backslash, unless it has one already.
fn escape_pipes_in_cell_text(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match c {
            '\\' => {
                out.push(c);
                if let Some(escaped) = chars.next() {
                    out.push(escaped);
                }
            }
            '|' => out.push_str("\\|"),
            _ => out.push(c),
        }
    }
    out
}

/// A table cell as `renderTableToMarkdown` reads it.
struct TableCell {
    text: String,
    is_header: bool,
    align: Option<&'static str>,
}

/// `renderTableToMarkdown` (`@tiptap/extension-table`): the table with its columns padded and its
/// alignments in the delimiter row. `table_index` and `level` are the table's own.
fn render_table(table: &Node, table_index: usize, level: usize) -> String {
    if table.content.is_empty() {
        return String::new();
    }
    let rows: Vec<Vec<TableCell>> = table
        .content
        .iter()
        .map(|row| {
            row.content
                .iter()
                .map(|cell| table_cell(table, cell, table_index, level))
                .collect()
        })
        .collect();
    let column_count = rows.iter().map(Vec::len).max().unwrap_or(0);
    if column_count == 0 {
        return String::new();
    }
    let text_at = |row: &[TableCell], i: usize| -> String {
        row.get(i).map(|c| c.text.clone()).unwrap_or_default()
    };
    let col_widths: Vec<usize> = (0..column_count)
        .map(|i| {
            rows.iter()
                .map(|row| js_length(&text_at(row, i)))
                .max()
                .unwrap_or(0)
                .max(3)
        })
        .collect();
    let pad =
        |s: &str, width: usize| format!("{s}{}", " ".repeat(width.saturating_sub(js_length(s))));
    let line = |texts: Vec<String>| -> String {
        let cells: Vec<String> = texts
            .iter()
            .zip(&col_widths)
            .map(|(t, w)| pad(t, *w))
            .collect();
        format!("| {} |\n", cells.join(" | "))
    };
    let header_row = rows.first();
    let has_header = header_row.is_some_and(|r| r.iter().any(|c| c.is_header));
    let alignments: Vec<Option<&str>> = (0..column_count)
        .map(|i| rows.iter().find_map(|r| r.get(i).and_then(|c| c.align)))
        .collect();

    let mut out = String::from("\n");
    let header_texts = (0..column_count)
        .map(|i| match header_row {
            Some(r) if has_header => text_at(r, i),
            _ => String::new(),
        })
        .collect();
    out.push_str(&line(header_texts));
    let delimiters: Vec<String> = col_widths
        .iter()
        .zip(&alignments)
        .map(|(w, align)| {
            let dashes = "-".repeat(*w);
            match *align {
                Some("left") => format!(":{dashes}"),
                Some("right") => format!("{dashes}:"),
                Some("center") => format!(":{dashes}:"),
                _ => dashes,
            }
        })
        .collect();
    out.push_str(&format!("| {} |\n", delimiters.join(" | ")));
    let body = rows.iter().skip(usize::from(has_header));
    for row in body {
        out.push_str(&line((0..column_count).map(|i| text_at(row, i)).collect()));
    }
    out
}

/// One cell of `renderTableToMarkdown`: its content on a single line, pipes escaped.
fn table_cell(table: &Node, cell: &Node, table_index: usize, level: usize) -> TableCell {
    // (The helpers' `renderChildren` is the table's: its blocks are children of the table node.)
    let raw = if cell.content.len() > 1 {
        cell.content
            .iter()
            .map(|child| {
                if child.content.is_empty() {
                    render_node_to_markdown(child, Some(table), table_index, level)
                } else {
                    render_nodes(&child.content, Some(table), "", level)
                }
            })
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        render_nodes(&cell.content, Some(table), "", level)
    };
    let single_line = collapse_whitespace(&line_breaks_to_br(&raw));
    let align = match cell.attrs.get("align").and_then(Value::as_str) {
        Some("left") => Some("left"),
        Some("right") => Some("right"),
        Some("center") => Some("center"),
        _ => None,
    };
    TableCell {
        text: escape_pipes_in_cell_text(&single_line),
        is_header: cell.kind == "tableHeader",
        align,
    }
}

// Marks

/// `MarkdownManager.getHtmlReopenTags`: the tags a mark reopens with at a crossed boundary.
fn html_reopen_tags(mark_type: &str) -> Option<(&'static str, &'static str)> {
    match mark_type {
        "bold" => Some(("<strong>", "</strong>")),
        "italic" => Some(("<em>", "</em>")),
        _ => None,
    }
}

/// `shortestUnusedBacktickRun` (`@tiptap/extension-code`).
fn shortest_unused_backtick_run(text: &str) -> usize {
    let mut runs = vec![];
    let mut current = 0;
    for c in text.chars() {
        if c == '`' {
            current += 1;
        } else if current > 0 {
            runs.push(current);
            current = 0;
        }
    }
    if current > 0 {
        runs.push(current);
    }
    (1..).find(|n| !runs.contains(n)).unwrap_or(1)
}

/// The Markdown a mark's `renderMarkdown` writes around its text, as (opening, closing).
fn mark_delimiters(mark_type: &str, mark: &Mark, mark_text: &str) -> (String, String) {
    match mark_type {
        "bold" => ("**".to_owned(), "**".to_owned()),
        "italic" => ("*".to_owned(), "*".to_owned()),
        "strike" => ("~~".to_owned(), "~~".to_owned()),
        "code" => {
            let fence = "`".repeat(shortest_unused_backtick_run(mark_text));
            let padding = if mark_text.starts_with('`') || mark_text.ends_with('`') {
                " "
            } else {
                ""
            };
            (format!("{fence}{padding}"), format!("{padding}{fence}"))
        }
        "link" => {
            let attr = |key: &str| mark.attrs.get(key).filter(|v| !v.is_null());
            let href = attr("href").map(js_string).unwrap_or_default();
            let closing = match attr("title").filter(|v| js_truthy(Some(v))) {
                Some(title) => format!("]({href} \"{}\")", js_string(title)),
                None => format!("]({href})"),
            };
            ("[".to_owned(), closing)
        }
        _ => (String::new(), String::new()),
    }
}

/// `MarkdownManager.getMarkOpening`: what is written where a mark begins.
fn get_mark_opening(mark_type: &str, mark: &Mark, mode: Mode, mark_text: Option<&str>) -> String {
    if mode == Mode::Html {
        return html_reopen_tags(mark_type).map_or_else(String::new, |(open, _)| open.to_owned());
    }
    mark_delimiters(mark_type, mark, mark_text.unwrap_or("")).0
}

/// `MarkdownManager.getMarkClosing`: what is written where a mark ends.
fn get_mark_closing(mark_type: &str, mark: &Mark, mode: Mode, mark_text: Option<&str>) -> String {
    if mode == Mode::Html {
        return html_reopen_tags(mark_type).map_or_else(String::new, |(_, close)| close.to_owned());
    }
    mark_delimiters(mark_type, mark, mark_text.unwrap_or("")).1
}

/// `MarkdownManager.markSetsEqual`: the same mark types, with the same attributes.
fn mark_sets_equal(a: &OrderedMap<'_, &Mark>, b: &OrderedMap<'_, &Mark>) -> bool {
    a.entries.len() == b.entries.len()
        && a.entries.iter().all(|(kind, mark)| {
            b.get(kind)
                .is_some_and(|other| attrs_equal(&mark.attrs, &other.attrs))
        })
}

/// `collectMarkSpanTexts`: for each node, the whole text of the run of each mark it is in (a
/// delimiter can depend on the run, not just the node).
fn collect_mark_span_texts(nodes: &[Node]) -> Vec<BTreeMap<String, String>> {
    struct Run {
        mark_type: String,
        indexes: Vec<usize>,
        text: String,
    }
    let mut spans: Vec<BTreeMap<String, String>> = nodes.iter().map(|_| BTreeMap::new()).collect();
    let mut open_runs: Vec<Run> = vec![];

    fn flush(spans: &mut [BTreeMap<String, String>], run: &Run) {
        for index in &run.indexes {
            if let Some(span) = spans.get_mut(*index) {
                span.insert(run.mark_type.clone(), run.text.clone());
            }
        }
    }

    for (index, node) in nodes.iter().enumerate() {
        if node.kind != "text" {
            for run in std::mem::take(&mut open_runs) {
                flush(&mut spans, &run);
            }
            continue;
        }
        let mark_types: Vec<&str> = node.marks.iter().map(|m| m.kind.as_str()).collect();
        let (keep, done): (Vec<Run>, Vec<Run>) = std::mem::take(&mut open_runs)
            .into_iter()
            .partition(|run| mark_types.contains(&run.mark_type.as_str()));
        open_runs = keep;
        for run in done {
            flush(&mut spans, &run);
        }
        for mark_type in &mark_types {
            let text = node.text.as_deref().unwrap_or("");
            match open_runs.iter_mut().find(|r| r.mark_type == *mark_type) {
                Some(run) => {
                    // (A mark listed twice on one node adds its text twice, as JavaScript's set
                    // of types is walked once but a run is only extended per type.)
                    if run.indexes.last() != Some(&index) {
                        run.indexes.push(index);
                        run.text.push_str(text);
                    }
                }
                None => open_runs.push(Run {
                    mark_type: (*mark_type).to_owned(),
                    indexes: vec![index],
                    text: text.to_owned(),
                }),
            }
        }
    }
    for run in open_runs {
        flush(&mut spans, &run);
    }
    spans
}

/// The text of a mark's run at a node, if the node is in one (`markSpanTexts[i]?.get(type)`).
fn span_text<'a>(
    spans: &'a [BTreeMap<String, String>],
    node_index: Option<usize>,
    mark_type: &str,
) -> Option<&'a str> {
    spans
        .get(node_index?)
        .and_then(|span| span.get(mark_type))
        .map(String::as_str)
}

/// `findMarksToClose` (`@tiptap/markdown` utils): the marks of this node the next one does not
/// continue (same type and attributes).
fn find_marks_to_close<'a>(
    current: &OrderedMap<'a, &'a Mark>,
    next: Option<&Node>,
) -> Vec<&'a str> {
    current
        .entries
        .iter()
        .filter(|(kind, mark)| match next {
            None => true,
            Some(next) => !next
                .marks
                .iter()
                .any(|m| m.kind == *kind && attrs_equal(&m.attrs, &mark.attrs)),
        })
        .map(|(kind, _)| *kind)
        .collect()
}

/// `findMarksToOpen`: the marks of this node that are not open yet (or open with other attributes).
fn find_marks_to_open<'a>(
    active: &OrderedMap<'a, &'a Mark>,
    current: &OrderedMap<'a, &'a Mark>,
) -> Vec<(&'a str, &'a Mark)> {
    current
        .entries
        .iter()
        .filter(|(kind, mark)| {
            active
                .get(kind)
                .is_none_or(|open| !attrs_equal(&open.attrs, &mark.attrs))
        })
        .map(|(kind, mark)| (*kind, *mark))
        .collect()
}

/// `findMarksToCloseAtEnd`: the marks still open after this node that the next one does not
/// continue, innermost first.
fn find_marks_to_close_at_end<'a>(
    active: &OrderedMap<'a, &'a Mark>,
    current: &OrderedMap<'a, &'a Mark>,
    next: Option<&Node>,
) -> Vec<&'a str> {
    let Some(next) = next else {
        return active.keys().into_iter().rev().collect();
    };
    if next.marks.is_empty() {
        return active.keys().into_iter().rev().collect();
    }
    let mut next_marks = OrderedMap::new();
    for mark in &next.marks {
        next_marks.set(mark.kind.as_str(), mark);
    }
    if mark_sets_equal(current, &next_marks) {
        return vec![];
    }
    active
        .entries
        .iter()
        .rev()
        .filter(|(kind, open)| {
            !next
                .marks
                .iter()
                .any(|m| m.kind == *kind && attrs_equal(&m.attrs, &open.attrs))
        })
        .map(|(kind, _)| *kind)
        .collect()
}

/// `closeMarksBeforeNode`: the closing of every open mark (innermost first), before a node that is
/// not text; none is open after it.
fn close_marks_before_node(
    active: &mut OrderedMap<'_, &Mark>,
    modes: &OrderedMap<'_, Mode>,
    spans: &[BTreeMap<String, String>],
    previous_index: Option<usize>,
) -> String {
    let mut before = String::new();
    for (kind, mark) in active.entries.iter().rev() {
        let close = get_mark_closing(
            kind,
            mark,
            modes.get(kind).copied().unwrap_or(Mode::Markdown),
            span_text(spans, previous_index, kind),
        );
        if !close.is_empty() {
            before = close + &before;
        }
    }
    active.clear();
    before
}

/// `MarkdownManager.getMarksToOpenForSerialization`: the marks that open at this node, innermost
/// first: those that end here inside those that go on, the ones registered first outermost.
fn get_marks_to_open_for_serialization<'a>(
    active: &OrderedMap<'a, &'a Mark>,
    current: &OrderedMap<'a, &'a Mark>,
    next: Option<&Node>,
) -> Vec<(&'a str, &'a Mark)> {
    let to_open = find_marks_to_open(active, current);
    if to_open.len() <= 1 {
        return to_open;
    }
    let continues = |kind: &str, mark: &Mark| {
        next.is_some_and(|n| {
            n.marks
                .iter()
                .any(|m| m.kind == kind && attrs_equal(&m.attrs, &mark.attrs))
        })
    };
    let inner_first = |a: &(&str, &Mark), b: &(&str, &Mark)| -> Ordering {
        mark_rank(b.0)
            .cmp(&mark_rank(a.0))
            .then_with(|| a.0.cmp(b.0))
    };
    let (mut continuing, mut ending): (Vec<_>, Vec<_>) = to_open
        .into_iter()
        .partition(|(kind, mark)| continues(kind, mark));
    ending.sort_by(inner_first);
    continuing.sort_by(inner_first);
    ending.extend(continuing);
    ending
}

/// `MarkdownManager.extensionRanks` for the schema's marks: the link (priority 1000) first, then
/// StarterKit's order. Marks the schema doesn't have sort innermost.
fn mark_rank(mark_type: &str) -> u64 {
    match mark_type {
        "link" => 0,
        "bold" => 1,
        "code" => 2,
        "italic" => 3,
        "strike" => 4,
        _ => u64::MAX,
    }
}

/// `MarkdownManager.renderNodesWithMarkBoundaries`: the nodes one after the other, each text
/// with the delimiters of the marks that begin and end at it.
fn render_nodes_with_mark_boundaries(
    nodes: &[Node],
    parent: Option<&Node>,
    separator: &str,
    level: usize,
) -> String {
    let nodes = &loosen_marks(nodes);
    let mut result: Vec<String> = vec![];
    let mut active: OrderedMap<'_, &Mark> = OrderedMap::new();
    let mut reopen_with_html: Vec<&str> = vec![];
    let mut modes: OrderedMap<'_, Mode> = OrderedMap::new();
    let spans = collect_mark_span_texts(nodes);

    for (i, node) in nodes.iter().enumerate() {
        let next = nodes.get(i + 1);
        if node.kind.is_empty() {
            continue;
        }
        if node.kind == "text" {
            let piece = render_text_with_marks(
                node,
                next,
                parent,
                i,
                &spans,
                &mut active,
                &mut modes,
                &mut reopen_with_html,
            );
            result.push(piece);
        } else {
            let piece =
                render_node_between_marks(node, parent, i, level, &spans, &mut active, &mut modes);
            result.push(piece);
        }
    }

    if separator.is_empty() {
        escape_exclamation_before_links(&mut result);
    }
    result.join(separator)
}

/// The end of `renderNodesWithMarkBoundaries`: a literal `!` directly before a link would be read
/// as a picture, so it gets a backslash.
fn escape_exclamation_before_links(result: &mut [String]) {
    let mut previous: Option<usize> = None;
    for i in 0..result.len() {
        if result.get(i).is_none_or(String::is_empty) {
            continue;
        }
        let starts_link = result.get(i).is_some_and(|p| p.starts_with('['));
        if let Some(prev) = previous.filter(|_| starts_link)
            && let Some(piece) = result.get_mut(prev)
            && let Some(before) = piece.strip_suffix('!')
        {
            let backslashes = before.chars().rev().take_while(|c| *c == '\\').count();
            if backslashes % 2 == 0 {
                *piece = format!("{before}\\!");
            }
        }
        previous = Some(i);
    }
}

/// `[\p{P}\p{S}]`, as near as it gets without Unicode's tables: what's no letter, number, space,
/// control or mark (an accent, and what makes a heart red).
fn is_sign(c: char) -> bool {
    let mark = matches!(
        c,
        '\u{300}'..='\u{36f}' | '\u{200b}'..='\u{200f}' | '\u{2060}'..='\u{206f}' | '\u{20d0}'..='\u{20f0}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}' | '\u{e000}'..='\u{f8ff}' | '\u{e0000}'..='\u{e007f}'
    );
    !(mark || c.is_alphanumeric() || c.is_whitespace() || c.is_control())
}

fn has_mark(node: &Node, kind: &str) -> bool {
    node.kind == "text" && node.marks.iter().any(|m| m.kind == kind)
}

/// `loosenMarks`: Markdown reads `**Note:**this` as text: a mark can't have a sign on its inside
/// and a letter on its outside. Such signs are written next to the mark: `**Note**:this`.
fn loosen_marks(nodes: &[Node]) -> Vec<Node> {
    let mut kinds: Vec<&str> = vec![];
    for mark in nodes
        .iter()
        .filter(|n| n.kind == "text")
        .flat_map(|n| &n.marks)
    {
        if !matches!(mark.kind.as_str(), "code" | "link") && !kinds.contains(&mark.kind.as_str()) {
            kinds.push(&mark.kind);
        }
    }
    kinds
        .iter()
        .fold(nodes.iter().map(without_stars).collect(), |nodes, kind| {
            loosen(&nodes, kind)
        })
}

/// `withoutStars`: a bare address keeps its `*` as it is, which would end a bold or italic around it.
fn without_stars(node: &Node) -> Node {
    let text = node.text.as_deref().unwrap_or("");
    let starred = text.split(is_js_space).any(|word| {
        address_start(word)
            .and_then(|from| word.get(from..))
            .and_then(|address| address.split_once('*'))
            .is_some_and(|(_, after)| !after.is_empty())
    });
    let mut node = node.clone();
    if starred && !has_mark(&node, "code") && !has_mark(&node, "link") {
        node.marks
            .retain(|m| m.kind != "bold" && m.kind != "italic");
    }
    node
}

fn without_mark(node: &Node, kind: &str, text: &str) -> Node {
    let mut out = node.clone();
    out.marks.retain(|m| m.kind != kind);
    out.text = Some(text.to_owned());
    out
}

fn with_text(node: &Node, text: &str) -> Node {
    let mut out = node.clone();
    out.text = Some(text.to_owned());
    out
}

/// `letterNextTo`: whether a letter is next to a mark. (Code and a picture end with a sign, a link
/// does unless the mark is inside it.)
fn letter_next_to(node: Option<&Node>, inside: &Node, last: bool) -> bool {
    let Some(node) = node.filter(|n| n.kind == "text" && !has_mark(n, "code")) else {
        return false;
    };
    if has_mark(node, "link") && !has_mark(inside, "link") {
        return false;
    }
    let mut chars = node.text.as_deref().unwrap_or("").chars();
    if last {
        chars.next_back()
    } else {
        chars.next()
    }
    .is_some_and(|c| !is_js_space(c) && !is_sign(c))
}

fn loosen(nodes: &[Node], kind: &str) -> Vec<Node> {
    let mut out: Vec<Node> = vec![];
    let mut rest = nodes;
    while let Some(first) = rest.first() {
        let len = rest.iter().take_while(|n| has_mark(n, kind)).count();
        if len == 0 {
            out.push(first.clone());
            rest = rest.get(1..).unwrap_or_default();
            continue;
        }
        let (run, others) = rest.split_at_checked(len).unwrap_or((rest, &[]));
        let mut run = run.to_vec();
        // (A link around all of it is outside the mark.)
        let link_inside = !run.iter().all(|n| has_mark(n, "link"));
        let in_outer_link =
            |node: Option<&Node>| link_inside || node.is_some_and(|n| has_mark(n, "link"));
        let before = out.last();
        if in_outer_link(before) && letter_next_to(before, first, true) {
            loosen_side(&mut run, kind, link_inside, false);
        }
        let after = others.first();
        if in_outer_link(after)
            && run
                .last()
                .is_some_and(|last| has_mark(last, kind) && letter_next_to(after, last, false))
        {
            loosen_side(&mut run, kind, link_inside, true);
        }
        out.append(&mut run);
        rest = others;
    }
    out
}

/// The signs at one end of a mark's texts taken out of it.
fn loosen_side(run: &mut Vec<Node>, kind: &str, link_inside: bool, at_end: bool) {
    let index = if at_end {
        run.len().saturating_sub(1)
    } else {
        0
    };
    let Some(node) = run.get(index).cloned() else {
        return;
    };
    let text = node.text.as_deref().unwrap_or("");
    let linked = has_mark(&node, "link");
    if has_mark(&node, "code") || (link_inside && linked) {
        // (The link goes whole.)
        let same = |n: &Node| linked && has_mark(n, "link") && has_mark(n, kind);
        let len = if at_end {
            run.iter().rev().take_while(|n| same(n)).count()
        } else {
            run.iter().take_while(|n| same(n)).count()
        }
        .max(1);
        let from = if at_end { run.len() - len } else { 0 };
        for n in run.iter_mut().skip(from).take(len) {
            n.marks.retain(|m| m.kind != kind);
        }
        return;
    }
    let inner = if at_end {
        text.trim_end_matches(is_sign)
    } else {
        text.trim_start_matches(is_sign)
    };
    if inner.len() == text.len() {
        return;
    }
    let signs = if at_end {
        text.get(inner.len()..)
    } else {
        text.get(..text.len() - inner.len())
    };
    let mut parts = vec![without_mark(&node, kind, signs.unwrap_or_default())];
    if !inner.is_empty() {
        parts.insert(usize::from(!at_end), with_text(&node, inner));
    }
    run.splice(index..=index, parts);
}

/// The non-text branch of `renderNodesWithMarkBoundaries`: the open marks are closed before the
/// node, and the ones it carries itself are opened again after it (not after a hard break).
fn render_node_between_marks<'a>(
    node: &'a Node,
    parent: Option<&Node>,
    i: usize,
    level: usize,
    spans: &[BTreeMap<String, String>],
    active: &mut OrderedMap<'a, &'a Mark>,
    modes: &mut OrderedMap<'a, Mode>,
) -> String {
    let mut to_reopen: OrderedMap<'_, &Mark> = OrderedMap::new();
    let mut reopen_modes: OrderedMap<'_, Mode> = OrderedMap::new();
    for (kind, mark) in &active.entries {
        if node.marks.iter().any(|m| m.kind == *kind) {
            to_reopen.set(kind, mark);
            reopen_modes.set(kind, modes.get(kind).copied().unwrap_or(Mode::Markdown));
        }
    }
    let before = close_marks_before_node(active, modes, spans, i.checked_sub(1));
    modes.clear();

    let content = render_node_to_markdown(node, parent, i, level);

    let mut after = String::new();
    if node.kind != "hardBreak" {
        // `reopenMarksAfterNode`
        for (kind, mark) in &to_reopen.entries {
            let mode = reopen_modes.get(kind).copied().unwrap_or(Mode::Markdown);
            modes.set(kind, mode);
            after.push_str(&get_mark_opening(
                kind,
                mark,
                mode,
                span_text(spans, Some(i + 1), kind),
            ));
            active.set(kind, mark);
        }
    }
    format!("{before}{content}{after}")
}

/// The text branch of `renderNodesWithMarkBoundaries`: one text with its marks opened and closed
/// around it, whitespace moved outside the delimiters.
#[expect(
    clippy::too_many_arguments,
    reason = "the state of renderNodesWithMarkBoundaries, shared with the non-text branch"
)]
fn render_text_with_marks<'a>(
    node: &'a Node,
    next: Option<&Node>,
    parent: Option<&Node>,
    i: usize,
    spans: &[BTreeMap<String, String>],
    active: &mut OrderedMap<'a, &'a Mark>,
    modes: &mut OrderedMap<'a, Mode>,
    reopen_with_html: &mut Vec<&'a str>,
) -> String {
    let mut text = encode_text_for_markdown(node.text.as_deref().unwrap_or(""), node, parent);
    let mut current = marks_map(node);

    let mut to_open = get_marks_to_open_for_serialization(active, &current, next);
    let mut to_close = find_marks_to_close(&current, next);

    // Whitespace-only text has nothing to wrap; drop marks that open and close here.
    let whitespace_only = !text.is_empty() && js_trim(&text).is_empty();
    if whitespace_only && !current.is_empty() {
        let transient: Vec<&str> = to_close
            .iter()
            .copied()
            .filter(|t| !active.has(t))
            .collect();
        if !transient.is_empty() {
            current
                .entries
                .retain(|(kind, _)| !transient.contains(kind));
            to_open = get_marks_to_open_for_serialization(active, &current, next);
            to_close = find_marks_to_close(&current, next);
        }
    }

    // An open mark that ends here while another one opens: the old one closes after the new one.
    let active_closing_here: Vec<&str> =
        to_close.iter().copied().filter(|t| active.has(t)).collect();
    let crossed = !active_closing_here.is_empty() && !to_open.is_empty();

    let mut middle_trailing = String::new();
    if !to_close.is_empty() && !crossed {
        let (body, trailing) = split_trailing_whitespace(&text);
        middle_trailing = trailing.to_owned();
        text = body.to_owned();
    }

    if !crossed {
        for kind in to_close.iter().rev() {
            if !active.has(kind) {
                continue;
            }
            if let Some(mark) = current.get(kind) {
                let mode = modes.get(kind).copied().unwrap_or(Mode::Markdown);
                text.push_str(&get_mark_closing(
                    kind,
                    mark,
                    mode,
                    span_text(spans, Some(i), kind),
                ));
            }
            active.delete(kind);
            modes.delete(kind);
        }
    }

    let mut leading_whitespace = String::new();
    if !to_open.is_empty() {
        let (leading, rest) = split_leading_whitespace(&text);
        leading_whitespace = leading.to_owned();
        text = rest.to_owned();
    }

    for (kind, mark) in &to_open {
        let mode = if reopen_with_html.contains(kind) {
            Mode::Html
        } else {
            Mode::Markdown
        };
        let opening = get_mark_opening(kind, mark, mode, span_text(spans, Some(i), kind));
        if !opening.is_empty() {
            text = opening + &text;
        }
        modes.set(kind, mode);
        reopen_with_html.retain(|t| t != kind);
    }

    if !crossed {
        for (kind, mark) in to_open.iter().rev() {
            active.set(kind, mark);
        }
    }

    text = leading_whitespace + &text;

    let to_close_at_end: Vec<&str> = if crossed {
        let next_has = |kind: &str| next.is_some_and(|n| n.marks.iter().any(|m| m.kind == kind));
        for (kind, _) in &to_open {
            if next_has(kind) && html_reopen_tags(kind).is_some() {
                reopen_with_html.push(kind);
            }
        }
        // The mark opened last (innermost) closes first.
        let active_keys = active.keys();
        let position = |kind: &str| active_keys.iter().position(|k| *k == kind);
        let mut closing_lifo = active_closing_here;
        closing_lifo.sort_by_key(|a| std::cmp::Reverse(position(a)));
        to_open
            .iter()
            .map(|(kind, _)| *kind)
            .chain(closing_lifo)
            .collect()
    } else {
        find_marks_to_close_at_end(active, &current, next)
    };

    let mut trailing_whitespace = String::new();
    if !to_close_at_end.is_empty() {
        let (body, trailing) = split_trailing_whitespace(&text);
        trailing_whitespace = trailing.to_owned();
        text = body.to_owned();
    }

    for kind in &to_close_at_end {
        let mark = active.get(kind).or_else(|| current.get(kind)).copied();
        if let Some(mark) = mark {
            let mode = modes.get(kind).copied().unwrap_or(Mode::Markdown);
            text.push_str(&get_mark_closing(
                kind,
                mark,
                mode,
                span_text(spans, Some(i), kind),
            ));
        }
        active.delete(kind);
        modes.delete(kind);
    }

    text.push_str(&trailing_whitespace);
    text.push_str(&middle_trailing);
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A list numbered from the ends of the range, or as a huge numeral, is written without
    /// overflowing or growing (only a document made by hand has one).
    #[test]
    fn numbers_lists_from_any_start() {
        for (start, kind) in [
            (i64::MAX, "1"),
            (i64::MIN, "1"),
            (i64::MAX, "i"),
            (i64::MIN, "a"),
        ] {
            let item = Node::new("listItem").with_content(vec![
                Node::new("paragraph").with_content(vec![Node::text("x", vec![])]),
            ]);
            let list = Node::new("orderedList")
                .with_attr("start", json!(start))
                .with_attr("type", json!(kind))
                .with_content(vec![item.clone(), item]);
            let out = serialize(&Node::new("doc").with_content(vec![list]));
            assert!(out.len() < 200, "{out}");
        }
    }
}
