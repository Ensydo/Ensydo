//! What links to a task or note (dWSuNya2, "Mentioned in"): the links to a server's tasks in every
//! task's title, description, checklist and comments, by the code they hold, kept up to date task
//! by task. Only what this device has is in it, so it tells nobody of a task they can't see.
//! Reading every task the first time can be done in steps ([`Mentions::read`]), ahead of being
//! asked.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use serde_json::Value;

use crate::ids::short_id;
use crate::js::{cmp_utf16, truthy};
use crate::links::{LinkIndex, link_code};
use crate::view::ViewData;

/// A link to a task: the address of its server (`https://ensydo.example`) and the code in it.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Link {
    /// (Shared by the links after one address, or a note could make many copies of a long one.)
    origin: Arc<str>,
    code: String,
}

/// `scheme://host[:port]` as the URL standard writes an origin: in lower case, without a user and
/// without the scheme's own port. `None` for anything but a web address.
#[must_use]
pub fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let own_port = match scheme.as_str() {
        "https" => ":443",
        "http" => ":80",
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next()?;
    let host = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    let host = host.to_ascii_lowercase();
    let host = host.strip_suffix(own_port).unwrap_or(&host);
    (!host.is_empty()).then(|| format!("{scheme}://{host}"))
}

/// What ends an address.
fn ends(c: char) -> bool {
    c.is_whitespace() || "<>()[]\"?#".contains(c)
}

/// The server a link in `word` leads to, whose `://` is at `at`.
fn server_at(word: &str, at: usize) -> Option<Arc<str>> {
    let scheme = word.get(..at)?;
    let len = ["https", "http"]
        .iter()
        .find(|s| {
            scheme
                .len()
                .checked_sub(s.len())
                .and_then(|from| scheme.get(from..))
                .is_some_and(|end| end.eq_ignore_ascii_case(s))
        })?
        .len();
    origin_of(word.get(at.checked_sub(len)?..)?).map(Arc::from)
}

/// Adds the task links in `text` to `out`. It goes through the text once, however it's made: a
/// shared list's note is somebody else's text.
fn links_in(text: &str, out: &mut BTreeSet<Link>) {
    let mut start = 0_usize;
    for part in text.split_inclusive(ends) {
        let before = text.get(..start).unwrap_or_default();
        start = start.saturating_add(part.len());
        let word = part.strip_suffix(ends).unwrap_or(part);
        if word.contains("/t/") {
            links_in_word(word, before.ends_with("]("), out);
        }
    }
}

/// Adds the task links in `word`, which nothing in it ends: each is on the server of the last
/// `http(s)://` before it, or, `linked` from Markdown without a scheme, on the one it starts with,
/// which the apps open as https (`safeHref`).
fn links_in_word(word: &str, linked: bool, out: &mut BTreeSet<Link>) {
    let mut origin = word
        .split('/')
        .next()
        .filter(|host| linked && host.contains('.'))
        .and_then(|host| origin_of(&format!("https://{host}")))
        .map(Arc::from);
    let mut schemes = word.match_indices("://").map(|(at, _)| at).peekable();
    for (at, slash) in word.match_indices("/t/") {
        while let Some(scheme) = schemes.next_if(|s| s.saturating_add(3) <= at) {
            origin = server_at(word, scheme);
        }
        let Some(origin) = &origin else {
            continue;
        };
        let Some(rest) = word.get(at.saturating_add(slash.len())..) else {
            continue;
        };
        let end = rest
            .find(|c: char| !c.is_ascii_alphanumeric())
            .unwrap_or(rest.len());
        let (Some(code), Some(after)) = (rest.get(..end), rest.get(end..)) else {
            continue;
        };
        // (A path that goes on is another page's.)
        let after = after.strip_prefix('/').unwrap_or(after);
        // (A `_` can end a word in italics.)
        let after = after.trim_start_matches('_');
        let goes_on = after.starts_with(|c: char| c.is_alphanumeric() || "-%/".contains(c));
        if !code.is_empty() && !goes_on {
            out.insert(Link {
                origin: Arc::clone(origin),
                code: code.to_owned(),
            });
        }
    }
}

/// The task links in a shown task's title, description, checklist and comments.
fn links_of(task: &serde_json::Map<String, Value>) -> BTreeSet<Link> {
    let mut out = BTreeSet::new();
    let mut read = |v: Option<&Value>| {
        if let Some(s) = v.and_then(Value::as_str) {
            links_in(s, &mut out);
        }
    };
    read(task.get("title"));
    read(task.get("body"));
    for (list, text) in [("checklist", "text"), ("comments", "body")] {
        for line in task
            .get(list)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            read(line.get(text));
        }
    }
    out
}

/// The links between tasks, by the code they hold.
#[derive(Debug, Clone, Default)]
pub struct Mentions {
    /// The tasks a code is linked from
    from: BTreeMap<String, BTreeSet<String>>,
    /// The links in each task that has any
    of: BTreeMap<String, BTreeSet<Link>>,
    /// The tasks still to read; `None` before the first was
    left: Option<Vec<String>>,
}

impl Mentions {
    /// Reads up to `count` more tasks of `view`; whether every one is read. Until then
    /// [`Mentions::change`] keeps the read ones right, and the others are read as they are then.
    pub fn read(&mut self, view: &ViewData, count: usize) -> bool {
        let mut left = self
            .left
            .take()
            .unwrap_or_else(|| view.tasks.keys().cloned().collect());
        let rest = left.len().saturating_sub(count);
        for id in left.split_off(rest) {
            self.put(&id, view);
        }
        let done = left.is_empty();
        self.left = Some(left);
        done
    }

    /// Task `id` came, changed or went: its links as `view` has it now. Nothing to do before the
    /// first read.
    pub fn change(&mut self, id: &str, view: &ViewData) {
        if self.left.is_some() {
            self.put(id, view);
        }
    }

    /// Whether every task was read.
    #[must_use]
    pub fn ready(&self) -> bool {
        self.left.as_ref().is_some_and(Vec::is_empty)
    }

    fn put(&mut self, id: &str, view: &ViewData) {
        let now = view.tasks.get(id).map(links_of).unwrap_or_default();
        if self.of.get(id).map_or(now.is_empty(), |had| *had == now) {
            return;
        }
        for link in self.of.remove(id).into_iter().flatten() {
            if let Some(ids) = self.from.get_mut(&link.code) {
                ids.remove(id);
                if ids.is_empty() {
                    self.from.remove(&link.code);
                }
            }
        }
        if now.is_empty() {
            return;
        }
        for link in &now {
            self.from
                .entry(link.code.clone())
                .or_default()
                .insert(id.to_owned());
        }
        self.of.insert(id.to_owned(), now);
    }

    /// The tasks and notes that link to task `id` on one of `servers` (their addresses): the open
    /// ones first, each newest change first. Without itself, and without those in the trash or in
    /// a list that is. A link to it from before it was moved counts. Only what was read so far.
    pub fn to(
        &self,
        id: &str,
        servers: &[&str],
        view: &ViewData,
        index: &mut LinkIndex,
    ) -> Vec<String> {
        if self.from.is_empty() {
            return Vec::new();
        }
        let origins: Vec<Arc<str>> = servers
            .iter()
            .filter_map(|s| origin_of(s).map(Arc::from))
            .collect();
        let former = view
            .tasks
            .get(id)
            .and_then(|t| t.get("formerIds"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str);
        let mut found: BTreeSet<&String> = BTreeSet::new();
        for own in std::iter::once(id).chain(former) {
            for code in [link_code(own), short_id(own)] {
                let Some(ids) = self.from.get(&code) else {
                    continue;
                };
                // (Two tasks can share a code: the link is the one's it opens.)
                if index.task(&code, view).as_deref() != Some(id) {
                    continue;
                }
                let wanted: Vec<_> = origins
                    .iter()
                    .map(|origin| Link {
                        origin: Arc::clone(origin),
                        code: code.clone(),
                    })
                    .collect();
                found.extend(ids.iter().filter(|from| {
                    from.as_str() != id
                        && self
                            .of
                            .get(*from)
                            .is_some_and(|links| wanted.iter().any(|l| links.contains(l)))
                }));
            }
        }
        let mut out: Vec<_> = found
            .into_iter()
            .filter_map(|from| {
                let t = view.tasks.get(from)?;
                let text = |key: &str| t.get(key).and_then(Value::as_str).unwrap_or_default();
                let gone = truthy(t.get("deletedAt"))
                    || view
                        .all_lists
                        .get(text("listId"))
                        .is_none_or(|l| truthy(l.fields.get("deletedAt")));
                (!gone).then(|| (truthy(t.get("completedAt")), text("touched"), from))
            })
            .collect();
        out.sort_by(|a, b| {
            a.0.cmp(&b.0)
                .then_with(|| cmp_utf16(b.1, a.1))
                .then_with(|| cmp_utf16(a.2, b.2))
        });
        out.into_iter().map(|(_, _, from)| from.clone()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::view::ListOut;
    use serde_json::json;

    const A: &str = "00000000-0000-4000-8000-000000000001";
    const B: &str = "00000000-0000-4000-8000-00d2a2b3cc06";
    const HERE: &str = "https://ensydo.example";

    fn put(view: &mut ViewData, id: &str, task: &Value) {
        let mut t = task.as_object().cloned().unwrap_or_default();
        t.insert("id".into(), id.into());
        t.entry("listId").or_insert_with(|| "l".into());
        view.tasks.insert(id.to_owned(), t);
    }

    fn list(view: &mut ViewData, id: &str, fields: &Value) {
        view.all_lists.insert(
            id.to_owned(),
            ListOut {
                fields: fields.as_object().cloned().unwrap_or_default(),
                open: vec![],
                done: vec![],
                trashed: vec![],
            },
        );
    }

    fn world() -> ViewData {
        let mut view = ViewData::default();
        list(&mut view, "l", &json!({}));
        list(&mut view, "gone", &json!({ "deletedAt": "2026-12-01" }));
        put(&mut view, A, &json!({ "title": "A" }));
        view
    }

    fn found(view: &ViewData, id: &str) -> Vec<String> {
        let mut m = Mentions::default();
        while !m.read(view, 1) {}
        m.to(id, &[HERE], view, &mut LinkIndex::new())
    }

    fn url(id: &str) -> String {
        format!("{HERE}/t/{}", link_code(id))
    }

    #[test]
    fn origins_as_the_url_standard_writes_them() {
        let is = |url: &str, origin: Option<&str>| {
            assert_eq!(origin_of(url).as_deref(), origin, "{url}");
        };
        is("https://Ensydo.Example:443/x", Some(HERE));
        is("HTTP://me@localhost:5173", Some("http://localhost:5173"));
        is("http://a:80?x", Some("http://a"));
        is("ftp://a", None);
        is("https:///x", None);
        is("nothing", None);
    }

    #[test]
    fn finds_links_wherever_a_task_has_text() {
        let mut view = world();
        let u = url(A);
        put(
            &mut view,
            "body",
            &json!({ "body": format!("see [it]({u}).") }),
        );
        put(&mut view, "title", &json!({ "title": format!("Über {u}") }));
        let path = u.replace("/t/", "/l/abcdefgh/t/");
        put(
            &mut view,
            "check",
            &json!({ "checklist": [{ "text": path }] }),
        );
        put(
            &mut view,
            "comment",
            &json!({ "comments": [{ "body": format!("{u}#c-12345678") }] }),
        );
        put(
            &mut view,
            "bare",
            &json!({ "body": format!("[it](ensydo.example/t/{})", link_code(A)) }),
        );
        put(&mut view, "italics", &json!({ "body": format!("_{u}_") }));
        let full = format!("<{HERE}/t/{}/>", short_id(A));
        put(&mut view, "full", &json!({ "body": full }));
        assert_eq!(
            found(&view, A),
            [
                "bare", "body", "check", "comment", "full", "italics", "title"
            ]
        );
    }

    #[test]
    fn leaves_out_what_isnt_a_link_here() {
        let mut view = world();
        let code = link_code(A);
        for (i, body) in [
            format!("https://other.example/t/{code}"),
            format!("/t/{code}"),
            format!("{HERE} /t/{code}"),
            format!("{HERE}/?a=/t/{code}"),
            format!("{HERE}/t/{code}/more"),
            format!("{HERE}/t/{code}-x"),
            format!("{HERE}/t/{code}_x"),
            format!("{HERE}/t/"),
            format!("ensydo.example/t/{code}"),
            format!("[x](y/t/{code})"),
            format!("ps://é/t/{code} ://x/t/{code}"),
        ]
        .iter()
        .enumerate()
        {
            put(&mut view, &format!("n{i}"), &json!({ "body": body }));
        }
        assert_eq!(found(&view, A), Vec::<String>::new());
    }

    /// (How long a long note takes is tests/mentions_scale.rs.)
    #[test]
    fn links_after_one_long_address_share_it() {
        let host = "x".repeat(200_000);
        let codes: String = (0..1000).map(|i| format!("/t/{i}.")).collect();
        let mut out = BTreeSet::new();
        links_in(&format!("https://{host}{codes}"), &mut out);
        assert_eq!(out.len(), 1000);
        let first = out.first().map(|l| Arc::clone(&l.origin));
        assert!(
            out.iter()
                .all(|l| first.as_ref().is_some_and(|f| Arc::ptr_eq(f, &l.origin)))
        );
    }

    #[test]
    fn leaves_out_itself_and_the_trash_and_puts_done_ones_last() {
        let mut view = world();
        let body = url(A);
        put(&mut view, A, &json!({ "body": body }));
        put(
            &mut view,
            "trashed",
            &json!({ "body": body, "deletedAt": "2026" }),
        );
        put(
            &mut view,
            "inGone",
            &json!({ "body": body, "listId": "gone" }),
        );
        put(
            &mut view,
            "nowhere",
            &json!({ "body": body, "listId": "x" }),
        );
        put(
            &mut view,
            "done",
            &json!({ "body": body, "completedAt": "2026", "touched": "9" }),
        );
        put(&mut view, "old", &json!({ "body": body, "touched": "1" }));
        put(&mut view, "new", &json!({ "body": body, "touched": "2" }));
        assert_eq!(found(&view, A), ["new", "old", "done"]);
    }

    #[test]
    fn a_moved_task_keeps_its_mentions() {
        let mut view = world();
        view.tasks.shift_remove(A);
        put(&mut view, B, &json!({ "formerIds": [A] }));
        put(&mut view, "x", &json!({ "body": url(A) }));
        assert_eq!(found(&view, B), ["x"]);
    }

    #[test]
    fn a_change_is_followed_while_reading_and_after() {
        let mut view = world();
        put(&mut view, "x", &json!({ "body": url(A) }));
        put(&mut view, "y", &json!({}));
        let mut m = Mentions::default();
        let mut index = LinkIndex::new();
        m.change("x", &view); // Before the first read: read later.
        assert!(!m.read(&view, 1));
        assert!(!m.ready());
        put(&mut view, "y", &json!({ "body": url(A) }));
        m.change("y", &view);
        while !m.read(&view, 1) {}
        assert!(m.ready());
        assert_eq!(m.to(A, &[HERE], &view, &mut index), ["x", "y"]);
        put(&mut view, "x", &json!({ "body": "no more" }));
        m.change("x", &view);
        view.tasks.shift_remove("y");
        m.change("y", &view);
        assert!(m.to(A, &[HERE], &view, &mut index).is_empty());
        assert!(m.from.is_empty() && m.of.is_empty());
    }
}
