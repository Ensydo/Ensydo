//! What's shared from another app (the Android share sheet) as a task's title and description:
//! the web's `share.ts` (`sharedTask`, `sharedFilesTask`, `withLink`, `linkedTitle`). Apps put
//! links in different places: Chrome shares the page's title as `title` and the link as `text`,
//! others put both into `text`. The first link is the one shared and the title links to it (the
//! page's title, else the first line, else the site's name); a link too long for a title goes
//! into the description.

use url::Url;

/// `MAX_TITLE`: a longer title goes into the description, and is cut with "…".
const MAX_TITLE: usize = 500;
/// `MAX_LINK`: a longer link isn't put into the title (it's in the description).
const MAX_LINK: usize = 2000;

/// A shared task's title and description (Markdown).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharedTask {
    /// Its title: a link's `[label](link)` when it links.
    pub title: String,
    /// Its description.
    pub body: String,
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `s.slice(0, n)`, in UTF-16 code units (a pair cut in half is left out).
fn utf16_head(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return s.get(..i).unwrap_or(s);
        }
    }
    s
}

fn is_link_start(s: &str) -> bool {
    s.starts_with("http://") || s.starts_with("https://")
}

/// `/^https?:\/\/\S+$/`.
fn is_link(s: &str) -> bool {
    let rest = s
        .strip_prefix("https://")
        .or_else(|| s.strip_prefix("http://"));
    rest.is_some_and(|r| !r.is_empty() && !r.chars().any(char::is_whitespace))
}

/// The first `/https?:\/\/\S+/` in `text`.
fn first_link(text: &str) -> Option<&str> {
    let mut from = 0;
    while let Some(at) = text.get(from..)?.find("http") {
        let start = from + at;
        let rest = text.get(start..)?;
        if is_link_start(rest) {
            let scheme = if rest.starts_with("https://") { 8 } else { 7 };
            let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
            if end > scheme {
                return rest.get(..end);
            }
        }
        from = start + 4;
    }
    None
}

/// `linkIn`: apps put the link in `url`, or somewhere in the text.
fn link_in(text: &str, url: &str) -> String {
    let url = url.trim();
    if url.is_empty() {
        first_link(text).unwrap_or_default().to_owned()
    } else {
        url.to_owned()
    }
}

/// A link's site, for a title when there is nothing else ("example.com").
fn host(link: &str) -> String {
    Url::parse(link)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .map_or_else(
            || link.to_owned(),
            |h| h.strip_prefix("www.").unwrap_or(&h).to_owned(),
        )
}

/// `[a, b].filter(Boolean).join('\n\n')`.
fn joined(a: &str, b: &str) -> String {
    match (a.is_empty(), b.is_empty()) {
        (true, _) => b.to_owned(),
        (_, true) => a.to_owned(),
        _ => format!("{a}\n\n{b}"),
    }
}

/// `linkedTitle`: a title that links, `[label](link)`, shown as the label. Brackets and line
/// breaks would end the Markdown link early, so they become parentheses and spaces.
#[must_use]
pub fn linked_title(label: &str, link: &str) -> String {
    let clean = label.replace('[', "(").replace(']', ")");
    let mut out = String::new();
    // `/\s*\n\s*/g` → ' '
    for (i, line) in clean.split('\n').enumerate() {
        if i > 0 {
            out.truncate(out.trim_end().len());
            out.push(' ');
            out.push_str(line.trim_start());
        } else {
            out.push_str(line);
        }
    }
    format!("[{out}]({link})")
}

/// `withLink`: a title linking to `link`, or the link at the top of the description when it's
/// too long.
#[must_use]
pub fn with_link(title: &str, link: &str, body: &str) -> SharedTask {
    if link.is_empty() {
        return SharedTask {
            title: title.to_owned(),
            body: body.to_owned(),
        };
    }
    if utf16_len(link) > MAX_LINK {
        return SharedTask {
            title: title.to_owned(),
            body: joined(link, body),
        };
    }
    SharedTask {
        title: linked_title(title, link),
        body: body.to_owned(),
    }
}

/// `sharedTask`: the title and description for a shared page or text.
#[must_use]
pub fn shared_task(title: &str, text: &str, url: &str) -> SharedTask {
    let link = link_in(text, url);
    let mut rest = if link.is_empty() {
        text.trim().to_owned()
    } else {
        text.replacen(&link, "", 1).trim().to_owned()
    };
    let mut name = title.trim().to_owned();
    if name.is_empty() {
        let (first, more) = rest.split_once('\n').unwrap_or((&rest, ""));
        let (first, more) = (first.trim().to_owned(), more.trim().to_owned());
        name = first;
        rest = more;
    }
    if is_link(&name) {
        // Another link isn't a title: it stays in the description.
        if name != link {
            rest = joined(&name, &rest);
        }
        name.clear();
    }
    if name.is_empty() && !link.is_empty() {
        name = host(&link);
    }
    if utf16_len(&name) > MAX_TITLE {
        rest = joined(&name, &rest);
        name = format!("{}…", utf16_head(&name, MAX_TITLE - 1));
    }
    with_link(&name, &link, &rest)
}

/// `sharedFilesTask`: the shared text if any, else the files' names.
#[must_use]
pub fn shared_files_task(title: &str, text: &str, files: &[String]) -> SharedTask {
    if !title.trim().is_empty() || !text.trim().is_empty() {
        return shared_task(title, text, "");
    }
    let title = match files {
        [one] => one.clone(),
        _ => utf16_head(&files.join(", "), MAX_TITLE).to_owned(),
    };
    SharedTask {
        title,
        body: String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(title: &str, body: &str) -> SharedTask {
        SharedTask {
            title: title.into(),
            body: body.into(),
        }
    }

    // The web's share.test.ts, case by case.
    #[test]
    fn chrome_s_page_title_links_to_the_page() {
        assert_eq!(
            shared_task("Example Domain", "https://example.com/", ""),
            task("[Example Domain](https://example.com/)", "")
        );
    }

    #[test]
    fn the_first_line_is_the_title_and_the_rest_the_description() {
        assert_eq!(
            shared_task("", "Buy milk\nand eggs\nhttps://shop.example/list", ""),
            task("[Buy milk](https://shop.example/list)", "and eggs")
        );
        assert_eq!(
            shared_task("", "  just words  ", ""),
            task("just words", "")
        );
    }

    #[test]
    fn a_bare_link_is_titled_by_its_site() {
        assert_eq!(
            shared_task("", "https://www.example.com/a?b=1", ""),
            task("[example.com](https://www.example.com/a?b=1)", "")
        );
        assert_eq!(
            shared_task("", "", "https://news.example/x"),
            task("[news.example](https://news.example/x)", "")
        );
    }

    #[test]
    fn another_link_as_the_title_stays_in_the_description() {
        assert_eq!(
            shared_task("https://b.example/", "see https://a.example/", ""),
            task(
                "[a.example](https://a.example/)",
                "https://b.example/\n\nsee"
            )
        );
    }

    #[test]
    fn brackets_and_line_breaks_don_t_end_the_link() {
        assert_eq!(
            linked_title("a [b]\n  c", "https://x/"),
            "[a (b) c](https://x/)"
        );
    }

    #[test]
    fn too_long_a_title_is_cut_and_kept_in_the_description() {
        let long = "a".repeat(600);
        let t = shared_task(&long, "", "");
        assert_eq!(t.title, format!("{}…", "a".repeat(499)));
        assert_eq!(t.body, long);
    }

    #[test]
    fn too_long_a_link_goes_into_the_description() {
        let link = format!("https://x.example/{}", "a".repeat(2100));
        assert_eq!(shared_task("Page", &link, ""), task("Page", &link));
    }

    #[test]
    fn files_are_named_by_the_text_else_their_names() {
        let names = vec!["a.jpg".to_owned(), "b.pdf".to_owned()];
        assert_eq!(shared_files_task("", "", &names[..1]), task("a.jpg", ""));
        assert_eq!(shared_files_task("", "", &names), task("a.jpg, b.pdf", ""));
        assert_eq!(
            shared_files_task("", "Receipts", &names),
            task("Receipts", "")
        );
    }
}
