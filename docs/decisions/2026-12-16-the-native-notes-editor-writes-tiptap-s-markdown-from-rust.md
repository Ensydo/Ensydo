# The native notes editor writes Tiptap's Markdown, from Rust

AhwwSInz (phase 6 of the Rust rewrite, AOu9VEaB). The survey of ready-made editors and Markdown crates is in the task's comments.

- **A note's Markdown is read and written in the core** (`crates/ensydo-core` `markdown`, behind the `markdown` feature, which only the native binding turns on): the document is Tiptap's JSON, read with pulldown-cmark and written by a port of `@tiptap/markdown`'s serializer. Kotlin only draws the document and sends edits.
  **Why:** a description is written back whole on every edit, so a native editor that writes it any other way than the web's changes text nobody touched on each edit, and the change syncs. No Compose editor and no Markdown crate writes Tiptap's form (compose-rich-editor has no checklists, headings or tables and its own Markdown; comrak's and pulldown-cmark-to-cmark's writers have their own form), so the writer is ours; pulldown-cmark is small, MIT and gives the source offsets that recover what Tiptap keeps and CommonMark drops (runs of empty lines).
- **Parity is a corpus, not a promise:** `apps/web/src/lib/markdown-rust-corpus.test.ts` writes what Tiptap reads and writes for each sample (by hand, and from a seeded generator) into `crates/ensydo-core/fixtures/markdown/corpus.json`; `crates/ensydo-core/tests/markdown_corpus.rs` must read and write the same. A Tiptap upgrade that changes its Markdown shows up as a red corpus on the web side first.
  **Why:** the two parsers (marked on the web, pulldown-cmark here) differ at the edges; only a shared corpus shows where, before a user's note does.
- **The web's editor stays Tiptap.** The core's Markdown isn't in the web's WASM.
  **Why:** the web has the editor already; the size budget shouldn't carry a second one.
