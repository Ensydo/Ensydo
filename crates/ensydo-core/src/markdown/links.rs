//! The links of a row as the editor acts on them (AhwwSInz): where one opens, whether it points
//! to one of this server's tasks (a chip, as the web's `task-links.svelte.ts` draws it) and
//! which task, or to one of its lists (opened in the app, as the web's `openInApp` does). The rules are the web's, `appPath`, `taskLinkCode` and `bareLink` over `safeHref`.

use super::edit::safe_href;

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
    /// The code of the list it points to, when it is a link to one of this server's lists
    /// (`/l/<code>`): the app opens that list rather than the address.
    pub list: Option<String>,
    /// A task link whose text is just its address or the task's code (a pasted link): the chip
    /// shows the task's title in its place.
    pub bare: bool,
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
    code_in(path, 't')
}

/// The code of the `kind` (`t`ask or `l`ist) a path points to.
fn code_in(path: &str, kind: char) -> Option<&str> {
    app_path(path).and_then(|(k, code)| (k == kind).then_some(code))
}

/// The code of the list one of [`classify`]'s addresses points to (`/l/<code>` on the server).
#[must_use]
pub fn list_of(url: Option<&str>, origins: &Origins) -> Option<String> {
    split(url?)
        .filter(|(origin, _)| origins.has(origin))
        .and_then(|(_, path)| code_in(path, 'l'))
        .map(str::to_owned)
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

/// The codes of the tasks a Markdown's links point to, whatever server they name (the core can't
/// know the server the shell shows: the shell takes the chips of the links it knows are this
/// server's). In order of appearance, each once.
#[must_use]
pub fn task_codes(markdown: &str) -> Vec<String> {
    codes(markdown, 't')
}

/// The codes of the lists a Markdown's links point to, as [`task_codes`].
#[must_use]
pub fn list_codes(markdown: &str) -> Vec<String> {
    codes(markdown, 'l')
}

fn codes(markdown: &str, kind: char) -> Vec<String> {
    let mut found = Vec::new();
    if !markdown.contains(&format!("/{kind}/")) {
        return found;
    }
    let doc = super::parse(markdown);
    for row in super::rows(&doc) {
        for link in row.links {
            let code = link
                .url
                .as_deref()
                .and_then(split)
                .and_then(|(_, path)| code_in(path, kind));
            if let Some(code) = code
                && !found.iter().any(|c| c == code)
            {
                found.push(code.to_owned());
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn a_link_to_a_list_of_the_server() {
        let server = Origins::of("https://app.ensydo.com");
        let list = |href: &str| list_of(classify(href, "x", &server).0.as_deref(), &server);
        assert_eq!(
            list("https://app.ensydo.com/l/Ab12Cd34").as_deref(),
            Some("Ab12Cd34")
        );
        assert_eq!(
            list("https://app.ensydo.com/l/Ab12Cd34/").as_deref(),
            Some("Ab12Cd34")
        );
        assert_eq!(
            list("https://app.ensydo.com/today/l/abc").as_deref(),
            Some("abc")
        );
        // A task, another server, no server known, no code.
        assert_eq!(list("https://app.ensydo.com/t/abc"), None);
        assert_eq!(list("https://evil.example/l/abc"), None);
        assert_eq!(list("https://app.ensydo.com/l/"), None);
        assert_eq!(list("https://app.ensydo.com/l/a-b"), None);
        assert_eq!(
            list_of(Some("https://app.ensydo.com/l/abc"), &Origins::default()),
            None
        );
        assert_eq!(list_of(None, &server), None);
    }

    #[test]
    fn the_lists_a_markdown_links_to() {
        let md = "[a](https://app.ensydo.com/l/one) [b](https://x.example/l/two) \
                  [c](https://app.ensydo.com/t/three) [d](https://app.ensydo.com/l/one)";
        assert_eq!(list_codes(md), ["one", "two"]);
        assert_eq!(task_codes(md), ["three"]);
        assert!(list_codes("no links").is_empty());
    }
}
