//! A description as it's being typed, save after save, over a text that somebody else may have
//! changed since the screen got it.

use serde_json::Value;

use super::SyncEngine;
use crate::merge::merge_text;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// The text typed last, and what its saves were merged from. While its screen doesn't show what
/// was merged in, each save is typed over the one before it, not over what's stored; merged from
/// that, a line both sides changed would be there once more with every save.
pub(crate) struct Typing {
    id: String,
    field: String,
    /// What the last save was typed over.
    was: String,
    /// What it was typed as.
    typed: String,
    /// The text the typing started from, and what was stored then: what each save is merged from.
    from: String,
    theirs: String,
    /// What was stored before the last save, and what it made of it: one of them is stored now,
    /// unless somebody else wrote since (the first when the save failed).
    before: String,
    after: String,
}

impl Typing {
    fn of(&self, id: &str, field: &str) -> bool {
        self.id == id && self.field == field
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// What `text`, typed over `was` in this field of the record `id`, makes of the text that is
    /// `stored` now: the lines that came in since `was` was shown stay, merged line by line as
    /// sync does. Written as typed they would be deleted everywhere, by somebody who never saw
    /// them. The same save asked for twice is the same text.
    pub fn typed_over(
        &self,
        id: &str,
        field: &str,
        stored: Option<&Value>,
        was: &str,
        text: &str,
    ) -> String {
        let stored = stored.and_then(Value::as_str).unwrap_or("");
        let mut state = self.st();
        let last = state.typing.take().filter(|t| t.of(id, field));
        let last = last.filter(|t| stored == t.after || stored == t.before);
        let (mut from, mut theirs) = match last {
            Some(t) if t.was == was && t.typed == text => {
                let after = t.after.clone();
                state.typing = Some(t);
                return after;
            }
            Some(t) if t.typed == was => (t.from, t.theirs),
            _ => (was.to_owned(), stored.to_owned()),
        };
        let after = merge_text(&theirs, &from, text);
        // Nothing here that wasn't typed or shown: from now on it's as typed. (Still merged from
        // the older texts, a line deleted later could come back.)
        if after == text {
            text.clone_into(&mut from);
            text.clone_into(&mut theirs);
        }
        state.typing = Some(Typing {
            id: id.to_owned(),
            field: field.to_owned(),
            was: was.to_owned(),
            typed: text.to_owned(),
            from,
            theirs,
            before: stored.to_owned(),
            after: after.clone(),
        });
        after
    }

    /// This device rewrote what it had just saved (a link got its page's title), from `old` to
    /// `new`: typing on is still over that save, not over a change of somebody else's.
    pub fn rewrote(&self, id: &str, field: &str, old: &str, new: &str) {
        let mut state = self.st();
        if let Some(t) = &mut state.typing
            && t.of(id, field)
            && t.after == old
        {
            old.clone_into(&mut t.before);
            new.clone_into(&mut t.after);
        }
    }
}
