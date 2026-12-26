"""Does our minimal ONNX Runtime embed as the full one does? (README.md, "Same results")

A reduced build can drop an operator or a type quietly, so the fixed set in equivalence.json is
embedded twice: with the full library (the onnxruntime wheel) on the ONNX model, and with our
minimal build (the `embed` program linked with it) on the ORT model. Like the web app
(apps/web/src/lib/meaning/embed.worker.ts): no prefixes, at most 256 tokens (the last kept), the
first token's row (CLS), normalized. Fails unless every vector's cosine to its twin is at least
0.999 and every query ranks its top k texts in the same order.

usage: python3 -I equivalence.py <embed program> <model.onnx> <model.ort> <tokenizer.json>
"""

import json
import pathlib
import subprocess
import sys

import numpy as np
import onnxruntime
from tokenizers import Tokenizer

MAX_TOKENS = 256
MIN_COSINE = 0.999


def main() -> int:
    embed, onnx_model, ort_model, tokenizer = sys.argv[1:5]
    data = json.loads((pathlib.Path(__file__).parent / "equivalence.json").read_text())
    k = data["k"]
    texts = data["texts"] + data["queries"]
    tok = Tokenizer.from_file(tokenizer)
    ids = []
    for t in texts:
        i = tok.encode(t).ids
        ids.append(i if len(i) <= MAX_TOKENS else i[: MAX_TOKENS - 1] + i[-1:])

    full = onnxruntime.InferenceSession(onnx_model, providers=["CPUExecutionProvider"])
    a = np.stack(
        [
            full.run(
                ["last_hidden_state"],
                {
                    "input_ids": np.array([i], dtype=np.int64),
                    "attention_mask": np.ones((1, len(i)), dtype=np.int64),
                },
            )[0][0, 0]
            for i in ids
        ]
    )
    out = subprocess.run(
        [embed, ort_model],
        input="".join(" ".join(map(str, i)) + "\n" for i in ids),
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    b = np.array([[float(x) for x in line.split()] for line in out.splitlines()])
    if b.shape != a.shape:
        print(f"shapes differ: full {a.shape}, minimal {b.shape}")
        return 1
    a /= np.linalg.norm(a, axis=1, keepdims=True)
    b /= np.linalg.norm(b, axis=1, keepdims=True)
    cos = (a * b).sum(axis=1)
    print(f"{len(texts)} vectors of {a.shape[1]}: max abs diff {np.abs(a - b).max():.3g}, "
          f"cosine min {cos.min():.6f}, mean {cos.mean():.6f}")
    ok = bool(cos.min() >= MIN_COSINE)

    n = len(data["texts"])
    for q, query in enumerate(data["queries"]):
        ra = np.argsort(-(a[:n] @ a[n + q]), kind="stable")[:k]
        rb = np.argsort(-(b[:n] @ b[n + q]), kind="stable")[:k]
        same = list(ra) == list(rb)
        ok &= same
        print(f"{'same' if same else 'DIFFERS'}  {query!r}: {[data['texts'][i] for i in ra]}"
              + ("" if same else f" vs minimal {[data['texts'][i] for i in rb]}"))
    print("The same results." if ok else "NOT the same results.")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
