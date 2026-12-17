//! The link menu's edits in the native notes editor (AhwwSInz): Save changes a link's text and
//! address, Remove takes the link away and keeps its text, as the web's `LinkMenu` does in
//! MarkdownEditor.svelte (`insertContentAt` of a linked text, `unsetLink`).
#![cfg(feature = "markdown")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::markdown::{Caret, Edit, apply, parse, serialize};

fn caret(offset: usize) -> Caret {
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

/// The Markdown after an edit in the first paragraph, and the caret's offset.
fn edit(md: &str, at: usize, e: &Edit) -> (String, usize) {
    let (doc, c) = apply(&parse(md), &caret(at), e).unwrap();
    (serialize(&doc).trim_end().to_owned(), c.offset)
}

const MD: &str = "See [the docs](https://example.com/docs) now";

#[test]
fn save_changes_the_links_text_and_address_and_puts_the_caret_after_it() {
    let e = Edit::SetLink {
        from: 4,
        to: 12,
        text: "the guide".into(),
        href: "example.org/guide".into(),
    };
    assert_eq!(
        edit(MD, 6, &e),
        (
            "See [the guide](https://example.org/guide) now".to_owned(),
            13
        )
    );
}

#[test]
fn save_with_no_text_shows_the_address() {
    let e = Edit::SetLink {
        from: 4,
        to: 12,
        text: " ".into(),
        href: "https://a.example".into(),
    };
    assert_eq!(
        edit(MD, 4, &e).0,
        "See [https://a.example/](https://a.example/) now"
    );
}

#[test]
fn save_with_an_address_that_is_not_safe_changes_nothing() {
    let e = Edit::SetLink {
        from: 4,
        to: 12,
        text: "x".into(),
        href: "javascript:alert(1)".into(),
    };
    assert_eq!(edit(MD, 4, &e).0, MD);
}

#[test]
fn remove_keeps_the_text_without_the_link() {
    assert_eq!(
        edit(MD, 6, &Edit::Unlink { from: 4, to: 12 }),
        ("See the docs now".to_owned(), 12)
    );
}

#[test]
fn remove_keeps_the_texts_other_marks() {
    let md = "See **[the docs](https://example.com/docs)** now";
    assert_eq!(
        edit(md, 6, &Edit::Unlink { from: 4, to: 12 }).0,
        "See **the docs** now"
    );
}

#[test]
fn the_edits_read_as_the_shell_sends_them() {
    let e: Edit = serde_json::from_str(
        r#"{"op":"setLink","from":1,"to":2,"text":"a","href":"https://b.example"}"#,
    )
    .unwrap();
    assert_eq!(
        e,
        Edit::SetLink {
            from: 1,
            to: 2,
            text: "a".into(),
            href: "https://b.example".into()
        }
    );
    let e: Edit = serde_json::from_str(r#"{"op":"unlink","from":1,"to":2}"#).unwrap();
    assert_eq!(e, Edit::Unlink { from: 1, to: 2 });
}
