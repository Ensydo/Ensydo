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
    /// The saves not stored yet, or failed; one a text at most.
    saves: Vec<Save>,
    /// What this device made of a save on its own.
    rewritten: Option<Rewritten>,
}

/// A text being saved ([`SyncEngine::typing`]).
#[derive(Clone)]
pub struct Save {
    id: String,
    field: String,
    /// What it's typed over, as far as that's stored.
    was: String,
    /// The save before it, when that wasn't stored the last this knew.
    tried: Option<String>,
    text: String,
}

impl Save {
    fn is_of(&self, id: &str, field: &str) -> bool {
        self.id == id && self.field == field
    }
}

struct Rewritten {
    id: String,
    field: String,
    old: String,
    new: String,
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `text` was typed over `was` in this field of the record `id`, and is now to be written with
    /// [`SyncEngine::typed_over`], then [`SyncEngine::typed_stored`]. Said before anything that can
    /// fail: the next save is typed over this one, also when this one never got there.
    pub fn typing(&self, id: &str, field: &str, was: &str, text: &str) -> Save {
        let mut state = self.st();
        let saves = &mut state.typing.saves;
        let before = saves.iter().position(|s| s.is_of(id, field));
        let before = before.map(|i| saves.swap_remove(i));
        let (was, tried) = match before {
            Some(s) if s.text == was => (s.was, Some(s.text)),
            _ => (was.to_owned(), None),
        };
        let save = Save {
            id: id.to_owned(),
            field: field.to_owned(),
            was,
            tried,
            text: text.to_owned(),
        };
        saves.push(save.clone());
        save
    }

    /// What `save` makes of the text that is `stored` now, in the record `id` (where the task is
    /// now): what was typed is changed in it, and the lines that came in since what it was typed
    /// over was shown stay. Written as typed they would be deleted everywhere, by somebody who
    /// never saw them.
    pub fn typed_over(&self, save: &Save, id: &str, stored: Option<&Value>) -> String {
        let stored = stored.and_then(Value::as_str).unwrap_or("");
        let mut state = self.st();
        let Typing { saves, rewritten } = &mut state.typing;
        let mut own = save.clone();
        let kept = saves
            .iter_mut()
            .find(|s| s.is_of(&save.id, &save.field) && s.text == save.text);
        if let Some(kept) = &kept {
            own.clone_from(kept);
        }
        // The save before it: stored after all when making its change again changes nothing.
        if let Some(tried) = own.tried.take()
            && merge_typed(stored, &own.was, &tried).0 == stored
        {
            own.was = tried;
        }
        if let Some(kept) = kept {
            kept.clone_from(&own);
        }
        let Save { was, text, .. } = own;
        let (merged, clashes) = merge_typed(stored, &was, &text);
        let Some(r) = rewritten.take_if(|r| r.id == id && r.field == save.field) else {
            return merged;
        };
        // Typed over the text this device has rewritten since: until the screen has that.
        if merge_typed(&was, &r.old, &r.new).0 == was {
            return merged;
        }
        // Typed on in the very line it rewrote: that's not a change of somebody else's.
        if clashes > 0 {
            let (back, unclear) = merge_typed(stored, &r.new, &r.old);
            let (again, left) = merge_typed(&back, &was, &text);
            if unclear == 0 && left < clashes {
                return again;
            }
        }
        *rewritten = Some(r);
        merged
    }

    /// `save` is stored.
    pub fn typed_stored(&self, save: &Save) {
        let mut state = self.st();
        let saves = &mut state.typing.saves;
        saves.retain(|s| !(s.is_of(&save.id, &save.field) && s.text == save.text));
        // One typed on meanwhile is over this one now.
        for s in saves.iter_mut().filter(|s| s.is_of(&save.id, &save.field)) {
            if s.tried.as_ref() == Some(&save.text) {
                s.tried = None;
                s.was.clone_from(&save.text);
            } else if s.tried.is_some() && s.was == save.was {
                s.was.clone_from(&save.text);
            }
        }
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
