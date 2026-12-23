//! Pasted HTML as blocks (a web page's, a document's, a mail's): headings, lists, quotes, code,
//! rules, pictures, tables and marked text, as the web's editor reads them. ProseMirror's
//! `DOMParser` (`ParseContext`: where a node goes, what wraps it, which whitespace stays) and
//! prosemirror-view's `parseFromClipboard` (`normalizeSiblings`, the context of a copy made in the
//! editor), over the node types a description has. One table alone is html.rs's.
//!
//! The elements are put in a tree the way a browser does for well-formed HTML, with the end tags
//! HTML lets out (`p`, `li`, `td`, …); what a browser mends beyond that isn't mended here.
//!
//! Left out of what the web reads: relative and `tel:` links (their text only), blocks with a
//! table in a table's cell and cells without a table (the paste is its text), how much of its
//! first and last node a copy made in the editor holds (`data-pm-slice`'s numbers), and the
//! styles of a `<style>` sheet. An item that starts with another block than a paragraph stays an
//! item when it is pasted into an empty one. The web selects a rule pasted at a note's end; here
//! the caret is below it.

use super::super::{Mark, Node};
use super::html::{
    BLOCK, INLINE_PARENTS, MAX_CELLS, MAX_DEPTH, MAX_HTML, Tok, VOID, address, attr, element_marks,
    is_ws, one_line, read_styles, style_of, tokenize, too_many_links,
};
use super::inline;
use super::tree::{is_item, paragraph};
use serde_json::Value;

/// An element, a text, or what is only a sibling (a comment).
enum Dom {
    El(El),
    Text(String),
    Other,
}

/// An element with what is in it.
struct El {
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<Dom>,
}

/// The elements an opening tag ends when one of them is open, up to the elements in the second list.
fn ends(name: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match name {
        "li" => (&["li"], &["ul", "ol"]),
        "dt" | "dd" => (&["dt", "dd"], &["dl"]),
        "tr" => (&["td", "th", "tr"], &["table"]),
        "td" | "th" => (&["td", "th"], &["table", "tr"]),
        "thead" | "tbody" | "tfoot" => (&["td", "th", "tr", "thead", "tbody", "tfoot"], &["table"]),
        n if BLOCK.contains(&n) || n == "table" => (&["p"], &["td", "th", "table"]),
        _ => (&[], &[]),
    }
}

/// The tree of the pieces. Elements deeper than [`MAX_DEPTH`] are left out, their text stays.
fn tree(toks: Vec<Tok>) -> Vec<Dom> {
    let mut open: Vec<El> = Vec::new();
    let mut top: Vec<Dom> = Vec::new();
    fn put(open: &mut [El], top: &mut Vec<Dom>, dom: Dom) {
        match open.last_mut() {
            Some(el) => el.children.push(dom),
            None => top.push(dom),
        }
    }
    fn close(open: &mut Vec<El>, top: &mut Vec<Dom>, to: usize) {
        while open.len() > to {
            if let Some(el) = open.pop() {
                put(open, top, Dom::El(el));
            }
        }
    }
    for tok in toks {
        match tok {
            Tok::Text(t) => put(&mut open, &mut top, Dom::Text(t)),
            Tok::Other => put(&mut open, &mut top, Dom::Other),
            Tok::Start(name, attrs) => {
                // (The frame of a document is no element of what is pasted.)
                if name == "html" || name == "body" {
                    continue;
                }
                let (ended, stop) = ends(&name);
                let at = open
                    .iter()
                    .enumerate()
                    .rev()
                    .take_while(|(_, el)| !stop.contains(&el.name.as_str()))
                    .filter(|(_, el)| ended.contains(&el.name.as_str()))
                    .last()
                    .map(|(i, _)| i);
                if let Some(at) = at {
                    close(&mut open, &mut top, at);
                }
                let el = El {
                    name,
                    attrs,
                    children: Vec::new(),
                };
                if VOID.contains(&el.name.as_str()) {
                    put(&mut open, &mut top, Dom::El(el));
                } else if open.len() < MAX_DEPTH {
                    open.push(el);
                }
            }
            Tok::End(name) => {
                if let Some(at) = open.iter().rposition(|el| el.name == name) {
                    close(&mut open, &mut top, at);
                }
            }
        }
    }
    close(&mut open, &mut top, 0);
    top
}

/// `normalizeList`: a list right in a list goes into the item before it.
fn normalize_list(children: Vec<Dom>) -> Vec<Dom> {
    let mut out: Vec<Dom> = Vec::new();
    // Where the item before is.
    let mut item: Option<usize> = None;
    for child in children {
        let name = match &child {
            Dom::El(el) => el.name.as_str(),
            _ => "",
        };
        if (name == "ul" || name == "ol")
            && let Some(Dom::El(li)) = item.and_then(|i| out.get_mut(i))
        {
            li.children.push(child);
            continue;
        }
        if name == "li" {
            item = Some(out.len());
        } else if !name.is_empty() {
            item = None;
        }
        out.push(child);
    }
    out
}

fn is_text_kind(kind: &str) -> bool {
    matches!(kind, "paragraph" | "heading" | "codeBlock")
}

fn is_inline(kind: &str) -> bool {
    matches!(kind, "text" | "hardBreak" | "image")
}

fn is_block(kind: &str) -> bool {
    matches!(
        kind,
        "paragraph"
            | "heading"
            | "codeBlock"
            | "blockquote"
            | "bulletList"
            | "orderedList"
            | "taskList"
            | "horizontalRule"
            | "table"
    )
}

/// Whether a node of a kind takes another as its next child (`contentMatch`); `started`: it has a
/// child already.
fn takes(parent: &str, started: bool, child: &str) -> bool {
    match parent {
        "doc" | "blockquote" | "tableCell" | "tableHeader" => is_block(child),
        "listItem" | "taskItem" => child == "paragraph" || started && is_block(child),
        "bulletList" | "orderedList" => child == "listItem",
        "taskList" => child == "taskItem",
        "table" => child == "tableRow",
        "tableRow" => child == "tableCell" || child == "tableHeader",
        "paragraph" | "heading" => is_inline(child),
        "codeBlock" => child == "text",
        _ => false,
    }
}

/// `ContentMatch.findWrapping`: the kinds to put around a child so that the parent takes it.
fn wrapping(parent: &str, started: bool, child: &str) -> Option<Vec<&'static str>> {
    if takes(parent, started, child) {
        return Some(Vec::new());
    }
    let around: &[&'static str] = match child {
        "text" | "hardBreak" | "image" => &["paragraph"],
        "listItem" => &["bulletList"],
        "taskItem" => &["taskList"],
        "tableRow" => &["table"],
        "tableCell" | "tableHeader" => &["table", "tableRow"],
        _ => &[],
    };
    // Only what is left out of the way there.
    if let Some(first) = around.first()
        && takes(parent, started, first)
    {
        return Some(around.to_vec());
    }
    if matches!(child, "tableCell" | "tableHeader") && parent == "table" {
        return Some(vec!["tableRow"]);
    }
    // A block (or what goes in one) in a list or a table: in an item, a cell.
    let inner: Vec<&'static str> = match parent {
        "bulletList" | "orderedList" => vec!["listItem"],
        "taskList" => vec!["taskItem"],
        "table" => vec!["tableRow", "tableHeader"],
        "tableRow" => vec!["tableHeader"],
        _ => return None,
    };
    let last = *inner.last()?;
    let rest = wrapping(last, false, child)?;
    Some(inner.into_iter().chain(rest).collect())
}

/// `Match.fillBefore` at a node's end: what it can't be without.
fn fill(node: &mut Node) {
    let missing = match node.kind.as_str() {
        "listItem" | "taskItem" => node.content.first().is_none_or(|n| n.kind != "paragraph"),
        "blockquote" | "tableCell" | "tableHeader" | "bulletList" | "orderedList" | "taskList"
        | "table" => node.content.is_empty(),
        _ => false,
    };
    if !missing {
        return;
    }
    let mut child = match node.kind.as_str() {
        "bulletList" | "orderedList" => Node::new("listItem"),
        "taskList" => Node::new("taskItem").with_attr("checked", Value::Bool(false)),
        "table" => Node::new("tableRow"),
        _ => paragraph(),
    };
    fill(&mut child);
    node.content.insert(0, child);
}

/// [`fill`] for all of a node, its children first.
pub(super) fn fill_all(node: &mut Node) {
    for child in &mut node.content {
        fill_all(child);
    }
    fill(node);
}

/// [`fill_all`] for a paste's first block, whose start may join the text it is pasted into: all but
/// the first nodes down to that text.
fn fill_rest(node: &mut Node) {
    if node.kind == "table" {
        fill_all(node);
        return;
    }
    node.content.iter_mut().skip(1).for_each(fill_all);
    node.content.iter_mut().take(1).for_each(fill_rest);
}

/// A node being read (`NodeContext`); no kind: the top, which takes anything.
struct Ctx {
    id: usize,
    node: Option<Node>,
    content: Vec<Node>,
    /// It has a child, which may still be open.
    started: bool,
    /// Its element's own, not put there to wrap something.
    solid: bool,
    /// Its first child may be missing (the paste's open start).
    open_left: bool,
    keep_ws: bool,
    /// Every whitespace kept, line ends too (code).
    full_ws: bool,
}

impl Ctx {
    fn kind(&self) -> &str {
        self.node.as_ref().map_or("", |n| n.kind.as_str())
    }

    fn wrapping(&self, child: &str) -> Option<Vec<&'static str>> {
        if self.node.is_none() {
            return Some(Vec::new());
        }
        wrapping(
            self.kind(),
            // (At an open start, what is missing before a block is left out.)
            self.started || self.open_left && is_block(child),
            child,
        )
    }

    fn finish(mut self) -> (Option<Node>, Vec<Node>) {
        if !self.keep_ws
            && let Some(last) = self.content.last_mut()
            && let Some(text) = last.text.as_mut()
        {
            let kept = text.trim_end_matches(is_ws).len();
            text.truncate(kept);
            if text.is_empty() {
                self.content.pop();
            }
        }
        let content = std::mem::take(&mut self.content);
        match self.node {
            Some(node) => {
                let content = if is_text_kind(&node.kind) {
                    inline::normalize(content)
                } else {
                    content
                };
                let mut node = node.with_content(content);
                if !self.open_left {
                    fill(&mut node);
                }
                (Some(node), Vec::new())
            }
            None => (None, content),
        }
    }
}

/// What an element is read as.
enum Rule {
    Node(Node),
    Mark,
    /// No node: what is in it is read where it is.
    Skip,
    Ignore,
}

/// The schema's rules for an element.
fn rule(el: &El, last: bool, parent: &str) -> Rule {
    let a = |name: &str| attr(&el.attrs, name);
    let node = match el.name.as_str() {
        "br" if last && !INLINE_PARENTS.contains(&parent) => return Rule::Ignore,
        "br" => Node::new("hardBreak"),
        "p" => paragraph(),
        "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
            let level = el.name.get(1..).and_then(|n| n.parse::<u64>().ok());
            Node::new("heading").with_attr("level", Value::from(level.unwrap_or(1)))
        }
        "blockquote" => Node::new("blockquote"),
        "ul" if a("data-type") == Some("taskList") => Node::new("taskList"),
        "ul" => Node::new("bulletList"),
        "ol" => {
            let start = a("start").and_then(|s| {
                let s = s.trim_start();
                let digits = s.bytes().take_while(u8::is_ascii_digit).count();
                s.get(..digits)?.parse::<u64>().ok()
            });
            match start {
                Some(n) if n != 1 && n <= MAX_START => {
                    Node::new("orderedList").with_attr("start", Value::from(n))
                }
                _ => Node::new("orderedList"),
            }
        }
        "li" if a("data-type") == Some("taskItem") => {
            let on = a("data-checked").is_some_and(|c| c.is_empty() || c == "true");
            Node::new("taskItem").with_attr("checked", Value::Bool(on))
        }
        "li" => Node::new("listItem"),
        "pre" => {
            let language = el
                .children
                .iter()
                .find_map(|c| match c {
                    Dom::El(el) => Some(el),
                    _ => None,
                })
                .and_then(|code| attr(&code.attrs, "class"))
                .and_then(|class| {
                    class
                        .split_ascii_whitespace()
                        .find_map(|c| c.strip_prefix("language-"))
                })
                .filter(|l| is_language(l));
            Node::new("codeBlock").with_attr("language", language.map_or(Value::Null, Value::from))
        }
        "hr" => Node::new("horizontalRule"),
        "table" => Node::new("table"),
        "tr" => Node::new("tableRow"),
        "td" | "th" => {
            let node = Node::new(if el.name == "td" {
                "tableCell"
            } else {
                "tableHeader"
            });
            let align = a("data-align")
                .or_else(|| a("align"))
                .filter(|a| ["left", "center", "right"].contains(a));
            match align {
                Some(align) => node.with_attr("align", Value::from(align)),
                None => node,
            }
        }
        "img" => match a("src").and_then(|src| image(src, a("alt"), a("title"))) {
            Some(image) => image,
            None => return Rule::Skip,
        },
        "a" => match (a("data-picture"), a("data-src").or_else(|| a("href"))) {
            (Some(alt), Some(src)) => match image(src, Some(alt), a("title")) {
                Some(image) => image,
                None => return Rule::Mark,
            },
            _ => return Rule::Mark,
        },
        "strong" | "b" | "em" | "i" | "s" | "del" | "strike" | "code" => return Rule::Mark,
        _ => return Rule::Skip,
    };
    Rule::Node(node)
}

/// The web's `codeLanguage`: a word that can stand after a fence.
fn is_language(name: &str) -> bool {
    (1..=20).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'+' | b'-'))
}

/// A picture, when its address is one a link may have.
fn image(src: &str, alt: Option<&str>, title: Option<&str>) -> Option<Node> {
    let title = title.map(one_line).filter(|t| !t.is_empty());
    Some(
        Node::new("image")
            .with_attr("src", Value::from(address(src)?))
            .with_attr("alt", Value::from(alt.map(one_line).unwrap_or_default()))
            .with_attr("title", title.map_or(Value::Null, Value::from)),
    )
}

/// The largest number a numbered list starts with in Markdown (nine digits).
const MAX_START: u64 = 999_999_999;

/// `ParseContext`.
struct Reader {
    nodes: Vec<Ctx>,
    /// The node the reading is in; those after it are closed with the next node.
    open: usize,
    /// How many nodes have been opened (their ids).
    ids: usize,
    /// In an element that keeps its whitespace (`pre`, `white-space: pre…`).
    local_ws: bool,
    needs_block: bool,
}

impl Reader {
    fn new(keep_ws: bool) -> Self {
        Self {
            nodes: vec![Ctx {
                id: 0,
                node: None,
                content: Vec::new(),
                started: false,
                solid: true,
                open_left: true,
                keep_ws,
                full_ws: false,
            }],
            open: 0,
            ids: 0,
            local_ws: false,
            needs_block: false,
        }
    }

    fn top(&self) -> Option<&Ctx> {
        self.nodes.get(self.open)
    }

    fn kind(&self) -> &str {
        self.top().map_or("", Ctx::kind)
    }

    fn id(&self) -> usize {
        self.top().map_or(0, |t| t.id)
    }

    /// `addAll`; `parent`: the element's name, empty at the top.
    fn all(&mut self, children: Vec<Dom>, parent: &str, marks: &[Mark]) {
        let mut before_br = false;
        let mut iter = children.into_iter().peekable();
        while let Some(dom) = iter.next() {
            let last = iter.peek().is_none();
            let br = matches!(&dom, Dom::El(el) if el.name == "br");
            match dom {
                Dom::Text(t) => self.text(&t, parent, before_br, marks),
                Dom::El(el) => self.element(el, last, parent, marks),
                Dom::Other => {}
            }
            before_br = br;
        }
    }

    /// `addTextNode`.
    fn text(&mut self, text: &str, parent: &str, after_br: bool, marks: &[Mark]) {
        let closed = self.open + 1 == self.nodes.len();
        let Some(top) = self.top() else { return };
        let full = top.full_ws;
        let keep = full || top.keep_ws || self.local_ws;
        let inline_here = match &top.node {
            Some(node) => is_text_kind(&node.kind),
            None => top.content.first().map_or(
                !parent.is_empty() && !BLOCK.contains(&parent) && parent != "table",
                |n| is_inline(&n.kind),
            ),
        };
        let blank = text.chars().all(is_ws);
        if !full && !inline_here && blank {
            return;
        }
        if full {
            self.put_text(&text.replace("\r\n", "\n").replace('\r', "\n"), marks);
            return;
        }
        if keep {
            // (`linebreakReplacement`.)
            for (i, line) in text.replace("\r\n", "\n").split(['\r', '\n']).enumerate() {
                if i > 0 {
                    self.insert(Node::new("hardBreak"), marks, true);
                }
                self.put_text(line, marks);
            }
            return;
        }
        let mut value = String::with_capacity(text.len());
        for c in text.chars() {
            if !is_ws(c) {
                value.push(c);
            } else if !value.ends_with(' ') {
                value.push(' ');
            }
        }
        if closed && value.starts_with(' ') {
            let strip = top
                .content
                .last()
                .is_none_or(|n| after_br || n.text.as_deref().is_some_and(|t| t.ends_with(is_ws)));
            if strip {
                value.remove(0);
            }
        }
        self.put_text(&value, marks);
    }

    fn put_text(&mut self, text: &str, marks: &[Mark]) {
        if !text.is_empty() {
            let blank = text.chars().all(char::is_whitespace);
            self.insert(Node::text(text, Vec::new()), marks, blank);
        }
    }

    /// `addElement`.
    fn element(&mut self, el: El, last: bool, parent: &str, marks: &[Mark]) {
        let outer_ws = self.local_ws;
        if el.name == "pre" || style_of(&el.attrs, "white-space").is_some_and(|w| w.contains("pre"))
        {
            self.local_ws = true;
        }
        match rule(&el, last, parent) {
            Rule::Ignore => {
                // `ignoreFallback`: an empty line.
                if !self.top().is_some_and(|t| is_text_kind(t.kind())) {
                    self.place("text", true);
                }
            }
            Rule::Skip => self.skipped(el, marks),
            Rule::Mark => {
                let marks = element_marks(&el.name, &el.attrs, marks.to_vec());
                self.all(el.children, &el.name, &marks);
            }
            Rule::Node(node) => {
                let marks = read_styles(&el.attrs, marks.to_vec());
                if matches!(node.kind.as_str(), "hardBreak" | "image" | "horizontalRule") {
                    let br = node.kind == "hardBreak";
                    if !self.insert(node, &marks, br) && br && is_text_kind(self.kind()) {
                        // `leafFallback`: a line of code ends.
                        self.text("\n", &el.name, false, &marks);
                    }
                } else {
                    let children = if el.name == "ul" || el.name == "ol" {
                        normalize_list(el.children)
                    } else {
                        el.children
                    };
                    let full = node.kind == "codeBlock";
                    let entered = self.place(&node.kind, false);
                    if entered {
                        self.enter(node, true, full);
                    }
                    let start = self.id();
                    self.all(children, &el.name, &marks);
                    if entered && self.sync(start) {
                        self.open = self.open.saturating_sub(1);
                    }
                }
            }
        }
        self.local_ws = outer_ws;
    }

    /// An element that is no node: what is in it, a block tag ending the text before and after it.
    fn skipped(&mut self, el: El, marks: &[Mark]) {
        let outer = self.needs_block;
        let block = BLOCK.contains(&el.name.as_str());
        if block {
            let text = self
                .top()
                .and_then(|t| t.content.first())
                .is_some_and(|n| is_inline(&n.kind));
            if text && self.open > 0 {
                self.open -= 1;
            }
            if self.top().is_some_and(|t| t.node.is_none()) {
                self.needs_block = true;
            }
        } else if el.children.is_empty() {
            return;
        }
        let start = self.id();
        let marks = read_styles(&el.attrs, marks.to_vec());
        self.all(el.children, &el.name, &marks);
        if block {
            self.sync(start);
        }
        self.needs_block = outer;
    }

    /// `findPlace`: opens the place where a node of a kind goes, with what wraps it.
    fn place(&mut self, kind: &str, cautious: bool) -> bool {
        let mut route: Option<(Vec<&'static str>, usize)> = None;
        let mut penalty = 0;
        for depth in (0..=self.open).rev() {
            let Some(cx) = self.nodes.get(depth) else {
                break;
            };
            if let Some(found) = cx.wrapping(kind)
                && route
                    .as_ref()
                    .is_none_or(|(r, _)| r.len() > found.len() + penalty)
            {
                let done = found.is_empty();
                route = Some((found, depth));
                if done {
                    break;
                }
            }
            if cx.solid {
                if cautious {
                    break;
                }
                penalty += 2;
            }
        }
        let Some((route, depth)) = route else {
            return false;
        };
        let Some(id) = self.nodes.get(depth).map(|cx| cx.id) else {
            return false;
        };
        self.sync(id);
        for kind in route {
            let mut node = Node::new(kind);
            if kind == "taskItem" {
                node = node.with_attr("checked", Value::Bool(false));
            }
            self.enter(node, false, false);
        }
        true
    }

    /// `insertNode`; false when it goes nowhere.
    fn insert(&mut self, node: Node, marks: &[Mark], cautious: bool) -> bool {
        if is_inline(&node.kind) && self.needs_block && self.top().is_some_and(|t| t.node.is_none())
        {
            self.enter(paragraph(), false, false);
        }
        if !self.place(&node.kind, cautious) {
            return false;
        }
        self.close_extra();
        let mut node = node;
        if is_inline(&node.kind) && self.kind() != "codeBlock" {
            node.marks = marks.to_vec();
        }
        if let Some(top) = self.nodes.get_mut(self.open) {
            top.started = true;
            top.content.push(node);
        }
        true
    }

    /// `enterInner`.
    fn enter(&mut self, node: Node, solid: bool, full_ws: bool) {
        self.close_extra();
        let Some(top) = self.nodes.get_mut(self.open) else {
            return;
        };
        top.started = true;
        self.ids += 1;
        let ctx = Ctx {
            id: self.ids,
            open_left: top.open_left && top.content.is_empty(),
            keep_ws: top.keep_ws || full_ws,
            full_ws,
            node: Some(node),
            content: Vec::new(),
            started: false,
            solid,
        };
        self.nodes.push(ctx);
        self.open += 1;
    }

    /// `closeExtra`: the nodes after the one the reading is in are done.
    fn close_extra(&mut self) {
        while self.nodes.len() > self.open + 1 {
            let Some((Some(node), _)) = self.nodes.pop().map(Ctx::finish) else {
                return;
            };
            if let Some(parent) = self.nodes.last_mut() {
                parent.content.push(node);
            }
        }
    }

    /// `sync`: back to an open node; false when it isn't open any more.
    fn sync(&mut self, to: usize) -> bool {
        for i in (0..=self.open).rev() {
            let Some(cx) = self.nodes.get_mut(i) else {
                continue;
            };
            if cx.id == to {
                self.open = i;
                return true;
            }
            cx.keep_ws |= self.local_ws;
        }
        false
    }

    fn finish(mut self) -> Vec<Node> {
        self.open = 0;
        self.close_extra();
        self.nodes.pop().map_or_else(Vec::new, |top| top.finish().1)
    }
}

/// `normalizeSiblings`: nodes that need another around them get it, neighbours the same one.
fn siblings(nodes: Vec<Node>) -> Vec<Node> {
    let mut out: Vec<Node> = Vec::new();
    // What the last one was wrapped in.
    let mut last: Vec<&'static str> = Vec::new();
    for node in nodes {
        let Some(wrap) = wrapping("doc", true, &node.kind) else {
            continue;
        };
        let into = if last.is_empty() || last.first() != wrap.first() {
            None
        } else {
            out.last_mut()
        };
        let common = wrap.iter().zip(&last).take_while(|(a, b)| a == b).count();
        match into {
            Some(parent) => push_in(
                parent,
                common.saturating_sub(1),
                wrapped(node, wrap.get(common..).unwrap_or_default()),
            ),
            None => out.push(wrapped(node, &wrap)),
        }
        last = wrap;
    }
    for node in &mut out {
        if is_text_kind(&node.kind) {
            node.content = inline::normalize(std::mem::take(&mut node.content));
        }
    }
    out
}

/// A node after the last one in the node's last child, that many levels down.
fn push_in(parent: &mut Node, depth: usize, node: Node) {
    match parent.content.last_mut() {
        Some(child) if depth > 0 => push_in(child, depth - 1, node),
        _ => parent.content.push(node),
    }
}

/// A node in the kinds given, the outermost first.
fn wrapped(node: Node, wrap: &[&str]) -> Node {
    wrap.iter().rev().fold(node, |inner, kind| {
        Node::new(kind).with_content(vec![inner])
    })
}

/// The nodes a copy made in the web's editor was in (`data-pm-slice`: `openStart openEnd context`,
/// the context a list of names and attributes), put around it again.
fn in_context(nodes: Vec<Node>, slice: &str) -> Vec<Node> {
    let Some(at) = slice.find('[') else {
        return nodes;
    };
    let Ok(Value::Array(context)) = serde_json::from_str(slice.get(at..).unwrap_or_default())
    else {
        return nodes;
    };
    let mut nodes = nodes;
    for pair in context.chunks(2).rev().take(MAX_DEPTH) {
        let [Value::String(kind), attrs] = pair else {
            return nodes;
        };
        if !(is_block(kind) || is_item(kind))
            || !nodes
                .iter()
                .enumerate()
                .all(|(i, n)| takes(kind, i > 0, &n.kind))
        {
            return nodes;
        }
        let mut node = Node::new(kind);
        match kind.as_str() {
            "orderedList" => {
                if let Some(start) = attrs.get("start").and_then(Value::as_u64)
                    && start != 1
                    && start <= MAX_START
                {
                    node = node.with_attr("start", Value::from(start));
                }
            }
            "taskItem" => {
                let on = attrs.get("checked").and_then(Value::as_bool);
                node = node.with_attr("checked", Value::Bool(on.unwrap_or(false)));
            }
            _ => {}
        }
        nodes = vec![node.with_content(nodes)];
    }
    nodes
}

/// Without the tables that have no cells (one that only had a caption, whose text is before it).
fn without_empty_tables(nodes: &mut Vec<Node>) {
    nodes.retain(|n| n.kind != "table" || n.content.iter().any(|row| !row.content.is_empty()));
    for node in nodes {
        without_empty_tables(&mut node.content);
    }
}

/// Tables with their rows filled to the widest; false when they have more cells than a paste may
/// (`left`).
fn square(node: &mut Node, left: &mut usize) -> bool {
    if node.kind == "table" {
        let width = node.content.iter().map(|r| r.content.len()).max();
        let cells = node.content.len().saturating_mul(width.unwrap_or(0));
        let Some(rest) = left.checked_sub(cells) else {
            return false;
        };
        *left = rest;
        super::html::fill_rows(node, None);
    }
    node.content.iter_mut().all(|n| square(n, left))
}

/// `textOnlyHtml`: styled lines only (a text editor's, a chat's), whose text may be Markdown.
pub(super) fn text_only(html: &str) -> bool {
    let toks = tokenize(html);
    !toks
        .iter()
        .any(|t| matches!(t, Tok::Start(_, a) if attr(a, "data-pm-slice").is_some()))
        && toks.iter().all(|t| match t {
            Tok::Start(name, _) | Tok::End(name) => matches!(
                name.as_str(),
                "html" | "head" | "body" | "meta" | "style" | "span" | "div" | "p" | "br" | "font"
            ),
            _ => true,
        })
}

/// The blocks a paste's HTML is. `None` when there is nothing in it, or more than
/// [`MAX_HTML`] bytes or [`MAX_CELLS`] cells: the paste is its text.
pub(super) fn read_blocks(html: &str) -> Option<Vec<Node>> {
    if html.len() > MAX_HTML {
        return None;
    }
    let toks = tokenize(html);
    if too_many_links(&toks) {
        return None;
    }
    let slice = toks.iter().find_map(|t| match t {
        Tok::Start(_, attrs) => attr(attrs, "data-pm-slice").map(str::to_owned),
        _ => None,
    });
    let mut reader = Reader::new(slice.is_some());
    reader.all(tree(toks), "", &[]);
    let mut nodes = siblings(reader.finish());
    if let Some(slice) = slice {
        nodes = siblings(in_context(nodes, &slice));
    }
    without_empty_tables(&mut nodes);
    nodes.iter_mut().skip(1).for_each(fill_all);
    nodes.iter_mut().take(1).for_each(fill_rest);
    let empty = nodes
        .iter()
        .all(|n| n.kind == "paragraph" && n.content.is_empty());
    let mut left = MAX_CELLS;
    (!empty && nodes.iter_mut().all(|n| square(n, &mut left))).then_some(nodes)
}

#[cfg(test)]
mod tests {
    use super::super::{Caret, Edit, apply};
    use super::*;

    /// A paste of the HTML at the caret, as Markdown; what it makes is a document, and the caret
    /// in one of its texts.
    fn pasted(markdown: &str, path: &[usize], offset: usize, html: &str) -> String {
        let caret = Caret {
            path: path.to_vec(),
            offset,
            stored: None,
            anchor: None,
            table: false,
            cells: None,
            node: false,
            undo: None,
        };
        let edit = Edit::Paste {
            text: "plain".to_owned(),
            html: Some(html.to_owned()),
        };
        let (doc, caret) = apply(&super::super::super::parse(markdown), &caret, &edit).unwrap();
        assert_eq!(invalid(&doc), None, "{markdown:?} at {path:?}, {html}");
        let at = super::super::tree::node_at(&doc, &caret.path);
        assert!(
            at.is_some_and(|n| is_text_kind(&n.kind)),
            "{markdown:?} at {path:?}, {html}: the caret is at {:?} of {doc:?}",
            caret.path
        );
        super::super::super::serialize(&doc)
    }

    #[test]
    fn ends_what_html_lets_open() {
        assert_eq!(
            pasted("", &[0], 0, "<p>a<p>b<ul><li>c<li>d</ul>").trim_end(),
            "a\n\nb\n\n- c\n- d"
        );
    }

    #[test]
    fn nothing_in_it_is_no_blocks() {
        for html in [
            "",
            "<p></p>",
            "<div> </div>",
            "<!-- c -->",
            "<style>p{}</style>",
        ] {
            assert!(read_blocks(html).is_none(), "{html}");
        }
    }

    #[test]
    fn caps_its_size() {
        assert!(read_blocks(&format!("<p>{}</p>", "a".repeat(MAX_HTML))).is_none());
        // A hundred cells and a hundred rows filled to them: 10,000 cells, twice.
        let table = format!(
            "<table><tr>{}{}</table>",
            "<td>a".repeat(100),
            "<tr><td>a".repeat(99)
        );
        assert!(read_blocks(&format!("<p>a</p>{table}")).is_some());
        assert!(read_blocks(&format!("<p>a</p>{table}{table}")).is_none());
    }

    #[test]
    fn deep_html_keeps_its_text() {
        for tag in ["div", "blockquote", "ul", "li", "b", "table", "td"] {
            let n = MAX_HTML / 16;
            let html = format!("<p>x</p>{}deep", format!("<{tag}>").repeat(n));
            let nodes = read_blocks(&html);
            // (Tables may be too many cells.)
            if tag != "table" && tag != "td" {
                assert!(format!("{nodes:?}").contains("deep"), "{tag}");
            }
        }
    }

    #[test]
    fn what_nests_deeper_than_markdown_is_read_is_its_text() {
        let list = |n: usize| format!("{}deep", "<ul><li><p>a</p>".repeat(n));
        assert!(pasted("", &[0], 0, &list(16)).contains("deep"));
        assert_eq!(pasted("", &[0], 0, &list(17)).trim_end(), "plain");
        // The levels the caret is in count too.
        assert!(pasted("- x", &[0, 0, 0], 1, &list(15)).contains("deep"));
        assert_eq!(
            pasted("- x", &[0, 0, 0], 1, &list(16)).trim_end(),
            "- xplain"
        );
    }

    #[test]
    fn a_copys_context_is_checked() {
        let slice = |context: &str| {
            let context = context.replace('"', "&quot;");
            pasted(
                "",
                &[0],
                0,
                &format!("<p data-pm-slice=\"1 1 {context}\">a</p>"),
            )
        };
        assert_eq!(
            slice(r#"["orderedList",{"start":3},"listItem",null]"#).trim_end(),
            "3. a"
        );
        assert_eq!(
            slice(r#"["orderedList",{"start":"x"},"listItem",null]"#).trim_end(),
            "1. a"
        );
        for context in [
            "[",
            "[1,2]",
            r#"["listItem"]"#,
            r#"["script",null]"#,
            r#"["bulletList",null]"#,
        ] {
            assert_eq!(slice(context).trim_end(), "a", "{context}");
        }
    }

    #[test]
    fn caps_what_its_links_take() {
        let long = format!("<a href=\"https://x.com/{}\">", "a".repeat(100_000));
        assert!(read_blocks(&format!("{long}{}</a>", "<b>b</b>c".repeat(14_000))).is_none());
        assert!(read_blocks(&format!("{long}<b>b</b>c</a>")).is_some());
        // Lines that are kept are nodes with the link too, in one text and with a short address.
        for end in ["\n", "\r", "&#10;"] {
            let lines = |n: usize| {
                let text = format!("a{}b", end.repeat(n));
                format!("<span style=\"white-space:pre\">{long}{text}</a></span>")
            };
            assert!(
                read_blocks(&lines(100_000 / end.len())).is_none(),
                "{end:?}"
            );
            assert!(read_blocks(&lines(100)).is_none(), "{end:?}");
            assert!(read_blocks(&lines(10)).is_some(), "{end:?}");
        }
        // However short the address is.
        let lines = |n: usize| format!("<pre><b><i>a{}b</i></b></pre>", "\n".repeat(n));
        assert!(read_blocks(&lines(20_001)).is_none());
        assert!(read_blocks(&lines(20_000)).is_some());
    }

    /// What is pasted is the same note after it is read again.
    #[test]
    fn stays_the_same_when_read_again() {
        for (html, markdown) in [
            (
                "<p><img src='https://x.com/a b(.png' alt='a\n\n```\nb ] `c` <b> \\' title='t \"u\"\n\nv'> after</p><p>z</p>",
                "![a ''' b 'c' b](https://x.com/a%20b%28.png \"t \u{201d}u\u{201d} v\") after\n\nz",
            ),
            (
                "<p><img src=https://x.com/a_(b).png alt='a [b] c'></p>",
                "![a [b] c](https://x.com/a_(b).png)",
            ),
            (
                "<p><a href=' https://x.com/a b\n\n```c)\"d\\e?f\\g '>t</a> after</p>",
                "[t](https://x.com/a%20b%60%60%60c%29%22d/e?f%5Cg) after",
            ),
            ("<ol start=99999999999><li>a</li></ol>", "1. a"),
            ("<ol start=999999999><li>a</li></ol>", "999999999. a"),
            (
                "<!--><p>a</p><!---><p>b</p><!-- > --><p>c</p>",
                "a\n\nb\n\nc",
            ),
        ] {
            let out = pasted("", &[0], 0, html);
            assert_eq!(out.trim_end(), markdown, "{html}");
            let again = super::super::super::serialize(&super::super::super::parse(&out));
            assert_eq!(again.trim_end(), markdown, "{html}, read again");
        }
        // One picture and nothing else, its text not outside it.
        let out = pasted(
            "",
            &[0],
            0,
            "<p>a <img src=https://x.com/p alt='x\n\n```'> b</p><p>c</p>",
        );
        let doc = super::super::super::parse(&out);
        assert_eq!(doc.content.len(), 2, "{doc:?}");
        assert!(doc.content[0].content.iter().any(|n| n.kind == "image"));
    }

    #[test]
    fn pictures_are_from_the_web_as_links_are() {
        for src in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "content://media/1",
            "java\nscript:alert(1)",
            "/p.png",
        ] {
            let html = format!("<p>a<img src=\"{src}\" alt=\"b\">c</p>");
            assert_eq!(pasted("", &[0], 0, &html).trim_end(), "ac", "{src}");
            let html = format!("<p>a<a data-picture=\"b\" data-src=\"{src}\">p</a>c</p>");
            assert_eq!(pasted("", &[0], 0, &html).trim_end(), "apc", "{src}");
        }
    }

    /// A node that has what it can't have, or not what it must.
    fn invalid(node: &Node) -> Option<&Node> {
        let wrong = node
            .content
            .iter()
            .enumerate()
            .any(|(i, n)| !takes(&node.kind, i > 0, &n.kind));
        let mut filled = node.clone();
        fill(&mut filled);
        if wrong || filled != *node {
            return Some(node);
        }
        node.content.iter().find_map(invalid)
    }

    /// Pieces of HTML in any order, at every kind of caret: a document, with all of the note's text.
    #[test]
    fn never_panics() {
        const PIECES: [&str; 30] = [
            "<p>",
            "</p>",
            "<ul>",
            "</ul>",
            "<ol start=0>",
            "<li>",
            "</li>",
            "<h2>",
            "</h2>",
            "<pre>",
            "</pre>",
            "<blockquote>",
            "</blockquote>",
            "<hr>",
            "<br>",
            "<b>",
            "</b>",
            "<table>",
            "</table>",
            "<tr>",
            "<td>",
            "<div>",
            "</div>",
            "a",
            " b ",
            "\n",
            "<img src=https://x.com/p.png>",
            "<li data-type=taskItem>",
            "<a href=https://x.com>",
            "<p data-pm-slice='1 1 [\"bulletList\",null,\"listItem\",null]'>",
        ];
        const PLACES: [(&str, &[usize], usize); 8] = [
            ("", &[0], 0),
            ("xy", &[0], 1),
            ("- a\n- b", &[0, 0, 0], 1),
            ("- a\n  - bc\n  - d\n- e", &[0, 0, 1, 0, 0], 1),
            ("- [ ] ab", &[0, 0, 0], 0),
            ("> a\n>\n> b", &[0, 0], 1),
            ("# ab", &[0], 2),
            ("| a | b |\n| --- | --- |\n| 1 | 2 |", &[0, 1, 0, 0], 1),
        ];
        let mut seed = 7_u64;
        for round in 0..2_000 {
            let mut html = String::new();
            for _ in 0..(round % 14 + 1) {
                seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
                let at = usize::try_from(seed >> 33).unwrap_or(0) % PIECES.len();
                html.push_str(PIECES[at]);
            }
            for (markdown, path, offset) in PLACES {
                // (In capitals, to tell the note's text from the paste's.)
                let markdown = markdown.to_uppercase();
                let capitals = |s: &str| s.matches(char::is_uppercase).collect::<String>();
                let out = pasted(&markdown, path, offset, &html);
                assert_eq!(capitals(&out), capitals(&markdown), "{markdown:?}, {html}");
            }
        }
    }
}
