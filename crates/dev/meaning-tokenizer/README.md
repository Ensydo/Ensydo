# Search by meaning's native tokenizer: the converter and the parity check

The Android app's core encodes the model's tokenizer itself (`ensydo-core-uniffi`'s
`src/meaning/tokenizer.rs`, rOhEQvBu) from a compact file instead of tokenizer.json
([decision](../../../docs/decisions/the-native-app-tokenizes-from-a-compact-file-with-its-own-bpe.md)).
Here: what makes that file and what shows its ids are `tokenizers`'.

- `convert.py`: tokenizer.json → the compact file (its layout is in the script). Standard library
  only; checks the input's SHA-256 (the web's tokenizer.json, `TOKENIZER_SHA256`) and that every
  setting is one the native tokenizer implements.
- `parity/`: the native tokenizer (the binding's own source file) against the `tokenizers` crate
  (0.22.2, as the core used before) on `corpus.txt`, samples made from it, and generated texts.
  Fails on any difference in the ids, the attention masks, the model's cut (256 tokens) or the
  truncation. Its own workspace and lock: nothing here is in the app's build.
- `corpus.txt`: task-like texts in many languages and scripts, URLs, markdown, code, emoji,
  combining marks, odd whitespace and the added tokens.
- `web.mjs`: the web's `@huggingface/tokenizers` (as `embed.worker.ts` runs it) against the ids
  `parity --dump` wrote.

## Running it

The downloads go into an empty directory of their own and are checked first; Python reads them
with `-I`.

```sh
d=$(mktemp -d)
curl -fL -o "$d/tokenizer.json" https://huggingface.co/ibm-granite/granite-embedding-97m-multilingual-r2/resolve/main/tokenizer.json
echo "4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f  $d/tokenizer.json" | sha256sum -c
python3 -I crates/dev/meaning-tokenizer/convert.py "$d/tokenizer.json" "$d/granite.tok"
# granite.tok: 9262972 bytes, SHA-256 6b496522b82c6cdcfc5a32f65c58ed1f41319ca32e9a4b4f64d51f83305836e4
# (MODEL in ensydo-core's meaning/model.rs); published gzipped as models/<sha256>.gz.
cargo run --release --manifest-path crates/dev/meaning-tokenizer/parity/Cargo.toml -- \
  "$d/tokenizer.json" "$d/granite.tok" --count 500000 --dump "$d/dump.jsonl"
node crates/dev/meaning-tokenizer/web.mjs "$d/tokenizer.json" "$d/tokenizer_config.json" "$d/dump.jsonl"
```

(`web.mjs` needs the web app's tokenizer_config.json beside it, from the same place, and
`pnpm install` done.)

`--fixture crates/ensydo-core-uniffi/tests/fixtures/meaning` writes CI's fixture: the compact
file cut to the rows the corpus's samples and the first 600 short generated texts look up, and
`tokenizers`' ids for them (`tests/meaning_tokenizer.rs` checks the native tokenizer against
them). Run it again when `corpus.txt`, the generator or the tokenizer changes.

## Results (2026-12-26)

- `parity`, 500,146 texts (the corpus's 146 samples and 500,000 generated, default seed; 28
  million tokens, 255 past `max_length`): **0 differences**. Per text: `tokenizers` 121 µs, ours
  69 µs, ours cut to 256 tokens 29 µs.
- `web.mjs` over the same texts: 28,454 differ from `tokenizers`, all in three rare cases where
  `@huggingface/tokenizers` 0.2.0 isn't `tokenizers`:
  - an added token marked `single_word` (`<|reserved_200020|>` … `<|reserved_200063|>`) next to a
    word character: `tokenizers` doesn't take it there, the web's library ignores the flag;
  - a byte with no token of its own (40 of them: most control characters, 0xC0 and 0xC1, and the
    lead bytes of code points U+40000 to U+BFFFF and from U+100000): `tokenizers` drops it and
    merges its neighbours, the web's library keeps them apart;
  - its split pattern's Unicode (21 texts): `ſ` matched by `(?i:'s)` in Rust's regex, and letters
    assigned in Unicode 17 (CJK Extension J, ...) that regex-syntax's tables don't have yet.
