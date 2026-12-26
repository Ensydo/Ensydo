"""Is our pinned ONNX Runtime (versions.env's ORT_TAG) covered by a published advisory?

The weekly workflow .github/workflows/onnxruntime-advisories.yml fetches four answers and passes
them here:
  - the newest upstream release (GitHub: repos/microsoft/onnxruntime/releases/latest),
  - GitHub's advisory database for packages named onnxruntime* (GitHub: advisories?affects=…),
  - microsoft/onnxruntime's own published advisories (repos/…/security-advisories),
  - OSV's answer for PyPI onnxruntime at our version (api.osv.dev/v1/query: only what affects it).
Any onnxruntime package counts (the Python wheel, the Android AAR, …): they're all built from the
same source. An advisory that covers our version fails it with one line naming it. One of
microsoft/onnxruntime's own that names no package or no version range (or a range this can't
read) can't be ruled out: it's named in that line too, to be looked at, never skipped. A source
that didn't answer (no file, not JSON, an error instead of a list) fails it with a different line:
not checked isn't "no advisories". A newer release with no advisory only warns.

advisories-reviewed.json lists the ids of such to-be-looked-at advisories that someone has looked
at and ruled out, each with why: they're no longer reported. It never hides an advisory whose
range covers our version. Advisories are other people's text: each is printed on one line, so
nothing in one can start a workflow command of its own.

usage: python3 -I advisories.py <version> <latest.json> <github.json> <repo.json> <osv.json>
       (a missing file: that source didn't answer)
       python3 -I advisories.py --self-test   (the cases in advisories-test/)
Exit status: 0 not affected (maybe a warning); 1 an advisory covers it, or is to be looked at;
2 a source didn't answer (and the others found nothing).
"""

import json
import pathlib
import re
import sys

LOOK = "look at this one: it names no package or no version range that can be read"
REVIEWED = pathlib.Path(__file__).parent / "advisories-reviewed.json"


def one_line(text) -> str:
    """Someone else's text on one line: a line break in it could start a workflow command."""
    return " ".join(str(text or "").split())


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


def covering(ours: tuple[int, ...], advisories: list, own: bool = False,
             reviewed: dict | None = None) -> list[str]:
    """The advisories that cover [ours]. [own]: microsoft/onnxruntime's own, which are about this
    library whatever package they name: one with no package name or no version range (or a range
    that can't be read) is reported to be looked at, not skipped, unless [reviewed] names it."""
    hits = []
    for a in advisories:
        if a.get("withdrawn_at"):
            continue
        vulns = a.get("vulnerabilities") or []
        hit, look = False, own and not vulns
        for v in vulns:
            name = ((v.get("package") or {}).get("name") or "").lower()
            rng = v.get("vulnerable_version_range")
            if not name or not rng:
                look = look or own
                continue
            if "onnxruntime" not in name:
                continue
            try:
                hit = in_range(ours, rng)
            except ValueError:
                look = True
            if hit:
                break
        if not hit and look and a.get("ghsa_id") in (reviewed or {}):
            continue
        if hit or look:
            ids = one_line(a.get("ghsa_id") or "?") + (f" ({one_line(a['cve_id'])})" if a.get("cve_id") else "")
            hits.append(f"{ids}: {one_line(a.get('summary'))}" + ("" if hit else f" ({LOOK})"))
    return hits


def unanswered(latest, github, repo, osv) -> list[str]:
    """The sources that didn't answer as expected (None: no answer at all)."""
    out = []
    if not isinstance(latest, dict) or "tag_name" not in latest:
        out.append("the latest release")
    if not isinstance(github, list):
        out.append("GitHub's advisory database")
    if not isinstance(repo, list):
        out.append("microsoft/onnxruntime's advisories")
    if not isinstance(osv, dict) or "message" in osv:
        out.append("OSV")
    return out


def check(ver: str, latest, github, repo, osv, reviewed: dict | None = None) -> tuple[int, list[str]]:
    ours = version(ver)
    missing = unanswered(latest, github, repo, osv)
    hits = []
    if isinstance(github, list):
        hits += covering(ours, github)
    if isinstance(repo, list):
        hits += covering(ours, repo, own=True, reviewed=reviewed)
    if "OSV" not in missing:
        hits += [f"{one_line(v.get('id') or '?')}: {one_line(v.get('summary'))}" for v in osv.get("vulns") or []]
    # One entry per advisory: OSV also lists GitHub's under their GHSA ids.
    seen = list({h.split(":")[0].split(" ")[0]: h for h in reversed(hits)}.values())[::-1]
    not_checked = (f"::error::ONNX Runtime {ver} wasn't checked for advisories: "
                   f"{', '.join(missing)} didn't answer (a rate limit or an outage?): run it again")
    if seen:
        maybe = "" if all(LOOK not in h for h in seen) else "or may be "
        lines = [f"::error::ONNX Runtime {ver} (dev/onnxruntime/versions.env) is {maybe}covered by "
                 f"{len(seen)} advisor{'y' if len(seen) == 1 else 'ies'}: " + "; ".join(seen)]
        return 1, lines + ([not_checked] if missing else [])
    if missing:
        return 2, [not_checked]
    newest = latest["tag_name"]
    if cmp(version(newest), ours) > 0:
        return 0, [f"::warning::ONNX Runtime {newest} is out; we pin {ver} (no advisory covers it)"]
    return 0, [f"ONNX Runtime {ver}: no newer release, and no advisory covers it"]


def answer(path: pathlib.Path):
    """A source's answer; None when it didn't answer (no file, empty, not JSON)."""
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def self_test() -> int:
    here = pathlib.Path(__file__).parent / "advisories-test"
    cases = json.loads((here / "cases.json").read_text())
    bad = 0
    for c in cases:
        got = [answer(here / c[k]) if c[k] else None for k in ("latest", "github", "repo", "osv")]
        rc, lines = check(c["version"], *got, reviewed=c.get("reviewed", {}))
        ok = (rc == c["rc"] and len(lines) == c.get("lines", 1)
              and not any("\n" in line or "\r" in line for line in lines)
              and all(s in lines[0] for s in c["says"])
              and not any(s in lines[0] for s in c.get("not", [])))
        bad += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {c['name']}: {rc} {lines}")
    return 1 if bad else 0


def main() -> int:
    if sys.argv[1:] == ["--self-test"]:
        return self_test()
    ver, *paths = sys.argv[1:]
    if len(paths) != 4:
        print(__doc__, file=sys.stderr)
        return 2
    reviewed = json.loads(REVIEWED.read_text())
    rc, lines = check(ver, *(answer(pathlib.Path(p)) for p in paths), reviewed=reviewed)
    print("\n".join(lines))
    return rc


if __name__ == "__main__":
    sys.exit(main())
