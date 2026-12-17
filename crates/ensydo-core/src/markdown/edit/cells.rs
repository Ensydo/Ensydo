//! A range of table cells, as the web's editor keeps one (`prosemirror-tables`' `CellSelection`):
//! Shift and an arrow at the edge of a cell or on a range (`shiftArrow`), a drag across cells
//! (`handleMouseDown`), an arrow leaving the range (`arrow`), and what the keys do on it: Backspace
//! empties the cells (`deleteCellSelection`), or deletes the table when they are all of it
//! (Tiptap's `deleteTableWhenAllCellsSelected`); a cut empties them all (`CellSelection.replace`),
//! and typing too, into the head cell; Enter and Tab act from a cell of it; a paste fills each
//! (`handlePaste`);
//! the marks' shortcuts toggle a mark over their text (Tiptap's `toggleMark` over the ranges); a
//! copy gives their text (Tiptap's `ClipboardTextSerializer`) and an HTML table beside it (html.rs).
//!
//! The caret stays at the start of the head cell's first textblock; [`super::Caret::cells`] is the
//! other end. Markdown's tables have no spans, so a range is the rectangle of the two cells.

use serde::{Deserialize, Serialize};

use super::super::{Mark, Node};
use super::tree::{node_at, paragraph};
use super::{Ed, inline, is_textblock};

/// An arrow key's direction (`prosemirror-tables`' `shiftArrow` and `arrow`: an axis and a `dir`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Dir {
    /// Left.
    Left,
    /// Right.
    Right,
    /// Up.
    Up,
    /// Down.
    Down,
}

impl Dir {
    /// Whether it goes toward the end of the document (`dir > 0`).
    fn forward(self) -> bool {
        matches!(self, Self::Right | Self::Down)
    }
}

/// A cell of the caret's table: the table's path, the row and the column.
struct Cell {
    table: Vec<usize>,
    row: usize,
    col: usize,
}

/// A range's table path and its cells' rows and columns, row by row.
pub(super) type Range = (Vec<usize>, Vec<(usize, usize)>);

/// Whether a node is inline (a text, a `hardBreak`, an `image`).
fn is_inline(node: &Node) -> bool {
    node.text.is_some() || matches!(node.kind.as_str(), "hardBreak" | "image")
}

impl Ed {
    /// The cell the caret is in.
    fn caret_cell(&self) -> Option<Cell> {
        let depth = self.cell_depth()?;
        Some(Cell {
            table: self.path.get(..depth - 2)?.to_vec(),
            row: *self.path.get(depth - 2)?,
            col: *self.path.get(depth - 1)?,
        })
    }

    /// The cell next to one (`TableMap.nextCell`: no wrapping to the next row).
    fn next_cell(&self, cell: &Cell, dir: Dir) -> Option<(usize, usize)> {
        let table = self.node(&cell.table)?;
        let (row, col) = match dir {
            Dir::Left => (cell.row, cell.col.checked_sub(1)?),
            Dir::Right => (cell.row, cell.col + 1),
            Dir::Up => (cell.row.checked_sub(1)?, cell.col),
            Dir::Down => (cell.row + 1, cell.col),
        };
        table.content.get(row)?.content.get(col)?;
        Some((row, col))
    }

    /// The caret at the start of a cell's first textblock, the range from `anchor`.
    fn select_range(&mut self, table: &[usize], anchor: [usize; 2], head: (usize, usize)) -> bool {
        let mut cell = table.to_vec();
        cell.extend([head.0, head.1]);
        let Some(first) = self.edge_textblock(&cell, true) else {
            return false;
        };
        self.path = first;
        self.offset = 0;
        self.stored = None;
        self.cells = Some(anchor);
        true
    }

    /// Whether the caret is at the cell's edge toward `dir` (`atEndOfCell`): its textblock is the
    /// first (or last) one all the way up to the cell, and for left and right the caret is at its
    /// start (or end). For up and down the shell says the caret is on the first (or last) line.
    fn at_cell_edge(&self, depth: usize, dir: Dir) -> bool {
        for k in depth..self.path.len() {
            let (Some(parent), Some(&i)) = (
                self.path.get(..k).and_then(|p| self.node(p)),
                self.path.get(k),
            ) else {
                return false;
            };
            let edge = if dir.forward() {
                parent.content.len().saturating_sub(1)
            } else {
                0
            };
            if i != edge {
                return false;
            }
        }
        match dir {
            Dir::Left => self.offset == 0,
            Dir::Right => self.offset == inline::len(self.content()),
            Dir::Up | Dir::Down => true,
        }
    }

    /// Shift and an arrow: on a range, its head moves to the next cell; else, at the edge of a
    /// cell, the range goes from that cell to the next. Nothing at the table's edge.
    pub(super) fn select_cells(&mut self, dir: Dir) {
        let Some(cell) = self.caret_cell() else {
            return;
        };
        let anchor = match self.cells_in {
            Some(anchor) => anchor,
            None => {
                let Some(depth) = self.cell_depth() else {
                    return;
                };
                if !self.at_cell_edge(depth, dir) {
                    return;
                }
                [cell.row, cell.col]
            }
        };
        self.cells = self.cells_in;
        if let Some(head) = self.next_cell(&cell, dir) {
            self.select_range(&cell.table.clone(), anchor, head);
        }
    }

    /// A drag across the cells of the table at `table`, from `anchor` to `head`.
    pub(super) fn drag_cells(&mut self, table: &[usize], anchor: [usize; 2], head: [usize; 2]) {
        let Some(t) = self.node(table).filter(|t| t.kind == "table") else {
            return;
        };
        let has = |[r, c]: [usize; 2]| {
            t.content
                .get(r)
                .is_some_and(|row| row.content.get(c).is_some())
        };
        if has(anchor) && has(head) {
            self.select_range(table, anchor, (head[0], head[1]));
        }
    }

    /// A click with Shift on the cell `head` of the table at `table`: the range from the range's
    /// anchor, else from the caret's cell when it is another cell of that table. From a cell of
    /// another table, that cell alone (`setCellSelection` falls back to the anchor).
    pub(super) fn extend_cells(&mut self, table: &[usize], head: [usize; 2]) {
        let Some(cell) = self.caret_cell() else {
            return;
        };
        let anchor = match self.cells_in {
            Some(anchor) => anchor,
            None if cell.table != table || [cell.row, cell.col] != head => [cell.row, cell.col],
            None => return,
        };
        if cell.table == table {
            self.drag_cells(table, anchor, head);
        } else {
            self.select_range(&cell.table.clone(), anchor, (anchor[0], anchor[1]));
        }
    }

    /// An arrow on a range (`Selection.near($headCell, dir)`): toward the end, the start of the
    /// head cell; toward the start, the end of the textblock before it in the document, else the
    /// head cell's start.
    pub(super) fn leave_cells(&mut self, dir: Dir) {
        if self.cells_in.is_none() {
            self.arrow_in_cell(dir);
            return;
        }
        let Some(cell) = self.caret_cell() else {
            return;
        };
        let mut cell_path = cell.table;
        cell_path.extend([cell.row, cell.col]);
        let before = if dir.forward() {
            None
        } else {
            last_textblock_before(&self.doc, &cell_path)
        };
        if let Some(path) = before {
            self.offset = self.node(&path).map_or(0, |b| inline::len(&b.content));
            self.path = path;
        } else if let Some(first) = self.edge_textblock(&cell_path, true) {
            self.path = first;
            self.offset = 0;
        }
        self.stored = None;
    }

    /// An arrow at a cell's edge without a range (`prosemirror-tables`' `arrow`): left and right go
    /// to the end (or start) of the textblock before (or after) the cell in the document's order;
    /// up and down to the start of the cell above (or below), else out of the table to the end of
    /// the textblock before it (or the start of the one after), else to the table's own start (or
    /// end). Nothing away from the edge: the text field moves its caret.
    fn arrow_in_cell(&mut self, dir: Dir) {
        let (Some(cell), Some(depth)) = (self.caret_cell(), self.cell_depth()) else {
            return;
        };
        if !self.at_cell_edge(depth, dir) {
            return;
        }
        let mut cell_path = cell.table.clone();
        cell_path.extend([cell.row, cell.col]);
        let (to, end) = match dir {
            // `Selection.near` from just outside the cell; with nothing that way, it finds the
            // caret's own cell again: no change. (Left in a table that opens the note puts the web's
            // gap cursor before it; there is none here.)
            Dir::Left => match last_textblock_before(&self.doc, &cell_path) {
                Some(p) => (p, true),
                None => return,
            },
            Dir::Right => match first_textblock_after(&self.doc, &cell_path) {
                Some(p) => (p, false),
                None => return,
            },
            Dir::Up | Dir::Down => {
                if let Some((row, col)) = self.next_cell(&cell, dir) {
                    let mut next = cell.table.clone();
                    next.extend([row, col]);
                    match self.edge_textblock(&next, true) {
                        Some(first) => (first, false),
                        None => return,
                    }
                } else if dir == Dir::Up {
                    // Out of the table, else (nothing before it) its first cell's start.
                    match last_textblock_before(&self.doc, &cell.table) {
                        Some(p) => (p, true),
                        None => match self.edge_textblock(&cell.table, true) {
                            Some(p) => (p, false),
                            None => return,
                        },
                    }
                } else {
                    // Out of the table, else (nothing after it) its last cell's end.
                    match first_textblock_after(&self.doc, &cell.table) {
                        Some(p) => (p, false),
                        None => match self.edge_textblock(&cell.table, false) {
                            Some(p) => (p, true),
                            None => return,
                        },
                    }
                }
            }
        };
        self.offset = if end {
            self.node(&to).map_or(0, |b| inline::len(&b.content))
        } else {
            0
        };
        self.path = to;
        self.stored = None;
    }

    /// The range's cells, row by row: the table's path and each cell's row and column.
    pub(super) fn range(&self) -> Option<Range> {
        let anchor = self.cells_in?;
        let head = self.caret_cell()?;
        let rows = anchor[0].min(head.row)..=anchor[0].max(head.row);
        let cols = anchor[1].min(head.col)..=anchor[1].max(head.col);
        let table = self.node(&head.table)?;
        let cells = rows
            .flat_map(|r| cols.clone().map(move |c| (r, c)))
            .filter(|&(r, c)| {
                table
                    .content
                    .get(r)
                    .is_some_and(|row| row.content.get(c).is_some())
            })
            .collect();
        Some((head.table, cells))
    }

    /// Every cell of the range emptied to one paragraph.
    fn empty_cells(&mut self, table: &[usize], cells: &[(usize, usize)]) {
        for &(r, c) in cells {
            let mut path = table.to_vec();
            path.extend([r, c]);
            if let Some(cell) = self.node_mut(&path) {
                cell.content = vec![paragraph()];
            }
        }
    }

    /// Backspace (or Delete) on a range: its cells emptied, the range kept; when it is the whole
    /// table, the table deleted and the caret at the start of the textblock after it.
    pub(super) fn delete_cells(&mut self) {
        let Some((table, cells)) = self.range() else {
            return;
        };
        let Some(t) = self.node(&table) else {
            return;
        };
        let all: usize = t.content.iter().map(|r| r.content.len()).sum();
        if cells.len() < all {
            self.empty_cells(&table, &cells);
            self.cells = self.cells_in;
            if let Some(head) = self.caret_cell() {
                let mut p = head.table;
                p.extend([head.row, head.col]);
                if let Some(first) = self.edge_textblock(&p, true) {
                    self.path = first;
                }
            }
            self.offset = 0;
            self.stored = None;
            return;
        }
        let Some((&index, parent)) = table.split_last() else {
            return;
        };
        let parent = parent.to_vec();
        let mut filled = false;
        if let Some(p) = self.node_mut(&parent) {
            p.content.remove(index);
            // A quote or list item left empty is filled again (the Fitter's `fillBefore`), the
            // filler before where the table was.
            if p.content.is_empty() && p.kind != "doc" {
                p.content.push(paragraph());
                filled = true;
            }
        }
        // `TextSelection.between` at the table's place: the textblock after it, else before it.
        let mut at = parent;
        at.push(index + usize::from(filled));
        if let Some(path) = first_textblock_from(&self.doc, &at) {
            self.path = path;
            self.offset = 0;
        } else if let Some(path) = last_textblock_before(&self.doc, &at) {
            self.offset = self.node(&path).map_or(0, |b| inline::len(&b.content));
            self.path = path;
        }
        self.stored = None;
    }

    /// A cut on a range (after the shell copied [`super::super::copy_cells`]): every cell emptied,
    /// and the caret at the end of the head cell's text, the range gone.
    pub(super) fn cut_cells(&mut self) {
        let Some((table, cells)) = self.range() else {
            return;
        };
        self.empty_cells(&table, &cells);
        // `findFrom(map(this.to), -1)`: the first range's end, which is the head cell's.
        let Some(head) = self.caret_cell() else {
            return;
        };
        let mut last = table;
        last.extend([head.row, head.col]);
        if let Some(end) = self.edge_textblock(&last, false) {
            self.offset = self.node(&end).map_or(0, |b| inline::len(&b.content));
            self.path = end;
        }
        self.stored = None;
    }

    /// Typing over a range (prosemirror-view's keypress on a selection that isn't text): every
    /// cell emptied and the text typed into the head cell, the range gone; nothing typed is
    /// Backspace.
    pub(super) fn type_over_cells(&mut self, text: &str) {
        if text.is_empty() {
            self.delete_cells();
            return;
        }
        self.cut_cells();
        self.replace(self.offset, self.offset, text);
    }

    /// The caret at the end of a cell's text.
    fn caret_to_end(&mut self, table: &[usize], (row, col): (usize, usize)) {
        let mut cell = table.to_vec();
        cell.extend([row, col]);
        if let Some(end) = self.edge_textblock(&cell, false) {
            self.offset = self.node(&end).map_or(0, |b| inline::len(&b.content));
            self.path = end;
        }
        self.stored = None;
    }

    /// Enter on a range: the cells as they are, an empty paragraph after the head cell's last
    /// block and the caret in it (the keymap's `createParagraphNear` on a `CellSelection`), the
    /// range gone.
    pub(super) fn enter_on_cells(&mut self) {
        let Some(head) = self.caret_cell() else {
            return;
        };
        let mut cell = head.table;
        cell.extend([head.row, head.col]);
        let Some(node) = self.node_mut(&cell) else {
            return;
        };
        node.content.push(paragraph());
        cell.push(node.content.len() - 1);
        self.path = cell;
        self.offset = 0;
        self.stored = None;
    }

    /// Tab or Shift-Tab on a range: from the later of its two end cells (`prosemirror-tables`'
    /// `selectionCell`), as from a caret in it.
    pub(super) fn tab_on_cells(&mut self, back: bool) {
        if let (Some(anchor), Some(head)) = (self.cells_in, self.caret_cell()) {
            let later = (anchor[0], anchor[1]).max((head.row, head.col));
            self.caret_to_end(&head.table, later);
        }
        if back {
            self.shift_tab();
        } else {
            self.tab();
        }
    }

    /// A paste on a range (`prosemirror-tables`' `handlePaste`): a table's cells (`pastedCells`:
    /// the HTML's table, else a Markdown table), else the text fitted to one cell, repeated or cut
    /// to the range's size (`clipCells`) and put over its cells (`insertCells`); the range stays,
    /// from its top left to its bottom right.
    pub(super) fn paste_over_cells(&mut self, text: &str, html_table: Option<Node>) {
        let Some((table, cells)) = self.range() else {
            return;
        };
        let (Some(&(top, left)), Some(&(bottom, right))) = (cells.first(), cells.last()) else {
            return;
        };
        let text_lf = text.replace("\r\n", "\n").replace('\r', "\n");
        let pasted = html_table.or_else(|| {
            super::paste::looks_like_markdown(text)
                .then(|| super::super::parse(&text_lf).content)
                .and_then(|blocks| match <[Node; 1]>::try_from(blocks) {
                    Ok([t]) if t.kind == "table" => Some(t),
                    _ => None,
                })
        });
        if let Some(pasted) = pasted {
            let rows: Vec<&Vec<Node>> = pasted.content.iter().map(|r| &r.content).collect();
            let width = rows.iter().map(|r| r.len()).max().unwrap_or(0);
            if width > 0 {
                let clipped = Node::new("table").with_content(
                    (0..=bottom - top)
                        .map(|i| {
                            let row = rows.get(i % rows.len()).copied();
                            Node::new("tableRow").with_content(
                                (0..=right - left)
                                    .map(|j| {
                                        row.and_then(|r| r.get(j % width))
                                            .cloned()
                                            .unwrap_or_else(super::table::empty_cell)
                                    })
                                    .collect(),
                            )
                        })
                        .collect(),
                );
                self.select_range(&table, [top, left], (top, left));
                self.insert_cells(&clipped);
                self.select_range(&table, [top, left], (bottom, right));
                return;
            }
        }
        self.empty_cells(&table, &cells);
        for &(r, c) in &cells {
            let mut cell = table.clone();
            cell.extend([r, c]);
            let Some(first) = self.edge_textblock(&cell, true) else {
                continue;
            };
            self.path = first;
            self.offset = 0;
            self.stored = None;
            self.paste(text);
        }
        self.select_range(&table, [top, left], (bottom, right));
    }

    /// A mark's shortcut on a range (Tiptap's `toggleMark`): off when all their text has it (text
    /// in code counting as having it), else on for all their text; code blocks are left as they are.
    pub(super) fn toggle_cell_mark(&mut self, kind: &str) {
        let Some((table, cells)) = self.range() else {
            return;
        };
        self.cells = self.cells_in;
        let paths: Vec<Vec<usize>> = cells
            .iter()
            .map(|&(r, c)| {
                let mut p = table.clone();
                p.extend([r, c]);
                p
            })
            .collect();
        // `isMarkActive` over the ranges.
        let (mut size, mut matched, mut excluded) = (0, 0, 0);
        for p in &paths {
            if let Some(cell) = self.node(p) {
                marked_sizes(cell, kind, &mut size, &mut matched, &mut excluded);
            }
        }
        if size == 0 {
            return;
        }
        let active = (if matched > 0 { matched + excluded } else { 0 }) >= size;
        let mark = Mark::new(kind);
        for p in &paths {
            if let Some(cell) = self.node_mut(p) {
                remark(cell, &|marks: &[Mark]| {
                    if active {
                        inline::remove_kind(marks, kind)
                    } else {
                        inline::add_mark(marks, &mark)
                    }
                });
            }
        }
    }
}

/// `isMarkActive`'s sums over a node's text: all of it, that with the mark, that with a mark
/// excluding it (`code`).
fn marked_sizes(
    node: &Node,
    kind: &str,
    size: &mut usize,
    matched: &mut usize,
    excluded: &mut usize,
) {
    for child in &node.content {
        if child.kind == "codeBlock" {
            continue;
        }
        if is_inline(child) {
            if child.text.is_none() && child.marks.is_empty() {
                continue;
            }
            let n = inline::node_len(child);
            *size += n;
            for m in &child.marks {
                if m.kind == kind {
                    *matched += n;
                } else if m.kind == "code" {
                    *excluded += n;
                }
            }
        } else {
            marked_sizes(child, kind, size, matched, excluded);
        }
    }
}

/// The marks of every inline node under a node changed (`addMark`, `removeMark`), code blocks
/// left out, and the texts joined again.
fn remark(node: &mut Node, f: &dyn Fn(&[Mark]) -> Vec<Mark>) {
    if node.kind == "codeBlock" {
        return;
    }
    if is_textblock(&node.kind) {
        for child in &mut node.content {
            child.marks = f(&child.marks);
        }
        node.content = inline::normalize(std::mem::take(&mut node.content));
        return;
    }
    for child in &mut node.content {
        remark(child, f);
    }
}

/// The paths of the document's textblocks, in its order.
fn textblocks(node: &Node, path: &mut Vec<usize>, out: &mut Vec<Vec<usize>>) {
    if is_textblock(&node.kind) {
        out.push(path.clone());
        return;
    }
    for (i, child) in node.content.iter().enumerate() {
        path.push(i);
        textblocks(child, path, out);
        path.pop();
    }
}

/// The last textblock before the node at a path, in the document's order.
fn last_textblock_before(doc: &Node, at: &[usize]) -> Option<Vec<usize>> {
    let mut all = Vec::new();
    textblocks(doc, &mut Vec::new(), &mut all);
    all.into_iter()
        .rev()
        .find(|p| p.as_slice() < at && !p.starts_with(at))
}

/// The first textblock after the node at a path (and all inside it), in the document's order.
fn first_textblock_after(doc: &Node, at: &[usize]) -> Option<Vec<usize>> {
    let mut all = Vec::new();
    textblocks(doc, &mut Vec::new(), &mut all);
    all.into_iter()
        .find(|p| p.as_slice() > at && !p.starts_with(at))
}

/// The first textblock at or after a path, in the document's order.
fn first_textblock_from(doc: &Node, at: &[usize]) -> Option<Vec<usize>> {
    let mut all = Vec::new();
    textblocks(doc, &mut Vec::new(), &mut all);
    all.into_iter().find(|p| p.as_slice() >= at)
}

/// The text of a node's content as Tiptap's `getTextBetween` writes it: a blank line before every
/// block but the first, a `hardBreak` as a line break, an `image` as its alt text (else its address).
pub(super) fn text_between(content: &[Node], first: &mut bool, out: &mut String) {
    for node in content {
        if !is_inline(node) && !std::mem::take(first) {
            out.push_str("\n\n");
        }
        *first = false;
        match (node.kind.as_str(), &node.text) {
            (_, Some(text)) => out.push_str(text),
            ("hardBreak", _) => out.push('\n'),
            ("image", _) => {
                let attr = |k: &str| node.attr(k).and_then(|v| v.as_str()).unwrap_or("");
                let alt = attr("alt");
                out.push_str(if alt.is_empty() { attr("src") } else { alt });
            }
            _ => text_between(&node.content, first, out),
        }
    }
}

/// What a copy of the caret's range of cells puts on the clipboard as text (Tiptap's
/// `ClipboardTextSerializer` over a `CellSelection`): each cell's text, a blank line between them.
/// `None` without a range. Fixtures: `fixtures/markdown/edits.json` (its `copied`).
#[must_use]
pub fn copy_cells(doc: &Node, caret: &super::Caret) -> Option<String> {
    let ed = Ed::new(doc, caret);
    let (table, cells) = ed.range()?;
    let texts: Vec<String> = cells
        .iter()
        .filter_map(|&(r, c)| {
            let mut p = table.clone();
            p.extend([r, c]);
            let cell = node_at(&ed.doc, &p)?;
            let mut out = String::new();
            text_between(&cell.content, &mut true, &mut out);
            Some(out)
        })
        .collect();
    Some(texts.join("\n\n"))
}

/// The selected cells, as a shell draws them: the table and the rectangle of rows and columns
/// (`CellSelection`'s `TableMap.rectBetween` of its anchor and head cells).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CellRange {
    /// The child indices from the document to the table.
    pub table: Vec<usize>,
    /// The first row.
    pub top: usize,
    /// The first column.
    pub left: usize,
    /// The last row.
    pub bottom: usize,
    /// The last column.
    pub right: usize,
}

/// The caret's range of cells (`CellSelection`'s rectangle), `None` without one.
#[must_use]
pub fn selected_cells(doc: &Node, caret: &super::Caret) -> Option<CellRange> {
    let ed = Ed::new(doc, caret);
    let anchor = ed.cells_in?;
    let head = ed.caret_cell()?;
    Some(CellRange {
        top: anchor[0].min(head.row),
        left: anchor[1].min(head.col),
        bottom: anchor[0].max(head.row),
        right: anchor[1].max(head.col),
        table: head.table,
    })
}
