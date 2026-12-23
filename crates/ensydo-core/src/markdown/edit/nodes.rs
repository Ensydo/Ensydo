//! An inline image selected as a node, as the web's editor keeps one (ProseMirror's
//! `NodeSelection`): an arrow onto an image next to a plain caret selects it, an arrow on it puts
//! the caret after it (right) or before it (left), both prosemirror-view's `selectHorizontally`.
//! On it, Backspace and a cut delete it (`deleteSelection`), a paste and Shift-Enter replace it,
//! Enter splits before it and keeps it selected (`splitBlock` doesn't delete a node selection;
//! in a list or task item `splitListItem` deletes it and splits there), a
//! checkbox and Tab in a list keep it, and typing over it is a [`super::Edit::Replace`] of its range from the shell.
//!
//! A rule is not selected this way (the web's arrows select one; here they go past it, and
//! Backspace after it deletes it).
//!
//! The selection is the caret's `anchor..offset` with [`super::Caret::node`]: the image's start
//! and its end, as `NodeSelection` has them (anchor `$from`, head `$to`).

use super::super::Node;
use super::cells::{Dir, text_between};
use super::tree::is_item;
use super::{Ed, inline};

/// Whether the inline node that starts at `at` is an image.
pub(super) fn image_at(content: &[Node], at: usize) -> bool {
    let mut pos = 0;
    for node in content {
        if pos == at {
            return node.kind == "image";
        }
        pos += inline::node_len(node);
        if pos > at {
            return false;
        }
    }
    false
}

impl Ed {
    /// The image at `at` selected as a node, when there is one.
    fn select_node_at(&mut self, at: usize) -> bool {
        if !image_at(self.content(), at) {
            return false;
        }
        self.anchor = Some(at);
        self.offset = at + 1;
        self.node = true;
        self.stored = None;
        true
    }

    /// An arrow outside a range of cells: on an image selected as a node, left puts the caret
    /// before it and right after it; up and down leave it to the shell (the browser moves its
    /// caret), the image still selected. Else a cell's edge first (`prosemirror-tables`' `arrow`),
    /// then, with left or right, the image right before (or after) the caret selected as a node.
    pub(super) fn arrow(&mut self, dir: Dir) {
        if let Some(from) = self.node_in {
            match dir {
                Dir::Left => self.offset = from,
                Dir::Right => {}
                Dir::Up | Dir::Down => {
                    self.anchor = Some(from);
                    self.node = true;
                    return;
                }
            }
            self.stored = None;
            return;
        }
        let at = (self.path.clone(), self.offset);
        self.leave_cells(dir);
        if self.cells_in.is_some() || (self.path.as_slice(), self.offset) != (at.0.as_slice(), at.1)
        {
            return;
        }
        match dir {
            Dir::Right => {
                self.select_node_at(self.offset);
            }
            Dir::Left => {
                if let Some(at) = self.offset.checked_sub(1) {
                    self.select_node_at(at);
                }
            }
            Dir::Up | Dir::Down => {}
        }
    }

    /// The image selected as a node deleted, the caret where it was (`deleteSelection`).
    pub(super) fn delete_node(&mut self) {
        let Some(from) = self.node_in else {
            return;
        };
        let content = inline::delete(self.content(), from, self.offset);
        self.set_content(content);
        self.offset = from;
        self.stored = None;
    }

    /// Enter on an image selected as a node: in a list or task item, the image deleted and the
    /// item split where it was (`splitListItem` deletes the selection); elsewhere the textblock
    /// split before it (`splitBlock` keeps a node selection), the image still selected when it is
    /// right after the caret then.
    pub(super) fn enter_on_node(&mut self) {
        let Some(from) = self.node_in else {
            return;
        };
        let in_item = self
            .split_path()
            .and_then(|(parent, _)| self.node(parent))
            .is_some_and(|n| is_item(&n.kind));
        if in_item {
            self.delete_node();
            self.split_list_item_after(true);
            return;
        }
        self.offset = from;
        self.enter();
        self.select_node_at(self.offset);
    }
}

/// What a copy of the image selected as a node puts on the clipboard as text (Tiptap's
/// `ClipboardTextSerializer`, the image's `renderText`): its alt text, else its address. `None`
/// without one. Fixtures: `fixtures/markdown/edits.json` (its `copied`).
#[must_use]
pub fn copy_node(doc: &Node, caret: &super::Caret) -> Option<String> {
    let ed = Ed::new(doc, caret);
    let from = ed.node_in?;
    let image = inline::slice(ed.content(), from, from + 1);
    if !image.first().is_some_and(|n| n.kind == "image") {
        return None;
    }
    let mut out = String::new();
    text_between(&image, &mut true, &mut out);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::super::super::{parse, serialize};
    use super::super::{Caret, Dir, Edit, apply};
    use super::copy_node;

    const DOC: &str = "ab ![p](https://x.com/p.png) cd";

    fn at(offset: usize) -> Caret {
        Caret {
            path: vec![0],
            offset,
            stored: None,
            anchor: None,
            table: false,
            cells: None,
            node: false,
            undo: None,
        }
    }

    #[test]
    fn the_shell_reads_and_sends_the_node_selection_as_json() {
        let doc = parse(DOC);
        let arrow = Edit::Arrow { dir: Dir::Right };
        let (_, caret) = apply(&doc, &at(3), &arrow).unwrap();
        let json = serde_json::to_string(&caret).unwrap();
        assert_eq!(json, r#"{"path":[0],"offset":4,"anchor":3,"node":true}"#);
        let back: Caret = serde_json::from_str(&json).unwrap();
        assert_eq!(copy_node(&doc, &back).as_deref(), Some("p"));
        assert_eq!(copy_node(&doc, &at(4)), None);
        let json = serde_json::to_string(&at(4)).unwrap();
        assert!(!json.contains("node"), "{json}");
    }

    #[test]
    fn backspace_on_an_image_selected_as_a_node_deletes_it() {
        let doc = parse(DOC);
        let (_, caret) = apply(&doc, &at(4), &Edit::Arrow { dir: Dir::Left }).unwrap();
        assert!(caret.node);
        let (doc, caret) = apply(&doc, &caret, &Edit::Backspace).unwrap();
        assert_eq!(serialize(&doc), "ab  cd");
        assert_eq!((caret.offset, caret.anchor, caret.node), (3, None, false));
    }

    #[test]
    fn a_node_flag_without_an_image_selects_nothing() {
        let doc = parse(DOC);
        let caret = Caret {
            anchor: Some(3),
            node: true,
            undo: None,
            ..at(3)
        };
        let (_, caret) = apply(&doc, &caret, &Edit::Arrow { dir: Dir::Up }).unwrap();
        assert!(!caret.node);
    }
}
