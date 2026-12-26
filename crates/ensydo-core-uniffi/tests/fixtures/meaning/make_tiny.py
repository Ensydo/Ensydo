"""A tiny stand-in for search by meaning's model (rOhEQvBu), for the binding's tests: the same
inputs and output as the real one (input_ids and attention_mask, int64 [1, n]; the first output
float [1, ., dims]), its first vector the mean of the tokens' embeddings, so texts about the same
topic point the same way. Writes tiny.onnx and tokenizer.json; tiny.ort is ONNX Runtime's
conversion of it:

    python make_tiny.py && python -m onnxruntime.tools.convert_onnx_models_to_ort tiny.onnx

(keep tiny.ort; delete the other files it writes)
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
vocab = {"[CLS]": 0, "[SEP]": 1, "[UNK]": 2}
rows = [[0.0] * DIMS for _ in range(3)]
rows[0][7] = 0.1
rows[1][7] = 0.1
rows[2][6] = 0.3
for topic, words in TOPICS.items():
    for i, w in enumerate(words):
        vocab[w] = len(rows)
        row = [0.0] * DIMS
        row[topic] = 1.0
        row[3 + i % 3] = 0.2
        rows.append(row)

table = helper.make_tensor("table", TensorProto.FLOAT, [len(rows), DIMS], sum(rows, []))
axes = helper.make_tensor("axes", TensorProto.INT64, [1], [-1])
tokens = helper.make_tensor("tokens", TensorProto.INT64, [1], [1])
nodes = [
    helper.make_node("Gather", ["table", "input_ids"], ["embedded"]),
    helper.make_node("Cast", ["attention_mask"], ["maskf"], to=TensorProto.FLOAT),
    helper.make_node("Unsqueeze", ["maskf", "axes"], ["mask3"]),
    helper.make_node("Mul", ["embedded", "mask3"], ["masked"]),
    helper.make_node("ReduceSum", ["masked", "tokens"], ["last_hidden_state"], keepdims=1),
]
graph = helper.make_graph(
    nodes,
    "tiny",
    [
        helper.make_tensor_value_info("input_ids", TensorProto.INT64, [1, "n"]),
        helper.make_tensor_value_info("attention_mask", TensorProto.INT64, [1, "n"]),
    ],
    [helper.make_tensor_value_info("last_hidden_state", TensorProto.FLOAT, [1, 1, DIMS])],
    [table, axes, tokens],
)
model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
model.ir_version = 8
onnx.checker.check_model(model)
onnx.save(model, "tiny.onnx")

special = lambda t, i: {"id": t, "ids": [i], "tokens": [t]}
tokenizer = {
    "version": "1.0",
    "truncation": None,
    "padding": None,
    "added_tokens": [],
    "normalizer": {"type": "Lowercase"},
    "pre_tokenizer": {"type": "Whitespace"},
    "post_processor": {
        "type": "TemplateProcessing",
        "single": [
            {"SpecialToken": {"id": "[CLS]", "type_id": 0}},
            {"Sequence": {"id": "A", "type_id": 0}},
            {"SpecialToken": {"id": "[SEP]", "type_id": 0}},
        ],
        "pair": [
            {"SpecialToken": {"id": "[CLS]", "type_id": 0}},
            {"Sequence": {"id": "A", "type_id": 0}},
            {"SpecialToken": {"id": "[SEP]", "type_id": 0}},
            {"Sequence": {"id": "B", "type_id": 1}},
            {"SpecialToken": {"id": "[SEP]", "type_id": 1}},
        ],
        "special_tokens": {"[CLS]": special("[CLS]", 0), "[SEP]": special("[SEP]", 1)},
    },
    "decoder": None,
    "model": {"type": "WordLevel", "vocab": vocab, "unk_token": "[UNK]"},
}
with open("tokenizer.json", "w", encoding="utf-8") as f:
    json.dump(tokenizer, f, ensure_ascii=False, indent=1)
    f.write("\n")
