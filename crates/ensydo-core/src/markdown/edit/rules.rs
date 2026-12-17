//! Typing: the input rules (`@tiptap/core`'s `InputRule`: StarterKit's, the task list's, and
//! `markdown-schema.ts`'s typed links, pictures and `- [ ] `), the autolink of a typed web
//! address and the unlinking of a space typed after a link.

use serde_json::Value;

use super::super::serialize::is_js_space;
use super::super::{Mark, Node};
use super::{Ed, inline, tree};

/// JavaScript's `\s`.
pub(super) fn is_space(c: char) -> bool {
    is_js_space(c)
}

/// The UTF-16 offset of a character index.
fn u16_at(chars: &[char], index: usize) -> usize {
    chars.iter().take(index).map(|c| c.len_utf16()).sum()
}

/// The text of a character range.
fn text_of(chars: &[char], from: usize, to: usize) -> String {
    chars.get(from..to).unwrap_or_default().iter().collect()
}

/// A rule that turns the textblock into another block.
enum Block {
    Heading(u8),
    Quote,
    Bullet,
    Ordered(u64),
    Task(bool),
    Dash(bool),
    Fence(Option<String>),
    Rule,
}

/// The block rules the text before the caret (with what's typed) is the trigger of, whole
/// (every one is anchored with `^` and `$`).
fn block_rules(full: &[char]) -> Vec<Block> {
    let mut out = Vec::new();
    let Some((&last, head)) = full.split_last() else {
        return out;
    };
    // `^(#{1,6})\s$`
    if is_space(last) && (1..=6).contains(&head.len()) && head.iter().all(|&c| c == '#') {
        out.push(Block::Heading(u8::try_from(head.len()).unwrap_or(1)));
    }
    let trimmed: Vec<char> = head.iter().copied().skip_while(|&c| is_space(c)).collect();
    if is_space(last) {
        // `^\s*>\s$`
        if trimmed == ['>'] {
            out.push(Block::Quote);
        }
        // `^\s*([-+*])\s$`
        if matches!(trimmed.as_slice(), ['-' | '+' | '*']) {
            out.push(Block::Bullet);
        }
        // `^\s*(\[([( |x])?\])\s$`
        match trimmed.as_slice() {
            ['[', ']'] => out.push(Block::Task(false)),
            ['[', c @ ('(' | ' ' | '|' | 'x'), ']'] => out.push(Block::Task(*c == 'x')),
            _ => {}
        }
        // `^\[([ xX]?)\]\s$`
        match head {
            ['[', ']'] => out.push(Block::Dash(false)),
            ['[', c @ (' ' | 'x' | 'X'), ']'] => out.push(Block::Dash(*c != ' ')),
            _ => {}
        }
        // `^(\d+)\.\s$`
        if let Some((&'.', digits)) = head.split_last()
            && !digits.is_empty()
            && digits.iter().all(char::is_ascii_digit)
            && let Ok(n) = digits.iter().collect::<String>().parse::<u64>()
        {
            out.push(Block::Ordered(n));
        }
        // `^(?:---|—-|___\s|\*\*\*\s)$`
        if matches!(head, ['_', '_', '_'] | ['*', '*', '*']) {
            out.push(Block::Rule);
        }
    }
    // ``^```([a-z]+)?[\s\n]$`` and the same with `~~~`
    if is_space(last) {
        for fence in ['`', '~'] {
            if let Some(lang) = head.strip_prefix(&[fence, fence, fence])
                && lang.iter().all(char::is_ascii_lowercase)
            {
                out.push(Block::Fence(
                    (!lang.is_empty()).then(|| lang.iter().collect()),
                ));
            }
        }
    }
    if matches!(full, ['-', '-', '-'] | ['—', '-']) {
        out.push(Block::Rule);
    }
    out
}

/// `(opener, content start, closer)` of `**x**`-like text at the end: the delimiter `n` times, the
/// content without the delimiter character, the delimiter again; the opener at the start or after
/// a space; the content not only spaces.
fn delimited(full: &[char], d: char, n: usize) -> Option<(usize, usize, usize)> {
    let closer = full.len().checked_sub(n)?;
    if full.get(closer..)?.iter().any(|&c| c != d) {
        return None;
    }
    let mut start = closer;
    while start > 0 && full.get(start - 1).is_some_and(|&c| c != d) {
        start -= 1;
    }
    if start == closer {
        return None;
    }
    let opener = start.checked_sub(n)?;
    if full.get(opener..start)?.iter().any(|&c| c != d) {
        return None;
    }
    if opener > 0 && !full.get(opener - 1).is_some_and(|&c| is_space(c)) {
        return None;
    }
    if full.get(start..closer)?.iter().all(|&c| is_space(c)) {
        return None;
    }
    Some((opener, start, closer))
}

/// The inline code rule's match: `` `x` `` at the end, the opening backtick not after another.
fn code_span(full: &[char]) -> Option<(usize, usize, usize)> {
    let closer = full.len().checked_sub(1)?;
    if full.get(closer) != Some(&'`') {
        return None;
    }
    let mut start = closer;
    while start > 0 && full.get(start - 1).is_some_and(|&c| c != '`') {
        start -= 1;
    }
    if start == closer {
        return None;
    }
    let opener = start.checked_sub(1)?;
    if opener > 0 && full.get(opener - 1) == Some(&'`') {
        return None;
    }
    Some((opener, start, closer))
}

/// The address part of a typed link, from `(` on: `(?:[^()\s]|\([^()\s]*\))+` then `)`, which
/// is the last character. Returns where the address ends.
fn address_end(full: &[char], from: usize) -> Option<usize> {
    let mut j = from;
    while let Some(&c) = full.get(j) {
        if c == '(' {
            let mut k = j + 1;
            while full
                .get(k)
                .is_some_and(|&c| !matches!(c, '(' | ')') && !is_space(c))
            {
                k += 1;
            }
            if full.get(k) != Some(&')') {
                break;
            }
            j = k + 1;
        } else if c == ')' || is_space(c) {
            break;
        } else {
            j += 1;
        }
    }
    (j > from && j + 1 == full.len() && full.get(j) == Some(&')')).then_some(j)
}

/// A typed `[text](address)` or `![alt](address)` at the end: `(start, text end, address end)`.
fn typed_link(full: &[char], picture: bool) -> Option<(usize, usize, usize)> {
    if full.last() != Some(&')') {
        return None;
    }
    (0..full.len()).find_map(|i| {
        let open = if picture {
            (full.get(i) == Some(&'!')).then_some(i + 1)?
        } else {
            if i > 0 && full.get(i - 1) == Some(&'!') {
                return None;
            }
            i
        };
        if full.get(open) != Some(&'[') {
            return None;
        }
        let mut k = open + 1;
        while full.get(k).is_some_and(|&c| !matches!(c, '[' | ']' | '\n')) {
            k += 1;
        }
        if (k == open + 1 && !picture) || full.get(k) != Some(&']') || full.get(k + 1) != Some(&'(')
        {
            return None;
        }
        let end = address_end(full, k + 2)?;
        Some((i, k, end))
    })
}

impl Ed {
    /// `InputRule`'s `run` for what was typed (`inserted`: already in the text before the caret,
    /// else a key that inserts nothing, Enter): the first rule that matches and applies.
    ///
    /// Like the web's, it reads the nodes overlapping the last 500 characters before the caret,
    /// whole (so a `^` rule can match in the middle of a long line), and none runs next to a text with the code mark
    /// (`near_code`: the node before the caret, else the one after, has it).
    pub(super) fn run_rules(&mut self, typed: &str, inserted: bool, near_code: bool) -> bool {
        if self.in_code() || near_code {
            return false;
        }
        let typed_len = typed.encode_utf16().count();
        let (before, _) = inline::split_at(self.content(), self.offset);
        // The 500 characters are those before what's typed, which the web adds to them.
        let pre = inline::len(&before).saturating_sub(if inserted { typed_len } else { 0 });
        let window = pre.saturating_sub(500);
        // Whole nodes: the web takes the text of every node that overlaps the last 500 characters,
        // from that node's start.
        let mut base = 0;
        let mut end = 0;
        for node in self.content() {
            let start = end;
            end += inline::len(std::slice::from_ref(node));
            if end > window {
                base = start;
                break;
            }
        }
        let base = base.min(self.offset);
        if base == 0 {
            return self.run_rules_in(typed, inserted);
        }
        let (prefix, tail) = inline::split_at(self.content(), base);
        self.set_content(tail);
        self.offset -= base;
        let done = self.run_rules_in(typed, inserted);
        let joined = inline::join(prefix, self.content().to_vec());
        self.set_content(joined);
        self.offset += base;
        done
    }

    /// [`Self::run_rules`] on the text it looks at.
    fn run_rules_in(&mut self, typed: &str, inserted: bool) -> bool {
        let (before, rest) = inline::split_at(self.content(), self.offset);
        let mut full: Vec<char> = inline::text_of(&before).chars().collect();
        if !inserted {
            full.extend(typed.chars());
        }
        for rule in block_rules(&full) {
            if self.block_rule(rule, &rest) {
                self.stored = None;
                return true;
            }
        }
        if !inserted {
            return false;
        }
        for (d, n, kind) in [
            ('*', 2, "bold"),
            ('_', 2, "bold"),
            ('*', 1, "italic"),
            ('_', 1, "italic"),
            ('~', 2, "strike"),
        ] {
            if let Some(m) = delimited(&full, d, n)
                && self.mark_rule(&full, m, n, kind)
            {
                return true;
            }
        }
        if let Some(m) = code_span(&full)
            && self.mark_rule(&full, m, 1, "code")
        {
            return true;
        }
        if let Some(m) = typed_link(&full, true)
            && self.picture_rule(&full, m)
        {
            return true;
        }
        if let Some(m) = typed_link(&full, false)
            && self.link_rule(&full, m)
        {
            return true;
        }
        false
    }

    /// A block rule: the trigger text gone, the block changed.
    fn block_rule(&mut self, rule: Block, rest: &[Node]) -> bool {
        let rest = rest.to_vec();
        match rule {
            Block::Heading(level) => {
                if !self.can_host() || self.in_code() {
                    return false;
                }
                self.set_content(rest);
                self.offset = 0;
                let path = self.path.clone();
                if let Some(b) = self.node_mut(&path) {
                    b.kind = "heading".to_owned();
                    b.attrs.clear();
                    b.attrs.insert("level".to_owned(), Value::from(level));
                }
                true
            }
            Block::Quote => self.wrap_rule(rest, &Node::new("blockquote"), None, |_| true),
            Block::Bullet => self.wrap_rule(
                rest,
                &Node::new("bulletList"),
                Some(Node::new("listItem")),
                |_| true,
            ),
            Block::Ordered(n) => {
                let mut list = Node::new("orderedList");
                list.attrs.insert("start".to_owned(), Value::from(n));
                self.wrap_rule(rest, &list, Some(Node::new("listItem")), move |prev| {
                    let start = prev.attr("start").and_then(Value::as_u64).unwrap_or(1);
                    u64::try_from(prev.content.len()).is_ok_and(|c| c + start == n)
                })
            }
            Block::Task(checked) => {
                let item = Node::new("taskItem").with_attr("checked", Value::from(checked));
                self.wrap_rule(rest, &Node::new("taskList"), Some(item), |_| false)
            }
            Block::Dash(checked) => self.dash_rule(rest, checked),
            Block::Fence(lang) => {
                if !self.can_host() {
                    return false;
                }
                let text = inline::text_of(&rest).replace('\u{fffc}', "");
                self.set_content(if text.is_empty() {
                    Vec::new()
                } else {
                    vec![Node::text(&text, Vec::new())]
                });
                self.offset = 0;
                let path = self.path.clone();
                if let Some(b) = self.node_mut(&path) {
                    b.kind = "codeBlock".to_owned();
                    b.attrs.clear();
                    b.attrs
                        .insert("language".to_owned(), lang.map_or(Value::Null, Value::from));
                }
                true
            }
            Block::Rule => self.rule_rule(rest),
        }
    }

    /// The wrapping rules: quote, lists.
    fn wrap_rule(
        &mut self,
        rest: Vec<Node>,
        wrap: &Node,
        item: Option<Node>,
        join: impl Fn(&Node) -> bool,
    ) -> bool {
        if !self.can_host() {
            return false;
        }
        self.set_content(rest);
        self.offset = 0;
        self.wrap_block(wrap, item, join);
        true
    }

    /// `- [ ] ` typed in a bulleted item's first line (`DashCheckbox`): the item as a checkbox in a
    /// list of its own.
    fn dash_rule(&mut self, rest: Vec<Node>, checked: bool) -> bool {
        let n = self.path.len();
        if n < 3 || self.path.last() != Some(&0) {
            return false;
        }
        let list_path: Vec<usize> = self
            .path
            .get(..n - 2)
            .map(<[usize]>::to_vec)
            .unwrap_or_default();
        let item_index = self.path.get(n - 2).copied().unwrap_or(0);
        let Some(item) = self.node(
            &list_path
                .iter()
                .copied()
                .chain([item_index])
                .collect::<Vec<_>>(),
        ) else {
            return false;
        };
        let Some(list) = self.node(&list_path) else {
            return false;
        };
        if item.kind != "listItem" || list.kind != "bulletList" {
            return false;
        }
        self.set_content(rest);
        let Some((&list_index, parent_path)) = list_path.split_last() else {
            return false;
        };
        let Some(list) = self.node(&list_path).cloned() else {
            return false;
        };
        let Some(item) = list.content.get(item_index).cloned() else {
            return false;
        };
        let before: Vec<Node> = list.content.get(..item_index).unwrap_or_default().to_vec();
        let after: Vec<Node> = list
            .content
            .get(item_index + 1..)
            .unwrap_or_default()
            .to_vec();
        let task = Node::new("taskList").with_content(vec![
            Node::new("taskItem")
                .with_attr("checked", Value::from(checked))
                .with_content(item.content),
        ]);
        let has_before = !before.is_empty();
        let mut parts = Vec::new();
        if has_before {
            parts.push(tree::copy_with(&list, before));
        }
        parts.push(task);
        if !after.is_empty() {
            parts.push(tree::copy_with(&list, after));
        }
        let Some(parent) = self.node_mut(parent_path) else {
            return false;
        };
        parent.content.splice(list_index..=list_index, parts);
        self.path = parent_path.to_vec();
        self.path
            .extend([list_index + usize::from(has_before), 0, 0]);
        self.offset = 0;
        self.past = true;
        true
    }

    /// `---` typed: a horizontal rule before the line, the caret in the line after it.
    fn rule_rule(&mut self, rest: Vec<Node>) -> bool {
        if !self.can_host() {
            return false;
        }
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return false;
        };
        let Some(parent) = self.node_mut(&parent_path) else {
            return false;
        };
        let mut line = tree::paragraph();
        line.content = rest;
        parent
            .content
            .splice(index..=index, [Node::new("horizontalRule"), line]);
        self.path = parent_path;
        self.path.push(index + 1);
        self.offset = 0;
        true
    }

    /// The mark rules: the content between the delimiters gets the mark, the delimiters go,
    /// and what is typed next doesn't get it (`markInputRule`).
    fn mark_rule(&mut self, full: &[char], m: (usize, usize, usize), n: usize, kind: &str) -> bool {
        let (opener, start, closer) = m;
        let caret = self.offset;
        let (o, s, c) = (
            u16_at(full, opener),
            u16_at(full, start),
            u16_at(full, closer),
        );
        let content = self.content().to_vec();
        let in_range = inline::slice(&content, o, caret);
        if kind != "code" && in_range.iter().any(|n| inline::has_kind(&n.marks, "code")) {
            return false;
        }
        let _ = n;
        let content = inline::delete(&content, c, caret);
        let content = inline::delete(&content, o, s);
        let end = o + (c - s);
        let mark = Mark::new(kind);
        let content = inline::map_marks(&content, o, end, |marks| inline::add_mark(marks, &mark));
        let after = inline::remove_kind(&inline::marks_at(&content, end), kind);
        self.set_content(content);
        self.offset = end;
        self.stored = Some(after);
        true
    }

    /// A typed `[text](address)`: the text, linked.
    fn link_rule(&mut self, full: &[char], m: (usize, usize, usize)) -> bool {
        let (start, text_end, end) = m;
        let address = text_of(full, text_end + 2, end);
        let Some(href) = safe_href(&address) else {
            return false;
        };
        let text = text_of(full, start + 1, text_end);
        let mut link = Mark::new("link");
        link.attrs.insert("href".to_owned(), Value::from(href));
        link.attrs.insert("title".to_owned(), Value::Null);
        let from = u16_at(full, start);
        let caret = self.offset;
        let (before, _) = inline::split_at(self.content(), from);
        let (_, after) = inline::split_at(self.content(), caret);
        let content = inline::join(
            inline::join(before, vec![Node::text(&text, vec![link])]),
            after,
        );
        self.offset = from + text.encode_utf16().count();
        let now = inline::remove_kind(&inline::marks_at(&content, self.offset), "link");
        self.set_content(content);
        self.stored = Some(now);
        true
    }

    /// A typed `![alt](address)`: the picture.
    fn picture_rule(&mut self, full: &[char], m: (usize, usize, usize)) -> bool {
        let (start, text_end, end) = m;
        let address = text_of(full, text_end + 2, end);
        if safe_href(&address).is_none() {
            return false;
        }
        let alt = text_of(full, start + 2, text_end);
        let image = Node::new("image")
            .with_attr("src", Value::from(address))
            .with_attr("alt", Value::from(alt))
            .with_attr("title", Value::Null);
        let from = u16_at(full, start);
        let (before, _) = inline::split_at(self.content(), from);
        let (_, after) = inline::split_at(self.content(), self.offset);
        self.set_content(inline::join(inline::join(before, vec![image]), after));
        self.offset = from + 1;
        true
    }

    /// `unlinkTrailingWhitespace`: a space typed after a link is not part of it.
    pub(super) fn unlink_trailing_whitespace(&mut self, typed: &str) {
        let ws = typed
            .chars()
            .rev()
            .take_while(|&c| is_space(c))
            .map(char::len_utf16)
            .sum::<usize>();
        if ws == 0 {
            return;
        }
        let caret = self.offset;
        let from = caret.saturating_sub(ws);
        let content = self.content().to_vec();
        let zone = inline::slice(&content, from, caret);
        let links: Vec<Mark> = zone
            .iter()
            .flat_map(|n| n.marks.iter())
            .filter(|m| m.kind == "link")
            .cloned()
            .collect();
        if links.is_empty() {
            return;
        }
        let (_, after) = inline::split_at(&content, caret);
        if after
            .first()
            .is_some_and(|n| links.iter().any(|l| n.marks.contains(l)))
        {
            return;
        }
        let content = inline::map_marks(&content, from, caret, |m| inline::remove_kind(m, "link"));
        self.stored = Some(inline::marks_at(&content, caret));
        self.set_content(content);
    }

    /// The autolink: the word before the caret, when it is a web address, gets the link.
    pub(super) fn autolink(&mut self) {
        let (before, _) = inline::split_at(self.content(), self.offset);
        let chars: Vec<char> = inline::text_of(&before)
            .chars()
            .map(|c| if c == '\u{fffc}' { ' ' } else { c })
            .collect();
        let end = chars
            .iter()
            .rposition(|&c| !is_space(c))
            .map_or(0, |i| i + 1);
        let start = chars
            .get(..end)
            .and_then(|h| h.iter().rposition(|&c| is_space(c)))
            .map_or(0, |i| i + 1);
        let Some(word) = chars.get(start..end).filter(|w| !w.is_empty()) else {
            return;
        };
        let Some((a, b, href)) = link_word(word) else {
            return;
        };
        let (from, to) = (u16_at(&chars, start + a), u16_at(&chars, start + b));
        let content = self.content().to_vec();
        let zone = inline::slice(&content, from, to);
        if zone
            .iter()
            .any(|n| inline::has_kind(&n.marks, "code") || inline::has_kind(&n.marks, "link"))
        {
            return;
        }
        let mut link = Mark::new("link");
        link.attrs.insert("href".to_owned(), Value::from(href));
        link.attrs.insert("title".to_owned(), Value::Null);
        let content = inline::map_marks(&content, from, to, |m| inline::add_mark(m, &link));
        self.set_content(content);
    }
}

/// A word that is a web address as a whole, alone or in parentheses or brackets: where the address
/// starts and ends in the word, and its `href`. As linkify takes them: `http://` and `https://`
/// with any host (`localhost:3000`, `203.0.113.5`), a domain that ends in a top-level domain of
/// [`tlds`] (`example.com`, `www.x.org/a`; the `href` gets `https://`), and an email address
/// (`mailto:`).
pub(super) fn link_word(word: &[char]) -> Option<(usize, usize, String)> {
    let wrapped = matches!(
        (word.first(), word.last()),
        (Some('('), Some(')')) | (Some('['), Some(']'))
    );
    let (offset, inner) = if wrapped && word.len() > 2 {
        (1, word.get(1..word.len() - 1)?)
    } else {
        (0, word)
    };
    let text: String = inner.iter().collect();
    let lower = text.to_ascii_lowercase();
    let scheme = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"));
    let (rest, href, with_scheme) = if let Some(r) = scheme {
        (r.to_owned(), text.clone(), true)
    } else if let Some(href) = email_href(&text, &lower) {
        return Some((offset, offset + inner.len(), href));
    } else {
        (lower.clone(), format!("https://{text}"), false)
    };
    let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = rest.get(..host_end)?;
    let (host, port) = match authority.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    if port.is_some_and(|p| p.is_empty() || !p.chars().all(|c| c.is_ascii_digit())) {
        return None;
    }
    if with_scheme {
        if host.is_empty()
            || !host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        {
            return None;
        }
    } else if !is_domain(host) {
        return None;
    }
    let tail = rest.get(host_end..)?;
    if !with_scheme && !tail.is_empty() && !tail.starts_with('/') {
        return None;
    }
    if tail.chars().any(|c| c == '<' || c == '>')
        || tail.chars().last().is_some_and(|c| {
            matches!(
                c,
                '.' | ',' | ';' | ':' | '!' | '?' | '\'' | '"' | ')' | ']'
            )
        })
    {
        return None;
    }
    Some((offset, offset + inner.len(), href))
}

/// A domain without a scheme: labels of letters, digits and inner hyphens, the last a top-level
/// domain (lower case). (`localhost` is not one: the web's autolink leaves it.)
fn is_domain(host: &str) -> bool {
    let labels: Vec<&str> = host.split('.').collect();
    labels.len() >= 2
        && labels.iter().all(|l| {
            !l.is_empty()
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
        && labels.last().is_some_and(|t| super::tlds::is_tld(t))
}

/// `mailto:` and the address, for a word that is an email address as a whole.
fn email_href(text: &str, lower: &str) -> Option<String> {
    let (local, _) = text.split_once('@')?;
    let (_, domain) = lower.split_once('@')?;
    let local_ok = local
        .chars()
        .next()
        .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
        && local
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+' | '%'));
    (local_ok && is_domain(domain)).then(|| format!("mailto:{text}"))
}

/// Percent-encodes the characters a URL part must not hold, as the URL standard's encode sets.
fn encode(part: &str, extra: &[char]) -> String {
    let mut out = String::new();
    for c in part.chars() {
        if c.is_ascii() && !c.is_ascii_control() && c != ' ' && c != '"' && !extra.contains(&c) {
            out.push(c);
        } else {
            let mut buf = [0u8; 4];
            for b in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

/// The path without its `.` and `..` segments.
fn clean_path(path: &str) -> String {
    let mut segments: Vec<&str> = Vec::new();
    let all: Vec<&str> = path.split('/').collect();
    for (i, seg) in all.iter().enumerate() {
        let last = i + 1 == all.len();
        match seg.to_ascii_lowercase().as_str() {
            "." | "%2e" => {
                if last {
                    segments.push("");
                }
            }
            ".." | ".%2e" | "%2e." | "%2e%2e" => {
                if segments.len() > 1 {
                    segments.pop();
                }
                if last {
                    segments.push("");
                }
            }
            _ => segments.push(seg),
        }
    }
    segments.join("/")
}

/// `safeHref` (`apps/web/src/lib/links.ts`): the address as the URL standard writes it, for web
/// and mail addresses only (an address without a scheme gets `https://`); `None` for anything
/// else. (Hosts with non-ASCII letters are not accepted here.)
pub(in crate::markdown) fn safe_href(url: &str) -> Option<String> {
    let scheme_len = url.find(':').filter(|&i| {
        url.get(..i).is_some_and(|s| {
            s.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
        })
    });
    let with_scheme = if scheme_len.is_some() {
        url.to_owned()
    } else if url.get(..4).is_some_and(|p| p.eq_ignore_ascii_case("www.")) || bare_domain(url) {
        format!("https://{url}")
    } else {
        return None;
    };
    let (scheme, rest) = with_scheme.split_once(':')?;
    let scheme = scheme.to_ascii_lowercase();
    match scheme.as_str() {
        "mailto" => Some(format!("mailto:{}", encode(rest, &[]))),
        "http" | "https" => {
            let rest = rest.trim_start_matches(['/', '\\']);
            let (before_frag, fragment) = match rest.split_once('#') {
                Some((a, f)) => (a, Some(f)),
                None => (rest, None),
            };
            let (before_query, query) = match before_frag.split_once('?') {
                Some((a, q)) => (a, Some(q)),
                None => (before_frag, None),
            };
            let split = before_query.find(['/', '\\']).unwrap_or(before_query.len());
            let authority = before_query.get(..split)?;
            let path = before_query.get(split..)?.replace('\\', "/");
            let (userinfo, hostport) = match authority.rsplit_once('@') {
                Some((u, h)) => (Some(u), h),
                None => (None, authority),
            };
            let (host, port) = match hostport.rsplit_once(':') {
                Some((h, p)) => (h, p),
                None => (hostport, ""),
            };
            let host = host.to_ascii_lowercase();
            if host.is_empty()
                || !host.is_ascii()
                || host.chars().any(|c| {
                    c.is_ascii_control()
                        || matches!(
                            c,
                            ' ' | '#'
                                | '%'
                                | '/'
                                | ':'
                                | '<'
                                | '>'
                                | '?'
                                | '@'
                                | '['
                                | '\\'
                                | ']'
                                | '^'
                                | '|'
                        )
                })
                || !port.chars().all(|c| c.is_ascii_digit())
            {
                return None;
            }
            let port = if port.is_empty() {
                None
            } else {
                let n: u32 = port.parse().ok()?;
                if n > 65535 {
                    return None;
                }
                let default = if scheme == "http" { 80 } else { 443 };
                (n != default).then_some(n)
            };
            let path = if path.is_empty() {
                "/".to_owned()
            } else {
                clean_path(&path)
            };
            let mut out = format!("{scheme}://");
            if let Some(u) = userinfo {
                out.push_str(&encode(
                    u,
                    &[
                        '/', ':', ';', '=', '@', '[', '\\', ']', '^', '|', '?', '#', '<', '>', '`',
                        '{', '}',
                    ],
                ));
                out.push('@');
            }
            out.push_str(&host);
            if let Some(p) = port {
                out.push_str(&format!(":{p}"));
            }
            out.push_str(&encode(&path, &['<', '>', '`', '{', '}', '^', '?', '#']));
            if let Some(q) = query {
                out.push('?');
                out.push_str(&encode(q, &['<', '>', '\'', '#']));
            }
            if let Some(f) = fragment {
                out.push('#');
                out.push_str(&encode(f, &['<', '>', '`']));
            }
            Some(out)
        }
        _ => None,
    }
}

/// `^[^\s/]+\.[a-z]{2,}(\/|$)`: an address that starts with a domain.
fn bare_domain(url: &str) -> bool {
    let host = url.split('/').next().unwrap_or("");
    if host.chars().any(is_space) || host.is_empty() {
        return false;
    }
    let Some((head, tld)) = host.rsplit_once('.') else {
        return false;
    };
    !head.is_empty() && tld.len() >= 2 && tld.chars().all(|c| c.is_ascii_alphabetic())
}
