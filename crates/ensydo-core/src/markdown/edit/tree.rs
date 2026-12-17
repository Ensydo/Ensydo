//! The document's blocks cut and put together: what ProseMirror's `lift`, `split`, `join` and
//! `wrap` steps do to the nesting, on paths of child indices.

use super::super::Node;
use super::Ed;

/// The node at a path of child indices.
pub(super) fn node_at<'a>(root: &'a Node, path: &[usize]) -> Option<&'a Node> {
    let mut node = root;
    for &i in path {
        node = node.content.get(i)?;
    }
    Some(node)
}

/// The node at a path of child indices, to change.
pub(super) fn node_at_mut<'a>(root: &'a mut Node, path: &[usize]) -> Option<&'a mut Node> {
    let mut node = root;
    for &i in path {
        node = node.content.get_mut(i)?;
    }
    Some(node)
}

/// Where two documents differ: the path to the deepest node whose children differ (the same
/// node, its kind, attributes and marks kept, in both), the first child that differs, how many
/// children `new` has there, and `old`'s children there. What an input rule changed (see
/// [`super::RuleUndo`]).
pub(super) fn changed_range(old: &Node, new: &Node) -> (Vec<usize>, usize, usize, Vec<Node>) {
    let mut at = Vec::new();
    let (mut a, mut b) = (old, new);
    loop {
        let (x, y) = (&a.content, &b.content);
        let prefix = x.iter().zip(y).take_while(|(p, q)| p == q).count();
        let room = x.len().min(y.len()) - prefix;
        let suffix = x
            .iter()
            .rev()
            .zip(y.iter().rev())
            .take(room)
            .take_while(|(p, q)| p == q)
            .count();
        let (old_end, new_end) = (x.len() - suffix, y.len() - suffix);
        if old_end == prefix + 1
            && new_end == prefix + 1
            && let (Some(p), Some(q)) = (x.get(prefix), y.get(prefix))
            && p.kind == q.kind
            && p.attrs == q.attrs
            && p.marks == q.marks
            && p.text.is_none()
            && q.text.is_none()
        {
            at.push(prefix);
            (a, b) = (p, q);
            continue;
        }
        let nodes = x.get(prefix..old_end).unwrap_or_default().to_vec();
        return (at, prefix, new_end - prefix, nodes);
    }
}

/// An empty paragraph.
pub(super) fn paragraph() -> Node {
    Node::new("paragraph")
}

/// `@tiptap/extensions`' `TrailingNode`: the document ends with a paragraph.
pub(super) fn ensure_trailing(mut content: Vec<Node>) -> Vec<Node> {
    if content.last().is_none_or(|n| n.kind != "paragraph") {
        content.push(paragraph());
    }
    content
}

/// A list node.
pub(super) fn is_list(kind: &str) -> bool {
    matches!(kind, "bulletList" | "orderedList" | "taskList")
}

/// A list item node.
pub(super) fn is_item(kind: &str) -> bool {
    matches!(kind, "listItem" | "taskItem")
}

/// The same node with other children (its kind and attributes kept).
pub(super) fn copy_with(node: &Node, content: Vec<Node>) -> Node {
    Node {
        content,
        text: None,
        marks: Vec::new(),
        ..node.clone()
    }
}

/// What a lift leaves of a node the lifted block sat deep in: the node's part before the block,
/// the block, the part after (`lift`'s `ReplaceAroundStep`: a level that has siblings of the
/// lifted content on a side keeps a closed copy there).
pub(super) fn lift_piece(
    node: &Node,
    rest: &[usize],
) -> Option<(Option<Node>, Node, Option<Node>)> {
    let (&first, deeper) = rest.split_first()?;
    let kids = &node.content;
    let head = kids.get(..first)?.to_vec();
    let tail = kids.get(first + 1..)?.to_vec();
    let child = kids.get(first)?;
    if deeper.is_empty() {
        let before = (!head.is_empty()).then(|| copy_with(node, head));
        let after = (!tail.is_empty()).then(|| copy_with(node, tail));
        return Some((before, child.clone(), after));
    }
    let (cb, block, ca) = lift_piece(child, deeper)?;
    let mut before_kids = head;
    before_kids.extend(cb);
    let mut after_kids: Vec<Node> = ca.into_iter().collect();
    after_kids.extend(tail);
    let before = (!before_kids.is_empty()).then(|| copy_with(node, before_kids));
    let after = (!after_kids.is_empty()).then(|| copy_with(node, after_kids));
    Some((before, block, after))
}

/// Whether a container can hold a paragraph or another textblock as its child at an index
/// (`canReplaceWith` for the lifted block).
fn holds_textblock(container: &str, index: usize, kind: &str) -> bool {
    match container {
        "doc" | "blockquote" | "tableCell" | "tableHeader" => true,
        "listItem" | "taskItem" => index > 0 || kind == "paragraph",
        _ => false,
    }
}

impl Ed {
    /// The path of the caret's textblock split into its parent's and its index.
    pub(super) fn split_path(&self) -> Option<(&[usize], usize)> {
        let (&index, parent) = self.path.split_last()?;
        Some((parent, index))
    }

    /// The kind of the node the caret's textblock is in.
    pub(super) fn parent_kind(&self) -> &str {
        self.split_path()
            .and_then(|(parent, _)| self.node(parent))
            .map_or("", |n| n.kind.as_str())
    }

    /// Whether another block (a heading, a list, a quote, …) can take the place of the caret's
    /// textblock: not the first child of a list item, which is a paragraph.
    pub(super) fn can_host(&self) -> bool {
        let Some((_, index)) = self.split_path() else {
            return false;
        };
        !(is_item(self.parent_kind()) && index == 0)
    }

    /// `liftTarget` for the caret's textblock: the depth of the ancestor that can hold it in place
    /// of the child it sits in.
    pub(super) fn lift_target(&self) -> Option<usize> {
        let n = self.path.len();
        let kind = self.kind();
        // A table cell is isolating: nothing lifts out of it (`liftTarget` stops there, its own
        // level the last it considers).
        let floor = (0..n)
            .rev()
            .find(|&depth| {
                self.path
                    .get(..depth)
                    .and_then(|p| self.node(p))
                    .is_some_and(|node| super::table::is_cell(&node.kind))
            })
            .unwrap_or(0);
        (floor..n.saturating_sub(1)).rev().find(|&depth| {
            let node = self.path.get(..depth).and_then(|p| self.node(p));
            let index = self.path.get(depth).copied().unwrap_or(0);
            node.is_some_and(|n| holds_textblock(&n.kind, index, kind))
        })
    }

    /// `lift`: the caret's textblock becomes a child of the ancestor at depth `target`, the
    /// nodes in between closed around what is before and after it.
    pub(super) fn lift_block(&mut self, target: usize) -> bool {
        let Some(rel) = self.path.get(target..).map(<[usize]>::to_vec) else {
            return false;
        };
        let (Some(&slot), Some(rest)) = (rel.first(), rel.get(1..)) else {
            return false;
        };
        let container_path = self
            .path
            .get(..target)
            .map(<[usize]>::to_vec)
            .unwrap_or_default();
        let Some(container) = self.node_mut(&container_path) else {
            return false;
        };
        let Some(top) = container.content.get(slot) else {
            return false;
        };
        let Some((before, block, after)) = lift_piece(top, rest) else {
            return false;
        };
        let at = slot + usize::from(before.is_some());
        let parts: Vec<Node> = before.into_iter().chain([block]).chain(after).collect();
        container.content.splice(slot..=slot, parts);
        self.path = container_path;
        self.path.push(at);
        true
    }

    /// The caret's textblock wrapped in nodes, joined to the node before when `join` says so
    /// (`wrappingInputRule`). `wrap` is the outer node, `item` the one inside it (for lists).
    pub(super) fn wrap_block(
        &mut self,
        wrap: &Node,
        item: Option<Node>,
        join: impl Fn(&Node) -> bool,
    ) {
        let Some((parent_path, index)) = self.split_path().map(|(p, i)| (p.to_vec(), i)) else {
            return;
        };
        let Some(parent) = self.node_mut(&parent_path) else {
            return;
        };
        if index >= parent.content.len() {
            return;
        }
        let block = parent.content.remove(index);
        let (inner, depth) = match item {
            Some(item) => (copy_with(&item, vec![block]), 2),
            None => (block, 1),
        };
        let joined = index
            .checked_sub(1)
            .and_then(|prev| parent.content.get_mut(prev).map(|p| (prev, p)))
            .filter(|(_, p)| p.kind == wrap.kind && join(p));
        let (slot, child) = if let Some((prev, node)) = joined {
            let at = node.content.len();
            node.content.push(inner);
            (prev, at)
        } else {
            parent.content.insert(index, copy_with(wrap, vec![inner]));
            (index, 0)
        };
        self.path = parent_path;
        self.path.push(slot);
        self.path.push(child);
        if depth == 2 {
            self.path.push(0);
        }
    }
}
