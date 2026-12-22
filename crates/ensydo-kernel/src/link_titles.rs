//! `link-titles.ts`: a link typed or pasted into what's being written (a new task's title, a
//! description) becomes `[page title](url)` once the page's title ([`crate::page_title`]) is known
//! (u16iJLeB). Which links still read as their address, and the text with the titles put in.
//! Neither links nor titles go into telemetry or error reports.

use std::collections::BTreeMap;

use crate::quickadd::jsre::re;

/// A Markdown link, an autolink (`<url>`), inline code (left alone), or a plain web address.
/// Trailing punctuation isn't part of a plain one, as in links.ts.
const FORMS: &str = concat!(
    r"\[([^\]\n]+)\]\((https?://[^\s()]+)\)|<(https?://[^\s<>]+)>|(`[^`\n]*`)",
    r#"|\b(https?://[^\s<>`]*[^\s<>`.,;:!?'")\]])"#,
);

/// `strip`: an address without its scheme and a trailing `/`.
fn strip(s: &str) -> &str {
    let lower = s.get(..8).map(str::to_ascii_lowercase).unwrap_or_default();
    let s = if lower.starts_with("https://") {
        s.get(8..).unwrap_or(s)
    } else if lower.starts_with("http://") {
        s.get(7..).unwrap_or(s)
    } else {
        s
    };
    s.strip_suffix('/').unwrap_or(s)
}

/// A link still written as its address: plain, `<url>` or `[url](url)`, as byte offsets.
struct Bare<'t> {
    url: &'t str,
    from: usize,
    to: usize,
}

/// `bareLinks`: the links in `text` still written as their address.
fn bare_links(text: &str) -> Vec<Bare<'_>> {
    let mut found = Vec::new();
    for m in re!(FORMS, "gi").match_all(text) {
        if m.get(text, 4).is_some() {
            continue;
        }
        let label = m.get(text, 1);
        let Some(url) = m
            .get(text, 2)
            .or_else(|| m.get(text, 3))
            .or_else(|| m.get(text, 5))
        else {
            continue;
        };
        if label.is_some_and(|l| strip(l.trim()) != strip(url)) {
            continue;
        }
        found.push(Bare {
            url,
            from: m.start(),
            to: m.end(),
        });
    }
    found
}

/// `linksToTitle`: the addresses whose titles `text` could take (each once, in order); `skip`:
/// links left alone (the server's tasks).
#[must_use]
pub fn links_to_title(text: &str, skip: impl Fn(&str) -> bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for l in bare_links(text) {
        if !skip(l.url) && !out.iter().any(|u| u == l.url) {
            out.push(l.url.to_owned());
        }
    }
    out
}

/// `linkLabel`: a title as a Markdown link's text: one line, no brackets (they'd end it early).
#[must_use]
pub fn link_label(title: &str) -> String {
    let swapped = title.replace('[', "(").replace(']', ")");
    swapped.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `withLinkTitles`: `text` with the bare links that have a title in `titles` written as
/// `[title](url)`.
#[must_use]
pub fn with_link_titles(text: &str, titles: &BTreeMap<String, String>) -> String {
    let mut out = String::new();
    let mut last = 0;
    for Bare { url, from, to } in bare_links(text) {
        let Some(label) = titles
            .get(url)
            .map(|t| link_label(t))
            .filter(|l| !l.is_empty())
        else {
            continue;
        };
        out.push_str(text.get(last..from).unwrap_or(""));
        out.push('[');
        out.push_str(&label);
        out.push_str("](");
        out.push_str(url);
        out.push(')');
        last = to;
    }
    out.push_str(text.get(last..).unwrap_or(""));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(u, t)| ((*u).to_owned(), (*t).to_owned()))
            .collect()
    }

    #[test]
    fn finds_the_links_still_written_as_their_address() {
        let text = "Look at https://example.com/on, <https://a.org/x> and [mine](https://m.org) \
                    [https://same.org/](https://same.org) `https://code.org` https://example.com/on";
        assert_eq!(
            links_to_title(text, |_| false),
            [
                "https://example.com/on",
                "https://a.org/x",
                "https://same.org"
            ]
        );
        assert_eq!(
            links_to_title(text, |u| u.contains("a.org")),
            ["https://example.com/on", "https://same.org"]
        );
        assert!(crate::quickadd::jsre::failed().is_empty());
    }

    #[test]
    fn writes_the_titled_ones_as_markdown_links() {
        let text = "Read https://example.com/docs. And <https://b.org> or https://none.org";
        let got = with_link_titles(
            text,
            &titles(&[
                ("https://example.com/docs", "The [docs]\n  page"),
                ("https://b.org", "B"),
                ("https://none.org", "  "),
            ]),
        );
        assert_eq!(
            got,
            "Read [The (docs) page](https://example.com/docs). And [B](https://b.org) or https://none.org"
        );
        assert_eq!(with_link_titles("no links", &titles(&[])), "no links");
        let utf = "Ä https://ü.example/ä?x=1!";
        assert_eq!(
            with_link_titles(utf, &titles(&[("https://ü.example/ä?x=1", "Ü")])),
            "Ä [Ü](https://ü.example/ä?x=1)!"
        );
    }
}
