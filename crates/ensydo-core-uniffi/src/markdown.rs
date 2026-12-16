//! The native notes editor's Markdown (`ensydo_core::markdown`): a note read into the document the
//! editor shows and written back as the web's editor writes it. Plain functions with no state and
//! no lock: the shell calls them on a background dispatcher (a long note takes a few ms), never on
//! the main thread, and draws the result when it's there.

use ensydo_core::markdown::{self, Caret, Edit, Node};

/// A refused Markdown call.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum MarkdownError {
    /// The document isn't the editor's JSON.
    #[error("{reason}")]
    Decode {
        /// What was wrong.
        reason: String,
    },
}

/// A note's Markdown as the editor's document (Tiptap's JSON, `ensydo_core::markdown`'s doc).
#[uniffi::export]
#[must_use]
pub fn markdown_parse(markdown: &str) -> String {
    // (A `Node` is plain data: writing it can't fail.)
    serde_json::to_string(&markdown::parse(markdown)).unwrap_or_default()
}

/// The editor's document (JSON, as [`markdown_parse`] gives it) written as Markdown, byte for
/// byte as the web's editor writes it.
///
/// # Errors
/// [`MarkdownError::Decode`] when `doc` isn't a document.
#[uniffi::export]
pub fn markdown_serialize(doc: &str) -> Result<String, MarkdownError> {
    let doc: Node = serde_json::from_str(doc).map_err(|e| MarkdownError::Decode {
        reason: e.to_string(),
    })?;
    Ok(markdown::serialize(&doc))
}

/// An edit of the document at a caret as the web's editor makes it (typing with its input rules,
/// Enter, Backspace, Tab, a checkbox, a paste): the document (JSON), the caret (`{"path":[…],
/// "offset":n}`) and the edit (`{"op":"enter"}`, `{"op":"replace","from":0,"to":0,"text":"x"}`, …)
/// in, `{"doc":…,"caret":…}` out. Stateless: the shell holds the caret and hands it back.
///
/// # Errors
/// [`MarkdownError::Decode`] when an argument isn't what it should be, or the caret isn't in a
/// textblock of the document.
#[uniffi::export]
pub fn markdown_apply(doc: &str, caret: &str, edit: &str) -> Result<String, MarkdownError> {
    let failed = |e: &dyn std::fmt::Display| MarkdownError::Decode {
        reason: e.to_string(),
    };
    let doc: Node = serde_json::from_str(doc).map_err(|e| failed(&e))?;
    let caret: Caret = serde_json::from_str(caret).map_err(|e| failed(&e))?;
    let edit: Edit = serde_json::from_str(edit).map_err(|e| failed(&e))?;
    let (doc, caret) = markdown::apply(&doc, &caret, &edit).map_err(|e| failed(&e))?;
    serde_json::to_string(&serde_json::json!({ "doc": doc, "caret": caret }))
        .map_err(|e| failed(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_and_writes() {
        let doc = markdown_parse("- [ ] milk");
        assert!(doc.starts_with(r#"{"type":"doc""#));
        assert!(matches!(
            markdown_serialize("[]"),
            Err(MarkdownError::Decode { .. })
        ));
    }

    #[test]
    fn edits_at_a_caret() {
        let doc = markdown_parse("- [ ] milk");
        let out =
            markdown_apply(&doc, r#"{"path":[0,0,0],"offset":4}"#, r#"{"op":"enter"}"#).unwrap();
        let out: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(out["caret"]["path"], serde_json::json!([0, 1, 0]));
        assert_eq!(
            markdown_serialize(&out["doc"].to_string()).unwrap(),
            "- [ ] milk\n- [ ] \n\n"
        );
        assert!(markdown_apply(&doc, r#"{"path":[],"offset":0}"#, r#"{"op":"enter"}"#).is_err());
    }
}
