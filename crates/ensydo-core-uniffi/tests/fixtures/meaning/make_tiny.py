"""A tiny stand-in for search by meaning's model (rOhEQvBu), for the binding's tests: the same
inputs and output as the real one (input_ids and attention_mask, int64 [1, n]; the first output
float [1, ., dims]), its first vector the sum of the tokens' embeddings, so texts about the same
topic point the same way. Its tokenizer is of the real one's kind (byte-level BPE, o200k's split,
the same template; crates/dev/meaning-tokenizer/convert.py takes it with --unpinned): every byte a
token, the topics' words whole tokens (one only through merges), two added tokens.

Writes tiny.onnx and tokenizer.json (in the current directory); what the tests read are their
conversions, tiny.ort and tiny.tok:

    python make_tiny.py
    python -m onnxruntime.tools.convert_onnx_models_to_ort tiny.onnx --optimization_style Fixed
    python3 -I ../../../../dev/meaning-tokenizer/convert.py tokenizer.json tiny.tok --unpinned

(keep tiny.ort, tiny.tok and tokenizer.json; delete the other files)
"""

import json

import onnx
from onnx import TensorProto, helper

DIMS = 8
TOPICS = {
    0: ["milk", "cheese", "butter", "yogurt", "milch", "käse"],
    1: ["train", "ticket", "hotel", "trip", "zug", "reise"],
    2: ["dentist", "doctor", "teeth", "arzt"],
}
# Words only BPE makes from their letters, through these merges.
MERGED = {"teeth": [("t", "e"), ("te", "e"), ("t", "h"), ("tee", "th")]}
PATTERN = (
    "[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]*[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]+"
    "(?i:'s|'t|'re|'ve|'m|'ll|'d)?|[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]+"
    "[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]*(?i:'s|'t|'re|'ve|'m|'ll|'d)?|\\p{N}{1,3}|"
    " ?[^\\s\\p{L}\\p{N}]+[\\r\\n/]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+"
)


def byte_level():
    """Byte -> its character in GPT-2's byte-level alphabet (as convert.py's)."""
    bs = list(range(0x21, 0x7F)) + list(range(0xA1, 0xAD)) + list(range(0xAE, 0x100))
    cs = bs[:]
    n = 0
    for b in range(256):
        if b not in bs:
            bs.append(b)
            cs.append(256 + n)
            n += 1
    return {b: chr(c) for b, c in zip(bs, cs)}


CHARS = byte_level()


def bl(text):
    return "".join(CHARS[b] for b in text.encode("utf-8"))


vocab = {}
rows = []


def add(token, row):
    if token not in vocab:
        vocab[token] = len(rows)
        rows.append(row)


quiet = [0.0] * 7 + [0.1]
for b in range(256):
    add(CHARS[b], quiet)
merges = []
for topic, words in TOPICS.items():
    for i, w in enumerate(words):
        row = [0.0] * DIMS
        row[topic] = 1.0
        row[3 + i % 3] = 0.2
        if w in MERGED:
            for a, b in MERGED[w]:
                add(bl(a + b), row if a + b == w else quiet)
                merges.append([bl(a), bl(b)])
            continue
        for form in sorted({w, w.capitalize()}):
            add(bl(form), row)
            add(bl(" " + form), row)

bos, eos = len(rows), len(rows) + 1
rows.append([0.0] * 7 + [0.1])
rows.append([0.0] * 7 + [0.1])


def added(i, content):
    return {
        "id": i,
        "content": content,
        "single_word": False,
        "lstrip": False,
        "rstrip": False,
        "normalized": False,
        "special": True,
    }


def special(t, i):
    return {"id": t, "ids": [i], "tokens": [t]}


tokenizer = {
    "version": "1.0",
    "truncation": {"direction": "Right", "max_length": 64, "strategy": "LongestFirst", "stride": 0},
    "padding": None,
    "added_tokens": [added(bos, "<|startoftext|>"), added(eos, "<|return|>")],
    "normalizer": None,
    "pre_tokenizer": {
        "type": "Sequence",
        "pretokenizers": [
            {"type": "Split", "pattern": {"Regex": PATTERN}, "behavior": "Isolated", "invert": False},
            {"type": "ByteLevel", "add_prefix_space": False, "trim_offsets": True, "use_regex": False},
        ],
    },
    "post_processor": {
        "type": "TemplateProcessing",
        "single": [
            {"SpecialToken": {"id": "<|startoftext|>", "type_id": 0}},
            {"Sequence": {"id": "A", "type_id": 0}},
            {"SpecialToken": {"id": "<|return|>", "type_id": 0}},
        ],
        "pair": [
            {"SpecialToken": {"id": "<|startoftext|>", "type_id": 0}},
            {"Sequence": {"id": "A", "type_id": 0}},
            {"Sequence": {"id": "B", "type_id": 1}},
            {"SpecialToken": {"id": "<|return|>", "type_id": 1}},
        ],
        "special_tokens": {
            "<|startoftext|>": special("<|startoftext|>", bos),
            "<|return|>": special("<|return|>", eos),
        },
    },
    "decoder": {"type": "ByteLevel", "add_prefix_space": True, "trim_offsets": True, "use_regex": True},
    "model": {
        "type": "BPE",
        "dropout": None,
        "unk_token": None,
        "continuing_subword_prefix": None,
        "end_of_word_suffix": None,
        "fuse_unk": False,
        "byte_fallback": False,
        "ignore_merges": True,
        "vocab": vocab,
        "merges": merges,
    },
}
with open("tokenizer.json", "w", encoding="utf-8") as f:
    json.dump(tokenizer, f, ensure_ascii=False, indent=1)
    f.write("\n")

# Only operators (and types) our minimal ONNX Runtime has (dev/onnxruntime's
# required_operators_and_types.config): the table is uint8 (a tenth per step), its rows gathered,
# and the sum over the tokens is the mask's row times them (DynamicQuantizeMatMul).
STEP = 0.1
table = helper.make_tensor(
    "table", TensorProto.UINT8, [len(rows), DIMS], [round(x / STEP) for x in sum(rows, [])]
)
scale = helper.make_tensor("scale", TensorProto.FLOAT, [], [STEP])
zero = helper.make_tensor("zero", TensorProto.UINT8, [], [0])
first = helper.make_tensor("first", TensorProto.INT64, [1], [0])
nodes = [
    helper.make_node("Gather", ["table", "input_ids"], ["gathered"]),
    helper.make_node("Squeeze", ["gathered", "first"], ["embedded"]),
    helper.make_node("Cast", ["attention_mask"], ["maskf"], to=TensorProto.FLOAT),
    helper.make_node(
        "DynamicQuantizeMatMul", ["maskf", "embedded", "scale", "zero"], ["summed"], domain="com.microsoft"
    ),
    helper.make_node("Unsqueeze", ["summed", "first"], ["last_hidden_state"]),
]
graph = helper.make_graph(
    nodes,
    "tiny",
    [
        helper.make_tensor_value_info("input_ids", TensorProto.INT64, [1, "n"]),
        helper.make_tensor_value_info("attention_mask", TensorProto.INT64, [1, "n"]),
    ],
    [helper.make_tensor_value_info("last_hidden_state", TensorProto.FLOAT, [1, 1, DIMS])],
    [table, scale, zero, first],
)
model = helper.make_model(
    graph, opset_imports=[helper.make_opsetid("", 17), helper.make_opsetid("com.microsoft", 1)]
)
model.ir_version = 8
onnx.checker.check_model(model)
onnx.save(model, "tiny.onnx")
