"""Prints the id of the task titled argv[1] from `ensydo ls --json` on stdin."""
import json
import sys


def walk(v):
    if isinstance(v, dict):
        if v.get("title") == sys.argv[1] and v.get("id"):
            print(v["id"])
            sys.exit(0)
        v = list(v.values())
    if isinstance(v, list):
        for x in v:
            walk(x)


walk(json.load(sys.stdin))
sys.exit(f"no task titled {sys.argv[1]}")
