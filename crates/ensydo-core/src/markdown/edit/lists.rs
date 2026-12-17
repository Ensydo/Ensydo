//! List items split, lifted and sunk: `splitListItem` (`@tiptap/extension-list`),
//! `liftListItem` and `sinkListItem` (`prosemirror-schema-list`).

use serde_json::Value;

use super::super::Node;
use super::tree::{copy_with, is_item, is_list, node_at};
use super::{Ed, inline};

/// The attributes a new item starts with: a task item is unchecked.
fn fresh_item(item: &Node) -> Node {
    let mut new = Node::new(&item.kind);
    if item.kind == "taskItem" {
        new.attrs.insert("checked".to_owned(), Value::from(false));
    }
    new
}

impl Ed {
    /// `$from.blockRange($to, node => node.childCount > 0 && node.firstChild.type == itemType)`:
    /// the depth of the deepest ancestor whose first child is an item of the kind.
    fn list_depth(&self, item_kind: &str) -> Option<usize> {
        (0..self.path.len().saturating_sub(1)).rev().find(|&d| {
            self.path
                .get(..d)
                .and_then(|p| node_at(&self.doc, p))
                .and_then(|n| n.content.first())
                .is_some_and(|c| c.kind == item_kind)
        })
    }

    /// `splitListItem(type)`: Enter in an item splits it; false where the next command (lifting
    /// the empty block) is to act.
    pub(super) fn split_list_item(&mut self) -> bool {
        self.split_list_item_after(false)
    }

    /// [`Self::split_list_item`], `emptied`: the item had content when the key came (an image
    /// selected as a node, deleted first), so it splits even though it is empty now, as
    /// `splitListItem` checks for an empty item before it deletes the selection.
    pub(super) fn split_list_item_after(&mut self, emptied: bool) -> bool {
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return false;
        };
        let Some(item) = self
            .node(&parent_path)
            .filter(|n| is_item(&n.kind))
            .cloned()
        else {
            return false;
        };
        let carried = self.carried_marks();
        let empty = !emptied && inline::len(self.content()) == 0;
        let last = index + 1 == item.content.len();
        if empty && last {
            // An empty last item of a nested list becomes an item of the list around it.
            if item.content.len() != 1 {
                return false;
            }
            let n = parent_path.len();
            let nested = n >= 4
                && self
                    .node(parent_path.get(..n - 2).unwrap_or_default())
                    .is_some_and(|x| x.kind == item.kind)
                && self
                    .node(parent_path.get(..n - 1).unwrap_or_default())
                    .is_some_and(|l| l.content.len() == parent_path.last().map_or(0, |i| i + 1));
            if !nested {
                return false;
            }
            self.stored = None;
            return self.lift_item_at(n - 1);
        }
        let Some(&item_index) = parent_path.last() else {
            return false;
        };
        let Some(list_path) = parent_path.get(..parent_path.len() - 1) else {
            return false;
        };
        let offset = self.offset;
        let at_start = offset == 0 && index == 0;
        let Some(list) = self.node_mut(list_path) else {
            return false;
        };
        let mut path = list_path.to_vec();
        if at_start {
            list.content.insert(item_index, {
                let mut new = fresh_item(&item);
                new.content = vec![super::tree::paragraph()];
                new
            });
            path.extend([item_index + 1, index]);
        } else {
            let (a, b) = inline::split_at(
                node_at(&item, &[index]).map_or(&[], |n| n.content.as_slice()),
                offset,
            );
            let Some(block) = item.content.get(index) else {
                return false;
            };
            let mut first_kids: Vec<Node> = item.content.get(..index).unwrap_or_default().to_vec();
            first_kids.push(copy_with(block, a));
            let mut second_kids = vec![copy_with(block, b)];
            second_kids.extend(item.content.get(index + 1..).unwrap_or_default().to_vec());
            let first = copy_with(&item, first_kids);
            let mut second = fresh_item(&item);
            second.content = second_kids;
            list.content
                .splice(item_index..=item_index, [first, second]);
            path.extend([item_index + 1, 0]);
            self.offset = 0;
        }
        self.path = path;
        self.stored = None;
        if let Some(m) = carried {
            self.ensure_marks(&m);
        }
        true
    }

    /// Lifts the item the caret is in to the item around its list (a nested item's `liftListItem`),
    /// the list at depth `list_depth` of the path.
    fn lift_item_at(&mut self, list_depth: usize) -> bool {
        let kind = self
            .path
            .get(..list_depth + 1)
            .and_then(|p| self.node(p))
            .map(|n| n.kind.clone())
            .unwrap_or_default();
        self.lift_list_depth(list_depth, &kind)
    }

    /// `liftListItem(type)` for the caret's item.
    pub(super) fn lift_list_item(&mut self, kind: &str) -> bool {
        match self.list_depth(kind) {
            Some(d) => self.lift_list_depth(d, kind),
            None => false,
        }
    }

    /// `liftToOuterList` and `liftOutOfList` for the item at `path[d]` of the list at `path[..d]`.
    fn lift_list_depth(&mut self, d: usize, kind: &str) -> bool {
        let Some(list_path) = self.path.get(..d).map(<[usize]>::to_vec) else {
            return false;
        };
        let Some(&m) = self.path.get(d) else {
            return false;
        };
        let rest: Vec<usize> = self.path.get(d + 1..).unwrap_or_default().to_vec();
        let Some(list) = self.node(&list_path).cloned() else {
            return false;
        };
        let Some(item) = list.content.get(m).cloned() else {
            return false;
        };
        let outer_item = d >= 2
            && self
                .node(self.path.get(..d - 1).unwrap_or_default())
                .is_some_and(|x| x.kind == kind);
        if outer_item {
            // Inside an item of the same kind: the following siblings go into the lifted item.
            let (Some(x_path), Some(l_path)) = (self.path.get(..d - 1), self.path.get(..d - 2))
            else {
                return false;
            };
            let (x_path, l_path) = (x_path.to_vec(), l_path.to_vec());
            let (Some(&i_idx), Some(&x_idx)) = (self.path.get(d - 1), self.path.get(d - 2)) else {
                return false;
            };
            let Some(x) = self.node(&x_path).cloned() else {
                return false;
            };
            let mut lifted = item;
            let tail: Vec<Node> = list.content.get(m + 1..).unwrap_or_default().to_vec();
            if !tail.is_empty() {
                match lifted.content.last_mut() {
                    Some(last) if last.kind == list.kind => last.content.extend(tail),
                    _ => lifted.content.push(copy_with(&list, tail)),
                }
            }
            let head: Vec<Node> = list.content.get(..m).unwrap_or_default().to_vec();
            let mut before_kids: Vec<Node> = x.content.get(..i_idx).unwrap_or_default().to_vec();
            if !head.is_empty() {
                before_kids.push(copy_with(&list, head));
            }
            let after_kids: Vec<Node> = x.content.get(i_idx + 1..).unwrap_or_default().to_vec();
            let mut parts = vec![copy_with(&x, before_kids), lifted];
            if !after_kids.is_empty() {
                parts.push(copy_with(&x, after_kids));
            }
            let Some(outer) = self.node_mut(&l_path) else {
                return false;
            };
            outer.content.splice(x_idx..=x_idx, parts);
            let mut path = l_path;
            path.push(x_idx + 1);
            path.extend(rest);
            self.path = path;
            return true;
        }
        // Out of the list: the item's content in place of the item, the list closed around it.
        let Some((&list_index, grand_path)) = list_path.split_last() else {
            return false;
        };
        let head: Vec<Node> = list.content.get(..m).unwrap_or_default().to_vec();
        let tail: Vec<Node> = list.content.get(m + 1..).unwrap_or_default().to_vec();
        let has_before = !head.is_empty();
        let mut parts = Vec::new();
        if has_before {
            parts.push(copy_with(&list, head));
        }
        parts.extend(item.content);
        if !tail.is_empty() {
            parts.push(copy_with(&list, tail));
        }
        let Some(grand) = self.node_mut(grand_path) else {
            return false;
        };
        grand.content.splice(list_index..=list_index, parts);
        let mut path = grand_path.to_vec();
        let c = rest.first().copied().unwrap_or(0);
        path.push(list_index + usize::from(has_before) + c);
        path.extend(rest.get(1..).unwrap_or_default());
        self.path = path;
        true
    }

    /// `sinkListItem(type)` for the caret's item.
    pub(super) fn sink_list_item(&mut self, kind: &str) -> bool {
        let Some(d) = self.list_depth(kind) else {
            return false;
        };
        let Some(&m) = self.path.get(d) else {
            return false;
        };
        // The note's Markdown reads no deeper than the parser's limit: past it, Tab does nothing.
        let levels = (0..d)
            .filter(|&k| {
                self.path
                    .get(..=k)
                    .and_then(|p| node_at(&self.doc, p))
                    .is_some_and(|n| is_list(&n.kind))
            })
            .count();
        if m == 0 || levels >= super::super::parse::MAX_DEPTH {
            return false;
        }
        let list_path = self
            .path
            .get(..d)
            .map(<[usize]>::to_vec)
            .unwrap_or_default();
        let rest: Vec<usize> = self.path.get(d + 1..).unwrap_or_default().to_vec();
        let Some(list) = self.node_mut(&list_path) else {
            return false;
        };
        if list.content.get(m - 1).is_none_or(|p| p.kind != kind) || m >= list.content.len() {
            return false;
        }
        let item = list.content.remove(m);
        let list_kind = list.kind.clone();
        let Some(prev) = list.content.get_mut(m - 1) else {
            return false;
        };
        let mut path = list_path;
        path.push(m - 1);
        match prev.content.last_mut() {
            Some(nested) if nested.kind == list_kind => {
                nested.content.push(item);
                path.push(prev.content.len() - 1);
                let count = prev.content.last().map_or(1, |n| n.content.len());
                path.push(count - 1);
            }
            _ => {
                prev.content
                    .push(Node::new(&list_kind).with_content(vec![item]));
                path.extend([prev.content.len() - 1, 0]);
            }
        }
        path.extend(rest);
        self.path = path;
        true
    }

    /// Tab's last resort: a paragraph right after a list goes into the list's last item.
    pub(super) fn tab_into_list(&mut self) -> bool {
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return false;
        };
        let Some(prev_index) = index.checked_sub(1) else {
            return false;
        };
        let Some(parent) = self.node_mut(&parent_path) else {
            return false;
        };
        if parent
            .content
            .get(prev_index)
            .is_none_or(|p| !is_list(&p.kind))
        {
            return false;
        }
        let block = parent.content.remove(index);
        let Some(item) = parent
            .content
            .get_mut(prev_index)
            .and_then(|l| l.content.last_mut())
        else {
            return false;
        };
        item.content.push(block);
        let item_index = parent
            .content
            .get(prev_index)
            .map_or(0, |l| l.content.len().saturating_sub(1));
        let child = parent
            .content
            .get(prev_index)
            .and_then(|l| l.content.get(item_index))
            .map_or(0, |i| i.content.len().saturating_sub(1));
        let mut path = parent_path;
        path.extend([prev_index, item_index, child]);
        self.path = path;
        true
    }

    /// Flips the checkbox of the task item the caret is in.
    pub(super) fn toggle_check(&mut self) {
        let Some(depth) = (0..self.path.len()).rev().find(|&d| {
            self.path
                .get(..d)
                .and_then(|p| self.node(p))
                .is_some_and(|n| n.kind == "taskItem")
        }) else {
            return;
        };
        let path = self
            .path
            .get(..depth)
            .map(<[usize]>::to_vec)
            .unwrap_or_default();
        if let Some(item) = self.node_mut(&path) {
            let checked = item
                .attrs
                .get("checked")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            item.attrs
                .insert("checked".to_owned(), Value::from(!checked));
        }
    }
}
