//! The native notes editor's Markdown against the web's (AhwwSInz): every description in
//! `fixtures/markdown/corpus.json` (what Tiptap reads, `doc`, and writes, `out`; written by
//! `apps/web/src/lib/markdown-rust-corpus.test.ts`) must be read and written the same here.
#![cfg(feature = "markdown")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::markdown::{Node, parse, serialize};
use serde::Deserialize;

#[derive(Deserialize)]
struct Entry {
    md: String,
    doc: Node,
    out: String,
}

#[expect(clippy::disallowed_methods, reason = "the test reads its fixture file")]
fn corpus() -> Vec<Entry> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/markdown/corpus.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// Shown in a failure: the description and both sides.
fn report(failures: &[String]) {
    assert!(
        failures.is_empty(),
        "{} of the corpus differ:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn writes_what_tiptap_writes() {
    let mut failures = vec![];
    for e in corpus() {
        let out = serialize(&e.doc);
        if out != e.out {
            failures.push(format!(
                "{:?}\n  web:    {:?}\n  native: {:?}",
                e.md, e.out, out
            ));
        }
    }
    report(&failures);
}

#[test]
fn reads_what_tiptap_reads() {
    let mut failures = vec![];
    for e in corpus() {
        let doc = parse(&e.md);
        if doc != e.doc {
            failures.push(format!(
                "{:?}\n  web:    {}\n  native: {}",
                e.md,
                serde_json::to_string(&e.doc).unwrap(),
                serde_json::to_string(&doc).unwrap()
            ));
        }
    }
    report(&failures);
}

#[test]
fn reads_and_writes_back_as_tiptap() {
    let mut failures = vec![];
    for e in corpus() {
        let out = serialize(&parse(&e.md));
        if out != e.out {
            failures.push(format!(
                "{:?}\n  web:    {:?}\n  native: {:?}",
                e.md, e.out, out
            ));
        }
    }
    report(&failures);
}
