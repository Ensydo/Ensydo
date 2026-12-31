"""Whether Android has stopped the app: reads `dumpsys activity activities`, prints the state it gives
each of the app's main activities, and exits 0 only when there is one and all of them are STOPPED.

  stopped.py <package>
"""
import re
import sys


def states(dump, package):
    """(activity, state) for each of the package's MainActivity records, in the dump's order."""
    found, record = [], None
    for line in dump.splitlines():
        if re.match(r"\s*\* Hist\s+#", line):
            m = re.search(r"ActivityRecord\{\S+ \S+ (" + re.escape(package) + r"/\S*MainActivity)\b", line)
            record = m.group(1) if m else None
        elif record and (m := re.match(r"\s*(?:.*\s)?m?[sS]tate=([A-Z_]+)\b", line)):
            found.append((record, m.group(1)))
            record = None
    return found


if __name__ == "__main__":
    found = states(sys.stdin.read(), sys.argv[1])
    for activity, state in found:
        print(f"{activity} state={state}")
    if not found:
        print(f"Android lists no main activity of {sys.argv[1]}")
    sys.exit(0 if found and all(s == "STOPPED" for _, s in found) else 1)
