"""What a long random use left behind (wander.sh).

  wander.py found <wander log> <logcat> <package>   crashes, freezes and panics; exits 1 on any
  wander.py same <phone's database> <server's rows>  what one has and the other hasn't; exits 1 on any
  wander.py titles <CLI's tasks as JSON> <wander logs...>  the titles typed: twice there, or nowhere
"""
import collections
import json
import re
import sqlite3
import sys


def found(log, logcat, package):
    bad = 0
    with open(log, encoding="utf-8", errors="replace") as f:
        steps = f.read().splitlines()
    for i, line in enumerate(steps):
        # What led there: the steps before it.
        # (A dialog about another app, as the phone's launcher, isn't ours.)
        if re.match(r"\d+ \d+ (GONE|DIALOG.*Ensydo|SLOW \d{5})", line):
            bad += "SLOW" not in line
            print("\n".join(["---", *steps[max(0, i - 6) : i + 1]]))
    memory = [line for line in steps if " MEM " in line]
    print("\n".join(["memory:", *memory[:: max(1, len(memory) // 20)], *memory[-1:]]))
    with open(logcat, encoding="utf-8", errors="replace") as f:
        lines = f.read().splitlines()
    signs = re.compile(rf"FATAL EXCEPTION|Fatal signal|ANR in {re.escape(package)}|am_anr.*{re.escape(package)}|am_crash.*{re.escape(package)}|panicked at")
    # A panic in the core doesn't end the process: the app lives on and every call is refused (panic_boundary.rs).
    refused = [i for i, line in enumerate(lines) if re.search(r"core refused a call|Poisoned|the core died", line)]
    if refused:
        bad += len(refused)
        first = refused[0]
        print("\n".join([f"=== {len(refused)} calls the core refused, the first:", *lines[max(0, first - 12) : first + 6]]))
    skip = 0
    for i, line in enumerate(lines):
        # The process is named on the line or, of a Java crash, on one after it.
        if i >= skip and signs.search(line) and ("panicked at" in line or any(package in near for near in lines[i : i + 14])):
            bad += 1
            print("\n".join(["=== " + line, *lines[i + 1 : i + 14]]))
            skip = i + 14
    print(f"{bad} crashes, freezes or ends of its process")
    return 1 if bad else 0


def spaces(database):
    print(",".join(row[0] for row in sqlite3.connect(database).execute("select distinct space_id from records")))
    return 0


def same(database, server):
    kept = sqlite3.connect(database)
    phone = {row[0]: row[1:] for row in kept.execute("select id, space_id, seq, dirty, d, p, l, pa from records")}
    there = {}
    with open(server, encoding="utf-8") as f:
        for id, space, seq, purged, shadowed in map(str.split, f):
            if purged == shadowed == "f":
                there[id] = (space, int(seq))
    # A new part of the activity log waits on the phone until it's full or old enough (push.rs, `chunk_ripe`);
    # comments are read later (`l`) too, but have a task (`pa`).
    held = [id for id, row in phone.items() if row[1] == 0 and row[5] and row[6] is None and id not in there]
    unsent = [id for id, row in phone.items() if (row[2] or row[3]) and id not in held]
    only_there = [id for id in there if id not in phone]
    only_here = [id for id in phone if id not in there and id not in unsent and id not in held]
    older = [id for id in there if id in phone and phone[id][:2] != there[id] and id not in unsent]
    print(f"phone {len(phone)}, server {len(there)}: {len(unsent)} not sent, {len(only_there)} only on the server, "
          f"{len(only_here)} only on the phone, {len(older)} in another version, {len(held)} of the log held back")
    for name, ids in (("not sent", unsent), ("only there", only_there), ("only here", only_here), ("other version", older)):
        for id in ids[:10]:
            print(f"  {name}: {id} phone {phone.get(id)} server {there.get(id)}")
    return 1 if unsent or only_there or only_here or older else 0


def titles(tasks, *logs):
    with open(tasks, encoding="utf-8") as f:
        there = json.dumps(json.load(f), ensure_ascii=False)
    count = collections.Counter(re.findall(r'"title": "(?:[^"\\]|\\.)*?(w\d+x\d+z)', there))
    typed = {}
    for log in logs:
        with open(log, encoding="utf-8", errors="replace") as f:
            for m in re.finditer(r"^(\d+) \d+ type (\S*) <(w\d+x\d+z)", f.read(), re.M):
                typed[m[3]] = f"step {m[1]}, {m[2]}"
    print(f"{len(typed)} titles typed, {len(count)} of them are tasks' titles")
    for title, n in count.items():
        if n > 1:
            print(f"  {n} times: {title} ({typed.get(title)})")
    new = [t for t, where in typed.items() if "new-task" in where or "quick" in where]
    print("  typed as a new task and not there: " + ", ".join(f"{t} ({typed[t]})" for t in new if t not in count))
    return 0


if __name__ == "__main__":
    sys.exit({"found": found, "spaces": spaces, "same": same, "titles": titles}[sys.argv[1]](*sys.argv[2:]))
