//! A description as it's being typed, save after save, over a text that somebody else may have
//! changed since the screen got it.

use serde_json::Value;

use super::SyncEngine;
use crate::merge::merge_typed;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// What the next save of a text needs to know besides what's stored: every save is typed over the
/// one before it, and what's stored has that one in it. Except for these two.
#[derive(Default)]
pub(crate) struct Typing {
    /// The save asked for last, for when it fails: the next one is then over what this one was.
    save: Option<Save>,
    /// What this device made of a save on its own.
    rewritten: Option<Rewritten>,
}

struct Save {
    id: String,
    field: String,
    was: String,
    text: String,
    /// What was stored before it, and still is if it failed.
    before: String,
}

struct Rewritten {
    id: String,
    field: String,
    old: String,
    new: String,
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// What `text`, typed over `was` in this field of the record `id`, makes of the text that is
    /// `stored` now: what was typed is changed in it, and the lines that came in since `was` was
    /// shown stay. Written as typed they would be deleted everywhere, by somebody who never saw
    /// them. The write says when it's stored ([`SyncEngine::typed_stored`]).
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
        let was = match state.typing.save.take() {
            Some(s) if s.id == id && s.field == field && s.text == was && s.before == stored => {
                s.was
            }
            _ => was.to_owned(),
        };
        let (mut merged, both) = merge_typed(stored, &was, text);
        // Typed on in the line this device has just rewritten: not a change of somebody else's.
        if both
            && let Some(r) = &state.typing.rewritten
            && r.id == id
            && r.field == field
        {
            let (back, unclear) = merge_typed(stored, &r.new, &r.old);
            if !unclear {
                merged = merge_typed(&back, &was, text).0;
            }
        }
        state.typing.save = Some(Save {
            id: id.to_owned(),
            field: field.to_owned(),
            was,
            text: text.to_owned(),
            before: stored.to_owned(),
        });
        merged
    }

    /// The text typed last is stored.
    pub fn typed_stored(&self) {
        self.st().typing.save = None;
    }

    /// This device rewrote what it had just saved (a link got its page's title), from `old` to
    /// `new`.
    pub fn rewrote(&self, id: &str, field: &str, old: String, new: String) {
        self.st().typing.rewritten = Some(Rewritten {
            id: id.to_owned(),
            field: field.to_owned(),
            old,
            new,
        });
    }
}
