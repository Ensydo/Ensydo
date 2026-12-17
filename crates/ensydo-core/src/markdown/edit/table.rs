//! Tab and Shift-Tab in a table (`@tiptap/extension-table`'s keymap over `prosemirror-tables`):
//! `goToNextCell` and `goToPreviousCell`, and at the last cell of the table `addRowAfter` and then
//! the next cell. A move selects the text of the cell it goes to, as the web's editor does, so
//! typing replaces it. And a table pasted into a cell (`insertCells`).

use super::super::Node;
use super::Ed;
use super::html::MAX_CELLS;
use super::tree::paragraph;

/// A table cell node.
pub(super) fn is_cell(kind: &str) -> bool {
    matches!(kind, "tableCell" | "tableHeader")
}

impl Ed {
    /// How many steps of the caret's path lead to the table cell it is in (the cell is the node at
    /// `path[..depth]`, its row at `path[..depth - 1]`, its table at `path[..depth - 2]`).
    pub(super) fn cell_depth(&self) -> Option<usize> {
        (3..self.path.len()).rev().find(|&depth| {
            self.path
                .get(..depth)
                .and_then(|p| self.node(p))
                .is_some_and(|n| is_cell(&n.kind))
        })
    }

    /// Tab (`forward`) or Shift-Tab in a cell: the caret goes to the next or previous cell, with
    /// its text selected. After the last cell of the table Tab adds a row first (`addRowAfter`).
    /// False when the caret is not in a cell, or Shift-Tab is in the first one.
    pub(super) fn go_to_cell(&mut self, forward: bool) -> bool {
        let Some(depth) = self.cell_depth() else {
            return false;
        };
        let (Some(table_path), Some(&row), Some(&col)) = (
            self.path.get(..depth - 2).map(<[usize]>::to_vec),
            self.path.get(depth - 2),
            self.path.get(depth - 1),
        ) else {
            return false;
        };
        let Some(table) = self.node(&table_path) else {
            return false;
        };
        let rows: Vec<usize> = table.content.iter().map(|r| r.content.len()).collect();
        let next = if forward {
            next_cell(&rows, row, col)
        } else {
            previous_cell(&rows, row, col)
        };
        let target = match next {
            Some(target) => target,
            None if forward => {
                // `addRowAfter`: a row of body cells as wide as the table.
                let width = rows.iter().copied().max().unwrap_or(0);
                let cells = (0..width)
                    .map(|_| Node::new("tableCell").with_content(vec![paragraph()]))
                    .collect();
                let Some(t) = self.node_mut(&table_path) else {
                    return false;
                };
                t.content
                    .insert(row + 1, Node::new("tableRow").with_content(cells));
                (row + 1, 0)
            }
            None => return false,
        };
        let mut cell = table_path;
        cell.extend([target.0, target.1]);
        self.select_cell_text(&cell);
        true
    }

    /// A table pasted into the caret's cell (`prosemirror-tables`' `pastedCells` and `insertCells`,
    /// for tables without spans, as Markdown's are): the table grows to the right and down where
    /// the pasted cells need room (a new cell is a header where its row ends in one, a new row's
    /// cell where the last row's is), and the pasted cells replace those from the caret's cell on.
    /// The web selects the pasted cells; the caret goes to the end of the last one's text. False
    /// when the caret is not in a cell.
    pub(super) fn insert_cells(&mut self, pasted: &Node) -> bool {
        let Some(depth) = self.cell_depth() else {
            return false;
        };
        let (Some(table_path), Some(&top), Some(&left)) = (
            self.path.get(..depth - 2).map(<[usize]>::to_vec),
            self.path.get(depth - 2),
            self.path.get(depth - 1),
        ) else {
            return false;
        };
        let width = pasted
            .content
            .iter()
            .map(|r| r.content.len())
            .max()
            .unwrap_or(0);
        if width == 0 {
            return false;
        }
        // Not more than `MAX_CELLS` built: the pasted rectangle, and the cells the table grows by.
        let (right, bottom) = (left + width, top + pasted.content.len());
        let Some(table) = self.node(&table_path) else {
            return false;
        };
        let rows = table.content.len();
        let old = table.content.iter().map(|r| r.content.len()).sum::<usize>();
        let old_width = table
            .content
            .iter()
            .map(|r| r.content.len())
            .max()
            .unwrap_or(0);
        let grown = bottom.max(rows).saturating_mul(right.max(old_width));
        let rect = pasted.content.len().saturating_mul(width);
        if rect > MAX_CELLS || grown.saturating_sub(old) > MAX_CELLS {
            return false;
        }
        // `ensureRectangular`: short rows are filled with empty body cells.
        let mut cells: Vec<Vec<Node>> = pasted.content.iter().map(|r| r.content.clone()).collect();
        for row in &mut cells {
            row.resize_with(width, empty_cell);
        }
        let Some(table) = self.node_mut(&table_path) else {
            return false;
        };
        // `growTable`.
        let map_width = table
            .content
            .iter()
            .map(|r| r.content.len())
            .max()
            .unwrap_or(0);
        if right > map_width {
            for row in &mut table.content {
                let header = row.content.last().is_some_and(|c| c.kind == "tableHeader");
                let add = if header { empty_header() } else { empty_cell() };
                row.content.resize(right, add);
            }
        }
        if bottom > table.content.len() {
            let last: Vec<bool> = table
                .content
                .last()
                .map(|r| r.content.iter().map(|c| c.kind == "tableHeader").collect())
                .unwrap_or_default();
            let row = Node::new("tableRow").with_content(
                (0..map_width.max(right))
                    .map(|i| {
                        if i < map_width && last.get(i).copied().unwrap_or(false) {
                            empty_header()
                        } else {
                            empty_cell()
                        }
                    })
                    .collect(),
            );
            table.content.resize(bottom, row);
        }
        for (r, pasted_row) in cells.into_iter().enumerate() {
            if let Some(row) = table.content.get_mut(top + r)
                && let Some(span) = row.content.get_mut(left..right)
            {
                for (cell, new) in span.iter_mut().zip(pasted_row) {
                    *cell = new;
                }
            }
        }
        let mut last = table_path;
        last.extend([bottom - 1, right - 1]);
        let Some(end) = self.edge_textblock(&last, false) else {
            return false;
        };
        self.offset = self
            .node(&end)
            .map_or(0, |b| super::inline::len(&b.content));
        self.path = end;
        self.anchor = None;
        self.stored = None;
        true
    }

    /// The caret at the end of a cell's text with the text selected (`TextSelection.between`): the
    /// selection is kept when it lies in one textblock.
    fn select_cell_text(&mut self, cell_path: &[usize]) {
        let (Some(first), Some(last)) = (
            self.edge_textblock(cell_path, true),
            self.edge_textblock(cell_path, false),
        ) else {
            return;
        };
        self.path = last.clone();
        self.stored = None;
        self.offset = self
            .node(&last)
            .map_or(0, |b| super::inline::len(&b.content));
        self.anchor = (first == last && self.offset > 0).then_some(0);
    }

    /// The path of the first or last textblock inside a node.
    pub(super) fn edge_textblock(&self, path: &[usize], first: bool) -> Option<Vec<usize>> {
        let mut path = path.to_vec();
        let mut node = self.node(&path)?;
        while !super::is_textblock(&node.kind) {
            let i = if first {
                0
            } else {
                node.content.len().checked_sub(1)?
            };
            node = node.content.get(i)?;
            path.push(i);
        }
        Some(path)
    }
}

/// An empty body cell (`cell.createAndFill()`).
pub(super) fn empty_cell() -> Node {
    Node::new("tableCell").with_content(vec![paragraph()])
}

/// An empty header cell.
fn empty_header() -> Node {
    Node::new("tableHeader").with_content(vec![paragraph()])
}

/// The cell after `(row, col)` in reading order, given each row's number of cells.
fn next_cell(rows: &[usize], row: usize, col: usize) -> Option<(usize, usize)> {
    if rows.get(row).is_some_and(|&n| col + 1 < n) {
        return Some((row, col + 1));
    }
    (row + 1..rows.len())
        .find(|&r| rows.get(r).is_some_and(|&n| n > 0))
        .map(|r| (r, 0))
}

/// The cell before `(row, col)` in reading order.
fn previous_cell(rows: &[usize], row: usize, col: usize) -> Option<(usize, usize)> {
    if let Some(before) = col.checked_sub(1) {
        return Some((row, before));
    }
    (0..row)
        .rev()
        .find_map(|r| rows.get(r).and_then(|&n| n.checked_sub(1)).map(|c| (r, c)))
}

#[cfg(test)]
mod tests {
    use super::super::super::{parse, serialize};
    use super::super::{Caret, Edit, apply};

    fn at(path: &[usize], offset: usize) -> Caret {
        Caret {
            path: path.to_vec(),
            offset,
            stored: None,
            anchor: None,
            table: false,
            cells: None,
            node: false,
            undo: None,
        }
    }

    const TABLE: &str = "| a | b |\n| --- | --- |\n| 1 | 22 |";

    #[test]
    fn a_paste_into_a_cell_that_would_grow_its_table_past_the_cap_is_its_text() {
        let tall = format!("| a |\n| --- |\n{}", "| 1 |\n".repeat(super::MAX_CELLS / 2));
        let wide = format!(
            "<table><tr>{}</tr></table>",
            "<td>x</td>".repeat(super::MAX_CELLS / 2)
        );
        let doc = parse(&tall);
        let paste = Edit::Paste {
            text: "x".into(),
            html: Some(wide),
        };
        let (doc, _) = apply(&doc, &at(&[0, 0, 0, 0], 1), &paste).unwrap();
        assert_eq!(
            doc.content.first().map(|t| t.content.len()),
            Some(super::MAX_CELLS / 2 + 1)
        );
        assert!(serialize(&doc).starts_with("| ax  |\n"));
    }

    #[test]
    fn tab_selects_the_text_of_the_next_cell() {
        let doc = parse(TABLE);
        let (doc, caret) = apply(&doc, &at(&[0, 0, 0, 0], 1), &Edit::Tab).unwrap();
        assert_eq!(
            (caret.path.as_slice(), caret.offset),
            (&[0, 0, 1, 0][..], 1)
        );
        assert_eq!(caret.anchor, Some(0));
        // Typing over the selection replaces the cell's text.
        let (doc, caret) = apply(
            &doc,
            &caret,
            &Edit::Replace {
                from: 0,
                to: 1,
                text: "x".into(),
            },
        )
        .unwrap();
        assert_eq!(caret.anchor, None);
        assert!(serialize(&doc).starts_with("| a   | x   |"));
        // To the next row's first cell.
        let (_, caret) = apply(&doc, &at(&[0, 0, 1, 0], 1), &Edit::Tab).unwrap();
        assert_eq!(caret.path, vec![0, 1, 0, 0]);
    }

    #[test]
    fn tab_in_the_last_cell_adds_a_row_of_body_cells() {
        let doc = parse(TABLE);
        let (doc, caret) = apply(&doc, &at(&[0, 1, 1, 0], 2), &Edit::Tab).unwrap();
        assert_eq!(caret.path, vec![0, 2, 0, 0]);
        assert_eq!((caret.offset, caret.anchor), (0, None));
        let table = doc.content.first().unwrap();
        assert_eq!(table.content.len(), 3);
        let row = table.content.last().unwrap();
        assert_eq!(row.content.len(), 2);
        assert!(row.content.iter().all(|c| c.kind == "tableCell"));
        assert_eq!(
            serialize(&doc),
            "| a   | b   |\n| --- | --- |\n| 1   | 22  |\n|     |     |\n\n"
        );
        // A header-only table gets body rows too.
        let doc = parse("| a | b |\n| --- | --- |");
        let (doc, _) = apply(&doc, &at(&[0, 0, 1, 0], 1), &Edit::Tab).unwrap();
        assert_eq!(doc.content.first().unwrap().content.len(), 2);
    }

    #[test]
    fn shift_tab_goes_back_and_stops_at_the_first_cell() {
        let doc = parse(TABLE);
        let (_, caret) = apply(&doc, &at(&[0, 1, 0, 0], 0), &Edit::ShiftTab).unwrap();
        assert_eq!(caret.path, vec![0, 0, 1, 0]);
        assert_eq!((caret.offset, caret.anchor), (1, Some(0)));
        let (same, caret) = apply(&doc, &at(&[0, 0, 0, 0], 0), &Edit::ShiftTab).unwrap();
        assert_eq!(caret.path, vec![0, 0, 0, 0]);
        assert_eq!(serialize(&same), format!("{}\n\n", serialize(&doc)));
    }

    #[test]
    fn a_cell_of_several_blocks_selects_to_its_end() {
        let doc = parse(TABLE);
        let (doc, caret) = apply(&doc, &at(&[0, 0, 1, 0], 1), &Edit::Enter).unwrap();
        let (doc, _) = apply(
            &doc,
            &caret,
            &Edit::Replace {
                from: 0,
                to: 0,
                text: "z".into(),
            },
        )
        .unwrap();
        // Back into the cell from the next one: the caret ends in its last block, with no
        // selection (the web's reaches over both blocks, which a caret in one block can't tell).
        let (_, caret) = apply(&doc, &at(&[0, 1, 0, 0], 0), &Edit::ShiftTab).unwrap();
        assert_eq!(caret.path, vec![0, 0, 1, 1]);
        assert_eq!((caret.offset, caret.anchor), (1, None));
    }

    #[test]
    fn nothing_lifts_out_of_a_cell() {
        let doc = parse(TABLE);
        let (doc, caret) = apply(&doc, &at(&[0, 1, 0, 0], 1), &Edit::Enter).unwrap();
        // Enter in the empty block again adds one, as the web does; it stays in the cell.
        let (doc, caret) = apply(&doc, &caret, &Edit::Enter).unwrap();
        assert_eq!(caret.path, vec![0, 1, 0, 2]);
        assert_eq!(doc.content.first().unwrap().kind, "table");
        assert_eq!(doc.content.first().unwrap().content.len(), 2);
    }

    #[test]
    fn a_table_pasted_into_a_cell_goes_over_the_cells_and_grows_the_table() {
        let doc = parse(TABLE);
        let (doc, caret) = apply(
            &doc,
            &at(&[0, 1, 1, 0], 1),
            &Edit::Paste {
                html: None,
                text: "| x | y |\n| --- | --- |\n| 3 | 4 |".into(),
            },
        )
        .unwrap();
        let table = doc.content.first().unwrap();
        // One column and one row more; the pasted cells from the caret's on.
        assert_eq!(table.content.len(), 3);
        assert!(table.content.iter().all(|r| r.content.len() == 3));
        assert_eq!(
            (caret.path, caret.offset, caret.anchor),
            (vec![0, 2, 2, 0], 1, None)
        );
        assert!(serialize(&doc).contains("| 1   | x   | y   |"));
    }
}
