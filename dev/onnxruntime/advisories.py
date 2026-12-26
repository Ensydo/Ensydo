"""Is our pinned ONNX Runtime (versions.env's ORT_TAG) covered by a published advisory?

The weekly step in .github/workflows/nightly.yml fetches four answers and passes them here:
  - the newest upstream release (GitHub: repos/microsoft/onnxruntime/releases/latest),
  - GitHub's advisory database for packages named onnxruntime* (GitHub: advisories?affects=…),
  - microsoft/onnxruntime's own published advisories (repos/…/security-advisories),
  - OSV's answer for PyPI onnxruntime at our version (api.osv.dev/v1/query: only what affects it).
Any onnxruntime package counts (the Python wheel, the Android AAR, …): they're all built from the
same source. An advisory that covers our version fails it with one line naming it. A newer release
with none only warns.

usage: python3 -I advisories.py <version> <latest.json> <github.json> <repo.json> <osv.json>
       python3 -I advisories.py --self-test   (the cases in advisories-test/)
Exit status: 0 not affected (maybe a warning); 1 affected; 2 an answer isn't what's expected.
"""

import json
import pathlib
import re
import sys


def version(v: str) -> tuple[int, ...]:
    m = re.match(r"v?(\d+(?:\.\d+)*)", v.strip())
    if not m:
        raise ValueError(f"not a version: {v!r}")
    return tuple(int(x) for x in m.group(1).split("."))


def cmp(a: tuple[int, ...], b: tuple[int, ...]) -> int:
    n = max(len(a), len(b))
    a, b = a + (0,) * (n - len(a)), b + (0,) * (n - len(b))
    return (a > b) - (a < b)


def in_range(v: tuple[int, ...], spec: str) -> bool:
    """GitHub's vulnerable_version_range: clauses like '< 1.16.0', '>= 1.0, <= 1.2', '= 1.3.0'."""
    ok = {"<": lambda c: c < 0, "<=": lambda c: c <= 0, ">": lambda c: c > 0,
          ">=": lambda c: c >= 0, "=": lambda c: c == 0}
    for clause in spec.split(","):
        m = re.fullmatch(r"\s*(<=|>=|<|>|=)?\s*(\S+)\s*", clause)
        if not m:
            raise ValueError(f"not a version range: {spec!r}")
        if not ok[m.group(1) or "="](cmp(v, version(m.group(2)))):
            return False
    return True


def covering(ours: tuple[int, ...], advisories: list) -> list[str]:
    hits = []
    for a in advisories:
        if a.get("withdrawn_at"):
            continue
        for v in a.get("vulnerabilities") or []:
            pkg = v.get("package") or {}
            rng = v.get("vulnerable_version_range")
            if "onnxruntime" in (pkg.get("name") or "").lower() and rng and in_range(ours, rng):
                ids = a["ghsa_id"] + (f" ({a['cve_id']})" if a.get("cve_id") else "")
                hits.append(f"{ids}: {a.get('summary', '').strip()}")
                break
    return hits


def check(ver: str, latest: dict, github: list, repo: list, osv: dict) -> tuple[int, list[str]]:
    if not isinstance(github, list) or not isinstance(repo, list) or not isinstance(osv, dict):
        return 2, ["::error::an advisory source didn't answer with a list (rate limit or an error?)"]
    if "tag_name" not in latest:
        return 2, ["::error::the latest release's answer has no tag_name"]
    ours = version(ver)
    hits = covering(ours, github) + covering(ours, repo)
    hits += [f"{v['id']}: {v.get('summary', '').strip()}" for v in osv.get("vulns") or []]
    # One entry per advisory: OSV also lists GitHub's under their GHSA ids.
    seen = list({h.split(":")[0].split(" ")[0]: h for h in reversed(hits)}.values())[::-1]
    if seen:
        return 1, [f"::error::ONNX Runtime {ver} (dev/onnxruntime/versions.env) is covered by "
                   f"{len(seen)} advisor{'y' if len(seen) == 1 else 'ies'}: " + "; ".join(seen)]
    newest = latest["tag_name"]
    if cmp(version(newest), ours) > 0:
        return 0, [f"::warning::ONNX Runtime {newest} is out; we pin {ver} (no advisory covers it)"]
    return 0, [f"ONNX Runtime {ver}: no newer release, and no advisory covers it"]


def self_test() -> int:
    here = pathlib.Path(__file__).parent / "advisories-test"

    def load(n: str):
        return json.loads((here / n).read_text())

    cases = json.loads((here / "cases.json").read_text())
    bad = 0
    for c in cases:
        rc, lines = check(c["version"], load(c["latest"]), load(c["github"]), load(c["repo"]),
                          load(c["osv"]))
        ok = rc == c["rc"] and len(lines) == 1 and all(s in lines[0] for s in c["says"])
        bad += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {c['name']}: {rc} {lines}")
    return 1 if bad else 0


def main() -> int:
    if sys.argv[1:] == ["--self-test"]:
        return self_test()
    ver, *paths = sys.argv[1:]
    answers = [json.loads(pathlib.Path(p).read_text()) for p in paths]
    rc, lines = check(ver, *answers)
    print("\n".join(lines))
    return rc


if __name__ == "__main__":
    sys.exit(main())
