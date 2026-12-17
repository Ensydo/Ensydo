//! The keys: Enter, Shift-Enter, Backspace, Tab and Shift-Tab, each as the chain of commands
//! the web's editor tries in order (`@tiptap/core`'s keymap, the code block's, the list items',
//! the blockquote's, the hard break's), the first that applies wins.

use super::super::Node;
use super::tree::{copy_with, is_item, is_list, node_at, paragraph};
use super::{Ed, inline};

impl Ed {
    /// The Enter key.
    pub(super) fn enter(&mut self) {
        if self.in_code() {
            self.enter_in_code();
            return;
        }
        let (path, at) = (self.path.clone(), self.offset);
        if self.run_rules("\n", false, inline::near_code(self.content(), self.offset)) {
            self.fired = Some(super::Typed {
                path,
                from: at,
                to: at,
                text: "\n".to_owned(),
            });
            return;
        }
        self.autolink();
        if self.split_list_item() || self.lift_empty_block() {
            return;
        }
        self.split_block();
    }

    /// In a code block: a third Enter at its end leaves it, else a line break.
    fn enter_in_code(&mut self) {
        let text = inline::text_of(self.content());
        if self.offset == inline::len(self.content()) && text.ends_with("\n\n") {
            let kept = text.len() - 2;
            let text = text.get(..kept).unwrap_or_default().to_owned();
            self.set_content(if text.is_empty() {
                Vec::new()
            } else {
                vec![Node::text(&text, Vec::new())]
            });
            self.exit_code();
            return;
        }
        let at = self.offset;
        let content = inline::insert(self.content(), at, "\n", &[]);
        self.set_content(content);
        self.offset = at + 1;
        self.stored = None;
    }

    /// `exitCode`: an empty paragraph after the code block, the caret in it.
    fn exit_code(&mut self) {
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return;
        };
        if let Some(parent) = self.node_mut(&parent_path) {
            parent.content.insert(index + 1, paragraph());
            self.path = parent_path;
            self.path.push(index + 1);
            self.offset = 0;
            self.stored = None;
        }
    }

    /// `liftEmptyBlock`: Enter in an empty block takes it out of what it is in.
    fn lift_empty_block(&mut self) -> bool {
        if inline::len(self.content()) != 0 {
            return false;
        }
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return false;
        };
        let Some(parent) = self.node(&parent_path).cloned() else {
            return false;
        };
        if !parent_path.is_empty() && index + 1 != parent.content.len() && index > 0 {
            // Splits the node around it in two, the caret first in the second.
            let first = copy_with(
                &parent,
                parent.content.get(..index).unwrap_or_default().to_vec(),
            );
            let second = copy_with(
                &parent,
                parent.content.get(index..).unwrap_or_default().to_vec(),
            );
            let Some((&parent_index, grand_path)) = parent_path.split_last() else {
                return false;
            };
            let Some(grand) = self.node_mut(grand_path) else {
                return false;
            };
            grand
                .content
                .splice(parent_index..=parent_index, [first, second]);
            let mut path = grand_path.to_vec();
            path.extend([parent_index + 1, 0]);
            self.path = path;
            self.offset = 0;
            self.stored = None;
            return true;
        }
        let Some(target) = self.lift_target() else {
            return false;
        };
        self.stored = None;
        self.lift_block(target)
    }

    /// `splitBlock({ keepMarks: true })`.
    fn split_block(&mut self) {
        let carried = self.carried_marks();
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return;
        };
        let at_end = self.offset == inline::len(self.content());
        let (a, b) = inline::split_at(self.content(), self.offset);
        let Some(block) = self.block().cloned() else {
            return;
        };
        let mut first = copy_with(&block, a);
        let mut second = copy_with(&block, b);
        if at_end {
            second = paragraph();
        } else if self.offset == 0 && block.kind != "paragraph" {
            first = paragraph();
        }
        let Some(parent) = self.node_mut(&parent_path) else {
            return;
        };
        parent.content.splice(index..=index, [first, second]);
        self.path = parent_path;
        self.path.push(index + 1);
        self.offset = 0;
        self.stored = None;
        if let Some(m) = carried {
            self.ensure_marks(&m);
        }
    }

    /// Shift-Enter: out of a code block, else a line break.
    pub(super) fn shift_enter(&mut self) {
        if self.in_code() {
            self.exit_code();
            return;
        }
        let carried = self.carried_marks();
        let (before, after) = inline::split_at(self.content(), self.offset);
        self.set_content(inline::join(
            inline::join(before, vec![Node::new("hardBreak")]),
            after,
        ));
        self.offset += 1;
        self.stored = None;
        if let Some(m) = carried {
            self.ensure_marks(&m);
        }
    }

    /// Backspace.
    pub(super) fn backspace(&mut self) {
        let at_doc_start = self.path == [0];
        let empty = inline::len(self.content()) == 0;
        if self.in_code() && (empty || (at_doc_start && self.offset == 0)) {
            self.clear_node();
            return;
        }
        if at_doc_start && empty && self.kind() != "paragraph" {
            self.clear_node();
            return;
        }
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return;
        };
        let parent_kind = self.parent_kind().to_owned();
        if is_item(&parent_kind) && index == 0 && self.lift_list_item(&parent_kind) {
            self.stored = None;
            return;
        }
        if parent_kind == "blockquote"
            && let Some(target) = self.lift_target()
            && self.lift_block(target)
        {
            self.stored = None;
            return;
        }
        self.join_backward(&parent_path, index);
    }

    /// `clearNodes` for an empty or first block: a paragraph.
    fn clear_node(&mut self) {
        let path = self.path.clone();
        if let Some(b) = self.node_mut(&path) {
            b.kind = "paragraph".to_owned();
            b.attrs.clear();
        }
        self.stored = None;
    }

    /// `joinBackward` (and the list and quote handlers of a paragraph after them): the block joins
    /// what is before it.
    fn join_backward(&mut self, parent_path: &[usize], index: usize) {
        let Some(prev_index) = index.checked_sub(1) else {
            return;
        };
        let Some(parent) = self.node(parent_path) else {
            return;
        };
        let Some(prev) = parent.content.get(prev_index).cloned() else {
            return;
        };
        let kind = self.kind().to_owned();
        let mut prev_path = parent_path.to_vec();
        prev_path.push(prev_index);
        if prev.kind == "horizontalRule" {
            if let Some(parent) = self.node_mut(parent_path) {
                parent.content.remove(prev_index);
            }
            self.path = prev_path;
            self.stored = None;
            return;
        }
        let target = if matches!(prev.kind.as_str(), "blockquote") || is_list(&prev.kind) {
            if kind != "paragraph" {
                return;
            }
            last_textblock(&prev, prev_path)
        } else if prev.kind == "table" {
            // An empty paragraph after a table goes, the caret to the end of its last cell.
            if kind == "paragraph" && self.content().is_empty() {
                last_textblock(&prev, prev_path)
            } else {
                // With text in it, the paragraph stays: the table is selected whole, and the next
                // Backspace deletes it (see [`super::Caret::table`]).
                if self.table_selected {
                    if let Some(parent) = self.node_mut(parent_path) {
                        parent.content.remove(prev_index);
                    }
                    if let Some(last) = self.path.get_mut(parent_path.len()) {
                        *last = prev_index;
                    }
                } else {
                    self.table = true;
                }
                return;
            }
        } else if super::is_textblock(&prev.kind) {
            Some(prev_path)
        } else {
            None
        };
        let Some(target) = target else {
            return;
        };
        let Some(into) = node_at(&self.doc, &target).cloned() else {
            return;
        };
        let moved = if into.kind == "codeBlock" {
            let text = inline::text_of(self.content()).replace('\u{fffc}', "");
            if text.is_empty() {
                Vec::new()
            } else {
                vec![Node::text(&text, Vec::new())]
            }
        } else {
            self.content().to_vec()
        };
        let at = inline::len(&into.content);
        let joined = inline::join(into.content, moved);
        let Some(parent) = self.node_mut(parent_path) else {
            return;
        };
        parent.content.remove(index);
        if let Some(t) = self.node_mut(&target) {
            t.content = joined;
        }
        self.path = target;
        self.offset = at;
        self.stored = None;
    }

    /// Tab: in a table, to the next cell (the table's key is tried before the list's and the code
    /// block's); else a list item sinks.
    pub(super) fn tab(&mut self) {
        if self.go_to_cell(true) {
            return;
        }
        if self.in_code() {
            return;
        }
        if self.sink_list_item("taskItem")
            || self.sink_list_item("listItem")
            || self.tab_into_list()
        {
            self.stored = None;
        }
    }

    /// Shift-Tab: in a table, to the previous cell; else a list item lifts.
    pub(super) fn shift_tab(&mut self) {
        if self.go_to_cell(false) {
            return;
        }
        if self.in_code() {
            return;
        }
        if self.lift_list_item("taskItem") || self.lift_list_item("listItem") {
            self.stored = None;
        }
    }
}

/// The path of the last textblock in a node (the last item's last paragraph of a list).
fn last_textblock(node: &Node, mut path: Vec<usize>) -> Option<Vec<usize>> {
    let mut node = node;
    while !super::is_textblock(&node.kind) {
        let last = node.content.len().checked_sub(1)?;
        node = node.content.get(last)?;
        path.push(last);
    }
    Some(path)
}
