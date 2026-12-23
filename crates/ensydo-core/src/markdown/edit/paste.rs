//! Pasting (`markdown-schema.ts`'s `MarkdownPaste`, ProseMirror's plain text paste and
//! `replaceSelection`): Markdown-looking text comes in as the blocks it says, other text line by
//! line, text into a code block as it is. A plain text that is a numbered list is the exception
//! (`@tiptap/extension-list`'s own paste handler): a list put where `replaceSelectionWith` puts a
//! block, nothing of it read as Markdown.

use super::super::serialize::is_js_space;
use super::super::{Mark, Node, parse};
use super::rules::link_word;
use super::tree::{self, copy_with, node_at, paragraph};
use super::{Ed, inline, is_textblock};
use serde_json::Value;

/// The attribute that marks a pasted table while it is put in (never left in the document).
const PASTED: &str = "\u{0}pasted";

/// The path of the table marked [`PASTED`].
fn find_marked(node: &Node, path: &mut Vec<usize>) -> Option<Vec<usize>> {
    if node.attrs.contains_key(PASTED) {
        return Some(path.clone());
    }
    for (i, child) in node.content.iter().enumerate() {
        path.push(i);
        if let Some(found) = find_marked(child, path) {
            return Some(found);
        }
        path.pop();
    }
    None
}

/// `looksLikeMarkdown` (`markdown-schema.ts`): something only Markdown would have at a line's
/// start, a table, a link, bold or inline code.
pub(super) fn looks_like_markdown(text: &str) -> bool {
    // JavaScript's lines (`.` and `^` with `/m` end at these four); a table's rows are told by
    // a `\n` between them.
    let mut lines: Vec<(&str, bool)> = Vec::new();
    let mut start = 0;
    for (i, c) in text.char_indices() {
        if matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
            lines.push((text.get(start..i).unwrap_or_default(), c == '\n'));
            start = i + c.len_utf8();
        }
    }
    lines.push((text.get(start..).unwrap_or_default(), false));
    lines.iter().any(|(l, _)| block_start(l))
        || lines
            .windows(2)
            .any(|w| matches!(w, [(a, true), (b, _)] if table_head(a) && table_delimiter(b)))
        || has_link(text)
        || lines.iter().any(|(l, _)| has_bold(l))
        || has_code(text)
}

/// A line's start: up to 3 spaces, then a heading, a list item, a quote or a code fence.
fn block_start(line: &str) -> bool {
    let spaces = line.chars().take(3).take_while(|&c| c == ' ').count();
    let rest: Vec<char> = line.chars().skip(spaces).collect();
    let non_space = |c: Option<&char>| c.is_some_and(|&c| !is_js_space(c));
    let hashes = rest.iter().take(6).take_while(|&&c| c == '#').count();
    if hashes > 0 && rest.get(hashes) == Some(&' ') && non_space(rest.get(hashes + 1)) {
        return true;
    }
    if matches!(rest.first(), Some('-' | '*' | '+'))
        && rest.get(1) == Some(&' ')
        && non_space(rest.get(2))
    {
        return true;
    }
    let digits = rest
        .iter()
        .take(9)
        .take_while(|c| c.is_ascii_digit())
        .count();
    if digits > 0
        && matches!(rest.get(digits), Some('.' | ')'))
        && rest.get(digits + 1) == Some(&' ')
        && non_space(rest.get(digits + 2))
    {
        return true;
    }
    if rest.first() == Some(&'>') {
        let next = if rest.get(1) == Some(&' ') { 2 } else { 1 };
        if non_space(rest.get(next)) || non_space(rest.get(1)) {
            return true;
        }
    }
    let fence = |c: char| rest.len() >= 3 && rest.iter().take(3).all(|&x| x == c);
    fence('`') || fence('~')
}

/// A table's head row: `|` … `|`.
fn table_head(line: &str) -> bool {
    let line = line.trim_start_matches(' ');
    let kept = line.chars().count();
    let spaces = line.len();
    let _ = (kept, spaces);
    let trimmed = line.trim_end_matches([' ', '\t']);
    trimmed.chars().count() >= 2 && trimmed.starts_with('|') && trimmed.ends_with('|')
}

/// A table's delimiter row: `| --- | :-: |`.
fn table_delimiter(line: &str) -> bool {
    let lead = line.chars().take_while(|&c| c == ' ').count().min(3);
    let rest: String = line.chars().skip(lead).collect();
    let rest = rest.strip_prefix('|').unwrap_or(&rest);
    let rest = rest.trim_end_matches([' ', '\t']);
    let rest = rest.strip_suffix('|').unwrap_or(rest);
    let mut cells = 0;
    for cell in rest.split('|') {
        let cell = cell.trim_matches([' ', '\t']);
        let cell = cell.strip_prefix(':').unwrap_or(cell);
        let cell = cell.strip_suffix(':').unwrap_or(cell);
        if cell.is_empty() || !cell.chars().all(|c| c == '-') {
            return false;
        }
        cells += 1;
    }
    cells > 0
}

/// `!?\[[^[\]\n]+\]\([^()\s]+\)`.
fn has_link(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    (0..chars.len()).any(|i| {
        if chars.get(i) != Some(&'[') {
            return false;
        }
        let mut k = i + 1;
        while chars
            .get(k)
            .is_some_and(|&c| !matches!(c, '[' | ']' | '\n'))
        {
            k += 1;
        }
        if k == i + 1 || chars.get(k) != Some(&']') || chars.get(k + 1) != Some(&'(') {
            return false;
        }
        let mut j = k + 2;
        while chars
            .get(j)
            .is_some_and(|&c| !matches!(c, '(' | ')') && !is_js_space(c))
        {
            j += 1;
        }
        j > k + 2 && chars.get(j) == Some(&')')
    })
}

/// `(\*\*|__)\S(.*?\S)?\1` within a line: an opener followed by a non-space, and later the same
/// delimiter after a non-space (one pass: the first opener leaves the most room).
fn has_bold(line: &str) -> bool {
    let chars: Vec<char> = line.chars().collect();
    let at = |i: usize, d: char| chars.get(i) == Some(&d) && chars.get(i + 1) == Some(&d);
    ['*', '_'].into_iter().any(|d| {
        let mut opener: Option<usize> = None;
        (0..chars.len()).any(|j| {
            if let Some(o) = opener
                && j >= o + 3
                && at(j, d)
                && chars.get(j - 1).is_some_and(|&c| !is_js_space(c))
            {
                return true;
            }
            if opener.is_none() && at(j, d) && chars.get(j + 2).is_some_and(|&c| !is_js_space(c)) {
                opener = Some(j);
            }
            false
        })
    })
}

/// `` `[^`\n]+` ``.
fn has_code(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    (0..chars.len()).any(|i| {
        if chars.get(i) != Some(&'`') {
            return false;
        }
        let mut k = i + 1;
        while chars.get(k).is_some_and(|&c| !matches!(c, '`' | '\n')) {
            k += 1;
        }
        k > i + 1 && chars.get(k) == Some(&'`')
    })
}

/// Whether a node holds a node of the kind.
fn contains(node: &Node, kind: &str) -> bool {
    node.kind == kind || node.content.iter().any(|c| contains(c, kind))
}

/// The lines of a plain text paste: split at every run of line breaks.
fn lines(text: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut chars = text.chars().peekable();
    let mut in_break = false;
    while let Some(c) = chars.next() {
        if c == '\r' || c == '\n' {
            if !in_break {
                out.push(String::new());
            }
            in_break = true;
            let _ = chars.peek();
        } else {
            in_break = false;
            if let Some(last) = out.last_mut() {
                last.push(c);
            }
        }
    }
    out
}

/// The pieces of a text, each with whether `d` repeated `n` times (`**`, `*`, `~~`, `_`) wraps it
/// as the mark paste rules read it (`(?:^|\s)(d{n}(?!\s+d{n})([^d]+)d{n}(?!\s+d{n}))`, the
/// code rule's `` `x` `` after anything but a backtick).
fn scan_marks(text: &str, d: char, n: usize) -> Vec<(String, bool)> {
    let chars: Vec<char> = text.chars().collect();
    let run = |at: usize| (0..n).all(|k| chars.get(at + k) == Some(&d));
    let code = d == '`';
    let mut out: Vec<(String, bool)> = Vec::new();
    let (mut done, mut i) = (0, 0);
    while i < chars.len() {
        let opens = run(i)
            && if code {
                i == 0 || chars.get(i - 1) != Some(&'`')
            } else {
                i == 0 || chars.get(i - 1).is_some_and(|&c| super::rules::is_space(c))
            };
        let found = opens
            .then(|| {
                let s = i + n;
                let mut e = s;
                while chars.get(e).is_some_and(|&c| c != d) {
                    e += 1;
                }
                let content = chars.get(s..e)?;
                let spaces = chars
                    .get(e + n..)
                    .unwrap_or_default()
                    .iter()
                    .take_while(|&&c| super::rules::is_space(c))
                    .count();
                let after = e + n + spaces;
                let followed = spaces > 0 && run(after);
                let blank = content.iter().all(|&c| super::rules::is_space(c));
                (run(e)
                    && !content.is_empty()
                    && (code || !blank)
                    && if code {
                        chars.get(e + 1) != Some(&'`')
                    } else {
                        !followed
                    })
                .then_some((s, e))
            })
            .flatten();
        if let Some((s, e)) = found {
            let before: String = chars.get(done..i).unwrap_or_default().iter().collect();
            if !before.is_empty() {
                out.push((before, false));
            }
            out.push((chars.get(s..e).unwrap_or_default().iter().collect(), true));
            done = e + n;
            i = done;
        } else {
            i += 1;
        }
    }
    let rest: String = chars.get(done..).unwrap_or_default().iter().collect();
    if !rest.is_empty() {
        out.push((rest, false));
    }
    out
}

/// A line as inline content: what the mark paste rules mark, the web addresses linked.
fn line_content(line: &str, marks: &[Mark]) -> Vec<Node> {
    let mut pieces: Vec<(String, Vec<Mark>)> = vec![(line.to_owned(), marks.to_vec())];
    for (d, n, kind) in [
        ('*', 2, "bold"),
        ('_', 2, "bold"),
        ('`', 1, "code"),
        ('*', 1, "italic"),
        ('_', 1, "italic"),
        ('~', 2, "strike"),
    ] {
        let mark = Mark::new(kind);
        pieces = pieces
            .into_iter()
            .flat_map(|(text, ms)| {
                scan_marks(&text, d, n)
                    .into_iter()
                    .map(|(t, marked)| {
                        let m = if marked {
                            inline::add_mark(&ms, &mark)
                        } else {
                            ms.clone()
                        };
                        (t, m)
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
    }
    inline::normalize(
        pieces
            .iter()
            .flat_map(|(text, ms)| linked(text, ms))
            .collect(),
    )
}

/// A text with the web addresses in it linked (the link's paste rule).
fn linked(line: &str, marks: &[Mark]) -> Vec<Node> {
    let chars: Vec<char> = line.chars().collect();
    let mut out = Vec::new();
    let mut plain = String::new();
    let mut i = 0;
    while i < chars.len() {
        let Some(&c) = chars.get(i) else { break };
        if super::rules::is_space(c) {
            plain.push(c);
            i += 1;
            continue;
        }
        let start = i;
        while chars.get(i).is_some_and(|&c| !super::rules::is_space(c)) {
            i += 1;
        }
        let mut word: Vec<char> = chars.get(start..i).unwrap_or_default().to_vec();
        let mut tail = String::new();
        while word
            .last()
            .is_some_and(|c| matches!(c, '.' | ',' | ';' | ':' | '!' | '?' | '\'' | '"'))
        {
            if let Some(c) = word.pop() {
                tail.insert(0, c);
            }
        }
        if let Some((a, b, href)) = link_word(&word) {
            let head: String = word.get(..a).unwrap_or_default().iter().collect();
            let url: String = word.get(a..b).unwrap_or_default().iter().collect();
            let rest: String = word.get(b..).unwrap_or_default().iter().collect();
            plain.push_str(&head);
            if !plain.is_empty() {
                out.push(Node::text(&std::mem::take(&mut plain), marks.to_vec()));
            }
            let mut link = Mark::new("link");
            link.attrs.insert("href".to_owned(), Value::from(href));
            link.attrs.insert("title".to_owned(), Value::Null);
            out.push(Node::text(&url, inline::add_mark(marks, &link)));
            plain.push_str(&rest);
            plain.push_str(&tail);
        } else {
            plain.extend(word);
            plain.push_str(&tail);
        }
    }
    if !plain.is_empty() {
        out.push(Node::text(&plain, marks.to_vec()));
    }
    inline::normalize(out)
}

/// `parsePlainTextOrderedListPaste` (`@tiptap/extension-list`) for numbered lines: every non-blank
/// line is `1.` or `1)` and text, the numbers count up by one from the first. (Lists with letters
/// or roman numerals as markers are the web's, here left to the other paste.)
fn plain_ordered_list(text: &str) -> Option<Node> {
    let mut items = Vec::new();
    let mut first = 0u64;
    for line in text.split('\n') {
        let line = line.trim_matches(is_js_space);
        if line.is_empty() {
            continue;
        }
        let digits: String = line.chars().take_while(char::is_ascii_digit).collect();
        let rest = line.get(digits.len()..)?;
        let rest = rest.strip_prefix(['.', ')'])?;
        let content = rest.trim_start_matches(is_js_space);
        if digits.is_empty()
            || content.len() == rest.len()
            || content.is_empty()
            || content.contains(['\r', '\u{2028}', '\u{2029}'])
        {
            return None;
        }
        let n: u64 = digits.parse().ok()?;
        if items.is_empty() {
            first = n;
        }
        if first < 1 || digits != n.to_string() || n != first + u64::try_from(items.len()).ok()? {
            return None;
        }
        let mut item = Node::new("listItem");
        item.content = vec![copy_with(
            &paragraph(),
            vec![Node::text(content, Vec::new())],
        )];
        items.push(item);
    }
    let mut list = Node::new("orderedList");
    if first != 1 {
        list.attrs.insert("start".to_owned(), Value::from(first));
    }
    list.content = items;
    (!list.content.is_empty()).then_some(list)
}

/// Whether what a pasted node holds goes into a node of this kind as well (ProseMirror fits by
/// content, so the items of a bulleted list go into a numbered one).
fn fits_as(kind: &str, pasted: &str) -> bool {
    kind == pasted
        || matches!(
            (kind, pasted),
            ("bulletList" | "orderedList", "bulletList" | "orderedList")
        )
}

/// `canReplaceWith(index, index, block)` of the nodes that hold blocks.
fn accepts_block(container: &str, index: usize) -> bool {
    match container {
        "doc" | "blockquote" | "tableCell" | "tableHeader" => true,
        "listItem" | "taskItem" => index > 0,
        _ => false,
    }
}

/// What `replaceRange` decides for a slice.
#[derive(PartialEq)]
enum Fit {
    /// The nodes it names are replaced by the slice's blocks.
    Replace,
    /// The first textblock's text joins the empty textblock.
    Merge,
    /// Something this port does not follow.
    Other,
}

/// Nodes that stop how far `maxOpen` opens a slice (`isolating`).
fn is_isolating(kind: &str) -> bool {
    matches!(kind, "table" | "tableCell" | "tableHeader" | "tableRow")
}

/// `canReplaceWith(index, index, insert)` of a node of this kind.
fn can_hold(container: &str, index: usize, insert: &str) -> bool {
    let block = matches!(
        insert,
        "paragraph"
            | "heading"
            | "blockquote"
            | "bulletList"
            | "orderedList"
            | "taskList"
            | "codeBlock"
            | "horizontalRule"
            | "table"
    );
    match container {
        "doc" | "blockquote" | "tableCell" | "tableHeader" => block,
        "listItem" | "taskItem" => {
            if index == 0 {
                insert == "paragraph"
            } else {
                block
            }
        }
        "bulletList" | "orderedList" => insert == "listItem",
        "taskList" => insert == "taskItem",
        _ => false,
    }
}

/// Whether ProseMirror's `replaceRange` stops looking for a place outside the node (`defining`,
/// `isolating`).
fn defining(kind: &str) -> bool {
    matches!(
        kind,
        "listItem"
            | "taskItem"
            | "blockquote"
            | "heading"
            | "codeBlock"
            | "tableCell"
            | "tableHeader"
    )
}

/// The first textblock in a node, in document order.
fn first_textblock(node: &Node, mut path: Vec<usize>) -> Option<Vec<usize>> {
    if is_textblock(&node.kind) {
        return Some(path);
    }
    for (i, child) in node.content.iter().enumerate() {
        path.push(i);
        if let Some(found) = first_textblock(child, path.clone()) {
            return Some(found);
        }
        path.pop();
    }
    None
}

/// The first textblock after a node (the caret `Selection.near(…, 1)` looks for after an insert).
pub(super) fn textblock_after(doc: &Node, node_path: &[usize]) -> Option<Vec<usize>> {
    let mut path = node_path.to_vec();
    while let Some(i) = path.pop() {
        let parent = node_at(doc, &path)?;
        for (j, sibling) in parent.content.iter().enumerate().skip(i + 1) {
            let mut p = path.clone();
            p.push(j);
            if let Some(found) = first_textblock(sibling, p) {
                return Some(found);
            }
        }
    }
    None
}

/// The first textblock down the first children of a node: the nodes around it (each with the
/// children after the one on the way) outermost first, and the textblock.
/// A node on the way to a textblock, with the children that follow the one on the way.
type Shell = (Node, Vec<Node>);

fn split_first_leaf(node: Node) -> Option<(Vec<Shell>, Node)> {
    if is_textblock(&node.kind) {
        return Some((Vec::new(), node));
    }
    let mut kids = node.content.clone();
    if kids.is_empty() {
        return None;
    }
    let first = kids.remove(0);
    let (mut shells, leaf) = split_first_leaf(first)?;
    shells.insert(0, (copy_with(&node, Vec::new()), kids));
    Some((shells, leaf))
}

/// Whether a node is one the parser counts the depth of (or holds blocks, as a table does).
fn nests(node: &Node) -> bool {
    matches!(
        node.kind.as_str(),
        "bulletList" | "orderedList" | "taskList" | "blockquote" | "table"
    )
}

/// How many of them are in each other in a node, itself too.
fn nested(node: &Node) -> usize {
    usize::from(nests(node)) + node.content.iter().map(nested).max().unwrap_or(0)
}

/// Whether a text is down the first children of a node.
fn has_leaf(node: &Node) -> bool {
    is_textblock(&node.kind) || node.kind != "table" && node.content.first().is_some_and(has_leaf)
}

/// The path of the rule or table the node at a path is or ends with: nothing after it joins its
/// text.
fn closed_end(doc: &Node, mut path: Vec<usize>) -> Option<Vec<usize>> {
    loop {
        let node = node_at(doc, &path)?;
        if matches!(node.kind.as_str(), "table" | "horizontalRule") {
            return Some(path);
        }
        path.push(node.content.len().checked_sub(1)?);
    }
}

/// The path of the last textblock down the last children of the node at a path.
fn last_leaf(doc: &Node, mut path: Vec<usize>) -> Option<Vec<usize>> {
    loop {
        let node = node_at(doc, &path)?;
        if is_textblock(&node.kind) {
            return Some(path);
        }
        path.push(node.content.len().checked_sub(1)?);
    }
}

impl Ed {
    /// Pasted text, or the table its HTML is (html.rs): in a cell its cells go over the table's
    /// from there on (`prosemirror-tables`' `insertCells`), elsewhere the table goes where a
    /// pasted table goes, its short rows then filled (`fixTables`).
    pub(super) fn paste_html(&mut self, text: &str, table: Option<Node>) {
        let Some(mut table) = table else {
            self.paste(text);
            return;
        };
        self.stored = None;
        if self.cell_depth().is_some() {
            if !self.insert_cells(&table) {
                self.paste(text);
            }
            return;
        }
        // Marked, to find it again once it is in.
        table.attrs.insert(PASTED.to_owned(), Value::Bool(true));
        self.paste_blocks(vec![table]);
        let Some(path) = find_marked(&self.doc, &mut Vec::new()) else {
            return;
        };
        let depth = path.len();
        let caret = self.path.starts_with(&path).then_some(&mut self.path);
        if let Some(table) = tree::node_at_mut(&mut self.doc, &path) {
            table.attrs.remove(PASTED);
            super::html::fill_rows(table, caret.map(|p| (p, depth)));
        }
    }

    /// Whether blocks read from HTML can go where the caret is: a table in a cell can't, nor what
    /// would nest deeper than the note's Markdown is read back.
    pub(super) fn takes_pasted(&self, blocks: &[Node]) -> bool {
        if self.cell_depth().is_some() && blocks.iter().any(|b| contains(b, "table")) {
            return false;
        }
        let around = (1..self.path.len())
            .filter_map(|k| node_at(&self.doc, self.path.get(..k)?))
            .filter(|n| nests(n))
            .count();
        let deepest = blocks.iter().map(nested).max().unwrap_or(0);
        around + deepest <= parse::MAX_DEPTH
    }

    /// Blocks read from a paste's HTML.
    pub(super) fn paste_read(&mut self, blocks: Vec<Node>) {
        self.stored = None;
        let mut blocks = blocks;
        // (Joined to a text, an item's first block needs no paragraph before it.)
        if let Some(first) = blocks.first_mut()
            && (self.offset == 0 || !has_leaf(first))
        {
            super::html_blocks::fill_all(first);
        }
        self.paste_blocks(blocks);
    }

    /// Pasted text.
    pub(super) fn paste(&mut self, text: &str) {
        self.stored = None;
        let text_lf = text.replace("\r\n", "\n").replace('\r', "\n");
        if self.in_code() {
            let at = self.offset;
            let content = inline::insert(self.content(), at, &text_lf, &[]);
            self.set_content(content);
            self.offset = at + text_lf.encode_utf16().count();
            return;
        }
        if let Some(list) = plain_ordered_list(text) {
            self.replace_selection_with(list);
            return;
        }
        let parsed = looks_like_markdown(text).then(|| parse(&text_lf).content);
        // A table alone pasted into a table's cell: its cells go over the table's from that cell on
        // (`prosemirror-tables`' `handlePaste`). With other blocks around it, its text comes in
        // line by line.
        if self.cell_depth().is_some()
            && let Some([table]) = parsed.as_deref()
            && table.kind == "table"
            && self.insert_cells(table)
        {
            return;
        }
        let parsed = parsed
            .filter(|b| self.cell_depth().is_none() || !b.iter().any(|b| contains(b, "table")));
        let blocks: Vec<Node> = if let Some(parsed) = parsed {
            parsed
        } else {
            let marks = inline::marks_at(self.content(), self.offset);
            lines(text)
                .iter()
                .map(|l| copy_with(&paragraph(), line_content(l, &marks)))
                .collect()
        };
        if !blocks.is_empty() {
            self.paste_blocks(blocks);
        }
    }

    /// `replaceSelection` of a slice opened at both ends: the first textblock's content joins the
    /// text before the caret (the nodes around it being those the caret is in, where they are of
    /// the same kind), the last one's the text after it.
    fn paste_blocks(&mut self, mut blocks: Vec<Node>) {
        let (left, right) = inline::split_at(self.content(), self.offset);
        let t_path = self.path.clone();
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return;
        };
        let has_table = blocks.first().is_some_and(|b| b.kind == "table");
        let in_item_head = self.parent_kind().ends_with("Item") && index == 0;
        let single_list = blocks.len() == 1
            && blocks.first().is_some_and(|b| {
                b.kind == "bulletList" || b.kind == "orderedList" || b.kind == "taskList"
            });
        // The caret in an empty textblock: `replaceRange` puts the blocks where they fit, in place
        // of the textblock or of what it is all of (a checklist into a bulleted list's only item
        // replaces the list), or the first text joins the textblock.
        let mut force_merge = false;
        if blocks.len() == 1
            && blocks
                .first()
                .is_some_and(|b| matches!(b.kind.as_str(), "table" | "horizontalRule"))
        {
            // A node that is no open slice is put as `replaceSelectionWith` puts it.
            if let Some(block) = blocks.pop() {
                self.replace_selection_with(block);
            }
            return;
        }
        if left.is_empty()
            && right.is_empty()
            && let Some(first) = blocks.first()
        {
            let closed =
                blocks.len() == 1 && matches!(first.kind.as_str(), "table" | "horizontalRule");
            match self.covered_fit(first, closed) {
                (Fit::Replace, d, i) => {
                    let container = t_path.get(..d).unwrap_or_default().to_vec();
                    let count = blocks.len();
                    if let Some(parent) = self.node_mut(&container) {
                        parent.content.splice(i..=i, blocks);
                    }
                    let mut p = container;
                    p.push(i + count - 1);
                    if let Some(closed) = closed_end(&self.doc, p.clone()) {
                        let next = textblock_after(&self.doc, &closed);
                        if let Some((&i, parent)) = closed.split_last()
                            && !parent.is_empty()
                            && next.is_none()
                            && last_leaf(&self.doc, closed.clone()).is_none()
                        {
                            // (The new line is in the quote or item the rule ends.)
                            self.insert_after(parent, i, vec![paragraph()]);
                            self.path = [parent, &[i + 1]].concat();
                            self.offset = 0;
                        } else {
                            self.caret_after_closed(&closed);
                        }
                    } else if let Some(path) = last_leaf(&self.doc, p) {
                        self.offset =
                            node_at(&self.doc, &path).map_or(0, |n| inline::len(&n.content));
                        self.path = path;
                    }
                    return;
                }
                (Fit::Merge, ..) => force_merge = true,
                _ => {}
            }
        }
        let sole_item = in_item_head
            && self
                .node(&parent_path)
                .is_some_and(|i| i.content.len() == 1)
            && parent_path.len() >= 2
            && self
                .node(parent_path.get(..parent_path.len() - 1).unwrap_or_default())
                .zip(blocks.first())
                .is_some_and(|(l, b)| l.kind == b.kind);
        // (A rule, or a list whose first item is empty, has no text to join.)
        let joins = blocks.first().is_some_and(has_leaf);
        let keeps_head = in_item_head && blocks.first().is_some_and(|b| b.kind != "paragraph");
        let merge_first = !has_table
            && joins
            && (force_merge || !left.is_empty() || (in_item_head && !(single_list && sole_item)));
        // A quote that starts with a list or a table goes, what is in it stays (an open slice's
        // first node fits as it is).
        while !merge_first
            && blocks.first().is_some_and(|b| {
                b.kind == "blockquote"
                    && if left.is_empty() && !in_item_head {
                        b.content.first().is_some_and(|c| c.kind.ends_with("List"))
                    } else {
                        !has_leaf(b)
                    }
            })
        {
            let inner = blocks.remove(0).content;
            blocks.splice(0..0, inner);
        }
        // (Nothing joined: the first block is whole.)
        if !merge_first && let Some(first) = blocks.first_mut() {
            super::html_blocks::fill_all(first);
        }
        // The nodes the caret is in and its textblock, for the text after it.
        let around: Vec<Shell> = (0..t_path.len())
            .filter_map(|d| self.node(t_path.get(..d)?))
            .map(|n| (copy_with(n, Vec::new()), Vec::new()))
            .collect();
        let shell = self
            .node(&t_path)
            .map_or_else(paragraph, |n| copy_with(n, Vec::new()));
        let mut last: Option<(Vec<usize>, usize)> = None;
        let mut joined = left.clone();
        // Where the pasted text ends, when what followed the caret is behind it again.
        let mut pasted_end = None;
        if merge_first {
            let first = blocks.remove(0);
            let Some((shells, leaf)) = split_first_leaf(first) else {
                return;
            };
            let was_empty = left.is_empty() && right.is_empty();
            joined = inline::join(left, leaf.content);
            let mut tails = self.take_tails();
            let mut dp = t_path.len();
            let mut pending: Vec<Node> = Vec::new();
            for (shell, rem) in shells.into_iter().rev() {
                let anc_path = t_path.get(..dp - 1).unwrap_or_default().to_vec();
                let slot = t_path.get(dp - 1).copied().unwrap_or(0);
                let matches = dp > 1
                    && self
                        .node(&anc_path)
                        .is_some_and(|a| fits_as(&a.kind, &shell.kind));
                if matches {
                    // (An empty checkbox takes the pasted one's state.)
                    if was_empty
                        && shell.kind == "taskItem"
                        && let Some(item) = self.node_mut(&anc_path)
                    {
                        item.attrs.clone_from(&shell.attrs);
                    }
                    let mut ins = std::mem::take(&mut pending);
                    ins.extend(rem);
                    if !ins.is_empty() {
                        last = self.insert_after(&anc_path, slot, ins);
                    }
                    dp -= 1;
                } else if shell.kind == "blockquote" || tree::is_item(&shell.kind) {
                    // (Blocks fit where the text is; the quote or item went with its first one.)
                    pending.extend(rem);
                } else if !rem.is_empty() {
                    pending.push(copy_with(&shell, rem));
                }
            }
            let mut ins = pending;
            ins.extend(blocks);
            if !ins.is_empty() {
                let anc_path = t_path.get(..dp - 1).unwrap_or_default().to_vec();
                let slot = t_path.get(dp - 1).copied().unwrap_or(0);
                last = self.insert_after(&anc_path, slot, ins);
            }
            self.set_content(joined.clone());
            let end = match &last {
                Some((path, i)) => [path.as_slice(), &[*i]].concat(),
                None => t_path.clone(),
            };
            if let Some(closed) = closed_end(&self.doc, end.clone()) {
                // The text after the caret is a textblock behind it, in what it was in.
                if !right.is_empty() {
                    tails.push((shell, right));
                }
                self.put_tails(&closed, tails);
                self.caret_after_closed(&closed);
                return;
            }
            let end = last_leaf(&self.doc, end.clone()).unwrap_or(end);
            self.put_tails(&end, tails);
            pasted_end = last.is_some().then_some(end);
        } else if (has_table && (right.is_empty() || in_item_head))
            || !left.is_empty()
            || (keeps_head && !right.is_empty() && !joins)
        {
            self.set_content(left);
            last = self.insert_after(&parent_path, index, blocks);
        } else if single_list && sole_item {
            let Some(items) = blocks.pop().map(|l| l.content) else {
                return;
            };
            let Some((&item_index, list_path)) = parent_path.split_last() else {
                return;
            };
            let count = items.len();
            if let Some(list) = self.node_mut(list_path) {
                list.content.splice(item_index..=item_index, items);
            }
            last = Some((list_path.to_vec(), item_index + count.saturating_sub(1)));
        } else {
            let count = blocks.len();
            if let Some(parent) = self.node_mut(&parent_path) {
                parent.content.splice(index..=index, blocks);
            }
            last = Some((parent_path.clone(), index + count.saturating_sub(1)));
        }
        let end = last.map(|(mut path, i)| {
            path.push(i);
            path
        });
        // After a rule or a table: the text after the caret in a textblock of its own, else the
        // next text.
        if let Some(top) = end.as_ref()
            && let Some(closed) = closed_end(&self.doc, top.clone())
        {
            if !right.is_empty() {
                let mut tails = around;
                tails.push((shell, right));
                self.put_tails(&closed, tails);
            }
            self.caret_after_closed(&closed);
            return;
        }
        let target = pasted_end.or_else(|| end.and_then(|p| last_leaf(&self.doc, p)));
        match target {
            Some(path) if !merge_first || path != t_path => {
                let existing = node_at(&self.doc, &path)
                    .map(|n| n.content.clone())
                    .unwrap_or_default();
                let end = inline::len(&existing);
                if let Some(n) = self.node_mut(&path) {
                    n.content = inline::join(existing, right);
                }
                self.path = path;
                self.offset = end;
            }
            _ => {
                let end = inline::len(&joined);
                self.set_content(inline::join(joined, right));
                self.offset = end;
            }
        }
    }

    /// `replaceRange`'s choice for a slice starting with `first` (`closed`: a node put whole, as
    /// `replaceSelectionWith` does), the caret in an empty textblock: where the slice goes. [`Fit::Replace`] with the depth of the node that holds it and the
    /// index of the node that goes (the textblock, or the nodes around it that it is all of),
    /// [`Fit::Merge`] when the first textblock's text joins the empty one, else [`Fit::Other`].
    fn covered_fit(&self, first: &Node, closed: bool) -> (Fit, usize, usize) {
        let t_path = self.path.clone();
        let depth = t_path.len();
        let kind_at = |d: usize| {
            t_path
                .get(..d)
                .and_then(|p| node_at(&self.doc, p))
                .map_or("", |n| n.kind.as_str())
        };
        let width = |d: usize| {
            t_path
                .get(..d)
                .and_then(|p| node_at(&self.doc, p))
                .map_or(0, |n| n.content.len())
        };
        let at = |d: usize| t_path.get(d).copied().unwrap_or(0);
        // The depths whose whole content is the way down to the empty textblock.
        let mut covered = vec![depth];
        let mut d = depth;
        while d > 1 && width(d - 1) == 1 {
            d -= 1;
            covered.push(d);
        }
        let mut preferred = None;
        for d in (1..=depth).rev() {
            let kind = if d == depth { self.kind() } else { kind_at(d) };
            if defining(kind) {
                break;
            }
            if covered.contains(&d) {
                preferred = Some(d);
            }
        }
        // The targets: the text itself (`None`), then the covered depths, from where it starts.
        let mut targets: Vec<Option<usize>> = vec![None];
        targets.extend(covered.iter().map(|&d| Some(d)));
        let start = preferred
            .and_then(|p| targets.iter().position(|&t| t == Some(p)))
            .unwrap_or(0);
        targets.rotate_left(start);
        // The slice's first nodes, down to the first textblock, and its text.
        let mut left: Vec<&str> = Vec::new();
        let mut open = 0;
        let mut node = first;
        loop {
            left.push(node.kind.as_str());
            if closed {
                break;
            }
            if is_textblock(&node.kind) {
                open = left.len();
                if !node.content.is_empty() {
                    left.push("text");
                }
                break;
            }
            let Some(child) = node.content.first().filter(|_| !is_isolating(&node.kind)) else {
                break;
            };
            open = left.len();
            node = child;
        }
        // Back up to the nodes that define their content, where they differ from the caret's.
        let anchor = kind_at(preferred.unwrap_or(depth + 1).saturating_sub(1));
        let mut from = open;
        for d in (0..open).rev() {
            let kind = left.get(d).copied().unwrap_or("");
            if defining(kind) && kind != anchor {
                from = d;
            } else if defining(kind) || !is_textblock(kind) {
                break;
            }
        }
        for j in (0..=open).rev() {
            let at_depth = (j + from + 1) % (open + 1);
            let Some(&insert) = left.get(at_depth) else {
                continue;
            };
            for target in &targets {
                match target {
                    None if insert == "text" => return (Fit::Merge, 0, 0),
                    Some(d) if can_hold(kind_at(d - 1), at(d - 1), insert) => {
                        let fit = if at_depth == 0 {
                            Fit::Replace
                        } else {
                            Fit::Other
                        };
                        return (fit, d - 1, at(d - 1));
                    }
                    _ => {}
                }
            }
        }
        (Fit::Other, 0, 0)
    }

    /// `replaceSelectionWith` of a block (a list) at the caret, as ProseMirror puts it: at the
    /// start or the end of a text before or after the textblock, in the middle of one splitting it,
    /// into an empty textblock instead of it (`replaceRange`: where a block fits, the empty
    /// textblock or the empty parents around it; in a list item, below its first paragraph). The
    /// caret goes to the first textblock after it, else to the end of the last in it.
    fn replace_selection_with(&mut self, block: Node) {
        self.stored = None;
        let t_path = self.path.clone();
        let Some(t) = node_at(&self.doc, &t_path).cloned() else {
            return;
        };
        let depth = t_path.len();
        if depth == 0 {
            return;
        }
        let len = inline::len(&t.content);
        let kinds: Vec<String> = (0..depth)
            .filter_map(|d| node_at(&self.doc, t_path.get(..d)?).map(|n| n.kind.clone()))
            .collect();
        let width = |d: usize| {
            t_path
                .get(..d)
                .and_then(|p| node_at(&self.doc, p))
                .map_or(0, |n| n.content.len())
        };
        let at = |d: usize| t_path.get(d).copied().unwrap_or(0);
        let ok = |d: usize, index: usize| kinds.get(d).is_some_and(|k| accepts_block(k, index));
        // (container depth, index, whether the textblock there goes)
        let mut place: Option<(usize, usize, bool)> = None;
        let mut split = false;
        if len == 0 {
            place = match self.covered_fit(&block, true) {
                (Fit::Replace, d, i) => Some((d, i, true)),
                _ => None,
            };
            if place.is_none() {
                for e in (0..depth).rev() {
                    if ok(e, at(e) + 1) {
                        place = Some((e, at(e) + 1, false));
                        break;
                    }
                }
            }
        } else if self.offset == 0 {
            for e in (0..depth).rev() {
                if ok(e, at(e)) {
                    place = Some((e, at(e), false));
                    break;
                }
                if at(e) > 0 {
                    split = true;
                    break;
                }
            }
        } else if self.offset == len {
            for e in (0..depth).rev() {
                if ok(e, at(e) + 1) {
                    place = Some((e, at(e) + 1, false));
                    break;
                }
                if at(e) + 1 < width(e + 1) {
                    split = true;
                    break;
                }
            }
        } else {
            split = true;
        }
        let (container, index, caret_in_right);
        if split {
            let d = depth - 1;
            if !ok(d, at(d) + 1) {
                return;
            }
            let (left, right) = inline::split_at(self.content(), self.offset);
            caret_in_right = !right.is_empty();
            let mut pieces = vec![copy_with(&t, left), block];
            if caret_in_right {
                pieces.push(copy_with(&t, right));
            }
            let Some(parent) = self.node_mut(t_path.get(..d).unwrap_or_default()) else {
                return;
            };
            let at_t = at(d);
            parent.content.splice(at_t..=at_t, pieces);
            container = t_path.get(..d).unwrap_or_default().to_vec();
            index = at_t + 1;
        } else {
            let Some((d, i, replace)) = place else {
                return;
            };
            let Some(parent) = self.node_mut(t_path.get(..d).unwrap_or_default()) else {
                return;
            };
            if replace {
                parent.content.splice(i..=i, [block]);
            } else {
                parent.content.insert(i, block);
            }
            container = t_path.get(..d).unwrap_or_default().to_vec();
            index = i;
            caret_in_right = false;
        }
        let mut block_path = container;
        block_path.push(index);
        if caret_in_right {
            let mut next = block_path.clone();
            if let Some(last) = next.last_mut() {
                *last += 1;
            }
            self.path = next;
            self.offset = 0;
            return;
        }
        match textblock_after(&self.doc, &block_path) {
            Some(path) => {
                self.path = path;
                self.offset = 0;
            }
            None => {
                if let Some(path) = last_leaf(&self.doc, block_path) {
                    let end = node_at(&self.doc, &path).map_or(0, |n| inline::len(&n.content));
                    self.path = path;
                    self.offset = end;
                } else {
                    self.caret_on_new_line();
                }
            }
        }
    }

    /// The caret in a new paragraph at the document's end, after a rule (the web selects the rule
    /// there), with the empty one the web's `TrailingNode` puts after it.
    fn caret_on_new_line(&mut self) {
        self.path = vec![self.doc.content.len()];
        self.offset = 0;
        self.doc.content.extend([paragraph(), paragraph()]);
    }

    /// The caret after a pasted rule or table: in the next text, else in the table's last cell or
    /// on a new line.
    fn caret_after_closed(&mut self, closed: &[usize]) {
        if let Some(next) = textblock_after(&self.doc, closed) {
            self.path = next;
            self.offset = 0;
        } else if let Some(cell) = last_leaf(&self.doc, closed.to_vec()) {
            self.offset = node_at(&self.doc, &cell).map_or(0, |n| inline::len(&n.content));
            self.path = cell;
        } else {
            self.caret_on_new_line();
        }
    }

    /// What follows the caret's textblock in each node around it, taken out: the outermost node
    /// first, each with its own shell.
    fn take_tails(&mut self) -> Vec<Shell> {
        let path = self.path.clone();
        (0..path.len())
            .filter_map(|d| {
                let node = self.node_mut(path.get(..d)?)?;
                let from = (path.get(d)? + 1).min(node.content.len());
                let tail = node.content.split_off(from);
                Some((copy_with(node, Vec::new()), tail))
            })
            .collect()
    }

    /// Puts back what followed the caret (`Fitter.mustMoveInline`, `findCloseLevel`): behind the
    /// node at `path`, in the nodes around it as far as they are of its kinds at its depths, else
    /// in nodes of their own after it.
    fn put_tails(&mut self, path: &[usize], mut tails: Vec<Shell>) {
        while tails.last().is_some_and(|(_, tail)| tail.is_empty()) {
            tails.pop();
        }
        let fits = tails
            .iter()
            .enumerate()
            .take(path.len())
            .take_while(|(d, (shell, _))| {
                path.get(..*d)
                    .and_then(|p| node_at(&self.doc, p))
                    .is_some_and(|n| fits_as(&n.kind, &shell.kind))
            })
            .count();
        // Those too deep for where the caret is now, each in the one around it.
        let mut rest: Vec<Node> = Vec::new();
        for (shell, tail) in tails.split_off(fits).into_iter().rev() {
            let mut content = std::mem::take(&mut rest);
            content.extend(tail);
            if !content.is_empty() {
                let mut node = copy_with(&shell, content);
                super::html_blocks::fill_all(&mut node);
                rest = vec![node];
            }
        }
        for (d, (_, tail)) in tails.into_iter().enumerate().rev() {
            let mut nodes = std::mem::take(&mut rest);
            nodes.extend(tail);
            if let Some((parent, at)) = path.get(..d).zip(path.get(d))
                && !nodes.is_empty()
            {
                self.insert_after(parent, *at, nodes);
            }
        }
    }

    /// Nodes put after a child of a node: the path of the node and the index of the last put.
    fn insert_after(
        &mut self,
        parent_path: &[usize],
        index: usize,
        nodes: Vec<Node>,
    ) -> Option<(Vec<usize>, usize)> {
        let count = nodes.len();
        let parent = self.node_mut(parent_path)?;
        let at = (index + 1).min(parent.content.len());
        parent.content.splice(at..at, nodes);
        Some((parent_path.to_vec(), at + count.saturating_sub(1)))
    }
}
