//! The editing operations of the native notes editor (AhwwSInz), as the web's editor does them:
//! typing with its input rules (`@tiptap/core` `InputRule`, StarterKit's and `markdown-schema.ts`'s
//! rules), the keys Enter, Shift-Enter, Backspace, Tab and Shift-Tab (`@tiptap/core`'s keymap,
//! `prosemirror-schema-list`, `@tiptap/extension-list`'s keymap), toggling a checkbox,
//! pasting (`MarkdownPaste`), and the link menu's Save and Remove. [`apply`] is pure: the document and the caret in, the changed
//! document and the caret out; the shell holds nothing between edits.
//!
//! Positions are as the web's editor counts them inside a textblock: UTF-16 code units, a
//! `hardBreak` or an `image` 1. Fixtures: `fixtures/markdown/edits.json`, written by
//! `apps/web/src/lib/markdown-rust-edits.test.ts` from the web's real editor
//! (tests/markdown_edits.rs).
//!
//! A range of table cells (Shift and the arrows, a drag) and what typing, Enter, Tab, Backspace, a
//! paste, a cut, a copy and the marks' shortcuts do on it are in `cells.rs`; an image selected as
//! a node (an arrow onto it) and what the keys do on it in `nodes.rs`; the marks' shortcuts in a text
//! in `marks.rs`.
//!
//! Backspace right after an input rule undoes it, as the web's editor does (`undoInputRule`): the
//! answer's caret carries what to restore ([`Caret::undo`]), the shell hands it back.
//!
//! Left out of what the web's editor does: undoing a rule that typing over a range of cells ran, a
//! paste over a range of cells in the header row (`prosemirror-tables` puts body cells there,
//! which leaves the Markdown an empty header: here the header keeps the text) and of a list over a
//! range (the web keeps its text, here each cell gets the list), and what a table-wide
//! selection does (a paste of cells, typing over it), a block node selected (an arrow onto a
//! horizontal rule), Tab and the link menu on an image selected as a node, a
//! plain-text list with letters or roman numerals as markers (the web makes a list with a
//! `type`), the autolink of what linkify takes beyond http(s) addresses, domains with an
//! ASCII top-level domain and plain email addresses (internationalised domains, credentials in an
//! address), and ProseMirror's paste fitting beyond the common shapes: into an empty textblock the
//! choice of `replaceRange` is followed (replace it or what it is all of, or join the first text),
//! elsewhere the first textblock joins the text around the caret and the nodes around it match
//! the caret's by kind (the Fitter itself is not ported).

mod cells;
mod html;
mod html_blocks;
mod inline;
mod keys;
mod link_edit;
mod lists;
mod marks;
mod nodes;
mod paste;
mod rules;
mod table;
mod tlds;
mod tree;

use serde::{Deserialize, Serialize};

use super::{Mark, Node};
pub use cells::{CellRange, Dir, copy_cells, selected_cells};
pub use html::copy_cells_html;
pub use nodes::copy_node;
pub(super) use rules::safe_href;

/// Where the caret is: the path of child indices from the document to a textblock (a
/// `paragraph`, a `heading` or a `codeBlock`), and the offset in it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Caret {
    /// The child indices from the document down to the textblock.
    pub path: Vec<usize>,
    /// UTF-16 code units from the textblock's start (a `hardBreak` or `image` counts 1).
    pub offset: usize,
    /// The marks the next typed text gets when they are not those of the text next to the caret
    /// (ProseMirror's stored marks: after `**bold**` was typed, the next text is not bold).
    /// `None`: those of the text next to the caret.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stored: Option<Vec<Mark>>,
    /// The other end of a selection in the same textblock (the caret is its head): `None` for a
    /// plain caret. Tab and Shift-Tab select the text of the cell they move to, as the web's
    /// editor does (`goToNextCell`), so typing replaces it; an edit reads it back only with
    /// [`Caret::node`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<usize>,
    /// The selection `anchor..offset` is one inline image selected as a node (ProseMirror's
    /// `NodeSelection`: an arrow onto it, nodes.rs): the shell draws the image selected, not
    /// highlighted text. The shell sends it back, with `anchor`, with the next edit: an arrow puts
    /// the caret before or after it, Backspace and a cut delete it, a paste and Shift-Enter replace
    /// it, typing over it is a [`Edit::Replace`] of its range; Enter (outside a list or task
    /// item, where it deletes it and splits the item), a checkbox and up and down keep it, as the
    /// web's editor does, the other edits drop it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub node: bool,
    /// The table right before the caret's textblock is selected whole: Backspace at the start of
    /// a textblock after a table selects it (the caret stays), and the next Backspace deletes it,
    /// as the web's editor does (`selectNodeBackward`, Tiptap's `deleteTableWhenAllCellsSelected`).
    /// Any other edit leaves the table as it is.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub table: bool,
    /// A range of table cells is selected (`CellSelection`): this is its anchor cell, `[row,
    /// column]` in the caret's table, and the caret's cell is its head, the caret at the start of
    /// its first textblock. Only an answer has one, and the shell sends it back with the next
    /// edit; the edits on a range use it (cells.rs: [`Edit::SelectCells`], [`Edit::Replace`],
    /// [`Edit::Enter`], [`Edit::Tab`], [`Edit::Backspace`], [`Edit::Paste`], [`Edit::Cut`],
    /// [`Edit::ToggleMark`], [`copy_cells`]), the others drop it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cells: Option<[usize; 2]>,
    /// The edit ran an input rule (typing `**a**`, `- `, `## ` and Enter, …): what Backspace right
    /// after it restores, as the web's editor does (`@tiptap/core`'s `undoInputRule`, first in its
    /// Backspace keymap): the text as typed, without the rule. Only an answer has one, and the
    /// shell sends it back with the next edit, which undoes the rule when it is [`Edit::Backspace`]
    /// or a deletion that ends at the caret the rule left (Backspace, Ctrl- or Alt-Backspace in
    /// the text field); the other edits, a moved caret included, drop it (the web forgets the rule
    /// on any change of the document or the selection). Opaque to the shell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub undo: Option<RuleUndo>,
}

/// What undoing an input rule restores (see [`Caret::undo`]): the children of one node as they
/// were before the edit that ran it, then the typing that ran it put in again without its rules
/// (`undoInputRule`: the rule's steps inverted, the typed text inserted with the marks there).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RuleUndo {
    /// The path of child indices to the node whose children the rule changed.
    pub at: Vec<usize>,
    /// The first of them.
    pub index: usize,
    /// The children the rule left there, which [`Self::nodes`] replace: the undo is made only on
    /// them as they are (a document that changed since is not the one the rule left).
    pub left: Vec<Node>,
    /// The children there before the edit.
    pub nodes: Vec<Node>,
    /// The textblock the typing was in, before the edit.
    pub path: Vec<usize>,
    /// The textblock the rule left the caret in: Backspace undoes it only there.
    pub caret: Vec<usize>,
    /// The start of the range the typing replaced, in UTF-16 units of that textblock.
    pub from: usize,
    /// Its end.
    pub to: usize,
    /// What was typed (`"\n"` for Enter, which runs the rules that end a line).
    pub text: String,
    /// The caret's offset the rule left: Backspace there, or a deletion that ends there, undoes it.
    pub after: usize,
    /// The rule replaced whole nodes (`DashCheckbox`'s `replaceWith` of the list): undone, the
    /// caret goes to the start of the first textblock after them, where ProseMirror maps a
    /// position inside a replaced range.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub past: bool,
}

/// One edit: what a key or the typing did.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Edit {
    /// Text typed (or deleted: `text` empty) over `from..to` of the caret's textblock, with the
    /// input rules run as typing runs them.
    Replace {
        /// Start, in UTF-16 units of the textblock.
        from: usize,
        /// End.
        to: usize,
        /// What replaces it.
        text: String,
    },
    /// The Enter key.
    Enter,
    /// Shift-Enter.
    ShiftEnter,
    /// Backspace with the caret at the start of a textblock (joining it to what is before, lifting
    /// it out of its list item or quote, making it a paragraph). Deleting inside a text is not
    /// this: the text field knows the graphemes and sends a [`Edit::Replace`] over the range it
    /// deletes; an offset above 0 here is a mistake of the shell ([`EditError::NotAtStart`]).
    /// On a range of cells (Backspace or Delete) it empties them, or deletes the table when they
    /// are all of it; on an image selected as a node ([`Caret::node`]) it deletes the image.
    Backspace,
    /// Tab.
    Tab,
    /// Shift-Tab.
    ShiftTab,
    /// Flips the checkbox of the task item the caret is in.
    ToggleCheck,
    /// Text pasted (`MarkdownPaste`: Markdown parsed into blocks, other text line by line).
    /// With `html` that is one table alone (cells copied here or on the web, a spreadsheet's:
    /// html.rs), the table's cells are pasted instead, as `prosemirror-tables`' `handlePaste` puts
    /// them: over a range of cells, from a caret in a cell on (the table growing), elsewhere the
    /// table itself. Other HTML comes in as the blocks it is (html_blocks.rs), but not into a code
    /// block or over a range of cells, nor when it is only styled lines whose text is Markdown.
    Paste {
        /// The clipboard's plain text.
        text: String,
        /// The clipboard's HTML beside it, when it has some (the shell decides nothing about it).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        html: Option<String>,
    },
    /// The link menu's Save: `from..to` (the link's range) becomes `text` linked to `href`.
    SetLink {
        /// Start, in UTF-16 units of the textblock.
        from: usize,
        /// End.
        to: usize,
        /// The link's text; empty: the address.
        text: String,
        /// The address, as typed (`safe_href` makes it safe, or the edit changes nothing).
        href: String,
    },
    /// The link menu's Remove: `from..to` without its link, the text kept.
    Unlink {
        /// Start, in UTF-16 units of the textblock.
        from: usize,
        /// End.
        to: usize,
    },
    /// Shift and an arrow in a table: on a range of cells its head moves to the next cell; else,
    /// at the edge of a cell, a range goes from it to the next. The shell sends it when a range is
    /// selected or the text field's caret is at its edge that way (for up and down, on its first
    /// or last line, which only the shell knows); else the field moves its own selection.
    SelectCells {
        /// Which arrow.
        dir: Dir,
    },
    /// A drag across the cells of a table, once it left the cell it started in: the range from
    /// `anchor` to `head` (each `[row, column]`).
    DragCells {
        /// The table's path of child indices from the document.
        table: Vec<usize>,
        /// The cell the drag started in.
        anchor: [usize; 2],
        /// The cell under the finger or the pointer.
        head: [usize; 2],
    },
    /// A click with Shift in a cell of a table (`prosemirror-tables`' `handleMouseDown`): the range
    /// from the range's anchor cell, else from the caret's cell when it is another cell of that table,
    /// to `head` (`[row, column]`). Nothing elsewhere: the text field extends its selection.
    ExtendCells {
        /// The table's path of child indices from the document.
        table: Vec<usize>,
        /// The cell clicked.
        head: [usize; 2],
    },
    /// An arrow without Shift on a range of cells: the range goes, the caret to the head cell's
    /// start (right, down) or to the end of the text before it (left, up). On an image selected as
    /// a node ([`Caret::node`]): left puts the caret before it, right after it (up and down change
    /// nothing). Without either, at a cell's edge (for up and down the shell says the caret is on
    /// its first or last line), the caret goes to the next cell or out of the table; else left
    /// (right) with an image right before (after) the caret selects it as a node
    /// (prosemirror-view's `selectHorizontally`); elsewhere nothing: the text field moves its caret.
    Arrow {
        /// Which arrow.
        dir: Dir,
    },
    /// A mark's shortcut (`Mod-b`, `Mod-i`, `Mod-Shift-s`, `Mod-e`): on a range of cells, a
    /// selected text or an image selected as a node, the mark off when all of it has it, else on for
    /// all of it; at a caret, on or off for what is typed next ([`Caret::stored`]).
    ToggleMark {
        /// `bold`, `italic`, `strike` or `code`.
        mark: String,
        /// The selection's other end in the caret's textblock (the caret is its head); `None` for a
        /// plain caret.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        anchor: Option<usize>,
    },
    /// A cut of a range of cells, after the shell copied them ([`copy_cells`]): their content
    /// goes, the table stays, and the caret goes to the last one. Of an image selected as a node,
    /// after the shell copied it ([`copy_node`]): the image goes.
    Cut,
}

/// Why an edit couldn't be made.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum EditError {
    /// The caret's path doesn't lead to a textblock of the document.
    #[error("the caret is not in a textblock of the document")]
    NotInTextblock,
    /// A Backspace with the caret inside a text, which is a deletion (`Edit::Replace`).
    #[error("Backspace is for the start of a textblock; deleting inside a text is a replace")]
    NotAtStart,
}

/// Whether a node is a textblock.
pub(super) fn is_textblock(kind: &str) -> bool {
    matches!(kind, "paragraph" | "heading" | "codeBlock")
}

/// The editor's state while an edit runs.
pub(super) struct Ed {
    pub(super) doc: Node,
    pub(super) path: Vec<usize>,
    pub(super) offset: usize,
    pub(super) stored: Option<Vec<Mark>>,
    /// The selection's other end, when an edit leaves one (see [`Caret::anchor`]).
    pub(super) anchor: Option<usize>,
    /// The table before the caret's textblock was selected whole when the edit began.
    pub(super) table_selected: bool,
    /// The edit leaves the table before the caret's textblock selected whole (see [`Caret::table`]).
    pub(super) table: bool,
    /// The range of cells' anchor when the edit began (see [`Caret::cells`]).
    pub(super) cells_in: Option<[usize; 2]>,
    /// The range of cells' anchor the edit leaves.
    pub(super) cells: Option<[usize; 2]>,
    /// The start of the image selected as a node when the edit began (see [`Caret::node`]), the
    /// caret at its end.
    pub(super) node_in: Option<usize>,
    /// The edit leaves the image at `anchor..offset` selected as a node.
    pub(super) node: bool,
    /// The typing that ran an input rule in this edit (see [`Caret::undo`]).
    pub(super) fired: Option<Typed>,
    /// The rule that ran replaced whole nodes (see [`RuleUndo::past`]).
    pub(super) past: bool,
}

/// Typing that ran an input rule: the textblock, the range it replaced and the text.
pub(super) struct Typed {
    pub(super) path: Vec<usize>,
    pub(super) from: usize,
    pub(super) to: usize,
    pub(super) text: String,
}

impl Ed {
    /// The editor at a caret, the document with its empty last line.
    fn new(doc: &Node, caret: &Caret) -> Self {
        let mut ed = Self {
            doc: doc.clone(),
            path: caret.path.clone(),
            offset: caret.offset,
            stored: caret.stored.clone(),
            anchor: None,
            table_selected: caret.table,
            table: false,
            cells_in: caret.cells,
            cells: None,
            node_in: caret
                .anchor
                .filter(|&a| caret.node && a + 1 == caret.offset && caret.cells.is_none()),
            node: false,
            fired: None,
            past: false,
        };
        ed.doc.content = tree::ensure_trailing(std::mem::take(&mut ed.doc.content));
        // (Only an image is selected as a node.)
        ed.node_in = ed.node_in.filter(|&a| nodes::image_at(ed.content(), a));
        ed
    }
}

/// An edit of the document at a caret, as the web's editor makes it (`@tiptap/core`'s keymap,
/// input rules and paste, with the extensions of `markdownSchema`). Fixtures:
/// `fixtures/markdown/edits.json`.
///
/// # Errors
/// [`EditError::NotInTextblock`] when the caret's path doesn't lead to a textblock.
pub fn apply(doc: &Node, caret: &Caret, edit: &Edit) -> Result<(Node, Caret), EditError> {
    let mut ed = Ed::new(doc, caret);
    if !ed.block().is_some_and(|b| is_textblock(&b.kind)) {
        return Err(EditError::NotInTextblock);
    }
    // (Backspace in an empty code block, or at the start of one first in the document, is the code
    // block's own: it becomes a paragraph, `CodeBlock`'s keymap tried before the others.)
    let code_first =
        ed.in_code() && (inline::len(ed.content()) == 0 || (ed.path == [0] && ed.offset == 0));
    if let Some(undo) = &caret.undo
        && undoes(edit, caret, undo)
        && !(code_first && matches!(edit, Edit::Backspace))
        && ed.undo_rule(undo)
    {
        ed.doc.content = tree::ensure_trailing(std::mem::take(&mut ed.doc.content));
        let caret = ed.caret(None);
        return Ok((ed.doc, caret));
    }
    if matches!(edit, Edit::Backspace)
        && ed.cells_in.is_none()
        && ed.node_in.is_none()
        && ed.offset > 0
    {
        return Err(EditError::NotAtStart);
    }
    let len = inline::len(ed.content());
    ed.offset = ed.offset.min(len);
    // A paste's HTML, when it is a table (not read into code, as the web's editor reads it as text).
    let pasted_table = match edit {
        Edit::Paste {
            html: Some(html), ..
        } if !ed.in_code() || ed.cells_in.is_some() => html::read_table(html),
        _ => None,
    };
    // Its other HTML (html_blocks.rs), unless its text says more: Markdown copied as styled lines.
    let pasted_blocks = match edit {
        Edit::Paste {
            text,
            html: Some(html),
        } if pasted_table.is_none()
            && !ed.in_code()
            && ed.cells_in.is_none()
            && !(paste::looks_like_markdown(text) && html_blocks::text_only(html)) =>
        {
            html_blocks::read_blocks(html).filter(|blocks| ed.takes_pasted(blocks))
        }
        _ => None,
    };
    match edit {
        // On a range of cells (cells.rs)
        Edit::Replace { text, .. } if ed.cells_in.is_some() => ed.type_over_cells(text),
        Edit::Enter if ed.cells_in.is_some() => ed.enter_on_cells(),
        Edit::ShiftEnter if ed.cells_in.is_some() => ed.cells = ed.cells_in,
        Edit::Backspace if ed.cells_in.is_some() => ed.delete_cells(),
        Edit::Tab | Edit::ShiftTab if ed.cells_in.is_some() => {
            ed.tab_on_cells(matches!(edit, Edit::ShiftTab));
        }
        Edit::Paste { text, .. } if ed.cells_in.is_some() => {
            ed.paste_over_cells(text, pasted_table);
        }
        // On an image selected as a node (nodes.rs)
        Edit::Backspace | Edit::Cut if ed.node_in.is_some() => ed.delete_node(),
        Edit::Paste { text, .. } if ed.node_in.is_some() => {
            ed.delete_node();
            match pasted_blocks {
                Some(blocks) => ed.paste_read(blocks),
                None => ed.paste_html(text, pasted_table),
            }
        }
        Edit::ShiftEnter if ed.node_in.is_some() => {
            ed.delete_node();
            ed.shift_enter();
        }
        Edit::Enter if ed.node_in.is_some() => ed.enter_on_node(),
        Edit::ToggleCheck if ed.node_in.is_some() => {
            ed.toggle_check();
            ed.anchor = ed.node_in;
            ed.node = true;
        }
        // (In a table's cell Tab goes to the next one.)
        Edit::Tab | Edit::ShiftTab if ed.node_in.is_some() && ed.cell_depth().is_none() => {
            if matches!(edit, Edit::Tab) {
                ed.tab();
            } else {
                ed.shift_tab();
            }
            ed.anchor = ed.node_in;
            ed.node = true;
        }
        Edit::Replace { from, to, text } => ed.replace(*from, *to, text),
        Edit::Enter => ed.enter(),
        Edit::ShiftEnter => ed.shift_enter(),
        Edit::Backspace => ed.backspace(),
        Edit::Tab => ed.tab(),
        Edit::ShiftTab => ed.shift_tab(),
        Edit::ToggleCheck => ed.toggle_check(),
        Edit::Paste { text, .. } => match pasted_blocks {
            Some(blocks) => ed.paste_read(blocks),
            None => ed.paste_html(text, pasted_table),
        },
        Edit::SetLink {
            from,
            to,
            text,
            href,
        } => ed.set_link(*from, *to, text, href),
        Edit::Unlink { from, to } => ed.unlink(*from, *to),
        Edit::SelectCells { dir } => ed.select_cells(*dir),
        Edit::DragCells {
            table,
            anchor,
            head,
        } => ed.drag_cells(table, *anchor, *head),
        Edit::ExtendCells { table, head } => ed.extend_cells(table, *head),
        Edit::Arrow { dir } => ed.arrow(*dir),
        Edit::ToggleMark { mark, .. } if ed.cells_in.is_some() => ed.toggle_cell_mark(mark),
        Edit::ToggleMark { mark, anchor } => ed.toggle_mark(mark, *anchor),
        Edit::Cut => ed.cut_cells(),
    }
    ed.doc.content = tree::ensure_trailing(std::mem::take(&mut ed.doc.content));
    // (A rule run by typing over a range of cells, or by Enter on an image selected as a node,
    // which the web's editor doesn't run, is not undone.)
    let plain = ed.cells_in.is_none()
        && match edit {
            Edit::Replace { .. } => true,
            Edit::Enter => ed.node_in.is_none(),
            _ => false,
        };
    let undo = ed.fired.take().filter(|_| plain).map(|typed| {
        let mut old = doc.clone();
        old.content = tree::ensure_trailing(old.content);
        let (at, index, count, nodes) = tree::changed_range(&old, &ed.doc);
        let left = tree::node_at(&ed.doc, &at)
            .and_then(|n| n.content.get(index..index + count))
            .unwrap_or_default()
            .to_vec();
        RuleUndo {
            at,
            index,
            left,
            nodes,
            path: typed.path,
            caret: ed.path.clone(),
            from: typed.from,
            to: typed.to,
            text: typed.text,
            after: ed.offset,
            past: ed.past,
        }
    });
    // (A mark for what is typed next changes neither the document nor the selection: the web keeps
    // the rule.)
    let undo = undo.or_else(|| {
        let next_only = matches!(edit, Edit::ToggleMark { .. }) && ed.anchor.is_none();
        caret
            .undo
            .clone()
            .filter(|_| next_only && ed.cells.is_none())
    });
    let caret = ed.caret(undo);
    Ok((ed.doc, caret))
}

/// Whether an edit right after an input rule undoes it: Backspace (`undoInputRule` is the first
/// command of the web's Backspace keymap, and of `Mod-`, `Shift-` and `Alt-Backspace`), which the
/// text field sends as a deletion ending at the caret the rule left, or at a textblock's start as
/// [`Edit::Backspace`]. Delete is not (its keymap has no `undoInputRule`). Only with the caret
/// where the rule left it (the web forgets the rule when the selection moves).
fn undoes(edit: &Edit, caret: &Caret, undo: &RuleUndo) -> bool {
    if caret.path != undo.caret {
        return false;
    }
    match edit {
        Edit::Backspace => caret.offset == undo.after,
        Edit::Replace { from, to, text } => text.is_empty() && from < to && *to == undo.after,
        _ => false,
    }
}

impl Ed {
    /// The caret the edit leaves.
    fn caret(&self, undo: Option<RuleUndo>) -> Caret {
        Caret {
            path: self.path.clone(),
            offset: self.offset,
            stored: self.stored.clone(),
            anchor: self.anchor,
            table: self.table,
            cells: self.cells,
            node: self.node,
            undo,
        }
    }

    /// `undoInputRule`: the children the rule changed as they were, then the typing that ran it
    /// put in again with the marks at its start, its rules not run. False, the document unchanged,
    /// when the document is not the one the rule left.
    fn undo_rule(&mut self, undo: &RuleUndo) -> bool {
        let mut doc = self.doc.clone();
        let Some(parent) = tree::node_at_mut(&mut doc, &undo.at) else {
            return false;
        };
        let Some(end) = undo
            .index
            .checked_add(undo.left.len())
            .filter(|&end| parent.content.get(undo.index..end) == Some(undo.left.as_slice()))
        else {
            return false;
        };
        parent
            .content
            .splice(undo.index..end, undo.nodes.iter().cloned());
        let Some(block) = tree::node_at_mut(&mut doc, &undo.path).filter(|b| is_textblock(&b.kind))
        else {
            return false;
        };
        let len = inline::len(&block.content);
        let from = undo.from.min(len);
        let to = undo.to.clamp(from, len);
        let content = inline::delete(&block.content, from, to);
        let marks = if block.kind == "codeBlock" {
            Vec::new()
        } else {
            inline::marks_at(&content, from)
        };
        block.content = if undo.text.is_empty() {
            content
        } else {
            inline::insert(&content, from, &undo.text, &marks)
        };
        self.doc = doc;
        self.path = undo.path.clone();
        self.offset = from + undo.text.encode_utf16().count();
        if undo.past {
            let mut last = undo.at.clone();
            last.push((undo.index + undo.nodes.len()).saturating_sub(1));
            if let Some(next) = paste::textblock_after(&self.doc, &last) {
                self.path = next;
                self.offset = 0;
            }
        }
        self.stored = None;
        self.anchor = None;
        self.table = false;
        self.cells = None;
        self.node = false;
        true
    }

    /// The node at a path.
    pub(super) fn node(&self, path: &[usize]) -> Option<&Node> {
        tree::node_at(&self.doc, path)
    }

    /// The node at a path, to change.
    pub(super) fn node_mut(&mut self, path: &[usize]) -> Option<&mut Node> {
        tree::node_at_mut(&mut self.doc, path)
    }

    /// The textblock the caret is in.
    pub(super) fn block(&self) -> Option<&Node> {
        self.node(&self.path)
    }

    /// The textblock's kind.
    pub(super) fn kind(&self) -> &str {
        self.block().map_or("", |b| b.kind.as_str())
    }

    /// Whether the caret is in a code block.
    pub(super) fn in_code(&self) -> bool {
        self.kind() == "codeBlock"
    }

    /// The textblock's inline content.
    pub(super) fn content(&self) -> &[Node] {
        self.block().map_or(&[], |b| b.content.as_slice())
    }

    /// The textblock's inline content, replaced.
    pub(super) fn set_content(&mut self, content: Vec<Node>) {
        let path = self.path.clone();
        if let Some(b) = self.node_mut(&path) {
            b.content = content;
        }
    }

    /// `ensureMarks` after a split: the marks that continue (those of the caret's text before the
    /// split, or the stored ones, filtered to the splittable) become the stored marks, unless the
    /// new position has them already.
    pub(super) fn ensure_marks(&mut self, marks: &[Mark]) {
        let keep: Vec<Mark> = marks
            .iter()
            .filter(|m| inline::SPLITTABLE.contains(&m.kind.as_str()))
            .cloned()
            .collect();
        let now = self
            .stored
            .clone()
            .unwrap_or_else(|| inline::marks_at(self.content(), self.offset));
        if !inline::same_marks(&now, &keep) {
            self.stored = Some(keep);
        }
    }

    /// The marks `splitBlock` and `setHardBreak` carry on from the caret
    /// (`storedMarks || ($to.parentOffset && $from.marks())`), `None` when there are none to
    /// consider.
    pub(super) fn carried_marks(&self) -> Option<Vec<Mark>> {
        self.stored
            .clone()
            .or_else(|| (self.offset > 0).then(|| inline::marks_at(self.content(), self.offset)))
    }

    /// Typing: the text put over a range, then the input rules and the autolink as they run.
    fn replace(&mut self, from: usize, to: usize, text: &str) {
        let len = inline::len(self.content());
        let from = from.min(len);
        let to = to.clamp(from, len);
        let path = self.path.clone();
        if self.in_code() {
            let (a, _) = inline::split_at(self.content(), from);
            let (_, b) = inline::split_at(self.content(), to);
            let mid = if text.is_empty() {
                Vec::new()
            } else {
                vec![Node::text(text, Vec::new())]
            };
            self.set_content(inline::join(inline::join(a, mid), b));
            self.offset = from + text.encode_utf16().count();
            self.stored = None;
            return;
        }
        let marks = self.stored.clone().unwrap_or_else(|| {
            if from == to {
                inline::marks_at(self.content(), from)
            } else {
                inline::marks_after(self.content(), from)
            }
        });
        let mut content = inline::delete(self.content(), from, to);
        let near_code = inline::near_code(&content, from);
        if !text.is_empty() {
            content = inline::insert(&content, from, text, &marks);
        }
        self.set_content(content);
        self.offset = from + text.encode_utf16().count();
        self.stored = None;
        if text.is_empty() {
            return;
        }
        if self.run_rules(text, true, near_code) {
            self.fired = Some(Typed {
                path,
                from,
                to,
                text: text.to_owned(),
            });
        } else {
            self.unlink_trailing_whitespace(text);
            if text.chars().last().is_some_and(rules::is_space) {
                self.autolink();
            }
        }
    }
}
