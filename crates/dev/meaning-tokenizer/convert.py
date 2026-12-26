"""Converts search by meaning's tokenizer (tokenizer.json) into the native app's compact file
(rOhEQvBu; crates/dev/meaning-tokenizer/README.md, read by ensydo-core-uniffi's
src/meaning/tokenizer.rs).

usage: python3 -I convert.py <tokenizer.json> <out> [--unpinned]

The input must be the web's tokenizer.json, checked here by its SHA-256 (`TOKENIZER_SHA256`);
`--unpinned` takes any file of the same kind (the tests' tiny tokenizer). Everything of the JSON
that the native tokenizer doesn't read from the compact file is checked to be what it implements
(normalizer, pre-tokenizer, BPE options, template, truncation, padding, added tokens): anything
else fails here, so a file that converts is one the native tokenizer encodes exactly.

The compact file (all integers u32, little-endian):

    magic           b"ENSYTOK1"
    header          n_vocab, n_merges, n_added, bos, eos, max_length (0: none), blob_len
    vocab offsets   n_vocab + 1, into the blob, rising; token i is blob[off[i]:off[i+1]]
    vocab ids       n_vocab
    merges          n_merges x (left id, right id, rank, new id), sorted by (left, right)
    added tokens    n_added x (id, flags (1: single word), blob offset, length)
    blob            the vocabulary's tokens as raw bytes, sorted by bytes, then the added tokens

The tokens are the vocabulary's byte-level strings turned back into the bytes they stand for, so
the tokenizer looks up the text's own UTF-8 bytes. Only Python's standard library: no third-party
code reads the download.
"""

import hashlib
import json
import struct
import sys

# The web's tokenizer.json (apps/web/src/lib/meaning/model.ts), as IBM publishes it.
TOKENIZER_SHA256 = "4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f"

# The pre-tokenizer the native tokenizer implements (tokenizer.rs `SPLIT`): o200k's split
# pattern, each match and each gap a piece, then byte-level (no prefix space, no regex of its own).
PATTERN = (
    "[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]*[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]+"
    "(?i:'s|'t|'re|'ve|'m|'ll|'d)?|[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]+"
    "[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]*(?i:'s|'t|'re|'ve|'m|'ll|'d)?|\\p{N}{1,3}|"
    " ?[^\\s\\p{L}\\p{N}]+[\\r\\n/]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+"
)
PRE_TOKENIZER = {
    "type": "Sequence",
    "pretokenizers": [
        {
            "type": "Split",
            "pattern": {"Regex": PATTERN},
            "behavior": "Isolated",
            "invert": False,
        },
        {"type": "ByteLevel", "add_prefix_space": False, "trim_offsets": True, "use_regex": False},
    ],
}
BPE_OPTIONS = {
    "type": "BPE",
    "dropout": None,
    "unk_token": None,
    "continuing_subword_prefix": None,
    "end_of_word_suffix": None,
    "fuse_unk": False,
    "byte_fallback": False,
    "ignore_merges": True,
}

MAGIC = b"ENSYTOK1"
SINGLE_WORD = 1


def fail(why):
    sys.exit(f"convert.py: {why}")


def byte_level():
    """GPT-2's byte-level alphabet: the character each byte is written as (tokenizers' bytes_char)."""
    bs = list(range(0x21, 0x7F)) + list(range(0xA1, 0xAD)) + list(range(0xAE, 0x100))
    cs = bs[:]
    n = 0
    for b in range(256):
        if b not in bs:
            bs.append(b)
            cs.append(256 + n)
            n += 1
    return {chr(c): b for b, c in zip(bs, cs)}


def raw(token, chars):
    try:
        return bytes(chars[c] for c in token)
    except KeyError:
        fail(f"the token {token!r} isn't byte-level")


def special_id(tok, step):
    """The id of the template's special token in `step` (one id, one token)."""
    name = step.get("SpecialToken", {}).get("id")
    sp = tok["post_processor"]["special_tokens"].get(name)
    if not sp or sp.get("tokens") != [name] or len(sp.get("ids", [])) != 1:
        fail(f"the template's special token {name!r} isn't one token")
    return sp["ids"][0]


def convert(tok):
    if tok.get("normalizer") is not None:
        fail("a normalizer: the native tokenizer has none")
    if tok.get("pre_tokenizer") != PRE_TOKENIZER:
        fail("another pre-tokenizer than the one the native tokenizer implements")
    model = tok.get("model", {})
    if {k: model.get(k) for k in BPE_OPTIONS} != BPE_OPTIONS:
        fail("other BPE options than the native tokenizer implements")

    post = tok.get("post_processor") or {}
    single = post.get("single", [])
    if (
        post.get("type") != "TemplateProcessing"
        or len(single) != 3
        or single[1] != {"Sequence": {"id": "A", "type_id": 0}}
        or any(s.get("SpecialToken", {}).get("type_id") != 0 for s in (single[0], single[2]))
    ):
        fail("another template than [special] A [special]")
    bos, eos = special_id(tok, single[0]), special_id(tok, single[2])

    trunc = tok.get("truncation")
    if trunc is None:
        max_length = 0
    else:
        if (trunc.get("direction"), trunc.get("strategy"), trunc.get("stride")) != (
            "Right",
            "LongestFirst",
            0,
        ):
            fail("another truncation than right, longest first, no stride")
        max_length = trunc["max_length"]
        if not 2 < max_length < 2**31:
            fail("truncation's max_length is out of range")
    pad = tok.get("padding")
    # A single text's padding to the longest of its batch is no padding.
    if pad is not None and (pad.get("strategy"), pad.get("pad_to_multiple_of")) != (
        "BatchLongest",
        None,
    ):
        fail("padding that changes a single text's ids")

    chars = byte_level()
    vocab = model["vocab"]
    by_bytes = {}
    for token, i in vocab.items():
        if not isinstance(i, int) or not 0 <= i < 2**31:
            fail(f"the id of {token!r} is out of range")
        by_bytes[raw(token, chars)] = i
    if len(set(vocab.values())) != len(vocab):
        fail("two tokens have one id")

    merges = {}
    for rank, m in enumerate(model["merges"]):
        a, b = m if isinstance(m, list) else m.split(" ", 1)
        if a not in vocab or b not in vocab or a + b not in vocab:
            fail(f"the merge {a!r} {b!r} names a token that isn't in the vocabulary")
        pair = (vocab[a], vocab[b])
        if pair in merges:
            fail(f"the merge {a!r} {b!r} is there twice")
        merges[pair] = (rank, vocab[a + b])

    added = []
    for t in tok.get("added_tokens", []):
        if t.get("lstrip") or t.get("rstrip") or t.get("normalized"):
            fail(f"the added token {t['content']!r} strips or is normalized")
        content = t["content"].encode("utf-8")
        if not content or t["id"] in vocab.values() or not 0 <= t["id"] < 2**31:
            fail(f"the added token {t['content']!r} is empty or its id is taken")
        added.append((t["id"], SINGLE_WORD if t.get("single_word") else 0, content))
    if len({c for _, _, c in added}) != len(added):
        fail("two added tokens have one content")
    ids = {i for i, _, _ in added}
    if bos not in ids or eos not in ids:
        fail("the template's special tokens aren't added tokens")

    tokens = sorted(by_bytes)
    offsets, at = [], 0
    for t in tokens:
        offsets.append(at)
        at += len(t)
    offsets.append(at)
    added_rows, blob = [], b"".join(tokens)
    for i, flags, content in added:
        added_rows.append((i, flags, len(blob), len(content)))
        blob += content

    out = bytearray(MAGIC)
    out += struct.pack("<7I", len(tokens), len(merges), len(added), bos, eos, max_length, len(blob))
    out += struct.pack(f"<{len(offsets)}I", *offsets)
    out += struct.pack(f"<{len(tokens)}I", *(by_bytes[t] for t in tokens))
    for (a, b), (rank, new) in sorted(merges.items()):
        out += struct.pack("<4I", a, b, rank, new)
    for row in added_rows:
        out += struct.pack("<4I", *row)
    out += blob
    return bytes(out)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    unpinned = "--unpinned" in sys.argv[1:]
    if len(args) != 2:
        sys.exit(__doc__)
    with open(args[0], "rb") as f:
        data = f.read()
    digest = hashlib.sha256(data).hexdigest()
    if not unpinned and digest != TOKENIZER_SHA256:
        fail(f"{args[0]} isn't the web's tokenizer.json (SHA-256 {digest})")
    out = convert(json.loads(data))
    with open(args[1], "wb") as f:
        f.write(out)
    print(f"{args[1]}: {len(out)} bytes, SHA-256 {hashlib.sha256(out).hexdigest()}")


if __name__ == "__main__":
    main()
