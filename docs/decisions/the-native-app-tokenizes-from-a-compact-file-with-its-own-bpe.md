# The native app tokenizes from a compact file with its own BPE

Decided 2026-12-26 (rOhEQvBu), for search by meaning in the Android app.

- **The core encodes the model's tokenizer itself** (`ensydo-core-uniffi`'s
  `src/meaning/tokenizer.rs`, about 500 lines: added tokens, o200k's split, byte-level BPE with
  `tokenizers`' merge queue, truncation, the template), **not with the `tokenizers` crate.**
  **Why:** `tokenizers` builds the whole 25 MB tokenizer.json into hash maps: 280 MB at its peak
  and 214 MB resident on the host, more than the model itself, on phones that have 3 GB. Ours looks
  the vocabulary and the merges up in place in a 9 MB file: 12 MB at its peak and resident, and
  faster (15 µs a task-like text where `tokenizers` took 23), and `tokenizers` with its
  dependencies (and four duplicate crates `cargo deny` had to skip) leaves the build.
- **Its ids must be exactly `tokenizers`', and that's tested:** `crates/dev/meaning-tokenizer`'s
  `parity` compares them on the committed multilingual corpus and 500,000 texts generated from a
  seed (CJK, Arabic, Indic, Cyrillic, emoji, combining marks, control characters, URLs, markdown,
  the added tokens, texts past `max_length`): 0 differences. CI checks a cut of the file against
  `tokenizers`' ids for the corpus and 600 generated texts (`tests/meaning_tokenizer.rs`).
  **Why:** a different id is a different vector, silently worse search; only a comparison on far
  more text than any review can read shows there's none.
- **The compact file is made from the pinned tokenizer.json by a committed converter**
  (`convert.py`, Python's standard library only), which refuses any setting the native tokenizer
  doesn't implement. It's downloaded with the model, named by its SHA-256 like every model file,
  and checked by its SHA-256 and size before it's parsed; the parser checks every size, offset
  and order again. **Why:** downloaded, not in the APK: it's no use without the 98 MB model,
  which is downloaded too, and costs every install nothing (5 MB gzipped, 1.3 MB more than the
  JSON). The cost: the server's operators publish it beside the model (`models/<sha256>.gz`).
- **The web keeps `@huggingface/tokenizers`.** It gives the same ids but in rare cases where it
  differs from `tokenizers` (`web.mjs` over the same 500,000 texts: 28,454 differ, all of them
  for one of these): a single-word added token (`<|reserved_…|>`) touching a word, a byte with no
  token (most control characters, private and unassigned code points from U+40000), and its
  pattern's Unicode (`ſ` in `'s`, letters newer than regex-syntax's tables). **Why:** none of them
  is in what people write in tasks often enough to matter, and the native index is the device's
  own (its model id is `-native`), never mixed with the web's.
- **The model's bytes are read into memory, checked, and handed to ONNX Runtime from there**
  (`session.use_ort_model_bytes_directly` and `use_ort_model_bytes_for_initializers`: ORT reads
  the weights in place instead of copying them: 135 MB at the peak, the file's bytes included,
  where loading from the file took 264 MB and from memory without them 358 MB). The bytes
  are owned by the struct that owns the session, dropped after it, never changed, and never a
  mapping of the file. The tokenizer's bytes the same. **Why:** what ORT and the parser read must
  be exactly what was hashed; a mapped file could change after the check.
