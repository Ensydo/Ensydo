//! A note's Markdown as the native notes editor holds it (AhwwSInz): the document the web's editor
//! (Tiptap, `apps/web/src/lib/markdown-schema.ts` with `@tiptap/markdown`) makes of it, read
//! ([`parse`]) and written back ([`serialize`]) byte for byte as the web does, so an edit on
//! Android writes a description exactly as an edit on the web would. What an edit leaves alone
//! keeps the text it had ([`serialize_over`]).
//!
//! The document is Tiptap's JSON (`JSONContent`): nodes with a `type`, `attrs`, `content`,
//! `marks` and `text`, the same names (`paragraph`, `heading`, `bulletList`, `orderedList`,
//! `listItem`, `taskList`, `taskItem`, `blockquote`, `codeBlock`, `horizontalRule`, `table`,
//! `tableRow`, `tableHeader`, `tableCell`, `hardBreak`, `image`, `text`; marks `bold`, `italic`,
//! `strike`, `code`, `link`). Fixtures: `fixtures/markdown/corpus.json`, written by
//! `apps/web/src/lib/markdown-rust-corpus.test.ts` (tests/markdown_corpus.rs).
//!
//! The editor's rows ([`rows`]): one per textblock, what a native shell draws.
//!
//! The editor's edits are [`apply`]: the document and a [`Caret`] in, the edited document and the
//! caret out, as the web's editor does them (typing with its input rules, Enter, Backspace, Tab,
//! a checkbox, a paste). Fixtures: `fixtures/markdown/edits.json`, written by
//! `apps/web/src/lib/markdown-rust-edits.test.ts` from the web's real Tiptap editor
//! (tests/markdown_edits.rs).

mod edit;
mod links;
mod parse;
mod rows;
mod serialize;
mod source;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

pub use edit::{
    Caret, CellRange, Dir, Edit, EditError, RuleUndo, apply, copy_cells, copy_cells_html,
    copy_node, selected_cells,
};
pub use links::{
    LinkRun, Origins, TitleLink, classify, is_app, replace_title_link, task_codes, title_links,
    title_task_codes,
};
pub use parse::parse;
pub use rows::{Marker, Row, RowKind, Span, SpanMark, rows, rows_for};
pub use serialize::serialize;
pub use source::serialize_over;

/// A node of the document, as Tiptap's `JSONContent`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Node {
    /// What it is: `doc`, `paragraph`, `text`, … (the module's doc lists them).
    #[serde(rename = "type")]
    pub kind: String,
    /// Its attributes (`level`, `checked`, `start`, `language`, `align`, `src`, …); a key Tiptap
    /// leaves out is left out.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub attrs: Map<String, Value>,
    /// Its children.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub content: Vec<Node>,
    /// A text's marks, outermost first as Tiptap lists them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    /// A `text` node's text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// A mark on a text (`bold`, `italic`, `strike`, `code`, `link`), as Tiptap's.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    /// Which mark.
    #[serde(rename = "type")]
    pub kind: String,
    /// Its attributes (a link's `href` and `title`).
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    pub attrs: Map<String, Value>,
}

impl Node {
    /// A node of this kind, with nothing in it.
    #[must_use]
    pub fn new(kind: &str) -> Self {
        Self {
            kind: kind.to_owned(),
            ..Self::default()
        }
    }

    /// A text node.
    #[must_use]
    pub fn text(text: &str, marks: Vec<Mark>) -> Self {
        Self {
            kind: "text".to_owned(),
            text: Some(text.to_owned()),
            marks,
            ..Self::default()
        }
    }

    /// This node with one more attribute.
    #[must_use]
    pub fn with_attr(mut self, key: &str, value: Value) -> Self {
        self.attrs.insert(key.to_owned(), value);
        self
    }

    /// This node with its children.
    #[must_use]
    pub fn with_content(mut self, content: Vec<Node>) -> Self {
        self.content = content;
        self
    }

    /// An attribute, `None` when absent or `null`.
    #[must_use]
    pub fn attr(&self, key: &str) -> Option<&Value> {
        self.attrs.get(key).filter(|v| !v.is_null())
    }
}

impl Mark {
    /// A mark of this kind, without attributes.
    #[must_use]
    pub fn new(kind: &str) -> Self {
        Self {
            kind: kind.to_owned(),
            attrs: Map::new(),
        }
    }

    /// An attribute, `None` when absent or `null`.
    #[must_use]
    pub fn attr(&self, key: &str) -> Option<&Value> {
        self.attrs.get(key).filter(|v| !v.is_null())
    }
}
