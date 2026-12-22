//! The native notes editor's Markdown (`ensydo_core::markdown`): a note read into the document the
//! editor shows and written back as the web's editor writes it. Plain functions with no state and
//! no lock: the shell calls them on a background dispatcher (a long note takes a few ms), never on
//! the main thread, and draws the result when it's there.

use ensydo_core::markdown::{self, Caret, Edit, Node, Origins};

/// The document's attribute with the Markdown it was opened from.
const SOURCE: &str = "source";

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

/// A note's Markdown opened for the editor: `{"doc":…,"rows":[…]}`, the document (as
/// [`markdown_parse`], with the trailing paragraph the editor always has) and its rows. `server`
/// is the address of the server the user is signed in to: the rows' links to its tasks are
/// found (`links`). The document has the Markdown it was read from (`attrs.source`), which every
/// edit's document keeps: what an edit leaves alone stays as it was written ([`markdown_edit`]).
#[uniffi::export]
#[must_use]
pub fn markdown_open(markdown: &str, server: &str) -> String {
    let mut doc = markdown::parse(markdown);
    if doc.content.last().is_none_or(|n| n.kind != "paragraph") {
        doc.content.push(Node::new("paragraph"));
    }
    let doc = doc.with_attr(SOURCE, markdown.into());
    serde_json::json!({ "doc": doc, "rows": markdown::rows_for(&doc, &Origins::of(server)) })
        .to_string()
}

/// The editor's rows of a document (JSON, as [`markdown_parse`] gives it): one per textblock;
/// `server` as in [`markdown_open`].
///
/// # Errors
/// [`MarkdownError::Decode`] when `doc` isn't a document.
#[uniffi::export]
pub fn markdown_rows(doc: &str, server: &str) -> Result<String, MarkdownError> {
    let doc: Node = serde_json::from_str(doc).map_err(|e| MarkdownError::Decode {
        reason: e.to_string(),
    })?;
    serde_json::to_string(&markdown::rows_for(&doc, &Origins::of(server))).map_err(|e| {
        MarkdownError::Decode {
            reason: e.to_string(),
        }
    })
}

/// [`markdown_apply`] with everything the editor draws next: `{"doc":…,"caret":…,"rows":[…],
/// "markdown":"…","cells":…}` (`cells`: the selected range of table cells to draw,
/// `{"table":[…],"top":r,"left":c,"bottom":r,"right":c}`, or `null`), so one call per keystroke gives the shell the new rows and the Markdown to
/// save: the text the document was opened from, with only the blocks that changed written anew
/// (`markdown::serialize_over`). `server` as in [`markdown_open`].
///
/// # Errors
/// As [`markdown_apply`].
#[uniffi::export]
pub fn markdown_edit(
    doc: &str,
    caret: &str,
    edit: &str,
    server: &str,
) -> Result<String, MarkdownError> {
    let failed = |e: &dyn std::fmt::Display| MarkdownError::Decode {
        reason: e.to_string(),
    };
    let doc: Node = serde_json::from_str(doc).map_err(|e| failed(&e))?;
    let caret: Caret = serde_json::from_str(caret).map_err(|e| failed(&e))?;
    let edit: Edit = serde_json::from_str(edit).map_err(|e| failed(&e))?;
    let (doc, caret) = markdown::apply(&doc, &caret, &edit).map_err(|e| failed(&e))?;
    let rows = markdown::rows_for(&doc, &Origins::of(server));
    let markdown = match doc.attr(SOURCE).and_then(|s| s.as_str()) {
        Some(source) => markdown::serialize_over(source, &doc),
        None => markdown::serialize(&doc),
    };
    let cells = markdown::selected_cells(&doc, &caret);
    serde_json::to_string(&serde_json::json!({
        "doc": doc, "caret": caret, "rows": rows, "markdown": markdown, "cells": cells,
    }))
    .map_err(|e| failed(&e))
}

/// A task title's links as the card's title field draws them: `[{"from","to","text","url",
/// "task"?,"bare","app"}]`, UTF-16 offsets, with `task` the code of a link to one of `server`'s tasks
/// and `bare` whether its chip shows the task's title (as a screen's `titleLinks`), and `app`
/// whether the app opens it itself (one of `server`'s tasks or lists).
#[uniffi::export]
#[must_use]
pub fn title_links(title: &str, server: &str) -> String {
    let origins = Origins::of(server);
    let links: Vec<serde_json::Value> = markdown::title_links(title)
        .into_iter()
        .map(|l| {
            let (_, task, bare) = markdown::classify(&l.url, &l.text, &origins);
            let mut v = serde_json::Map::new();
            v.insert("from".into(), l.from.into());
            v.insert("to".into(), l.to.into());
            v.insert("text".into(), l.text.into());
            v.insert("bare".into(), bare.into());
            v.insert(
                "app".into(),
                markdown::is_app(Some(&l.url), &origins).into(),
            );
            v.insert("url".into(), l.url.into());
            if let Some(code) = task {
                v.insert("task".into(), code.into());
            }
            serde_json::Value::Object(v)
        })
        .collect();
    serde_json::Value::from(links).to_string()
}

/// The addresses in `text` (a new task's title and notes, or what was typed or pasted into the
/// notes) still written as such, whose pages' titles the shell may read on the device
/// (link-titles.ts `linksToTitle`, u16iJLeB); links to `server`'s tasks are left alone.
#[uniffi::export]
#[must_use]
pub fn links_to_title(text: &str, server: &str) -> Vec<String> {
    let origins = Origins::of(server);
    ensydo_kernel::link_titles::links_to_title(text, |url| {
        markdown::classify(url, url, &origins).1.is_some()
    })
}

/// A web page's title from its HTML, as the device read it (`page-title.ts`); none without one.
/// The shell passes at most the page's first megabyte.
#[uniffi::export]
#[must_use]
pub fn page_title(html: &str) -> Option<String> {
    ensydo_kernel::page_title::page_title(html)
}

/// The title with its link from `from` to `to` (UTF-16 units) changed to `text` linking to
/// `href`, or to plain text without one (`links.ts` `replaceTitleLink`).
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "uniffi passes the shell's values owned"
)]
pub fn title_replace_link(
    title: &str,
    from: u32,
    to: u32,
    text: &str,
    href: Option<String>,
) -> String {
    markdown::replace_title_link(title, from as usize, to as usize, text, href.as_deref())
}

/// What a copy of the caret's range of table cells, or of the image it selects as a node, puts on
/// the clipboard as text, as the web's editor copies it (`ensydo_core::markdown::copy_cells`,
/// `copy_node`: the image's alt text, else its address); `None` without either. A cut is this,
/// then the `cut` edit.
///
/// # Errors
/// [`MarkdownError::Decode`] when an argument isn't what it should be.
#[uniffi::export]
pub fn markdown_copy(doc: &str, caret: &str) -> Result<Option<String>, MarkdownError> {
    let failed = |e: &dyn std::fmt::Display| MarkdownError::Decode {
        reason: e.to_string(),
    };
    let doc: Node = serde_json::from_str(doc).map_err(|e| failed(&e))?;
    let caret: Caret = serde_json::from_str(caret).map_err(|e| failed(&e))?;
    Ok(markdown::copy_cells(&doc, &caret).or_else(|| markdown::copy_node(&doc, &caret)))
}

/// What a copy of the caret's range of table cells puts on the clipboard as HTML beside its text
/// ([`markdown_copy`]): an HTML table of the cells, as the web's editor copies them
/// (`ensydo_core::markdown::copy_cells_html`), so a paste here, on the web or in a spreadsheet
/// keeps them a grid; `None` without a range (an image selected as a node is text only).
///
/// # Errors
/// [`MarkdownError::Decode`] when an argument isn't what it should be.
#[uniffi::export]
pub fn markdown_copy_html(doc: &str, caret: &str) -> Result<Option<String>, MarkdownError> {
    let failed = |e: &dyn std::fmt::Display| MarkdownError::Decode {
        reason: e.to_string(),
    };
    let doc: Node = serde_json::from_str(doc).map_err(|e| failed(&e))?;
    let caret: Caret = serde_json::from_str(caret).map_err(|e| failed(&e))?;
    Ok(markdown::copy_cells_html(&doc, &caret))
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

    #[test]
    fn selects_copies_and_cuts_cells() {
        let doc = markdown_parse("| a | b |\n| --- | --- |\n| 1 | 2 |");
        let caret = r#"{"path":[0,0,0,0],"offset":1}"#;
        let out: serde_json::Value = serde_json::from_str(
            &markdown_edit(&doc, caret, r#"{"op":"selectCells","dir":"right"}"#, "").unwrap(),
        )
        .unwrap();
        assert_eq!(out["caret"]["cells"], serde_json::json!([0, 0]));
        assert_eq!(
            out["cells"],
            serde_json::json!({"table":[0],"top":0,"left":0,"bottom":0,"right":1})
        );
        let (doc, caret) = (out["doc"].to_string(), out["caret"].to_string());
        assert_eq!(
            markdown_copy(&doc, &caret).unwrap().as_deref(),
            Some("a\n\nb")
        );
        assert_eq!(
            markdown_copy_html(&doc, &caret).unwrap().as_deref(),
            Some("<table><tbody><tr><th><p>a</p></th><th><p>b</p></th></tr></tbody></table>")
        );
        // Pasted over the second row with its HTML, the cells keep their places.
        let range = r#"{"path":[0,1,0,0],"offset":0,"cells":[1,1]}"#;
        let paste = serde_json::json!({"op": "paste", "text": "a\n\nb",
            "html": markdown_copy_html(&doc, &caret).unwrap()});
        let pasted: serde_json::Value =
            serde_json::from_str(&markdown_edit(&doc, range, &paste.to_string(), "").unwrap())
                .unwrap();
        assert_eq!(
            pasted["markdown"],
            "| a   | b   |\n| --- | --- |\n| a   | b   |\n\n"
        );
        let cut: serde_json::Value =
            serde_json::from_str(&markdown_edit(&doc, &caret, r#"{"op":"cut"}"#, "").unwrap())
                .unwrap();
        assert!(cut["cells"].is_null());
        assert_eq!(
            markdown_copy(&doc, r#"{"path":[0,0,0,0],"offset":1}"#).unwrap(),
            None
        );
    }

    #[test]
    fn opens_and_edits_with_rows() {
        let open: serde_json::Value =
            serde_json::from_str(&markdown_open("- [ ] milk", "")).unwrap();
        assert_eq!(open["rows"][0]["marker"]["type"], "check");
        let doc = open["doc"].to_string();
        let out = markdown_edit(
            &doc,
            r#"{"path":[0,0,0],"offset":4}"#,
            r#"{"op":"replace","from":4,"to":4,"text":"!"}"#,
            "",
        )
        .unwrap();
        let out: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(out["rows"][0]["text"], "milk!");
        assert_eq!(out["markdown"], "- [ ] milk!");
        assert_eq!(
            markdown_rows(&out["doc"].to_string(), "").unwrap(),
            out["rows"].to_string()
        );
        assert!(markdown_rows("[]", "").is_err());
    }

    #[test]
    fn an_edit_keeps_what_it_leaves_alone_as_it_was_written() {
        let md = "To buy\n===\n\n* milk & eggs\n* bread\n\nnoon\n\n1\\. not a list\n\n+ last\n";
        let open: serde_json::Value = serde_json::from_str(&markdown_open(md, "")).unwrap();
        let edit = |doc: &serde_json::Value, edit: &str| -> serde_json::Value {
            let caret = r#"{"path":[2],"offset":0}"#;
            serde_json::from_str(&markdown_edit(&doc.to_string(), caret, edit, "").unwrap())
                .unwrap()
        };
        let typed = edit(
            &open["doc"],
            r#"{"op":"replace","from":0,"to":0,"text":"by "}"#,
        );
        assert_eq!(typed["markdown"], md.replace("noon", "by noon"));
        // Taken back, the note is what it was.
        let back = edit(
            &typed["doc"],
            r#"{"op":"replace","from":0,"to":3,"text":""}"#,
        );
        assert_eq!(back["markdown"], md);
    }

    #[test]
    fn a_table_is_cells_to_edit_and_tab_moves_between_them() {
        let open: serde_json::Value =
            serde_json::from_str(&markdown_open("| a | b |\n| --- | --- |\n| 1 | 2 |", ""))
                .unwrap();
        let rows = open["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 5);
        assert_eq!(rows[3]["cell"]["row"], 1);
        assert_eq!(rows[3]["cell"]["col"], 1);
        assert_eq!(rows[3]["cell"]["cols"], 2);
        assert!(rows[3].get("readOnly").is_none());
        // Tab selects the text of the next cell: the caret has its other end (`anchor`).
        let out = markdown_edit(
            &open["doc"].to_string(),
            r#"{"path":[0,1,0,0],"offset":1}"#,
            r#"{"op":"tab"}"#,
            "",
        )
        .unwrap();
        let out: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(out["caret"]["path"], serde_json::json!([0, 1, 1, 0]));
        assert_eq!(out["caret"]["offset"], 1);
        assert_eq!(out["caret"]["anchor"], 0);
        // A plain caret has none, and an answer's caret goes back in as it is.
        let back = markdown_edit(
            &out["doc"].to_string(),
            &out["caret"].to_string(),
            r#"{"op":"replace","from":0,"to":1,"text":"x"}"#,
            "",
        )
        .unwrap();
        let back: serde_json::Value = serde_json::from_str(&back).unwrap();
        assert!(back["caret"].get("anchor").is_none());
        assert!(back["markdown"].as_str().unwrap().contains("| 1   | x   |"));
    }

    #[test]
    fn rows_know_the_links_to_the_servers_tasks() {
        let md = "[a](https://app.ensydo.com/t/AbCd1234) https://example.com";
        let rows = |server: &str| -> serde_json::Value {
            serde_json::from_str::<serde_json::Value>(&markdown_open(md, server)).unwrap()["rows"]
                [0]["links"]
                .clone()
        };
        let linked = rows("https://app.ensydo.com");
        assert_eq!(linked[0]["task"], "AbCd1234");
        assert_eq!(linked[0]["url"], "https://app.ensydo.com/t/AbCd1234");
        assert_eq!(linked[0]["bare"], false);
        assert_eq!(linked[1]["task"], serde_json::Value::Null);
        assert_eq!(linked[1]["url"], "https://example.com/");
        // Not this server's: a link like any other.
        assert_eq!(
            rows("https://other.example")[0]["task"],
            serde_json::Value::Null
        );
        // The edits' rows too.
        let open: serde_json::Value = serde_json::from_str(&markdown_open(md, "")).unwrap();
        let out = markdown_edit(
            &open["doc"].to_string(),
            r#"{"path":[0],"offset":0}"#,
            r#"{"op":"replace","from":0,"to":0,"text":"x"}"#,
            "https://app.ensydo.com",
        )
        .unwrap();
        let out: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(out["rows"][0]["links"][0]["task"], "AbCd1234");
    }

    #[test]
    fn opening_adds_the_trailing_paragraph() {
        let md = "# Title\n\n```\ncode\n```";
        let open: serde_json::Value = serde_json::from_str(&markdown_open(md, "")).unwrap();
        assert_eq!(open["rows"].as_array().unwrap().len(), 3);
        // As the web's editor, which also ends the document with an empty paragraph.
        assert_eq!(
            markdown_serialize(&open["doc"].to_string()).unwrap(),
            format!("{md}\n\n")
        );
    }

    #[test]
    fn a_titles_links_and_their_tasks() {
        let out: serde_json::Value = serde_json::from_str(&title_links(
            "Ask https://app.ensydo.com/t/AbCd1234 and [doc](https://x.org)",
            "https://app.ensydo.com",
        ))
        .unwrap();
        assert_eq!(out[0]["task"], "AbCd1234");
        assert_eq!(out[0]["bare"], true);
        assert_eq!(out[1]["text"], "doc");
        assert!(out[1].get("task").is_none());
        assert_eq!(
            title_replace_link("a [b](https://x.org) c", 2, 20, "b", None),
            "a b c"
        );
    }
}
