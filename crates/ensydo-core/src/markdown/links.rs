//! The links of a row as the editor acts on them (AhwwSInz): where one opens, whether it points
//! to one of this server's tasks (a chip, as the web's `task-links.svelte.ts` draws it) and
//! which task. The rules are the web's, `appPath`, `taskLinkCode` and `bareLink` over `safeHref`.

use std::collections::BTreeSet;

use super::edit::safe_href;
use crate::ahead::Links;

/// A link of a row: a run of text that has the same address, as the web's `task-link-marks.ts`
/// reads them (two marks next to each other on the same address are one link).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkRun {
    /// Start, UTF-16 units.
    pub from: usize,
    /// End, UTF-16 units.
    pub to: usize,
    /// The address as stored.
    pub href: String,
    /// Where it opens, as the URL standard writes it (`safeHref`); `None` for an address the
    /// app doesn't open (not a web or mail address).
    pub url: Option<String>,
    /// The code of the task it points to, when it is a link to one of this server's tasks.
    pub task: Option<String>,
    /// A task link whose text is just its address or the task's code (a pasted link): the chip
    /// shows the task's title in its place.
    pub bare: bool,
    /// It points to one of this server's tasks or lists (the web's `appPath`): the app opens it
    /// itself, not the browser.
    pub app: bool,
    /// The code of the comment a task link points to (`#c-<code>` after it, the web's
    /// `commentCodeIn`): opened, the task's comments show that one, lit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment: Option<String>,
}

/// The origins the app's own links have (the server's), as the URL standard writes them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Origins(Vec<String>);

impl Origins {
    /// The origin of one address (the server's); none for one that isn't a web address.
    #[must_use]
    pub fn of(server: &str) -> Self {
        Self(
            safe_href(server.trim())
                .as_deref()
                .and_then(split)
                .map(|(origin, _)| origin)
                .into_iter()
                .collect(),
        )
    }

    fn has(&self, origin: &str) -> bool {
        self.0.iter().any(|o| o == origin)
    }
}

/// A web address in the URL standard's form as its origin (`scheme://host[:port]`, without
/// credentials) and its path (without query and fragment).
fn split(url: &str) -> Option<(String, &str)> {
    let (scheme, rest) = url.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = rest.get(..end)?;
    let host = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    let path = rest
        .get(end..)?
        .split(['?', '#'])
        .next()
        .unwrap_or_default();
    Some((format!("{scheme}://{host}"), path))
}

/// `APP_PATH` (`/^\/(?:[^?#]*\/)?[tl]\/[0-9A-Za-z]+\/?$/`): the kind (`t`ask or `l`ist) and the
/// code a path ends with.
fn app_path(path: &str) -> Option<(char, &str)> {
    let path = path.strip_suffix('/').unwrap_or(path);
    let (rest, code) = path.rsplit_once('/')?;
    if code.is_empty() || !code.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let kind = if rest.ends_with("/t") {
        't'
    } else if rest.ends_with("/l") {
        'l'
    } else {
        return None;
    };
    Some((kind, code))
}

/// The code of the task a path (`/t/<code>`, with anything in front) points to.
fn task_in(path: &str) -> Option<&str> {
    app_path(path).and_then(|(kind, code)| (kind == 't').then_some(code))
}

/// `commentCodeIn`: the comment code in a link's fragment (`#c-<code>`, letters and digits).
#[must_use]
pub fn comment_code(href: &str) -> Option<&str> {
    let (_, fragment) = href.split_once('#')?;
    let code = fragment.strip_prefix("c-")?;
    (!code.is_empty() && code.bytes().all(|b| b.is_ascii_alphanumeric())).then_some(code)
}

/// `bareLink`'s `strip`: trimmed, without `http://` or `https://` in front and one `/` behind.
fn strip(s: &str) -> &str {
    let s = s.trim();
    let s = ["https://", "http://"]
        .iter()
        .find_map(|p| {
            s.get(..p.len())
                .filter(|head| head.eq_ignore_ascii_case(p))
                .and_then(|_| s.get(p.len()..))
        })
        .unwrap_or(s);
    s.strip_suffix('/').unwrap_or(s)
}

/// A link of the text `text` to `href`, as the editor acts on it: [`LinkRun`] without its place.
#[must_use]
pub fn classify(
    href: &str,
    text: &str,
    origins: &Origins,
) -> (Option<String>, Option<String>, bool) {
    let Some(url) = safe_href(href) else {
        return (None, None, false);
    };
    let task = split(&url)
        .filter(|(origin, _)| origins.has(origin))
        .and_then(|(_, path)| task_in(path))
        .map(str::to_owned);
    let bare = task
        .as_deref()
        .is_some_and(|code| strip(text) == strip(&url) || text.trim() == code);
    (Some(url), task, bare)
}

/// Whether an address [`classify`] gave is one of this server's own, to a task or a list
/// (`appPath`), which the app opens itself.
#[must_use]
pub fn is_app(url: Option<&str>, origins: &Origins) -> bool {
    url.and_then(split)
        .is_some_and(|(origin, path)| origins.has(&origin) && app_path(path).is_some())
}

/// The codes of the tasks a Markdown's links point to, whatever server they name (the core can't
/// know the server the shell shows: the shell takes the chips of the links it knows are this
/// server's). In order of appearance, each once.
#[must_use]
pub fn task_codes(markdown: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut seen = BTreeSet::new();
    if !markdown.contains("/t/") {
        return found;
    }
    let doc = super::parse(markdown);
    for row in super::rows(&doc) {
        for link in row.links {
            let code = link
                .url
                .as_deref()
                .and_then(split)
                .and_then(|(_, path)| task_in(path));
            if let Some(code) = code
                && seen.insert(code.to_owned())
            {
                found.push(code.to_owned());
            }
        }
    }
    found
}

/// A link in a task's title (`links.ts` `titleParts`): a Markdown link (`[text](url)`) or a
/// plain address (`https://…`, `mailto:…`, `www.…`) the app opens. Where it is written, in UTF-16
/// units, its text (a Markdown link's label) and where it opens (`safeHref`).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct TitleLink {
    /// Start, UTF-16 units.
    pub from: usize,
    /// End, UTF-16 units.
    pub to: usize,
    /// Its text: a Markdown link's label, or the address as written.
    pub text: String,
    /// Where it opens, as the URL standard writes it.
    pub url: String,
}

/// `LINK`'s plain alternative at the start of `s` (after a word boundary): the length of the
/// address, which doesn't end in punctuation.
fn plain_title_link(s: &str) -> Option<usize> {
    let head = s.get(..8).unwrap_or(s).to_ascii_lowercase();
    let prefix = ["https://", "http://", "mailto:", "www."]
        .into_iter()
        .find(|p| head.starts_with(p))?
        .len();
    let address = s.get(prefix..)?;
    let run = address
        .find(|c: char| c.is_whitespace() || c == '<' || c == '>')
        .unwrap_or(address.len());
    address
        .get(..run)?
        .char_indices()
        .rfind(|&(_, c)| {
            !matches!(
                c,
                '.' | ',' | ';' | ':' | '!' | '?' | '\'' | '"' | ')' | ']'
            )
        })
        .map(|(i, c)| prefix + i + c.len_utf8())
}

const fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// The links of a task's title, as the web's `titleParts` finds them (a link the app doesn't open
/// stays text).
#[must_use]
pub fn title_links(title: &str) -> Vec<TitleLink> {
    let mut out = Vec::new();
    if !title.contains(['[', ':', '.']) {
        return out;
    }
    let units = |from: usize, to: usize| {
        title
            .get(from..to)
            .unwrap_or_default()
            .encode_utf16()
            .count()
    };
    // How many UTF-16 units there are up to a place, counted on from link to link.
    let mut counted = (0, 0);
    let mut links = Links::default();
    let mut i = 0;
    let mut prev: Option<char> = None;
    while let Some(s) = title.get(i..).filter(|s| !s.is_empty()) {
        let markdown = s.starts_with('[').then(|| links.at(title, i)).flatten();
        let found = markdown
            .map(|l| (l.label, l.address, l.end - i))
            .or_else(|| {
                (!prev.is_some_and(is_word))
                    .then(|| plain_title_link(s))
                    .flatten()
                    .and_then(|len| s.get(..len).map(|a| (a, a, len)))
            });
        if let Some((text, url, len)) = found {
            let at = counted.1 + units(counted.0, i);
            let to = at + units(i, i + len);
            counted = (i + len, to);
            if let Some(url) = safe_href(url) {
                out.push(TitleLink {
                    from: at,
                    to,
                    text: text.to_owned(),
                    url,
                });
            }
            prev = s.get(..len).and_then(|a| a.chars().last());
            i += len;
            continue;
        }
        let c = s.chars().next().unwrap_or_default();
        prev = Some(c);
        i += c.len_utf8();
    }
    out
}

/// The codes of the tasks a title's links point to, whatever server they name (as
/// [`task_codes`] for a note). In order of appearance, each once.
#[must_use]
pub fn title_task_codes(title: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut seen = BTreeSet::new();
    if !title.contains("/t/") {
        return found;
    }
    for link in title_links(title) {
        if let Some(code) = split(&link.url).and_then(|(_, path)| task_in(path))
            && seen.insert(code.to_owned())
        {
            found.push(code.to_owned());
        }
    }
    found
}

/// The byte offset of `units` UTF-16 units into `s` (its end past them).
fn byte_at(s: &str, units: usize) -> usize {
    let mut n = 0;
    for (i, c) in s.char_indices() {
        if n >= units {
            return i;
        }
        n += c.len_utf16();
    }
    s.len()
}

/// The title with the link written from `from` to `to` (UTF-16 units) changed to `text` linking
/// to `href` (Markdown, or bare when the text is the address), or to plain text without `href`
/// (`links.ts` `replaceTitleLink`).
#[must_use]
pub fn replace_title_link(
    title: &str,
    from: usize,
    to: usize,
    text: &str,
    href: Option<&str>,
) -> String {
    // A Markdown link's text ends at the first ] and can't break the line.
    let label: String = text
        .chars()
        .map(|c| if c == ']' || c == '\n' { ' ' } else { c })
        .collect();
    let label = label.trim();
    let link = match href {
        None => label.to_owned(),
        Some(href) if label.is_empty() => href.to_owned(),
        Some(href) if safe_href(label).as_deref() == Some(href) => label.to_owned(),
        Some(href) => format!("[{label}]({href})"),
    };
    let (a, b) = (byte_at(title, from), byte_at(title, to.max(from)));
    let before = title.get(..a).unwrap_or_default();
    let after = title.get(b..).unwrap_or_default();
    format!("{before}{link}{after}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titled(title: &str) -> Vec<(usize, usize, String, String)> {
        title_links(title)
            .into_iter()
            .map(|l| (l.from, l.to, l.text, l.url))
            .collect()
    }

    #[test]
    fn a_titles_links_as_the_web_finds_them() {
        let l = |from, to, text: &str, url: &str| (from, to, text.to_owned(), url.to_owned());
        assert_eq!(
            titled("Read [the doc](https://x.org/a) now"),
            vec![l(5, 31, "the doc", "https://x.org/a")]
        );
        // A plain address ends before punctuation; "www." gets its scheme.
        assert_eq!(
            titled("see https://x.org/a. and www.y.de!"),
            vec![
                l(4, 19, "https://x.org/a", "https://x.org/a"),
                l(25, 33, "www.y.de", "https://www.y.de/")
            ]
        );
        // One level of parentheses in a Markdown link's address.
        assert_eq!(
            titled("[a](https://x.org/(b)) c"),
            vec![l(0, 22, "a", "https://x.org/(b)")]
        );
        // UTF-16 offsets.
        assert_eq!(
            titled("😀 https://x.org"),
            vec![l(3, 16, "https://x.org", "https://x.org/")]
        );
        // What the app doesn't open stays text, and isn't read again as a plain address.
        assert_eq!(titled("[a](javascript:alert(1))"), vec![]);
        assert_eq!(titled("no [link] here"), vec![]);
        // After a dot is a word's boundary (as the web's `\b`), after a letter isn't.
        assert_eq!(
            titled("x.https://y.org xhttps://z.org"),
            vec![l(2, 15, "https://y.org", "https://y.org/")]
        );
        assert_eq!(titled("[x]"), vec![]);
        assert_eq!(titled("plain title"), vec![]);
        assert_eq!(
            titled("Mail mailto:a@b.de"),
            vec![l(5, 18, "mailto:a@b.de", "mailto:a@b.de")]
        );
    }

    #[test]
    fn a_comment_in_a_links_fragment() {
        assert_eq!(
            comment_code("https://app.ensydo.com/t/abc#c-Xy12"),
            Some("Xy12")
        );
        assert_eq!(comment_code("/t/abc#c-Xy12"), Some("Xy12"));
        assert_eq!(comment_code("https://app.ensydo.com/t/abc"), None);
        assert_eq!(comment_code("https://app.ensydo.com/t/abc#c-"), None);
        assert_eq!(comment_code("https://app.ensydo.com/t/abc#c-x/y"), None);
        assert_eq!(comment_code("https://app.ensydo.com/t/abc#top"), None);
    }

    fn task(href: &str, text: &str) -> Option<String> {
        classify(href, text, &Origins::of("https://app.ensydo.com")).1
    }

    #[test]
    fn a_link_to_a_task_of_the_server() {
        assert_eq!(
            task("https://app.ensydo.com/t/M8mii9G2", "x").as_deref(),
            Some("M8mii9G2")
        );
        assert_eq!(
            task("https://app.ensydo.com/t/M8mii9G2/", "x").as_deref(),
            Some("M8mii9G2")
        );
        // A view in front, a comment's fragment, a query.
        assert_eq!(
            task("https://app.ensydo.com/today/t/abc", "x").as_deref(),
            Some("abc")
        );
        assert_eq!(
            task("https://app.ensydo.com/t/abc#c-1", "x").as_deref(),
            Some("abc")
        );
        assert_eq!(
            task("https://app.ensydo.com/t/abc?x=1", "x").as_deref(),
            Some("abc")
        );
    }

    #[test]
    fn the_url_standard_decides_what_the_origin_is() {
        // Case, the default port and credentials don't change it; backslashes are slashes.
        assert!(task("HTTPS://App.Ensydo.com/t/abc", "x").is_some());
        assert!(task("https://app.ensydo.com:443/t/abc", "x").is_some());
        assert!(task("https://me@app.ensydo.com/t/abc", "x").is_some());
        assert!(task("https://app.ensydo.com\\t\\abc", "x").is_some());
        assert!(task("https://app.ensydo.com\\t/abc", "x").is_some());
        // Not the server: another host, one that only starts like it, another scheme or port.
        assert!(task("https://ensydo.com/t/abc", "x").is_none());
        assert!(task("https://app.ensydo.com.evil.example/t/abc", "x").is_none());
        assert!(task("https://evil.example/https://app.ensydo.com/t/abc", "x").is_none());
        assert!(task("https://app.ensydo.com@evil.example/t/abc", "x").is_none());
        assert!(task("http://app.ensydo.com/t/abc", "x").is_none());
        assert!(task("https://app.ensydo.com:8443/t/abc", "x").is_none());
    }

    #[test]
    fn only_a_code_at_the_end_of_the_path() {
        assert!(task("https://app.ensydo.com/t/", "x").is_none());
        assert!(task("https://app.ensydo.com/t", "x").is_none());
        assert!(task("https://app.ensydo.com/t/abc/def", "x").is_none());
        assert!(task("https://app.ensydo.com/t/abc//", "x").is_none());
        assert!(task("https://app.ensydo.com/t/ab-c", "x").is_none());
        assert!(task("https://app.ensydo.com/x/abc", "x").is_none());
        assert!(task("https://app.ensydo.com/xt/abc", "x").is_none());
        // A list is the app's too, but no task.
        assert!(task("https://app.ensydo.com/l/abc", "x").is_none());
        assert!(task("https://app.ensydo.com/", "x").is_none());
        assert!(task("https://app.ensydo.com", "x").is_none());
        // The query and the fragment aren't the path.
        assert!(task("https://app.ensydo.com/?/t/abc", "x").is_none());
        assert!(task("https://app.ensydo.com/#/t/abc", "x").is_none());
    }

    #[test]
    fn other_addresses_are_no_task_links() {
        assert!(task("mailto:a@app.ensydo.com", "x").is_none());
        assert!(task("javascript:alert(1)", "x").is_none());
        assert!(task("", "x").is_none());
        assert_eq!(
            classify("javascript:1", "x", &Origins::default()),
            (None, None, false)
        );
        // No server known: no task links, but the address still opens.
        let (url, task, _) = classify("https://app.ensydo.com/t/abc", "x", &Origins::default());
        assert_eq!(url.as_deref(), Some("https://app.ensydo.com/t/abc"));
        assert_eq!(task, None);
        // The server given with a path, a slash or in capitals.
        for server in [
            "https://app.ensydo.com/",
            "HTTPS://APP.ensydo.com/some/path",
            " https://app.ensydo.com ",
        ] {
            let (_, task, _) = classify("https://app.ensydo.com/t/abc", "x", &Origins::of(server));
            assert_eq!(task.as_deref(), Some("abc"), "{server}");
        }
        assert_eq!(Origins::of("not a server"), Origins::default());
    }

    #[test]
    fn an_address_without_a_scheme_opens_as_https() {
        let (url, _, _) = classify("www.example.com/a", "x", &Origins::default());
        assert_eq!(url.as_deref(), Some("https://www.example.com/a"));
        let (url, _, _) = classify("example.com", "x", &Origins::default());
        assert_eq!(url.as_deref(), Some("https://example.com/"));
    }

    #[test]
    fn bare_is_the_address_or_the_code_as_text() {
        let bare =
            |href: &str, text: &str| classify(href, text, &Origins::of("https://app.ensydo.com")).2;
        let href = "https://app.ensydo.com/t/M8mii9G2";
        assert!(bare(href, href));
        assert!(bare(href, " https://app.ensydo.com/t/M8mii9G2/ "));
        assert!(bare(href, "HTTPS://app.ensydo.com/t/M8mii9G2"));
        assert!(bare(href, "app.ensydo.com/t/M8mii9G2"));
        assert!(bare(href, "M8mii9G2"));
        assert!(!bare(href, "the plan"));
        assert!(!bare(href, "m8mii9g2"));
        // Not a task link: never bare.
        assert!(!bare("https://example.com/", "https://example.com/"));
    }

    #[test]
    fn a_titles_link_is_rewritten_as_the_web_does() {
        let t = "Read [the doc](https://x.org/a) now";
        assert_eq!(
            replace_title_link(t, 5, 31, "the] spec", Some("https://y.org")),
            "Read [the  spec](https://y.org) now"
        );
        // Text that is its address is written bare; no address leaves the text.
        assert_eq!(
            replace_title_link(t, 5, 31, "https://y.org/", Some("https://y.org/")),
            "Read https://y.org/ now"
        );
        assert_eq!(
            replace_title_link(t, 5, 31, "the doc", None),
            "Read the doc now"
        );
        assert_eq!(
            replace_title_link(t, 5, 31, " ", Some("https://y.org/")),
            "Read https://y.org/ now"
        );
        // Offsets are UTF-16 units.
        assert_eq!(
            replace_title_link("😀 https://x.org", 3, 16, "x", None),
            "😀 x"
        );
    }

    #[test]
    fn a_link_the_app_opens_itself() {
        let server = Origins::of("https://app.ensydo.com");
        let app = |href: &str| is_app(classify(href, "x", &server).0.as_deref(), &server);
        assert!(app("https://app.ensydo.com/l/Ab12Cd34"));
        assert!(app("https://app.ensydo.com/l/Ab12Cd34/?a=b#c"));
        assert!(app("https://app.ensydo.com/today/t/abc"));
        // Another server, no code, another page of the site, no server known.
        assert!(!app("https://evil.example/l/abc"));
        assert!(!app("https://app.ensydo.com/l/"));
        assert!(!app("https://app.ensydo.com/l/a-b"));
        assert!(!app("https://app.ensydo.com/guide/"));
        assert!(!is_app(
            Some("https://app.ensydo.com/l/abc"),
            &Origins::default()
        ));
        assert!(!is_app(None, &server));
    }

    #[test]
    fn a_titles_task_codes() {
        assert_eq!(
            title_task_codes(
                "See https://a.org/t/AbCd1234 and [b](https://b.org/t/Xy9Xy9Xy) https://a.org/t/AbCd1234"
            ),
            vec!["AbCd1234".to_owned(), "Xy9Xy9Xy".to_owned()]
        );
        assert!(title_task_codes("no links").is_empty());
    }

    #[test]
    fn where_a_titles_links_are_counts_in_utf16_units() {
        let parts = [
            "[",
            "](",
            ")",
            "é",
            "😀",
            " ",
            "https://x.org/a",
            "[b](www.x.org)",
            "[c](x:y)",
            "(",
        ];
        let mut found = 0;
        for title in crate::ahead::texts(&parts, 20_000) {
            let units: Vec<u16> = title.encode_utf16().collect();
            for link in title_links(&title) {
                let written =
                    String::from_utf16_lossy(units.get(link.from..link.to).unwrap_or(&[]));
                let markdown = written.starts_with(&format!("[{}](", link.text));
                assert!(
                    (markdown && written.ends_with(')')) || written == link.text,
                    "{title:?}: {written:?}"
                );
                found += 1;
            }
        }
        assert!(found > 5000, "{found}");
    }

    #[test]
    fn long_titles_are_read_in_linear_time() {
        let read = |t: &str| {
            let _ = title_links(t);
        };
        crate::ahead::assert_linear(|part| "[".repeat(200_000 / part), read);
        crate::ahead::assert_linear(
            |part| {
                let n = 50_000 / part;
                format!("{}](https://{}", "[".repeat(n), "a".repeat(n))
            },
            read,
        );
        crate::ahead::assert_linear(|part| "www.a ".repeat(20_000 / part), read);
        crate::ahead::assert_linear(
            |part| {
                (0..15_000 / part)
                    .map(|i| format!("https://a.b/t/{i:08} "))
                    .collect()
            },
            |t| {
                let _ = title_task_codes(t);
            },
        );
    }
}
