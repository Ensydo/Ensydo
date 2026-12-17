//! The link menu's edits (the web's `LinkMenu`, MarkdownEditor.svelte `onsave` and `onremove`):
//! a link's text and address changed, and a link taken away with its text kept.

use serde_json::Value;

use super::rules::safe_href;
use super::{Ed, inline};
use crate::markdown::{Mark, Node};

impl Ed {
    /// Edit: the range becomes `text` linked to `href` (`insertContentAt` of a text with only the
    /// link mark), the caret after it. An address `safe_href` refuses changes nothing; an empty
    /// text is the address, as the web's form saves it.
    pub(super) fn set_link(&mut self, from: usize, to: usize, text: &str, href: &str) {
        let Some(href) = safe_href(href.trim()) else {
            return;
        };
        let text = match text.trim() {
            "" => href.clone(),
            t => t.to_owned(),
        };
        let len = inline::len(self.content());
        let from = from.min(len);
        let to = to.clamp(from, len);
        let mut link = Mark::new("link");
        link.attrs.insert("href".to_owned(), Value::from(href));
        link.attrs.insert("title".to_owned(), Value::Null);
        let (before, _) = inline::split_at(self.content(), from);
        let (_, after) = inline::split_at(self.content(), to);
        let content = inline::join(
            inline::join(before, vec![Node::text(&text, vec![link])]),
            after,
        );
        self.set_content(content);
        self.offset = from + text.encode_utf16().count();
        self.stored = None;
    }

    /// Remove: the range keeps its text without the link mark (`unsetLink`), selected as the web's
    /// editor leaves it (the caret at its end).
    pub(super) fn unlink(&mut self, from: usize, to: usize) {
        let len = inline::len(self.content());
        let from = from.min(len);
        let to = to.clamp(from, len);
        let content =
            inline::map_marks(self.content(), from, to, |m| inline::remove_kind(m, "link"));
        self.set_content(content);
        self.offset = to;
        self.anchor = (from < to).then_some(from);
        self.stored = None;
    }
}
