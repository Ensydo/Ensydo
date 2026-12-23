//! The marks' shortcuts (`Mod-b`, `Mod-i`, `Mod-Shift-s`, `Mod-e`) in a text, as Tiptap's
//! `toggleMark` does them: at a caret the mark goes on or off for what is typed next (ProseMirror's
//! stored marks), on a selection for its text, on an image selected as a node for the image. On a
//! range of table cells: `cells.rs`.

use super::super::Mark;
use super::{Ed, cells, inline};

impl Ed {
    /// Toggles a mark at the caret, on the text between `anchor` (the selection's other end) and the
    /// caret, or on the image selected as a node.
    pub(super) fn toggle_mark(&mut self, kind: &str, anchor: Option<usize>) {
        // (A code block takes no marks.)
        if self.in_code() {
            self.anchor = anchor.filter(|&a| a != self.offset);
            return;
        }
        let node = self.node_in;
        let anchor = node
            .or(anchor)
            .map(|a| a.min(inline::len(self.content())))
            .filter(|&a| a != self.offset);
        let Some(anchor) = anchor else {
            let marks = self.typing_marks(self.offset);
            self.store(&toggled(&marks, kind, inline::has_kind(&marks, kind)));
            return;
        };
        let (from, to) = (anchor.min(self.offset), anchor.max(self.offset));
        let (before, rest) = inline::split_at(self.content(), from);
        let (mut mid, after) = inline::split_at(&rest, to - from);
        let active = cells::all_marked(&mid, kind);
        for node in &mut mid {
            node.marks = toggled(&node.marks, kind, active);
        }
        self.set_content(inline::join(inline::join(before, mid), after));
        self.anchor = Some(anchor);
        self.node = node.is_some();
        // (ProseMirror keeps stored marks only while the selection is a caret.)
        self.stored = None;
    }

    /// The marks of what is typed at an offset (`storedMarks || $pos.marks()`).
    fn typing_marks(&self, at: usize) -> Vec<Mark> {
        self.stored
            .clone()
            .unwrap_or_else(|| inline::marks_at(self.content(), at))
    }

    /// `ensureMarks` at a caret.
    fn store(&mut self, marks: &[Mark]) {
        if !inline::same_marks(&self.typing_marks(self.offset), marks) {
            self.stored = Some(marks.to_vec());
        }
    }
}

/// The marks with one kind taken off (`active`) or put on.
pub(super) fn toggled(marks: &[Mark], kind: &str, active: bool) -> Vec<Mark> {
    if active {
        inline::remove_kind(marks, kind)
    } else {
        inline::add_mark(marks, &Mark::new(kind))
    }
}
