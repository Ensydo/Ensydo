"""Checks a converted ORT format model (dev/onnxruntime/README.md) and prints its canonical digest.

usage: python -I ort-model-check.py <model.ort>

The converter writes the model's kernel type table (KernelTypeStrResolver, the first few KB) in an
order that depends on memory addresses, so two conversions of the same model differ in those bytes
only. The canonical digest is the SHA-256 of everything else plus that table's entries sorted: the
same for every conversion of the same model with the same tools. It fails on what a model we ship
may not have: external data, or an operator outside ONNX's and ONNX Runtime's own domains.
"""

import hashlib
import json
import os
import sys

import onnxruntime.tools.ort_format_model as ort_format_model

sys.path.insert(0, os.path.dirname(ort_format_model.__file__))
from ort_flatbuffers_py.fbs.InferenceSession import InferenceSession  # noqa: E402

DOMAINS = {"", "ai.onnx", "com.microsoft"}


def resolver_entries(resolver):
    out = []
    for i in range(resolver.OpKernelTypeStrArgsLength()):
        op = resolver.OpKernelTypeStrArgs(i)
        strs = []
        for j in range(op.KernelTypeStrArgsLength()):
            ks = op.KernelTypeStrArgs(j)
            args = sorted((ks.Args(k).ArgType(), ks.Args(k).Index()) for k in range(ks.ArgsLength()))
            strs.append([ks.KernelTypeStr().decode(), args])
        out.append([op.OpId().decode(), sorted(strs)])
    return sorted(out)


def check_graph(graph, problems):
    for i in range(graph.InitializersLength()):
        t = graph.Initializers(i)
        if t.ExternalDataOffset() != -1:
            problems.append(f"initializer {t.Name().decode()} has external data")
    for i in range(graph.NodesLength()):
        n = graph.Nodes(i)
        domain = (n.Domain() or b"").decode()
        if domain not in DOMAINS:
            problems.append(f"node {n.OpType().decode()} in domain {domain}: a custom operator")


def main(path):
    data = open(path, "rb").read()
    session = InferenceSession.GetRootAs(data, 0)
    resolver = session.KernelTypeStrResolver()
    model = session.Model()
    problems = []
    check_graph(model.Graph(), problems)
    if problems:
        print("\n".join(problems), file=sys.stderr)
        sys.exit(1)
    start, end = resolver._tab.Pos, model._tab.Pos
    if not 0 < start < end:
        sys.exit(f"unexpected layout: kernel type table at {start}, model at {end}")
    h = hashlib.sha256()
    h.update(data[:start])
    h.update(json.dumps(resolver_entries(resolver), separators=(",", ":")).encode())
    h.update(data[end:])
    print(h.hexdigest())


if __name__ == "__main__":
    main(sys.argv[1])
