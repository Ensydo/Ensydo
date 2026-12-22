//! What an external calendar's event card shows besides its facts (the web's `event-text.ts`,
//! Rv6Ratd8): its description as text with the links that open (web, mail, phone; an HTML
//! description's `<a href>` kept), without the join block a call button replaces (Proton's
//! `~-~%~!~` and Google's `-::~:~::~` marker lines and what's between them), the call service's
//! name and where the location opens. Only text and checked links come out: nothing from a
//! calendar is ever shown as markup.

use serde::{Deserialize, Serialize};

/// A run of the description: text, and the link it opens when it's one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DescPart {
    /// What it says.
    pub text: String,
    /// The checked link (`http(s):`, `mailto:` or `tel:`), when it's one.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub href: Option<String>,
}

impl DescPart {
    fn text(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            href: None,
        }
    }
}

/// `s[from..to]`, at char boundaries the callers found (ASCII scans); empty where it's not one.
fn cut(s: &str, from: usize, to: usize) -> &str {
    s.get(from..to).unwrap_or_default()
}

/// JS's `\w`.
fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// `str.slice(n)` with an ASCII prefix matched without case.
fn strip_prefix_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    let head = s.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| cut(s, prefix.len(), s.len()))
}

/// `eventHref`: only web, mail and phone links open; anything else stays text.
#[must_use]
pub fn event_href(url: &str) -> Option<String> {
    let raw = url.trim();
    if let Some(rest) = strip_prefix_ci(raw, "tel:") {
        let digits: String = rest
            .chars()
            .filter(|c| c.is_ascii_digit() || "+*#,;".contains(*c))
            .collect();
        let mut run = 0;
        let three = digits.chars().any(|c| {
            run = if c.is_ascii_digit() { run + 1 } else { 0 };
            run >= 3
        });
        return three.then(|| format!("tel:{digits}"));
    }
    let scheme = raw.find(':').is_some_and(|at| {
        let s = cut(raw, 0, at);
        s.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
    });
    let with_scheme = if scheme {
        raw.to_owned()
    } else if strip_prefix_ci(raw, "www.").is_some() {
        format!("https://{raw}")
    } else {
        return None;
    };
    let u = url::Url::parse(&with_scheme).ok()?;
    matches!(u.scheme(), "http" | "https" | "mailto").then(|| u.as_str().to_owned())
}

/// `decodeEntities`: `&amp;`, `&#38;`, `&#x26;` and the like as their characters.
fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('&') {
        out.push_str(cut(rest, 0, at));
        let after = cut(rest, at + 1, rest.len());
        let (body, kind) = if let Some(hex) = after
            .strip_prefix("#x")
            .or_else(|| after.strip_prefix("#X"))
        {
            let n = hex.chars().take_while(char::is_ascii_hexdigit).count();
            (cut(hex, 0, n), 16)
        } else if let Some(dec) = after.strip_prefix('#') {
            let n = dec.chars().take_while(char::is_ascii_digit).count();
            (cut(dec, 0, n), 10)
        } else {
            let n = after.chars().take_while(char::is_ascii_alphabetic).count();
            (cut(after, 0, n), 0)
        };
        let end = body.as_ptr() as usize - after.as_ptr() as usize + body.len();
        if body.is_empty() || !cut(after, end, after.len()).starts_with(';') {
            out.push('&');
            rest = after;
            continue;
        }
        let whole = cut(rest, at, at + 2 + end);
        let decoded = if kind == 0 {
            match body.to_ascii_lowercase().as_str() {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                _ => None,
            }
        } else {
            u32::from_str_radix(body, kind)
                .ok()
                .filter(|c| *c > 0)
                .and_then(char::from_u32)
        };
        match decoded {
            Some(c) => out.push(c),
            None => out.push_str(whole),
        }
        rest = cut(after, end + 1, after.len());
    }
    out.push_str(rest);
    out
}

/// The tags that make a description HTML. Anything else in `<…>` is text: Outlook's plain text
/// has "Join<https://teams…>" and "Ann <ann@example.com>".
const TAGS: &[&str] = &[
    "a",
    "abbr",
    "b",
    "blockquote",
    "body",
    "br",
    "code",
    "div",
    "em",
    "font",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "head",
    "hr",
    "html",
    "i",
    "img",
    "li",
    "meta",
    "ol",
    "p",
    "pre",
    "s",
    "small",
    "span",
    "strike",
    "strong",
    "style",
    "script",
    "sub",
    "sup",
    "table",
    "tbody",
    "td",
    "th",
    "thead",
    "title",
    "tr",
    "u",
    "ul",
];

fn known(name: &str) -> bool {
    TAGS.iter().any(|t| t.eq_ignore_ascii_case(name))
}

/// A tag at the start of `s` (`<\s*(\/?)\s*([a-z][a-z0-9]*)(?=[\s/>])([^>]*)>`): whether it
/// closes, its name, its attributes and its length.
fn tag_at(s: &str) -> Option<(bool, &str, &str, usize)> {
    let mut i = 1;
    let skip = |i: &mut usize| {
        while cut(s, *i, s.len()).starts_with(char::is_whitespace) {
            *i += cut(s, *i, s.len()).chars().next().map_or(1, char::len_utf8);
        }
    };
    skip(&mut i);
    let close = cut(s, i, s.len()).starts_with('/');
    if close {
        i += 1;
        skip(&mut i);
    }
    let name_len = cut(s, i, s.len())
        .char_indices()
        .take_while(|(k, c)| {
            if *k == 0 {
                c.is_ascii_alphabetic()
            } else {
                c.is_ascii_alphanumeric()
            }
        })
        .count();
    if name_len == 0 {
        return None;
    }
    let name = cut(s, i, i + name_len);
    i += name_len;
    let next = cut(s, i, s.len()).chars().next()?;
    if !(next.is_whitespace() || next == '/' || next == '>') {
        return None;
    }
    let end = cut(s, i, s.len()).find('>')? + i;
    Some((close, name, cut(s, i, end), end + 1))
}

/// `HAS_TAG`: a tag the description being HTML is told by.
fn has_tag(s: &str) -> bool {
    let Some(last_gt) = s.rfind('>') else {
        return false;
    };
    s.match_indices('<').any(|(at, _)| {
        let t = cut(s, at, s.len());
        let after = cut(t, 1, t.len())
            .strip_prefix('/')
            .unwrap_or(cut(t, 1, t.len()));
        let n = after
            .chars()
            .take_while(char::is_ascii_alphanumeric)
            .count();
        n > 0
            && known(cut(after, 0, n))
            && cut(after, n, after.len())
                .chars()
                .next()
                .is_some_and(|c| c.is_whitespace() || c == '/' || c == '>')
            // A `>` after the name: the last one is, not a scan to the end at every `<`.
            && last_gt >= at + (t.len() - after.len()) + n
    })
}

/// `HIDDEN`: what's inside `<style>`, `<script>`, `<head>` and `<title>` never shows.
fn without_hidden(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut from = 0;
    let mut search = 0;
    let last_gt = lower.rfind('>');
    // The names whose closing tag isn't anywhere after a failed search: none comes later either.
    let mut unclosed: Vec<&str> = Vec::new();
    while let Some(rel) = cut(&lower, search, lower.len()).find('<') {
        let at = search + rel;
        search = at + 1;
        let Some(name) = ["style", "script", "head", "title"]
            .into_iter()
            .find(|n| cut(&lower, at + 1, lower.len()).starts_with(n))
        else {
            continue;
        };
        let after = at + 1 + name.len();
        if cut(&lower, after, lower.len()).starts_with(word)
            || unclosed.contains(&name)
            || last_gt.is_none_or(|g| g < after)
        {
            continue;
        }
        let Some(open_end) = cut(&lower, after, lower.len())
            .find('>')
            .map(|k| after + k + 1)
        else {
            continue;
        };
        let closing = format!("</{name}");
        let mut look = open_end;
        let mut end = None;
        while let Some(k) = cut(&lower, look, lower.len()).find(&closing) {
            let c = look + k + closing.len();
            let ws =
                cut(&lower, c, lower.len()).len() - cut(&lower, c, lower.len()).trim_start().len();
            if cut(&lower, c + ws, lower.len()).starts_with('>') {
                end = Some(c + ws + 1);
                break;
            }
            look = c;
        }
        let Some(end) = end else {
            unclosed.push(name);
            continue;
        };
        out.push_str(cut(html, from, at));
        from = end;
        search = end;
    }
    out.push_str(cut(html, from, html.len()));
    out
}

/// `[ \t]*\n[ \t]*` as one space: an HTML text's line breaks.
fn unwrap_lines(s: &str) -> String {
    if !s.contains('\n') {
        return s.to_owned();
    }
    let lines: Vec<&str> = s.split('\n').collect();
    let mut out = String::with_capacity(s.len());
    for (i, line) in lines.iter().enumerate() {
        let mut l = *line;
        if i > 0 {
            l = l.trim_start_matches([' ', '\t']);
        }
        if i + 1 < lines.len() {
            l = l.trim_end_matches([' ', '\t']);
        }
        if i > 0 {
            out.push(' ');
        }
        out.push_str(l);
    }
    out
}

/// The `href` of a tag's attributes.
fn href_of(attrs: &str) -> Option<String> {
    let lower = attrs.to_ascii_lowercase();
    let mut from = 0;
    while let Some(k) = cut(&lower, from, lower.len()).find("href") {
        let at = from + k;
        from = at + 4;
        if cut(attrs, 0, at).chars().next_back().is_some_and(word) {
            continue;
        }
        let rest = cut(attrs, at + 4, attrs.len()).trim_start();
        let Some(rest) = rest.strip_prefix('=') else {
            continue;
        };
        let rest = rest.trim_start();
        // `"…"`, `'…'`, or else the run up to a space (an unclosed quote is in it, as in JS).
        let quoted = ['"', '\''].into_iter().find_map(|q| {
            let inner = rest.strip_prefix(q)?;
            inner.find(q).map(|e| cut(inner, 0, e))
        });
        let value = quoted.or_else(|| {
            let n = rest
                .find(|c: char| c.is_whitespace() || c == '>')
                .unwrap_or(rest.len());
            (n > 0).then(|| cut(rest, 0, n))
        });
        if let Some(v) = value {
            return Some(decode_entities(v));
        }
    }
    None
}

const BLOCK_END: &[&str] = &[
    "/p",
    "/div",
    "/li",
    "/ul",
    "/ol",
    "/h1",
    "/h2",
    "/h3",
    "/h4",
    "/h5",
    "/h6",
    "/tr",
    "/table",
    "/blockquote",
];

/// `htmlParts`: tags dropped, line breaks for `<br>` and block ends, "• " for list items,
/// `<a href>` kept as links (when it's one that opens).
fn html_parts(html: &str) -> Vec<DescPart> {
    struct Link {
        href: Option<String>,
        text: String,
    }
    let html = without_hidden(html);
    let mut out: Vec<DescPart> = Vec::new();
    let mut link: Option<Link> = None;
    let text = |t: &str, link: &mut Option<Link>, out: &mut Vec<DescPart>| {
        if t.is_empty() {
            return;
        }
        match link {
            Some(l) => l.text.push_str(t),
            None => out.push(DescPart::text(t)),
        }
    };
    let mut last = 0;
    let mut i = 0;
    // A tag or comment ends on a `>`: past the last one there's none, and a comment needs a `-->`
    // after it (not a scan to the end at every `<`).
    let last_gt = html.rfind('>');
    let last_comment_end = html.rfind("-->");
    while let Some(k) = cut(&html, i, html.len()).find('<') {
        let at = i + k;
        if last_gt.is_none_or(|g| g < at) {
            break;
        }
        let (len, tag) = if cut(&html, at, html.len()).starts_with("<!--") {
            match last_comment_end
                .filter(|e| *e >= at + 4)
                .and_then(|_| cut(&html, at + 4, html.len()).find("-->"))
            {
                Some(e) => (4 + e + 3, None),
                None => {
                    i = at + 1;
                    continue;
                }
            }
        } else {
            match tag_at(cut(&html, at, html.len())) {
                Some((close, name, attrs, len)) => (len, Some((close, name, attrs))),
                None => {
                    i = at + 1;
                    continue;
                }
            }
        };
        text(
            &unwrap_lines(&decode_entities(cut(&html, last, at))),
            &mut link,
            &mut out,
        );
        last = at + len;
        i = last;
        let Some((close, name, attrs)) = tag else {
            continue;
        };
        let tag = format!(
            "{}{}",
            if close { "/" } else { "" },
            name.to_ascii_lowercase()
        );
        if !known(name) {
            text(
                &decode_entities(cut(&html, at, at + len)),
                &mut link,
                &mut out,
            );
        } else if tag == "br" {
            text("\n", &mut link, &mut out);
        } else if tag == "li" {
            text("\n• ", &mut link, &mut out);
        } else if BLOCK_END.contains(&tag.as_str()) {
            text("\n", &mut link, &mut out);
        } else if tag == "a" {
            let url = href_of(attrs).unwrap_or_default();
            link = Some(Link {
                href: if url.is_empty() {
                    None
                } else {
                    event_href(&url)
                },
                text: String::new(),
            });
        } else if tag == "/a"
            && let Some(l) = link.take()
        {
            let label = if l.text.trim().is_empty() {
                l.href.clone().unwrap_or_default()
            } else {
                l.text
            };
            out.push(DescPart {
                text: label,
                href: l.href,
            });
        }
    }
    text(
        &unwrap_lines(&decode_entities(cut(&html, last, html.len()))),
        &mut link,
        &mut out,
    );
    if let Some(l) = link {
        out.push(DescPart::text(l.text));
    }
    out
}

/// What a plain-text link may not end on.
const LINK_TAIL: &str = ".,;:!?'\")]";

/// A web or mail link at the start of `s` (`(?:https?://|mailto:|tel:|www\.)[^\s<>]*[^\s<>.,…]`).
fn url_at(s: &str) -> Option<usize> {
    let prefix = ["http://", "https://", "mailto:", "tel:", "www."]
        .into_iter()
        .find(|p| strip_prefix_ci(s, p).is_some())?;
    let run = cut(s, prefix.len(), s.len())
        .find(|c: char| c.is_whitespace() || c == '<' || c == '>')
        .map_or(s.len(), |n| prefix.len() + n);
    let body = cut(s, prefix.len(), run).trim_end_matches(|c| LINK_TAIL.contains(c));
    (!body.is_empty()).then(|| prefix.len() + body.len())
}

/// An address at the start of `s` (`[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b`), or where the run of
/// `[\w.+-]` it would start ends: every start inside that run fails as this one does (same `@`,
/// same host), so the caller tries none of them (linear, not a rescan at each word boundary).
fn mail_at(s: &str) -> Result<usize, usize> {
    let local = s
        .find(|c: char| !(word(c) || ".+-".contains(c)))
        .unwrap_or(s.len());
    if local == 0 || !cut(s, local, s.len()).starts_with('@') {
        return Err(local.max(1));
    }
    let host = cut(s, local + 1, s.len());
    let n = host
        .find(|c: char| !(word(c) || c == '-' || c == '.'))
        .unwrap_or(host.len());
    // Labels of `[\w-]+` joined by dots, ending on a word character, two at least.
    let mut cand = cut(host, 0, n);
    loop {
        cand = cand.trim_end_matches(['.', '-']);
        let labels: Vec<&str> = cand.split('.').collect();
        if labels.len() < 2 {
            return Err(local);
        }
        if labels.iter().all(|l| !l.is_empty()) {
            return Ok(local + 1 + cand.len());
        }
        // An empty label: up to the dots before it.
        let Some(first_empty) = labels.iter().position(|l| l.is_empty()) else {
            return Err(local);
        };
        let keep: usize = labels
            .iter()
            .take(first_empty)
            .map(|l| l.len() + 1)
            .sum::<usize>();
        cand = cut(cand, 0, keep.saturating_sub(1));
    }
}

/// A phone number in international form at the start of `s` (`\+\d[\d ()/-]{6,}\d`).
fn phone_at(s: &str) -> Option<usize> {
    let rest = s.strip_prefix('+')?;
    if !rest.starts_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    let run = cut(rest, 1, rest.len())
        .find(|c: char| !(c.is_ascii_digit() || " ()/-".contains(c)))
        .map_or(rest.len(), |n| 1 + n);
    let last = cut(rest, 0, run).rfind(|c: char| c.is_ascii_digit())?;
    (last > 6).then_some(last + 2)
}

/// How many of an HTML description's links are put back after its join block went (each looks
/// through all the text, so thousands would hold up the core thread); the rest stay text.
pub const JOIN_LINKS_MAX: usize = 200;

/// How much of a text run gets its links found (bytes): past it the run stays plain text, so a
/// huge description can't hold up the core thread.
pub const LINKIFY_MAX: usize = 32 * 1024;

/// `linkify`: plain text as parts, its links found (in the first [`LINKIFY_MAX`] bytes).
fn linkify(text: &str) -> Vec<DescPart> {
    let mut out = Vec::new();
    let mut last = 0;
    let mut i = 0;
    // No address starts before this: the run of `[\w.+-]` it's in was tried already.
    let mut no_mail_before = 0;
    let mut end = LINKIFY_MAX.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    while i < end {
        let s = cut(text, i, text.len());
        let prev = cut(text, 0, i).chars().next_back();
        let cur = s.chars().next().unwrap_or(' ');
        let boundary = prev.is_some_and(word) != word(cur);
        let mut mail = || {
            if !boundary || i < no_mail_before {
                return None;
            }
            match mail_at(s) {
                Ok(n) => Some(n),
                Err(run) => {
                    no_mail_before = i + run;
                    None
                }
            }
        };
        let found = boundary
            .then(|| url_at(s).map(|n| (n, event_href(cut(s, 0, n)))))
            .flatten()
            .or_else(|| {
                // The address ends on a word boundary too (it ends on a word character).
                mail().map(|n| (n, event_href(&format!("mailto:{}", cut(s, 0, n)))))
            })
            .or_else(|| phone_at(s).map(|n| (n, event_href(&format!("tel:{}", cut(s, 0, n))))));
        match found {
            Some((n, href)) => {
                if let Some(href) = href {
                    if i > last {
                        out.push(DescPart::text(cut(text, last, i)));
                    }
                    out.push(DescPart {
                        text: cut(s, 0, n).to_owned(),
                        href: Some(href),
                    });
                    last = i + n;
                }
                i += n;
            }
            None => i += cur.len_utf8(),
        }
    }
    if last < text.len() {
        out.push(DescPart::text(cut(text, last, text.len())));
    }
    out
}

/// A line that marks a join block: Proton's "~-~-~%~!~%~!~", Google's "-::~:~::~:~::-".
fn is_marker(line: &str) -> bool {
    let t = line.trim();
    t.chars().count() >= 10 && t.contains('~') && t.chars().all(|c| "~-:%!".contains(c))
}

/// The text without the join block (from a marker line to the next, both in, or a marker line
/// alone).
fn without_join_block(text: &str) -> String {
    let lines: Vec<&str> = text.split('\n').collect();
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(&line) = lines.get(i) {
        if is_marker(line) {
            let next = lines.iter().skip(i + 1).position(|l| is_marker(l));
            if let Some(k) = next {
                i += 1 + k;
            }
        } else {
            out.push(line);
        }
        i += 1;
    }
    out.join("\n")
}

/// `\n{3,}` as two.
fn two_breaks(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut run = 0;
    for c in s.chars() {
        if c == '\n' {
            run += 1;
            if run > 2 {
                continue;
            }
        } else {
            run = 0;
        }
        out.push(c);
    }
    out
}

/// `[ \t]+\n` as `\n`.
fn no_trailing_space(s: &str) -> String {
    let lines: Vec<&str> = s.split('\n').collect();
    let n = lines.len();
    lines
        .into_iter()
        .enumerate()
        .map(|(i, l)| {
            if i + 1 < n {
                l.trim_end_matches([' ', '\t'])
            } else {
                l
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// `descriptionParts`: the description as the card shows it, text and links, the join block out
/// when there's a join link (the button replaces it), blank runs shortened. None when nothing's
/// left.
#[must_use]
pub fn description_parts(raw: Option<&str>, join_url: Option<&str>) -> Option<Vec<DescPart>> {
    let source = raw?.replace("\r\n", "\n").replace('\r', "\n");
    let source = source.trim();
    if source.is_empty() {
        return None;
    }
    let mut parts = if has_tag(source) {
        html_parts(source)
    } else {
        vec![DescPart::text(source)]
    };
    if join_url.is_some_and(|j| !j.is_empty()) {
        let joined: String = parts.iter().map(|p| p.text.as_str()).collect();
        if joined.split('\n').any(is_marker) {
            let kept = without_join_block(&joined);
            let links: Vec<DescPart> = parts.iter().filter(|p| p.href.is_some()).cloned().collect();
            parts = vec![DescPart::text(kept)];
            // Each link looks through all the text: past a few hundred, the rest stay text.
            for l in links.into_iter().take(JOIN_LINKS_MAX) {
                parts = parts
                    .into_iter()
                    .flat_map(|p| {
                        if p.href.is_some() || l.text.is_empty() {
                            return vec![p];
                        }
                        let Some(at) = p.text.find(&l.text) else {
                            return vec![p];
                        };
                        [
                            DescPart::text(cut(&p.text, 0, at)),
                            l.clone(),
                            DescPart::text(cut(&p.text, at + l.text.len(), p.text.len())),
                        ]
                        .into_iter()
                        .filter(|x| !x.text.is_empty())
                        .collect()
                    })
                    .collect();
            }
        }
    }
    let parts: Vec<DescPart> = parts
        .into_iter()
        .flat_map(|p| {
            if p.href.is_some() {
                vec![p]
            } else {
                linkify(&p.text)
            }
        })
        .collect();
    let mut tidy: Vec<DescPart> = Vec::new();
    for p in parts {
        let text = if p.href.is_some() {
            p.text
        } else {
            no_trailing_space(&p.text)
        };
        match tidy.last_mut() {
            Some(prev) if prev.href.is_none() && p.href.is_none() => prev.text.push_str(&text),
            _ => tidy.push(DescPart { text, href: p.href }),
        }
    }
    // Blank runs shortened once a run of text is whole: the same as after each join (shortening
    // twice changes nothing), without going over all of it again at every part.
    for p in tidy.iter_mut().filter(|p| p.href.is_none()) {
        p.text = two_breaks(&p.text);
    }
    if let Some(first) = tidy.first_mut().filter(|p| p.href.is_none()) {
        first.text = first.text.trim_start().to_owned();
    }
    if let Some(end) = tidy.last_mut().filter(|p| p.href.is_none()) {
        end.text = end.text.trim_end().to_owned();
    }
    tidy.retain(|p| !p.text.is_empty());
    (!tidy.is_empty()).then_some(tidy)
}

/// `descriptionText`: the description as plain text with its links' addresses (Make task copies
/// it).
#[must_use]
pub fn description_text(raw: Option<&str>, join_url: Option<&str>) -> String {
    parts_text(&description_parts(raw, join_url).unwrap_or_default())
}

/// [`description_text`] of parts [`description_parts`] gave already (not parsed again).
#[must_use]
pub fn parts_text(parts: &[DescPart]) -> String {
    parts
        .iter()
        .map(|p| match &p.href {
            None => p.text.clone(),
            Some(h) => {
                let bare = h
                    .strip_prefix("mailto:")
                    .or_else(|| h.strip_prefix("tel:"))
                    .unwrap_or(h);
                if *h == p.text || bare == p.text || !h.starts_with("http") {
                    p.text.clone()
                } else {
                    format!("[{}]({h})", p.text)
                }
            }
        })
        .collect()
}

/// `joinService`: the call service of a join link ("Proton Meet"), none for one not named.
#[must_use]
pub fn join_service(url: Option<&str>) -> Option<&'static str> {
    let host = url::Url::parse(url?).ok()?.host_str()?.to_ascii_lowercase();
    let under = |base: &str| host == base || host.ends_with(&format!(".{base}"));
    let name = if under("meet.google.com") {
        "Google Meet"
    } else if ["zoom.us", "zoom.com", "zoomgov.us", "zoomgov.com"]
        .into_iter()
        .any(under)
    {
        "Zoom"
    } else if host == "teams.microsoft.com" || host == "teams.live.com" {
        "Microsoft Teams"
    } else if under("webex.com") {
        "Webex"
    } else if host == "meet.proton.me" {
        "Proton Meet"
    } else if host == "meet.jit.si" || host == "8x8.vc" {
        "Jitsi Meet"
    } else if under("whereby.com") {
        "Whereby"
    } else if under("gotomeeting.com") || host == "meet.goto.com" {
        "GoTo Meeting"
    } else {
        return None;
    };
    Some(name)
}

/// `encodeURIComponent`.
fn encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `locationHref`: a link as the location opens itself; an exact spot a map pin; else a map
/// search for the text. None without a location or spot.
#[must_use]
pub fn location_href(location: Option<&str>, geo: Option<(f64, f64)>) -> Option<String> {
    let text = location.map(str::trim).filter(|t| !t.is_empty());
    if let Some(t) = text
        && ["http://", "https://", "www."]
            .into_iter()
            .any(|p| strip_prefix_ci(t, p).is_some_and(|rest| !rest.is_empty()))
        && !t.contains(char::is_whitespace)
    {
        return event_href(t);
    }
    if let Some((lat, lon)) = geo {
        let (lat, lon) = (
            ensydo_kernel::js::number_to_string(lat),
            ensydo_kernel::js::number_to_string(lon),
        );
        return Some(format!(
            "https://www.openstreetmap.org/?mlat={lat}&mlon={lon}#map=17/{lat}/{lon}"
        ));
    }
    text.map(|t| {
        format!(
            "https://www.openstreetmap.org/search?query={}",
            encode_component(t)
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const JOIN: &str = "https://meet.proton.me/join/id-abc#pwd-xyz";

    fn t(text: &str) -> DescPart {
        DescPart::text(text)
    }
    fn l(text: &str, href: &str) -> DescPart {
        DescPart {
            text: text.into(),
            href: Some(href.into()),
        }
    }

    // The web's event-text.test.ts, case for case.
    #[test]
    fn opens_web_mail_and_phone_links_nothing_else() {
        assert_eq!(
            event_href("https://a.example/x").as_deref(),
            Some("https://a.example/x")
        );
        assert_eq!(
            event_href("www.example.com").as_deref(),
            Some("https://www.example.com/")
        );
        assert_eq!(
            event_href("mailto:a@b.de").as_deref(),
            Some("mailto:a@b.de")
        );
        assert_eq!(
            event_href("tel:+49 (30) 1234-56").as_deref(),
            Some("tel:+4930123456")
        );
        assert_eq!(event_href("tel:12"), None);
        assert_eq!(event_href("javascript:alert(1)"), None);
        assert_eq!(event_href("data:text/html,x"), None);
        assert_eq!(event_href("example.com"), None);
    }

    #[test]
    fn protons_join_block_goes_when_the_button_replaces_it() {
        let proton = [
            "Agenda: budget",
            "",
            "~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~",
            &format!("Join Proton Meet: {JOIN}"),
            "Meeting ID: abc  Password: xyz",
            "~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~-~",
            "Notes: https://docs.example.com/n.",
        ]
        .join("\r\n");
        assert_eq!(
            description_parts(Some(&proton), Some(JOIN)),
            Some(vec![
                t("Agenda: budget\n\nNotes: "),
                l("https://docs.example.com/n", "https://docs.example.com/n"),
                t("."),
            ])
        );
        let kept: String = description_parts(Some(&proton), None)
            .unwrap()
            .iter()
            .map(|p| p.text.as_str())
            .collect();
        assert!(kept.contains("Password"));
    }

    #[test]
    fn googles_join_block_goes_from_html_and_its_links_stay() {
        let google = "<p>Hi <b>all</b>,<br>see <a href=\"https://docs.example.com/plan\">the plan</a></p>\
            -::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-<br>\
            Join with Google Meet: <a href=\"https://meet.google.com/abc-defg-hij\">meet.google.com/abc-defg-hij</a><br>\
            -::~:~::~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~:~::~:~::-";
        assert_eq!(
            description_parts(Some(google), Some("https://meet.google.com/abc-defg-hij")),
            Some(vec![
                t("Hi all,\nsee "),
                l("the plan", "https://docs.example.com/plan"),
            ])
        );
    }

    #[test]
    fn an_unsafe_href_is_no_link_and_entities_are_text() {
        let parts = description_parts(
            Some("<a href=\"javascript:alert(1)\">click</a> &lt;b&gt; &amp; <script>x</script>"),
            None,
        )
        .unwrap();
        assert!(parts.iter().all(|p| p.href.is_none()));
        let text: String = parts.iter().map(|p| p.text.as_str()).collect();
        assert_eq!(text, "click <b> &");
    }

    #[test]
    fn links_addresses_and_phone_numbers_in_plain_text() {
        assert_eq!(
            description_parts(
                Some("Mail a.b@c.de or call +49 30 1234567\n\n\n\nbye "),
                None
            ),
            Some(vec![
                t("Mail "),
                l("a.b@c.de", "mailto:a.b@c.de"),
                t(" or call "),
                l("+49 30 1234567", "tel:+49301234567"),
                t("\n\nbye"),
            ])
        );
        assert_eq!(description_parts(Some("  \n "), None), None);
        assert_eq!(description_parts(None, None), None);
    }

    #[test]
    fn outlooks_plain_text_keeps_its_angle_brackets() {
        let outlook = "Join the meeting<https://teams.microsoft.com/l/meetup-join/1>\nAsk Ann <ann@x.de>\nor <a@x.de>";
        assert_eq!(
            description_parts(Some(outlook), None),
            Some(vec![
                t("Join the meeting<"),
                l(
                    "https://teams.microsoft.com/l/meetup-join/1",
                    "https://teams.microsoft.com/l/meetup-join/1"
                ),
                t(">\nAsk Ann <"),
                l("ann@x.de", "mailto:ann@x.de"),
                t(">\nor <"),
                l("a@x.de", "mailto:a@x.de"),
                t(">"),
            ])
        );
    }

    #[test]
    fn style_and_script_go_unknown_tags_stay_text() {
        assert_eq!(
            description_parts(
                Some("<style>p{color:red}</style><p>Hi <x-y></p><script>alert(1)</script>"),
                None
            ),
            Some(vec![t("Hi <x-y>")])
        );
    }

    #[test]
    fn copied_as_text_with_its_links() {
        assert_eq!(
            description_text(
                Some("<a href=\"https://x.example/a\">Doc</a> and https://y.example/"),
                None
            ),
            "[Doc](https://x.example/a) and https://y.example/"
        );
    }

    #[test]
    fn names_the_call_service() {
        assert_eq!(join_service(Some(JOIN)), Some("Proton Meet"));
        assert_eq!(
            join_service(Some("https://us02web.zoom.us/j/1")),
            Some("Zoom")
        );
        assert_eq!(
            join_service(Some("https://meet.jit.si/room")),
            Some("Jitsi Meet")
        );
        assert_eq!(join_service(Some("https://calls.example.com/x")), None);
        assert_eq!(join_service(Some("not a url")), None);
    }

    #[test]
    fn a_location_opens_itself_a_pin_or_a_search() {
        assert_eq!(
            location_href(Some("https://zoom.us/j/1"), None).as_deref(),
            Some("https://zoom.us/j/1")
        );
        assert!(
            location_href(Some("Office"), Some((52.5, 13.4)))
                .unwrap()
                .contains("mlat=52.5&mlon=13.4")
        );
        assert_eq!(
            location_href(Some("Main St 1"), None).as_deref(),
            Some("https://www.openstreetmap.org/search?query=Main%20St%201")
        );
        assert_eq!(location_href(None, None), None);
    }

    #[test]
    fn a_bare_scheme_as_location_is_a_map_search() {
        assert_eq!(
            location_href(Some("https://"), None).as_deref(),
            Some("https://www.openstreetmap.org/search?query=https%3A%2F%2F")
        );
        assert_eq!(
            location_href(Some("www."), None).as_deref(),
            Some("https://www.openstreetmap.org/search?query=www.")
        );
    }

    #[test]
    fn nbsp_is_a_plain_space() {
        assert_eq!(description_text(Some("<b>a&nbsp;b</b>"), None), "a b");
    }

    #[test]
    fn an_unclosed_href_quote_takes_the_run_not_a_later_href() {
        // JS: `"([^"]*)"` fails, `([^\s>]+)` takes `"oops` (no link); never the later href.
        assert_eq!(
            description_parts(
                Some("<p>x <a href=\"oops href='https://evil.example/'>click</a></p>"),
                None
            ),
            Some(vec![t("x click")])
        );
        assert_eq!(
            description_parts(Some("<a href='https://a.example/x>go</a>"), None),
            Some(vec![t("go")])
        );
    }

    /// Text that once took seconds a run (an address tried again at every word boundary).
    fn pathological(len: usize) -> String {
        ["a.", "a@", "a-", "+1 ", "www.", "x@y."]
            .iter()
            .map(|unit| unit.repeat(len / unit.len() / 6))
            .collect()
    }

    #[test]
    #[expect(
        clippy::disallowed_methods,
        clippy::disallowed_types,
        reason = "a timing test: the clock is what it measures"
    )]
    fn long_text_is_linear() {
        for len in [200 * 1024, 1024 * 1024] {
            let text = pathological(len);
            let start = std::time::Instant::now();
            let parts = description_parts(Some(&text), None).unwrap();
            // Seconds before (8 s for 100 KB of "a."); milliseconds now, even unoptimized.
            assert!(
                start.elapsed() < std::time::Duration::from_secs(2),
                "{len} bytes took {:?}",
                start.elapsed()
            );
            assert_eq!(
                parts.iter().map(|p| p.text.len()).sum::<usize>(),
                text.trim().len()
            );
        }
        // Also the worst case of the old one alone, past the cap's reach in one run.
        let text = "a.".repeat(LINKIFY_MAX);
        let start = std::time::Instant::now();
        assert_eq!(description_parts(Some(&text), None), Some(vec![t(&text)]));
        assert!(start.elapsed() < std::time::Duration::from_secs(2));
    }

    #[test]
    fn links_past_the_cap_stay_text() {
        let pad = "x ".repeat(LINKIFY_MAX / 2);
        let parts = description_parts(Some(&format!("a@b.de {pad}c@d.de")), None).unwrap();
        assert_eq!(parts[0], l("a@b.de", "mailto:a@b.de"));
        assert_eq!(parts.len(), 2);
        assert!(parts[1].text.ends_with("c@d.de"));
    }
}
