//! What an edit leaves of a note's text around it (BynIksBc), against the web's
//! (`fixtures/markdown/source.json`, written by `apps/web/src/lib/markdown-source.test.ts`).
#![cfg(feature = "markdown")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use std::sync::mpsc;
use std::time::Duration;

use ensydo_core::markdown::{Caret, Edit, Node, apply, parse, serialize, serialize_over};
use serde::Deserialize;

#[derive(Deserialize)]
struct Entry {
    md: String,
    /// The document the web reads `md` as
    before: Node,
    /// The document after the edit, and what the web writes
    now: Node,
    out: String,
}

#[expect(clippy::disallowed_methods, reason = "the test reads its fixture file")]
fn entries() -> Vec<Entry> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/markdown/source.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// Whether `md` reads as `doc`, but for the empty line the editor keeps below a closing block.
fn reads_as(md: &str, doc: &Node) -> bool {
    let text = |blocks: &[Node]| match blocks.split_last() {
        Some((last, rest)) if last.kind == "paragraph" && last.content.is_empty() => rest.to_vec(),
        _ => blocks.to_vec(),
    };
    text(&parse(md).content) == text(&doc.content)
}

#[test]
fn keeps_what_the_web_keeps() {
    let entries = entries();
    let mut failures = vec![];
    let mut read_otherwise = 0;
    for e in &entries {
        // (A text the two read differently is the corpus's matter: tests/markdown_corpus.rs.)
        if parse(&e.md) != e.before {
            read_otherwise += 1;
            continue;
        }
        let out = serialize_over(&e.md, &e.now);
        // What it writes reads as what was edited, where a note written anew does.
        if reads_as(&serialize(&e.now), &e.now) && !reads_as(&out, &e.now) {
            failures.push(format!("{:?}\n  reads otherwise: {out:?}", e.md));
        }
        // (Bullets among boxes: the parser here knows where each list is, the web keeps them only
        // together.)
        if out != e.out && !e.md.contains("- a\n- [ ] b") {
            failures.push(format!(
                "{:?}\n  web:    {:?}\n  native: {out:?}",
                e.md, e.out
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {} differ:\n{}",
        failures.len(),
        entries.len(),
        failures.join("\n")
    );
    assert!(
        read_otherwise * 8 < entries.len(),
        "{read_otherwise} of {} are read otherwise",
        entries.len()
    );
}

#[test]
fn an_unchanged_note_is_what_it_was() {
    for md in [
        "",
        "- ",
        "* a\r\n* b",
        "- a\n\n",
        "\n\na\n\n\n\nb  \n\n\n",
        "a\n# b\ntext\n- c\n```\nopen",
        "[a]: https://e.com\n\n",
        "  1) x\n\n  y  ",
    ] {
        assert_eq!(serialize_over(md, &parse(md)), md);
    }
}

/// The editor's own edit, typed into a paragraph above every text of the fixtures.
#[test]
fn a_word_typed_leaves_the_rest_as_it_was() {
    let mut failures = vec![];
    let caret: Caret = serde_json::from_str(r#"{"path":[0],"offset":4}"#).unwrap();
    let edit: Edit =
        serde_json::from_str(r#"{"op":"replace","from":4,"to":4,"text":"s"}"#).unwrap();
    for Entry { md, .. } in entries() {
        // (An address given for links right below the edit stays there, the empty lines below it
        // may come above it.)
        if md.starts_with("[1]: ") {
            continue;
        }
        let source = format!("word\n\n{md}");
        let (doc, _) = apply(&parse(&source), &caret, &edit).unwrap();
        let out = serialize_over(&source, &doc);
        if out != format!("words\n\n{md}") {
            failures.push(format!("{source:?}\n  {out:?}"));
        }
    }
    assert!(
        failures.is_empty(),
        "{}:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn many_lists_right_below_each_other_are_written_in_linear_time() {
    let md = "- a\n* b\n".repeat(2000);
    let mut doc = parse(&md);
    doc.content.remove(doc.content.len() / 2);
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = sender.send(serialize_over(&md, &doc));
    });
    // (Read again, or walked through, from each list on, it's minutes.)
    let out = receiver.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(out.matches(['a', 'b']).count(), 3999);
}
